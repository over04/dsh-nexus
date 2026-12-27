import assert from 'node:assert/strict'
import { test } from 'node:test'
import { boardLimit, movePhase, splitPatterns } from '../src/client/board-settings.ts'
import { SessionSettings } from '../src/client/store.ts'
import { defaultBoard } from '../src/phases.ts'
import { editProfile, mutation, readLibrary } from '../src/profiles.ts'
import { initialChoice, matchesConfig, parseGlobalDefaults, serializeGlobalDefaults } from '../src/shared.ts'
import { builtins, getTemplate } from '../src/templates.ts'

const presets = [{ id: 'standard' }]
const library = readLibrary('', presets)
const initial = { ...initialChoice('', presets), library, profileId: library.defaultId, presets, locked: false }
const custom = { ...builtins[0], id: 'custom-review', name: 'Review' }
const phases = ['整理资料', '起草方案', '交叉检查'].map(name => ({ name, description: name + '的介绍' }))

function edit(before, change) {
  const { library, profileId, revision } = before
  const patch = mutation.parse({ profileId, revision, libraryRevision: library.revision, sessionId: 's', ...change })
  return editProfile(library, profileId, before, patch)
}

function apply(before, change) {
  const result = edit(before, change)
  assert.equal(typeof result, 'object', String(result))
  const { config, profileId, library } = result
  return { ...config, profileId, library, revision: before.revision + 1, presets, locked: false }
}

test('独立保存、更新与删除卡片，不改动会话或预设配置', () => {
  const added = apply(initial, { saveTemplate: custom })
  const edited = { ...custom, description: '复核工作完成时使用。' }
  const saved = apply(added, { saveTemplate: edited })
  assert.deepEqual(saved.library.templates, [edited])
  assert.deepEqual(saved.library.profiles, library.profiles)
  assert(matchesConfig(saved, initial))
  const restored = readLibrary(JSON.stringify(saved.library), presets)
  assert.deepEqual(getTemplate(edited.id, restored.templates), edited)
  const switched = apply(saved, { saveTemplate: { ...getTemplate('decision'), id: edited.id, name: edited.name } })
  assert.equal(switched.library.templates[0].mode, 'interactive')
  const removed = apply(switched, { deleteTemplate: edited.id })
  assert.deepEqual(removed.library.templates, [])
  assert.deepEqual(removed.library.profiles, library.profiles)
  assert.equal(edit(removed, { deleteTemplate: edited.id }), 'invalid')
})

test('内置卡片只读，拒绝旧选择器、空介绍、混合写入和重名', () => {
  for (const patch of [
    { templateOverride: 'brief' }, { templateOverride: null }, { saveTemplate: builtins[0] },
    { templateId: 'brief', libraryRevision: undefined }, { saveTemplate: custom, libraryRevision: undefined },
    { saveTemplate: custom, templateId: custom.id }, { templateOverride: 'brief', sessionId: 's', models: [] },
    { saveTemplate: { ...custom, description: '   ' } }, { saveTemplate: { ...custom, sections: [] } },
  ]) assert(!mutation.safeParse({ revision: 0, libraryRevision: 0, ...patch }).success)
  const saved = apply(initial, { saveTemplate: custom })
  assert.equal(edit(saved, { saveTemplate: { ...custom, id: 'other', name: 'review' } }), 'duplicate')
  assert.throws(() => readLibrary(JSON.stringify({ ...library, templates: [builtins[0]] }), presets))
  assert.throws(() => readLibrary(JSON.stringify({ ...library, profiles: [{ ...library.profiles[0], templateId: 'missing' }] }), presets))
})

test('多次卡片操作按会话和库的独立版本串行提交，冲突后回读且不重放', async t => {
  let data = initial, stale = false
  const posts = []
  const store = new SessionSettings('s', async (_, init) => {
    if (init.body) {
      const patch = JSON.parse(init.body)
      posts.push([patch.revision, patch.libraryRevision])
      if (stale) return Response.json({ error: 'stale' }, { status: 409 })
      data = apply(data, patch)
    }
    return Response.json(data)
  })
  t.after(() => store.dispose())
  await store.load()
  await Promise.all([store.load({ saveTemplate: custom }), store.load({ saveTemplate: { ...custom, name: 'Review 2' } })])
  assert.equal(store.snapshot().error, undefined)
  assert.deepEqual(posts, [[0, 0], [1, 1]])
  assert.equal(store.snapshot().data.library.templates[0].name, 'Review 2')
  stale = true
  data = apply(data, { saveTemplate: { ...custom, name: 'External' } })
  await Promise.all([store.load({ deleteTemplate: custom.id }), store.load({ saveTemplate: custom })])
  assert.equal(store.snapshot().error, 'stale')
  assert.equal(store.snapshot().data.library.templates[0].name, 'External')
  assert.equal(posts.length, 3)
})

test('独立回读拒绝错序板块和子节点、介绍、预设和看板偏差', async t => {
  for (const [change, corrupt] of [
    [{ saveTemplate: custom }, data => data.library.templates[0].sections.reverse()],
    [{ saveTemplate: custom }, data => data.library.templates[0].ui[0].children.reverse()],
    [{ board: { ...defaultBoard, phases } }, data => { data.board.phases.reverse() }],
    [{ saveTemplate: custom }, data => { data.library.templates[0].description = '错误介绍' }],
    [{ saveTemplate: custom }, data => { data.library.profiles[0].dispatchLimit = 42 }],
  ]) {
    let data = initial
    const store = new SessionSettings('s', async (_, init) => {
      if (!init.body) return Response.json(data)
      data = structuredClone(apply(data, change))
      const response = Response.json(data)
      corrupt(data)
      return response
    })
    t.after(() => store.dispose())
    await store.load()
    await store.load(change)
    assert.equal(store.snapshot().error, 'unconfirmed')
  }
})

test('看板阶段、阈值及开关随预设保存，不改变模型、配额或未选预设', () => {
  const route = { model: 'example', provider: 'provider' }
  const dispatch = apply(initial, { models: [route], dispatchLimit: 0 })
  const created = apply(dispatch, { profile: { kind: 'create', name: '检查' } })
  const phase = { name: '检查', description: '复核当前改动' }
  const board = { ...defaultBoard, phases: [phase], repeatEnabled: false, repeatLimit: 5,
    streakEnabled: true, testShareEnabled: true, testShareLimit: 0.55, stabilityPatterns: ['*--repeat*'], idleGapMs: 0 }
  const configured = apply(created, { board })
  assert.equal(configured.library.profiles[0].board, undefined)
  assert.deepEqual(configured.library.profiles[1].board, board)
  assert.deepEqual(configured.models, [route])
  assert.equal(configured.dispatchLimit, 0)
  assert(!matchesConfig(configured, created))
  const defaults = apply(configured, { profile: { kind: 'default' } })
  const restored = readLibrary(JSON.stringify(defaults.library), presets)
  assert.deepEqual(initialChoice(JSON.stringify(restored), presets, [route]).board, board)
  assert.deepEqual(parseGlobalDefaults(serializeGlobalDefaults(defaults)).board, board)
  const detached = { ...configured, dispatchLimit: 4 }
  const local = apply(detached, { board: defaultBoard })
  assert.equal(local.library, configured.library)
  assert.deepEqual(local.board, defaultBoard)
})

test('规则及阈值按实际单位处理，排序不修改原阶段列表', () => {
  assert.deepEqual(splitPatterns(' read  \r\n\n  foo *\n '), ['read', 'foo *'])
  const moved = movePhase({ ...defaultBoard, phases }, 0, 2)
  assert.deepEqual(moved.phases.map(row => row.name), ['起草方案', '交叉检查', '整理资料'])
  assert.equal(phases[0].name, '整理资料')
  assert.equal(movePhase(moved, 1, -1), moved)
  assert.equal(boardLimit(moved, 'testShareLimit', '45.5').testShareLimit, 0.455)
  assert.equal(boardLimit(moved, 'idleGapMs', '1.003').idleGapMs, 1003)
  assert.equal(boardLimit(moved, 'idleGapMs', '0').idleGapMs, 0)
  assert.equal(boardLimit(moved, 'repeatLimit', '100').repeatLimit, 100)
  for (const [key, value] of [['testShareLimit', '0'], ['testShareLimit', '100.1'], ['streakLimit', '2.2'],
    ['repeatLimit', ''], ['repeatLimit', '1e1'], ['repeatLimit', '-1'], ['idleGapMs', '0.0001'], ['idleGapMs', '86401']]) {
    assert.equal(boardLimit(moved, key, value), undefined)
  }
})

test('预设变更要求版本并拒绝非授权字段、已删除的绑定、无效看板和混合卡片操作', () => {
  for (const change of [
    { board: defaultBoard, libraryRevision: undefined }, { templateBindings: {}, libraryRevision: undefined },
    { deleteTemplate: custom.id, libraryRevision: undefined }, { deleteTemplate: 'decision' },
    { deleteTemplate: custom.id, saveTemplate: custom }, { deleteTemplate: custom.id, board: defaultBoard },
    { templateBindings: { final: 'brief' }, templateId: 'data' }, { templateBindings: { other: 'progress' } },
    { templateBindings: { progress: '' } }, { templateBindings: [] }, { board: { ...defaultBoard, phases: [{ ...phases[0], id: 'invented' }] } },
    { board: { ...defaultBoard, repeatLimit: 0 } }, { board: { ...defaultBoard, testShareLimit: 40 } },
    { board: { ...defaultBoard, phases: [phases[0], { ...phases[0], description: '同名不同介绍' }] } },
    { mode: 'write', board: defaultBoard }, { isolation: 'shared', models: [] },
  ]) assert(!mutation.safeParse({ revision: 0, libraryRevision: 0, ...change }).success, JSON.stringify(change))
})

test('插件设置页独立读写看板、卡片并核实完整内容和版本', async t => {
  let data = initial
  const posts = []
  const store = new SessionSettings('', async (url, init) => {
    assert(url.includes('view=profiles'))
    if (init.body) {
      const patch = JSON.parse(init.body)
      assert.equal(patch.sessionId, undefined)
      assert.equal(patch.libraryRevision, data.library.revision)
      posts.push(patch)
      data = apply(data, { ...patch, sessionId: undefined })
    }
    return Response.json(data)
  })
  t.after(() => store.dispose())
  await store.load()
  const saved = { ...custom, ui: custom.ui.map(node => ({ ...node, when: node.when })) }
  await Promise.all([store.load({ saveTemplate: saved }), store.load({ board: defaultBoard })])
  assert.equal(store.snapshot().error, undefined)
  assert.deepEqual(store.snapshot().data.board, defaultBoard)
  assert.deepEqual(store.snapshot().data.library.templates, [custom])
  assert.equal(posts.length, 2)
  await store.load({ deleteTemplate: custom.id })
  assert.equal(store.snapshot().error, undefined)
  assert.deepEqual(store.snapshot().data.library.templates, [])
  assert.deepEqual(store.snapshot().data.board, defaultBoard)
})
