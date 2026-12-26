import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SessionSettings } from '../src/client/store.ts'
import { editProfile, mutation, readLibrary } from '../src/profiles.ts'
import { initialChoice, matchesConfig, parseGlobalDefaults, serializeGlobalDefaults } from '../src/shared.ts'
import { builtins } from '../src/templates.ts'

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

test('独立回读拒绝错序板块、错误覆盖和覆盖污染默认值', async t => {
  for (const [change, corrupt] of [
    [{ saveTemplate: custom }, data => data.library.templates[0].sections.reverse()],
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
