import assert from 'node:assert/strict'
import { test } from 'node:test'
import { boardLimit, movePhase, splitPatterns } from '../src/client/board-settings.ts'
import { SessionSettings } from '../src/client/store.ts'
import { defaultBoard } from '../src/phases.ts'
import { editProfile, mutation, readLibrary } from '../src/profiles.ts'
import { initialChoice, matchesConfig, parseGlobalDefaults, serializeGlobalDefaults, templateConflict } from '../src/shared.ts'
import { builtins, templateFor } from '../src/templates.ts'

const presets = [{ id: 'standard' }]
const library = readLibrary('', presets)
const initial = { ...initialChoice('', presets), library, profileId: library.defaultId, presets, locked: false }
const custom = { ...builtins[0], id: 'custom-review', name: 'Review' }

function edit(before, change) {
  const { library, profileId, revision } = before
  const patch = mutation.parse({ profileId, revision, libraryRevision: library.revision, sessionId: 's', ...change })
  return editProfile(library, profileId, before, patch)
}

function apply(before, change) {
  const result = edit(before, change)
  assert.equal(typeof result, 'object', String(result))
  const { config, profileId, library, templateOverride } = result
  return { ...config, profileId, library, templateOverride, revision: before.revision + 1, presets, locked: false }
}

test('自定义模板独立保存和按标识更新，预设绑定随库及全局默认值往返', () => {
  const added = apply(initial, { saveTemplate: custom })
  assert.equal(added.templateId, undefined)
  assert.deepEqual(added.library.profiles, library.profiles)
  const bound = apply(added, { templateId: custom.id })
  const updated = { ...custom, name: '评审', sections: [...custom.sections].reverse() }
  const saved = apply(bound, { saveTemplate: updated })
  const book = readLibrary(JSON.stringify(saved.library), presets)
  assert.deepEqual(book.templates, [updated])
  assert.equal(book.profiles[0].templateId, custom.id)
  assert.equal(initialChoice(JSON.stringify(book), presets).templateId, custom.id)
  assert.equal(parseGlobalDefaults(serializeGlobalDefaults(saved)).templateId, custom.id)
  assert.equal(matchesConfig(initial, saved), false)
  assert.deepEqual(added.library.templates, [custom])
})

test('临时覆盖只更新会话，普通编辑保留覆盖，清除及切换或新建预设恢复绑定', () => {
  const bound = apply(initial, { templateId: 'research' })
  const temporary = apply(bound, { templateOverride: 'brief' })
  assert.equal(temporary.library, bound.library)
  assert(matchesConfig(temporary, bound))
  assert(!('templateOverride' in JSON.parse(serializeGlobalDefaults(temporary))))
  const edited = apply(temporary, { dispatchLimit: 2 })
  assert.equal(edited.templateOverride, 'brief')
  assert.equal(edited.library.profiles[0].templateId, 'research')
  assert(!('templateOverride' in edited.library.profiles[0]))
  const cleared = apply(edited, { templateOverride: null })
  assert.equal(cleared.templateOverride, undefined)
  assert.equal(cleared.library, edited.library)
  const created = apply(edited, { profile: { kind: 'create', name: '另一预设' } })
  assert.equal(created.templateOverride, undefined)
  const active = apply(created, { templateOverride: 'data' })
  const switched = apply(active, { profile: { kind: 'use', id: bound.profileId } })
  assert.equal(switched.templateOverride, undefined)
  assert.equal(switched.templateId, 'research')
})

test('内置模板只读，禁止越权覆盖、混合写入、缺少库版本、重名和无效引用', () => {
  for (const patch of [
    { templateOverride: 'brief' }, { templateOverride: null }, { saveTemplate: builtins[0] },
    { templateId: 'brief', libraryRevision: undefined }, { saveTemplate: custom, libraryRevision: undefined },
    { saveTemplate: custom, templateId: custom.id }, { templateOverride: 'brief', sessionId: 's', models: [] },
    { saveTemplate: { ...custom, sections: [] } },
  ]) assert(!mutation.safeParse({ revision: 0, libraryRevision: 0, ...patch }).success)
  assert.equal(edit(initial, { templateId: 'missing' }), 'invalid')
  assert.equal(edit(initial, { templateOverride: 'missing' }), 'invalid')
  assert.equal(edit({ ...initial, templateId: 'brief' }, { templateId: 'data' }), 'stale')
  const saved = apply(initial, { saveTemplate: custom })
  assert.equal(edit(saved, { saveTemplate: { ...custom, id: 'other', name: 'review' } }), 'duplicate')
  assert.throws(() => readLibrary(JSON.stringify({ ...library, templates: [builtins[0]] }), presets))
  assert.throws(() => readLibrary(JSON.stringify({ ...library, profiles: [{ ...library.profiles[0], templateId: 'missing' }] }), presets))
})

test('多次模板操作按会话和库的独立版本串行提交，冲突后回读且不重放', async t => {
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
  await Promise.all([store.load({ templateOverride: 'brief' }), store.load({ saveTemplate: custom }),
    store.load({ templateId: custom.id }), store.load({ templateOverride: null })])
  assert.equal(store.snapshot().error, undefined)
  assert.deepEqual(posts, [[0, 0], [1, 0], [2, 1], [3, 2]])
  assert.equal(store.snapshot().data.templateId, custom.id)
  assert.equal(store.snapshot().data.templateOverride, undefined)
  stale = true
  data = apply(data, { templateId: 'research' })
  await Promise.all([store.load({ templateId: 'brief' }), store.load({ templateOverride: 'data' })])
  assert.equal(store.snapshot().error, 'stale')
  assert.equal(store.snapshot().data.templateId, 'research')
  assert.equal(posts.length, 5)
})

test('独立回读拒绝错序板块和子节点、看板与绑定偏差、错误覆盖和覆盖污染默认值', async t => {
  for (const [change, corrupt] of [
    [{ saveTemplate: custom }, data => data.library.templates[0].sections.reverse()],
    [{ saveTemplate: custom }, data => data.library.templates[0].ui[0].children.reverse()],
    [{ board: defaultBoard }, data => { data.board.phases.reverse() }],
    [{ templateBindings: { alert: 'alert' } }, data => { data.templateBindings.alert = 'progress' }],
    [{ templateOverride: 'brief' }, data => { data.templateOverride = 'data' }],
    [{ templateOverride: 'brief' }, data => { data.library.profiles[0].templateId = 'brief' }],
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

test('时机绑定按卡片类型校验，替换绑定表与单独选择最终回复保持一致', () => {
  const decision = { ...templateFor('decision'), id: 'pick-plan', name: '选方案' }
  const progress = { ...templateFor('progress'), id: 'pipeline', name: '执行流水' }
  const saved = apply(apply(apply(initial, { saveTemplate: decision }), { saveTemplate: progress }), { saveTemplate: custom })
  const bindings = { final: custom.id, decision: decision.id, progress: progress.id, round: 'round', change: 'change', alert: 'alert' }
  const bound = apply(saved, { templateBindings: bindings })
  const selected = initialChoice(JSON.stringify(bound.library), presets)
  assert.deepEqual(selected.templateBindings, bindings)
  assert.equal(selected.templateId, custom.id)
  assert.equal(templateFor('progress', selected.templateBindings, bound.library.templates).id, progress.id)
  const edited = apply(bound, { templateId: 'brief' })
  assert.deepEqual(edited.templateBindings, { ...bindings, final: 'brief' })
  assert.equal(edited.library.profiles[0].templateBindings.final, 'brief')
  assert.deepEqual(parseGlobalDefaults(serializeGlobalDefaults(edited)).templateBindings, edited.templateBindings)
  const reset = apply(edited, { templateBindings: { progress: progress.id } })
  assert.equal(reset.templateId, undefined)
  assert.equal(reset.library.profiles[0].templateId, undefined)
  assert.deepEqual(reset.templateBindings, { progress: progress.id })
  assert.equal(apply(reset, { templateBindings: {} }).templateBindings, undefined)
  for (const templateBindings of [{ final: decision.id }, { decision: 'research' }, { progress: custom.id },
    { change: 'decision' }, { round: 'missing' }, { alert: 'development' }]) {
    assert.equal(edit(saved, { templateBindings }), 'invalid')
  }
  assert.equal(edit(saved, { templateOverride: progress.id }), 'invalid')
  assert.equal(edit({ ...saved, dispatchLimit: 10 }, { templateBindings: bindings }), 'stale')
  assert.throws(() => readLibrary(JSON.stringify({ ...library, profiles: [
    { ...library.profiles[0], templateId: 'brief', templateBindings: { final: 'research' } },
  ] }), presets))
})

test('模板删除或改为不兼容类型时保护全部预设、会话绑定和临时覆盖', () => {
  const saved = apply(initial, { saveTemplate: custom })
  const bound = apply(saved, { templateBindings: { final: custom.id } })
  const other = apply(bound, { profile: { kind: 'create', name: '其他' } })
  const local = apply(other, { templateBindings: {} })
  const remove = { deleteTemplate: custom.id }
  const convert = { saveTemplate: { ...templateFor('decision'), id: custom.id, name: custom.name } }
  assert.equal(edit(local, remove), 'in-use')
  assert.equal(edit(local, convert), 'in-use')
  const temporary = apply(saved, { templateOverride: custom.id })
  assert.equal(edit(temporary, remove), 'in-use')
  assert(templateConflict(temporary, convert))
  assert(templateConflict({ templateBindings: { change: custom.id } }, remove))
  assert(!templateConflict(bound, { saveTemplate: { ...custom, name: '更新名称' } }))
  assert.equal(edit(initial, remove), 'invalid')
  const deleted = apply(apply(temporary, { templateOverride: null }), remove)
  assert.deepEqual(deleted.library.templates, [])
  assert.deepEqual(deleted.library.profiles, saved.library.profiles)
  assert.deepEqual(saved.library.templates, [custom])
})

test('看板阶段、阈值及开关随预设保存，不改变模型、配额或未选预设', () => {
  const route = { model: 'example', provider: 'provider' }
  const dispatch = apply(initial, { models: [route], dispatchLimit: 0, templateBindings: { decision: 'decision' } })
  const created = apply(dispatch, { profile: { kind: 'create', name: '检查' } })
  const phase = { id: 'review', name: '检查', color: '#00aa88', tools: ['check*'], commands: ['lint'], paths: ['src/*'] }
  const board = { ...defaultBoard, phases: [phase, ...defaultBoard.phases], repeatEnabled: false, repeatLimit: 5,
    streakEnabled: true, testShareEnabled: true, testShareLimit: 0.55, stabilityPatterns: ['*--repeat*'], idleGapMs: 0 }
  const configured = apply(created, { board })
  assert.equal(configured.library.profiles[0].board, undefined)
  assert.deepEqual(configured.library.profiles[1].board, board)
  assert.deepEqual(configured.models, [route])
  assert.equal(configured.dispatchLimit, 0)
  assert.deepEqual(configured.templateBindings, dispatch.templateBindings)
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

test('规则及阈值按实际单位处理，排序不修改默认阶段', () => {
  assert.deepEqual(splitPatterns(' read  \r\n\n  foo *\n '), ['read', 'foo *'])
  const moved = movePhase(defaultBoard, 0, 2)
  assert.deepEqual(moved.phases.map(row => row.id), ['execute', 'test', 'research'])
  assert.equal(defaultBoard.phases[0].id, 'research')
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

test('预设变更要求版本并拒绝非授权字段、未知时机、无效看板和混合模板操作', () => {
  for (const change of [
    { board: defaultBoard, libraryRevision: undefined }, { templateBindings: {}, libraryRevision: undefined },
    { deleteTemplate: custom.id, libraryRevision: undefined }, { deleteTemplate: 'decision' },
    { deleteTemplate: custom.id, saveTemplate: custom }, { deleteTemplate: custom.id, board: defaultBoard },
    { templateBindings: { final: 'brief' }, templateId: 'data' }, { templateBindings: { other: 'progress' } },
    { templateBindings: { progress: '' } }, { templateBindings: [] }, { board: { ...defaultBoard, phases: [] } },
    { board: { ...defaultBoard, repeatLimit: 0 } }, { board: { ...defaultBoard, testShareLimit: 40 } },
    { board: { ...defaultBoard, phases: [defaultBoard.phases[0], defaultBoard.phases[0]] } },
    { mode: 'write', board: defaultBoard }, { isolation: 'shared', models: [] },
  ]) assert(!mutation.safeParse({ revision: 0, libraryRevision: 0, ...change }).success, JSON.stringify(change))
})

test('插件设置页独立读写看板、模板和绑定，写入后核对完整模板和版本', async t => {
  let data = initial, referenced = true
  const posts = []
  const store = new SessionSettings('', async (url, init) => {
    assert(url.includes('view=profiles'))
    if (init.body) {
      const patch = JSON.parse(init.body)
      assert.equal(patch.sessionId, undefined)
      assert.equal(patch.libraryRevision, data.library.revision)
      posts.push(patch)
      if (referenced && patch.deleteTemplate) return Response.json({ error: 'in-use' }, { status: 422 })
      data = apply(data, { ...patch, sessionId: undefined })
    }
    return Response.json(data)
  })
  t.after(() => store.dispose())
  await store.load()
  const saved = { ...custom, ui: custom.ui.map(node => ({ ...node, when: node.when })) }
  await Promise.all([store.load({ saveTemplate: saved }), store.load({ board: defaultBoard }),
    store.load({ templateBindings: { decision: 'decision', final: 'brief' } }), store.load({ templateId: custom.id })])
  assert.equal(store.snapshot().error, undefined)
  assert.deepEqual(store.snapshot().data.board, defaultBoard)
  assert.deepEqual(store.snapshot().data.templateBindings, { decision: 'decision', final: custom.id })
  assert.equal(posts.length, 2)
  await store.load({ templateBindings: {} })
  await store.load({ deleteTemplate: custom.id })
  assert.equal(store.snapshot().error, 'in-use')
  referenced = false
  await store.load({ deleteTemplate: custom.id })
  assert.equal(store.snapshot().error, undefined)
  assert.deepEqual(store.snapshot().data.library.templates, [])
  assert.deepEqual(store.snapshot().data.board, defaultBoard)
})
