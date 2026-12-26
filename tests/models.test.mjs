import assert from 'node:assert/strict'
import { test } from 'node:test'
import { apply } from '../src/index.ts'
import { limitFromInput } from '../src/client/canvas.ts'
import { profileOptions } from '../src/client/settings.ts'
import { modelCatalog } from '../src/client/catalog.ts'
import { effortOptions, modelGroups, modelSummary, targetFor } from '../src/client/models.ts'
import { SessionSettings, settingsTransport } from '../src/client/store.ts'
import { defaultBoard } from '../src/phases.ts'
import { initialChoice, maxScenarioLength, parseGlobalDefaults, settingFor } from '../src/shared.ts'
import { templateFor } from '../src/templates.ts'

const a = { provider: 'one', model: 'shared' }
const b = { provider: 'two', model: 'shared' }
const c = { provider: 'three', model: 'other' }
const t = key => key
const base = { preset: 'standard', models: [], revision: 0, locked: false, presets: [{ id: 'standard' }] }
const reasoning = { efforts: [{ id: 'adaptive-x', name: '自适应' }, { id: 'high', name: '高' }] }
const groups = [
  { id: 'one', name: 'One', models: [{ id: 'shared', name: 'A', reasoning }, { id: 'other', name: 'Unlisted' }] },
  { id: 'two', name: 'Two', models: [{ id: 'shared', name: 'B' }] },
]
const ready = { status: 'ready', groups }

test('同一会话各入口合并初读，切换首轮只刷新一次，关闭重开刷新', async () => {
  const reads = []
  const store = new SessionSettings('s', async () => {
    reads.push(1)
    return Response.json({ ...base, locked: reads.length > 1 })
  })
  const controls = [store.mount(false), store.mount(false), store.mount(false)]
  await store.load()
  assert.equal(reads.length, 1)
  const headers = [store.mount(true), store.mount(true)]
  await store.load()
  assert.equal(reads.length, 2)
  assert.equal(store.snapshot().data.locked, true)
  for (const dispose of [...controls, ...headers]) dispose()
  const close = store.mount(true)
  await store.load()
  close()
  assert.equal(reads.length, 3)
})

test('连接失效后无论在途 GET 网络失败或返回错误都补读一次，不重放写入', async () => {
  for (const rejection of [false, true]) {
    const first = Promise.withResolvers()
    const write = Promise.withResolvers()
    const methods = []
    const store = new SessionSettings('s', async (url, init) => {
      methods.push(init.method)
      if (init.method === 'POST') return write.promise
      return methods.length === 1 ? first.promise : Response.json(base)
    })
    const initial = store.load()
    assert.equal(store.refresh(), initial)
    assert.equal(store.refresh(), initial)
    if (rejection) first.reject(new Error('old transport'))
    else first.resolve(Response.json({}, { status: 503 }))
    await initial
    assert.deepEqual(store.snapshot().data, base)
    assert.deepEqual(methods, ['GET', 'GET'])
    const save = store.load({ models: [a] })
    store.refresh()
    write.reject(new Error('write outcome unknown'))
    await save
    assert.equal(store.snapshot().error, 'retry')
    assert.deepEqual(methods, ['GET', 'GET', 'POST', 'GET'])
  }
})

test('图片输入能力按目录代共享，慢请求和失败不阻塞会话或保留旧结果', async () => {
  const gate = Promise.withResolvers()
  const seen = []
  const store = new SessionSettings('s', async (url, init) => {
    if (!url.includes('view=images')) return Response.json(base)
    seen.push(init.signal)
    if (seen.length === 1) return gate.promise
    if (seen.length === 2) return Response.json({}, { status: 503 })
    return Response.json([b])
  })
  const first = store.imageRoutes(groups)
  assert.equal(first, store.imageRoutes(groups))
  await store.load()
  assert.equal(store.snapshot().busy, false)
  assert.deepEqual(store.snapshot().data, base)
  gate.resolve(Response.json([a]))
  assert.deepEqual(await first, [a])
  const refreshed = [...groups]
  assert.deepEqual(await store.imageRoutes(refreshed), [])
  assert.deepEqual(await store.imageRoutes(refreshed), [b])
  assert.equal(seen.length, 3)
  store.dispose()
  assert(seen.every(signal => signal.aborted))
})

test('目录显示全部模型，保留提供商、徽章与检索标识，不在同名行追加 ID', () => {
  const list = [
    ...groups,
    { id: 'deepseek-official', name: 'Official', models: [{ id: 'v3', name: 'Variant', description: 'beacon' }] },
    { id: 'deepseek-account', name: 'Account', models: [{ id: 'v4', name: 'Variant', badge: { text: { zh: '旗舰' }, tone: 'info' } }] },
  ]
  const get = (q, status = 'ready') => modelGroups({ groups: list, status }, q, text => text.zh, '账号')
  assert.deepEqual(get('').map(g => g.name), ['账号', 'Official', 'One', 'Two'])
  assert.equal(get('').flatMap(g => g.models).length, 5)
  assert.equal(get('旗舰')[0].models[0].badge, '旗舰')
  assert(!('detail' in get('旗舰')[0].models[0]))
  assert.deepEqual(get('beacon')[0].models[0].route, { provider: 'deepseek-official', model: 'v3' })
  assert.deepEqual(get('srd').flatMap(g => g.models.map(m => m.route)), [a, b])
  assert.equal(get('no-match').length, 0)
  for (const status of ['loading', 'error']) assert.equal(get('', status).length, 4)
})

test('两个入口的共享模型动作：选中、切换档位、追加同名模型、移除、跟随与过期保护', async () => {
  const writes = []
  let data = { ...base, models: [a], defaultModel: b, allowed: [] }
  const store = new SessionSettings('s', async (_, init) => {
    if (init.body) writes.push(JSON.parse(init.body))
    return Response.json(data)
  })
  await store.load()
  const current = () => targetFor(store, store.snapshot().data, ready, t, false)
  assert.deepEqual(effortOptions(data, ready, t).map(c => c.name), ['effortDefault', '自适应', '高'])
  for (const state of [{ status: 'loading', groups }, { status: 'error', groups: [] }, { status: 'ready', groups: [] }]) {
    assert.deepEqual(effortOptions(data, state, t), [])
  }
  assert.equal(modelSummary(data, { status: 'error', groups: [] }, t), 'removed')
  const old = current()
  assert.equal(await old.change({ kind: 'effort', route: a, effort: 'not-advertised' }), 'unsupported')
  assert.equal(await old.change({ kind: 'toggle', route: c }), 'removed')
  assert.equal(writes.length, 0)
  const modelSettings = [{ ...a, reasoningEffort: 'adaptive-x' }]
  data = { ...data, reasoningEffort: 'adaptive-x', modelSettings, revision: 1 }
  assert.equal(await old.change({ kind: 'effort', route: a, effort: 'adaptive-x' }), undefined)
  assert.deepEqual(writes.at(-1).setting, modelSettings[0])
  assert.equal(modelSummary(data, ready, t), 'A · 自适应')
  assert.equal(await old.change({ kind: 'parent' }), 'stale')
  data = { ...base, models: [a, b], modelSettings, revision: 2 }
  assert.equal(await current().change({ kind: 'toggle', route: b }), undefined)
  assert.deepEqual(writes.at(-1), { sessionId: 's', revision: 1, models: [a, b] })
  assert.equal(modelSummary(data, ready, t), 'A +1')
  assert.deepEqual(effortOptions(data, ready, t), [])
  assert.equal(effortOptions(data, ready, t, a).find(row => row.selected).id, 'adaptive-x')
  data = { ...base, models: [b], modelSettings, revision: 3 }
  assert.equal(await current().change({ kind: 'toggle', route: a }), undefined)
  assert.deepEqual(writes.at(-1).models, [b])
  assert.deepEqual(effortOptions(data, ready, t), [])
  data = { ...base, models: [], modelSettings, revision: 4, followParent: true }
  assert.equal(await current().change({ kind: 'parent' }), undefined)
  assert.deepEqual(writes.at(-1), { sessionId: 's', revision: 3, models: [], followParent: true })
  assert.deepEqual(effortOptions(data, ready, t), [])
})

async function setup({ saved, mounted = true, defaults = '' } = {}) {
  const rows = new Map(saved ? [['s', { preset: 'standard', revision: 0, ...saved }]] : [])
  const tables = new Map([['sessions', rows]])
  const events = new Map()
  const emit = (key, ...args) => Promise.all((events.get(key) ?? []).map(fn => fn(...args)))
  const workers = new Map()
  let sequence = 0
  const launches = []
  const host = { catalog: [a, b, c], mounted, resolve: async cfg => cfg, launches, rows, defaults }
  const agent = {
    id: 's', status: 'running', session: { id: 's', header: {} },
    step: input => input,
    runtimeContext: { project: () => undefined },
    ctx: { tools: { restrict: () => () => {} }, systemPrompt: { context: () => assert.fail('模型变更不应注册上下文') } },
  }
  async function activate(id, name) {
    const register = () => () => {}
    const child = { id, name, root: agent, status: 'running', session: { id, header: { parentSession: agent.id } },
      ctx: { tools: { register, restrict: register, guard: register }, systemPrompt: { section: register, context: register } } }
    const run = { id, parentSessionId: agent.id, runId: 'run-' + ++sequence, local: true }
    workers.set(id, { child, run })
    await emit('agent/created', { agent: child })
    await emit('subagent/start', run)
  }
  const service = { allowedRoutes: () => assert.fail('手选不得读取子代理授权'), defaultRoute: () => host.defaultModel }
  await apply({
    effect: fn => fn(), on: (event, fn) => events.set(event, [...(events.get(event) ?? []), fn]),
    provide: (key, api) => { if (key === 'nexusDispatch') host.api = api },
    get: key => {
      if (key === 'sessionController') return { resolveAgent: async id => {
        assert.equal(id, agent.id)
        host.cold = false; host.resumes = (host.resumes ?? 0) + 1; return { agent }
      } }
      if (key === 'subagentModelSelection' && host.mounted) return service
      if (key === 'llm') return {
        resolveCallConfig: host.resolve,
        isModelInCatalog: async (provider, model) => host.catalog.some(r => r.provider === provider && r.model === model),
      }
    },
    agents: { get: id => !host.cold && id === agent.id ? agent : workers.get(id)?.child, turnBoundaryOf: () => ({ lastTurn: host.started ? 1 : 0 }) },
    agentPresets: { list: async () => host.presets ?? base.presets, composedPreset: ctx => ctx === agent.ctx ? 'nexus' : 'standard' },
    connection: { fetch: { register: spec => { host.fetch = spec.fetch } } },
    tools: { get: () => ({}) },
    sessionProjections: { register: async definition => {
      assert.equal(definition.key, 'nexusContextWindows')
      return { stateOf: () => definition.init({}, 0) }
    } },
    subagents: {
      rootOf: value => value.root ?? value, namesOf: value => ({ self: value.name, parent: 'lead' }), resolveMaxDepth: () => 2,
      startActivation: async args => {
        const n = launches.push(args)
        await host.beforeStart?.(args)
        const name = 'worker-' + n
        await activate(args.childId, name)
        return { childId: args.childId, name }
      },
    },
    storageDomain: { open: async () => ({
      global: { get: () => host.defaults, set: async value => {
        if (host.rejectDefaults) throw new Error('storage failed')
        host.defaults = value
      } },
      table(name) {
        if (!tables.has(name)) tables.set(name, new Map())
        const data = tables.get(name)
        return { get: id => data.get(id), entries: () => data.entries(), put: async (id, value) => { data.set(id, value) } }
      },
      close: async () => {},
    }) },
  })
  host.models = () => host.api.models(agent)
  host.workerEvent = async (event, stopReason) => {
    const id = launches.at(-1).childId
    if (event === 'start') return activate(id, 'worker-' + launches.length)
    const { child, run } = workers.get(id)
    workers.delete(id)
    await emit('agent/disposed', { agent: child })
    await emit('subagent/end', { ...run, stopReason })
  }
  host.preStep = () => emit('agent/pre-step', { agent }, () => {})
  host.start = job => host.api.start(agent, { description: 'task', prompt: 'task', ...job }, new AbortController().signal)
  host.request = change => host.fetch(new Request('http://local/?sessionId=s', change ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId: 's', revision: rows.get('s')?.revision ?? 0, ...change }),
  } : {}))
  host.ok = async change => { const r = await host.request(change); assert.equal(r.status, 200); return r.json() }
  return host
}

function settingsFor(host, sessionId = 's') {
  return new SessionSettings(sessionId, (url, init) => host.fetch(new Request(new URL(url, 'http://local'), init)))
}
const profile = (kind, arg = {}) => ({ profile: { kind, ...arg } })
async function applyOk(store, change) {
  await store.load(change)
  const { data, error } = store.snapshot()
  assert.equal(error, undefined, JSON.stringify({ change, error }))
  return data
}

test('设置接口将看板与卡片绑定写入同一预设，会话覆盖不改变默认项', async t => {
  const host = await setup()
  const page = settingsFor(host, ''), session = settingsFor(host)
  t.after(() => { page.dispose(); session.dispose() })
  await applyOk(page)
  const template = { ...templateFor('final'), id: 'review-result', name: '检查结果' }
  await applyOk(page, { saveTemplate: template })
  const board = { ...defaultBoard, repeatLimit: 7, repeatEnabled: false }
  const templateBindings = { decision: 'decision', final: template.id, alert: 'round' }
  const configured = await applyOk(page, { board, templateBindings })
  assert.equal(configured.templateId, template.id)
  assert.equal(host.rows.size, 0)
  const inherited = await applyOk(session)
  assert.deepEqual(inherited.board, board)
  assert.deepEqual(inherited.templateBindings, templateBindings)
  assert.equal(host.api.template('s').id, template.id)
  await applyOk(session, { templateOverride: 'brief' })
  assert.equal(host.api.template('s').id, 'brief')
  assert.equal((await applyOk(page)).templateId, template.id)
  await page.load({ deleteTemplate: template.id })
  assert.equal(page.snapshot().error, 'in-use')
  const reset = await applyOk(session, { templateBindings: {} })
  assert.equal(reset.templateId, undefined)
  assert.equal(reset.templateOverride, 'brief')
  assert.deepEqual(reset.board, board)
  await applyOk(page)
  const removed = await applyOk(page, { deleteTemplate: template.id })
  assert.deepEqual(removed.library.templates, [])
})

test('跨会话模板引用阻止插件页删除及切换卡片类型，解除覆盖后可删除', async t => {
  const host = await setup()
  const page = settingsFor(host, ''), session = settingsFor(host)
  t.after(() => { page.dispose(); session.dispose() })
  await applyOk(page)
  const identity = { id: 'private-report', name: '会话报告' }
  const template = { ...templateFor('final'), ...identity }
  const before = await applyOk(page, { saveTemplate: template })
  await applyOk(session)
  await applyOk(session, { templateOverride: template.id })
  for (const change of [{ deleteTemplate: template.id }, { saveTemplate: { ...templateFor('decision'), ...identity } }]) {
    await page.load(change)
    assert.equal(page.snapshot().error, 'in-use')
    assert.deepEqual(page.snapshot().data.library, before.library)
    assert.equal(host.api.template('s').id, template.id)
  }
  await applyOk(session, { templateOverride: null })
  const removed = await applyOk(page, { deleteTemplate: template.id })
  assert.deepEqual(removed.library.templates, [])
})

test('派发上限按成功新建计数，失败释放，并行请求不能重复使用最后一个名额', async () => {
  const host = await setup()
  await host.ok({ dispatchLimit: 1 })
  host.beforeStart = async () => { throw new Error('activation failed') }
  await assert.rejects(host.start(), /activation failed/)
  assert.equal((await host.ok()).dispatchCount, 0)
  const entered = Promise.withResolvers(), gate = Promise.withResolvers()
  host.beforeStart = () => { entered.resolve(); return gate.promise }
  const pending = host.start()
  await entered.promise
  host.beforeStart = undefined
  try { await assert.rejects(host.start(), /dispatch limit/i) }
  finally { gate.resolve(); assert.equal((await pending).remaining, 0) }
  assert.equal(host.launches.length, 2)
  assert.equal((await host.ok()).dispatchCount, 1)
  await assert.rejects(host.start(), /dispatch limit/i)
})

test('派发上限校验、零额度、开局后下调和解除不重置用量', async () => {
  const host = await setup()
  const initial = await host.ok()
  assert.equal(initial.dispatchLimit, undefined)
  assert.equal(initial.dispatchCount, 0)
  for (const dispatchLimit of [-1, 1.5, Number.MAX_SAFE_INTEGER + 1, '2', true, [], {}]) {
    assert.equal((await host.request({ dispatchLimit })).status, 400)
  }
  assert.equal((await host.request({ dispatchLimit: 1, dispatchCount: 0 })).status, 400)
  assert.deepEqual(await host.ok(), initial)
  await host.ok({ dispatchLimit: 0 })
  await assert.rejects(host.start(), /dispatch limit/i)
  assert.equal(host.launches.length, 0)
  host.started = true
  const raised = await host.ok({ dispatchLimit: 2 })
  assert.equal(raised.locked, true)
  assert.equal((await host.start()).remaining, 1)
  await host.start()
  assert.equal((await host.ok({ dispatchLimit: 1 })).dispatchCount, 2)
  await assert.rejects(host.start(), /dispatch limit/i)
  assert.equal((await host.ok({ dispatchLimit: null })).dispatchLimit, undefined)
  assert.equal(parseGlobalDefaults(host.defaults).dispatchLimit, undefined)
  await host.start()
  assert.equal((await host.ok()).dispatchCount, 3)
})

test('派发上限随预设切换，累计用量与预设库和新会话隔离', async () => {
  const host = await setup()
  const session = settingsFor(host), page = settingsFor(host, '')
  await applyOk(session)
  const first = await applyOk(session, { dispatchLimit: 2 })
  await host.start()
  const second = await applyOk(session, profile('create', { name: '审查' }))
  assert.equal(second.dispatchLimit, 2)
  assert.equal(second.dispatchCount, 1)
  await applyOk(session, { dispatchLimit: 0 })
  const library = await applyOk(page)
  assert.equal(library.dispatchLimit, 2)
  assert.equal(library.dispatchCount, undefined)
  page.browse(second.profileId)
  assert.equal(page.snapshot().data.dispatchLimit, 0)
  await applyOk(page, { dispatchLimit: 3 })
  const detached = await applyOk(session)
  assert.equal(detached.dispatchLimit, 0)
  assert.equal(profileOptions(detached, t, t).name, 'custom')
  await applyOk(session, { dispatchLimit: 1 })
  assert.equal((await applyOk(page)).dispatchLimit, 3)
  await assert.rejects(host.start(), /dispatch limit/i)
  host.started = true
  const switched = await applyOk(session, profile('use', { id: first.profileId }))
  assert.equal(switched.dispatchLimit, 2)
  assert.equal(switched.dispatchCount, 1)
  assert(switched.library.profiles.every(row => !('dispatchCount' in row)))
  await host.start()
  await assert.rejects(host.start(), /dispatch limit/i)
  const fresh = await setup({ defaults: host.defaults })
  const inherited = await fresh.ok()
  assert.equal(inherited.dispatchLimit, 2)
  assert.equal(inherited.dispatchCount, 0)
  session.dispose(); page.dispose()
})

test('派发上限独立回读拒绝错值、未清除和畸形计数', async () => {
  for (const [dispatchLimit, read, expected] of [
    [0, {}, 'unconfirmed'], [2, { dispatchLimit: 3 }, 'unconfirmed'],
    [null, { dispatchLimit: 1 }, 'unconfirmed'], [null, {}, undefined],
    [0, { dispatchLimit: 0, dispatchCount: 2 }, undefined],
    [0, { dispatchLimit: -1 }, 'response'], [0, { dispatchLimit: 0, dispatchCount: 1.5 }, 'response'],
  ]) {
    let submitted = false
    const store = new SessionSettings('s', async (_, init) => {
      if (init.method === 'POST') {
        submitted = true
        return Response.json({ ...base, revision: 1, dispatchLimit: dispatchLimit ?? undefined, dispatchCount: 1 })
      }
      return Response.json(submitted ? { ...base, revision: 1, dispatchCount: 1, ...read }
        : { ...base, dispatchLimit: 1, dispatchCount: 1 })
    })
    await applyOk(store)
    await store.load({ dispatchLimit })
    assert.equal(store.snapshot().error, expected)
    store.dispose()
  }
})

test('派发上限独立于 32 条结果账本，完成、续用或冷恢复不重置', async () => {
  const host = await setup()
  await host.ok({ dispatchLimit: 33 })
  for (let i = 0; i < 33; i++) {
    await host.start()
    await host.workerEvent('end', 'completed')
  }
  const ended = await host.ok()
  assert.equal(ended.activeWorkers, 0)
  assert.equal(ended.dispatchCount, 33)
  assert.equal(host.rows.get('s').workers.length, 32)
  await assert.rejects(host.start(), /dispatch limit/i)
  await host.workerEvent('start')
  const resumed = await host.ok()
  assert.equal(resumed.activeWorkers, 1)
  assert.equal(resumed.dispatchCount, 33)
  const cold = await setup({ defaults: host.defaults, saved: structuredClone(host.rows.get('s')) })
  cold.cold = true
  const restored = await cold.ok()
  assert.equal(restored.dispatchCount, 33)
  assert.equal(restored.dispatchLimit, 33)
  await assert.rejects(cold.start(), /dispatch limit/i)
  assert.equal(cold.launches.length, 0)
})

test('画布限额输入与编辑弹窗整笔保存默认项、档位和场景', async () => {
  assert.equal(limitFromInput(''), null)
  assert.equal(limitFromInput('0'), 0)
  assert.equal(limitFromInput(' 42 '), 42)
  for (const value of ['-1', '1.2', '3e2', '10x', '999999999999999999']) assert.equal(limitFromInput(value), undefined)
  const host = await setup(), store = settingsFor(host)
  await applyOk(store)
  const before = await applyOk(store, { models: [b, a], dispatchLimit: 2 })
  const edit = change => targetFor(store, store.snapshot().data, ready, t, false).change({ kind: 'configure', route: a, primary: true, ...change })
  assert.equal(await edit({ effort: 'not-found' }), 'unsupported')
  assert.equal(await edit({ effort: 'high', scenario: ' 代码检查 ' }), undefined)
  const after = store.snapshot().data
  assert.equal(after.revision, before.revision + 1)
  assert.deepEqual(after.models, [a, b])
  assert.equal(after.dispatchLimit, 2)
  assert.deepEqual(settingFor(after, a), { ...a, reasoningEffort: 'high', scenario: '代码检查' })
  store.dispose()
})

test('独立插件页无需会话即可增删改预设、指定默认项，浏览与改名不改变当前会话', async () => {
  const host = await setup()
  host.presets = [...base.presets, { id: 'ptc' }]
  host.cold = true
  const page = settingsFor(host, '')
  const first = await applyOk(page)
  assert.equal(first.preset, 'standard')
  assert.equal(first.library.profiles.length, 1)
  await applyOk(page, profile('rename', { name: ' 基准 ' }))
  const created = await applyOk(page, profile('create', { name: '开发' }))
  assert.notEqual(created.profileId, first.profileId)
  assert.equal(created.library.defaultId, first.profileId)
  await applyOk(page, { preset: 'ptc' })
  await applyOk(page, { models: [b, a] })
  await applyOk(page, { setting: { ...a, scenario: '读代码', reasoningEffort: 'high' } })
  await applyOk(page, profile('default'))
  page.browse(first.profileId)
  assert.equal(page.snapshot().data.preset, 'standard')
  assert.deepEqual(page.snapshot().data.models, [])
  assert.equal(host.rows.size, 0)
  assert.equal(host.resumes, undefined)
  host.cold = false
  const session = settingsFor(host)
  const live = await applyOk(session)
  assert.equal(live.profileId, created.profileId)
  assert.equal(live.preset, 'ptc')
  assert.deepEqual(live.models, [b, a])
  const original = structuredClone(host.rows.get('s'))
  page.browse(created.profileId)
  await applyOk(page, profile('rename', { name: '审查' }))
  await applyOk(page, { models: [], followParent: true })
  const last = await applyOk(page, profile('delete'))
  assert.equal(last.profileId, first.profileId)
  assert.equal(last.library.defaultId, first.profileId)
  assert.equal(last.library.profiles[0].name, '基准')
  assert.deepEqual(host.rows.get('s'), original)
  await page.load(profile('delete'))
  assert.equal(page.snapshot().error, 'last')
  const detached = await applyOk(session)
  assert.equal(profileOptions(detached, t, t).name, 'custom')
  assert.deepEqual(detached.models, [b, a])
  await applyOk(session, { setting: { ...a, scenario: '新的场景' } })
  assert.deepEqual(parseGlobalDefaults(host.defaults).models, [])
  const clone = await applyOk(session, profile('create', { name: '恢复' }))
  assert.equal(settingFor(clone, a).scenario, '新的场景')
  assert.notEqual(clone.profileId, created.profileId)
  page.dispose(); session.dispose()
})

test('切换整套预设隔离草稿、场景、档位和默认模型，保留账本并遵守运行模式锁定', async () => {
  const host = await setup()
  host.presets = [...base.presets, { id: 'ptc' }]
  const session = settingsFor(host)
  const first = await applyOk(session)
  await applyOk(session, { models: [a, b] })
  await applyOk(session, { setting: { ...a, scenario: '基础', reasoningEffort: 'high' } })
  session.setScenarioDraft(a, '尚未保存')
  const second = await applyOk(session, profile('create', { name: 'Review' }))
  assert.equal(session.scenarioDraft(a), undefined)
  assert.deepEqual(second.models, [a, b])
  const edit = action => targetFor(session, session.snapshot().data, ready, t, false).change(action)
  assert.equal(await edit({ kind: 'primary', route: b }), undefined)
  assert.equal(await edit({ kind: 'primary', route: c }), 'removed')
  await applyOk(session, { setting: { ...a, scenario: '审查', reasoningEffort: 'adaptive-x' } })
  await host.start()
  assert.equal(host.launches.at(-1).agentOptions.provider, b.provider)
  const ledger = structuredClone(host.rows.get('s').workers)
  const third = await applyOk(session, profile('create', { name: '命令' }))
  await applyOk(session, { preset: 'ptc' })
  const restore = await applyOk(session, profile('use', { id: first.profileId }))
  assert.equal(restore.preset, 'standard')
  assert.deepEqual(restore.models, [a, b])
  assert.equal(settingFor(restore, a).reasoningEffort, 'high')
  assert.equal(session.scenarioDraft(a), '尚未保存')
  assert.deepEqual(host.rows.get('s').workers, ledger)
  assert.equal(restore.library.defaultId, first.profileId)
  host.started = true
  await session.load(profile('use', { id: third.profileId }))
  assert.equal(session.snapshot().error, 'locked')
  const options = profileOptions(session.snapshot().data, t, t)
  assert.equal(options.items.find(p => p.id === third.profileId).disabled, true)
  const active = await applyOk(session, profile('use', { id: second.profileId }))
  assert.deepEqual(active.models, [b, a])
  assert.equal(settingFor(active, a).scenario, '审查')
  assert.equal(settingFor(active, a).reasoningEffort, 'adaptive-x')
  assert.equal(active.locked, true)
  assert.deepEqual(await host.models(), [b, { ...a, scenario: '审查' }])
  assert.deepEqual(host.rows.get('s').workers, ledger)
  session.dispose()
})

test('预设版本冲突、重名、失效模型、非法混合写入和存储失败均不留下部分选择', async () => {
  const host = await setup()
  const session = settingsFor(host)
  const page = settingsFor(host, '')
  const initial = await applyOk(session)
  await applyOk(page)
  const created = await applyOk(page, profile('create', { name: 'Code' }))
  await applyOk(page, { models: [b] })
  await session.load(profile('rename', { name: 'stale' }))
  assert.equal(session.snapshot().error, 'stale')
  const before = host.defaults
  for (const [change, expected] of [[profile('create', { name: ' CODE ' }), 'duplicate'],
    [profile('rename', { name: '  ' }), 'invalid'], [profile('rename', { name: 'x'.repeat(65) }), 'invalid'],
    [{ ...profile('delete'), models: [] }, 'invalid'], [profile('use', { id: 'not-here' }), 'stale']]) {
    await session.load(change)
    assert.equal(session.snapshot().error, expected)
  }
  host.catalog = [a]
  await session.load(profile('use', { id: created.profileId }))
  assert.equal(session.snapshot().error, 'models')
  host.rejectDefaults = true
  await session.load(profile('create', { name: '失败' }))
  assert.equal(session.snapshot().error, 'storage')
  assert.equal(session.snapshot().data.profileId, initial.profileId)
  assert.equal(host.rows.get('s').revision, initial.revision)
  assert.equal(host.defaults, before)
  session.dispose(); page.dispose()
})

test('独立修改预设后，旧会话显示自定义且不会覆盖刚保存的配置，重新选择才整套应用', async () => {
  const host = await setup()
  const session = settingsFor(host), page = settingsFor(host, '')
  const initial = await applyOk(session)
  await applyOk(page)
  await applyOk(page, { models: [a] })
  const prior = await applyOk(session)
  assert.equal(profileOptions(prior, t, t).name, 'custom')
  assert.equal(profileOptions(prior, t, t).current, undefined)
  await applyOk(session, { models: [b] })
  assert.deepEqual((await applyOk(page)).models, [a])
  const applied = await applyOk(session, profile('use', { id: initial.profileId }))
  assert.equal(profileOptions(applied, t, t).current, initial.profileId)
  assert.deepEqual(applied.models, [a])
  session.dispose(); page.dispose()
})

test('切换预设的异步校验期间如果运行模式锁定，既不应用模型也不改变预设', async () => {
  const host = await setup()
  host.presets = [...base.presets, { id: 'ptc' }]
  const session = settingsFor(host)
  const baseProfile = await applyOk(session)
  const next = await applyOk(session, profile('create', { name: 'PTC' }))
  await applyOk(session, { preset: 'ptc', models: [b] })
  await applyOk(session, profile('use', { id: baseProfile.profileId }))
  host.resolve = async cfg => { host.started = true; return cfg }
  await session.load(profile('use', { id: next.profileId }))
  assert.equal(session.snapshot().error, 'locked')
  assert.equal(session.snapshot().data.profileId, baseProfile.profileId)
  assert.deepEqual(session.snapshot().data.models, [])
  session.dispose()
})

test('插件页模型目录不依赖会话，断线重连后忽略前一代的迟到目录', async () => {
  const pending = []
  const catalog = modelCatalog(() => new Promise(resolve => pending.push(resolve)))
  const { store } = catalog.directory
  const off = store.subscribe(() => {})
  catalog.refresh(true)
  pending[1]({ ok: true, value: { groups } })
  await Promise.resolve()
  pending[0]({ ok: true, value: { groups: [] } })
  await Promise.resolve()
  assert.deepEqual(store.getSnapshot(), ready)
  off(); catalog.refresh(true)
  assert.equal(store.getSnapshot().status, 'idle')
  assert.equal(pending.length, 2)
})

test('未启用时可单独设置，同名模型互不影响，停用和恢复不丢使用场景', async () => {
  const host = await setup()
  const store = new SessionSettings('s', async (_, init) => host.request(init.body ? JSON.parse(init.body) : undefined))
  const catalog = { status: 'ready', groups: [groups[0], { ...groups[1], models: [{ ...groups[1].models[0], reasoning }] }] }
  const data = () => store.snapshot().data
  const change = edit => targetFor(store, data(), catalog, t, false).change(edit)
  await store.load()
  assert.equal(settingFor(data(), a)?.scenario ?? '', '')
  assert.equal(await change({ kind: 'scenario', route: a, scenario: '  阅读代码\n定位问题  ' }), undefined)
  assert.equal(await change({ kind: 'effort', route: a, effort: 'high' }), undefined)
  assert.deepEqual(data().models, [])
  assert.deepEqual(await host.models(), [])
  await assert.rejects(host.start(a), /model-unavailable/)
  assert.equal(await change({ kind: 'toggle', route: a }), undefined)
  assert.equal(modelSummary(data(), catalog, t), 'A · 高')
  assert.equal(await change({ kind: 'toggle', route: b }), undefined)
  assert.equal(await change({ kind: 'effort', route: b, effort: 'adaptive-x' }), undefined)
  assert.equal(await change({ kind: 'scenario', route: b, scenario: '文档' }), undefined)
  assert.deepEqual(await host.models(), [{ ...a, scenario: '阅读代码\n定位问题' }, { ...b, scenario: '文档' }])
  assert.equal(effortOptions(data(), catalog, t, a).find(r => r.selected).id, 'high')
  assert.equal(effortOptions(data(), catalog, t, b).find(r => r.selected).id, 'adaptive-x')
  await host.start()
  assert.deepEqual(host.launches.at(-1).agentOptions, { ...a, reasoningEffort: 'high' })
  await host.start(b)
  assert.deepEqual(host.launches.at(-1).agentOptions, { ...b, reasoningEffort: 'adaptive-x' })
  assert.deepEqual(host.rows.get('s').workers.at(-1).route, b)
  assert.equal(await change({ kind: 'toggle', route: a }), undefined)
  assert.deepEqual(await host.models(), [{ ...b, scenario: '文档' }])
  const inherited = initialChoice(host.defaults, base.presets, [a, b])
  assert.deepEqual(inherited.models, [b])
  assert.deepEqual(settingFor(inherited, a), { ...a, scenario: '阅读代码\n定位问题', reasoningEffort: 'high' })
  assert.equal(await change({ kind: 'toggle', route: a }), undefined)
  assert.deepEqual(data().models, [b, a])
  assert.equal(await change({ kind: 'scenario', route: a, scenario: '  ' }), undefined)
  assert.deepEqual(settingFor(data(), a), { ...a, reasoningEffort: 'high' })
  assert.equal(await change({ kind: 'effort', route: a, effort: undefined }), undefined)
  assert.equal(settingFor(data(), a), undefined)
  assert.deepEqual(await host.models(), [{ ...b, scenario: '文档' }, a])
  assert.equal(await change({ kind: 'parent' }), undefined)
  assert.deepEqual(await host.models(), [])
  assert.equal(await change({ kind: 'scenario', route: b, scenario: '编辑文档' }), undefined)
  assert.equal(data().followParent, true)
  await host.start()
  assert(!('agentOptions' in host.launches.at(-1)))
  store.dispose()
})

test('使用场景草稿只在同一会话、同一提供方的同一模型之间共享', () => {
  const store = new SessionSettings('one', assert.fail)
  const other = new SessionSettings('two', assert.fail)
  store.setScenarioDraft(a, '尚未保存')
  store.setScenarioDraft(b, '')
  assert.equal(store.scenarioDraft({ model: a.model, provider: a.provider }), '尚未保存')
  assert.equal(store.scenarioDraft(b), '')
  assert.equal(other.scenarioDraft(a), undefined)
  store.setScenarioDraft(a, undefined)
  assert.equal(store.scenarioDraft(a), undefined)
  store.dispose(); other.dispose()
  assert.equal(store.scenarioDraft(b), undefined)
})

test('停用期间档位消失仍可编辑场景，再次启用不携带失效档位', async () => {
  const defaults = JSON.stringify({ preset: 'standard', models: [a], modelSettings: [{ ...a, scenario: '默认' }] })
  const host = await setup({ defaults, saved: { models: [], modelSettings: [{ ...b, reasoningEffort: 'expired' }] } })
  host.resolve = async cfg => { assert.equal(cfg.reasoningEffort, undefined); return cfg }
  const store = new SessionSettings('s', async (_, init) => host.request(init.body ? JSON.parse(init.body) : undefined))
  const edit = action => targetFor(store, store.snapshot().data, ready, t, false).change(action)
  await store.load()
  assert.equal(await edit({ kind: 'scenario', route: b, scenario: '说明' }), undefined)
  const next = parseGlobalDefaults(host.defaults)
  assert.deepEqual(next.models, [a])
  assert.equal(settingFor(next, a).scenario, '默认')
  assert.equal(settingFor(next, b).scenario, '说明')
  assert.equal(await edit({ kind: 'toggle', route: b }), undefined)
  assert.deepEqual(settingFor(store.snapshot().data, b), { ...b, scenario: '说明' })
  await host.start()
  assert.deepEqual(host.launches.at(-1).agentOptions, { ...b, reasoningEffort: undefined })
  store.dispose()
})

test('场景和强度校验针对目标模型，能力变化仅清理受影响的档位', async () => {
  const host = await setup()
  await host.ok({ models: [a, b], setting: { ...a, scenario: '排查', reasoningEffort: 'high' } })
  const saved = await host.ok({ setting: { ...b, scenario: '写作', reasoningEffort: 'adaptive-x' } })
  for (const setting of [a, { ...b, scenario: 5 }, { ...b, scenario: 'x'.repeat(maxScenarioLength + 1) }, { ...b, enabled: true }]) {
    assert.equal((await host.request({ setting })).status, 400)
  }
  assert.equal((await host.request({ setting: { provider: 'other', model: 'shared', scenario: 'x' } })).status, 422)
  host.resolve = async cfg => {
    if (cfg.provider === a.provider && cfg.reasoningEffort === 'adaptive-x') {
      throw Object.assign(new Error('unsupported'), { code: 'UNSUPPORTED_REASONING_EFFORT' })
    }
    return cfg
  }
  assert.equal((await host.request({ setting: { ...a, reasoningEffort: 'adaptive-x' } })).status, 422)
  assert.deepEqual(await host.ok(), saved)
  host.rejectDefaults = true
  assert.equal((await host.request({ setting: { ...a, scenario: '改写' } })).status, 503)
  assert.deepEqual(await host.ok(), saved)
  host.resolve = async cfg => {
    if (cfg.provider === a.provider && cfg.reasoningEffort) throw Object.assign(new Error('removed'), { code: 'UNSUPPORTED_REASONING_EFFORT' })
    return cfg
  }
  const current = await host.ok()
  assert.equal(current.revision, saved.revision + 1)
  assert.deepEqual(settingFor(current, a), { ...a, scenario: '排查' })
  assert.deepEqual(settingFor(current, b), settingFor(saved, b))
  await host.start(a)
  assert.deepEqual(host.launches.at(-1).agentOptions, { ...a, reasoningEffort: undefined })
})

test('场景的提供方和内容均须经独立读回确认，拒绝畸形与重复的设置', async () => {
  const setting = { ...a, scenario: '代码' }
  for (const [modelSettings, expected] of [
    [[setting], undefined], [[], 'unconfirmed'], [[{ ...b, scenario: '代码' }], 'unconfirmed'],
    [[{ ...a, scenario: '文档' }], 'unconfirmed'], [[setting, setting], 'response'], [[{ ...a, scenario: 0 }], 'response'],
  ]) {
    let submitted = false
    const store = new SessionSettings('s', async (_, init) => {
      if (init.method === 'POST') { submitted = true; return Response.json({ ...base, revision: 1, modelSettings: [setting] }) }
      return Response.json(submitted ? { ...base, revision: 1, modelSettings } : base)
    })
    await store.load(); await store.load({ setting })
    assert.equal(store.snapshot().error, expected)
    store.dispose()
  }
})

test('同源和桌面 transport 使用文档相对路径与最新载体，发送 JSON 后无缓存回读', async () => {
  const trace = []
  let latest = base
  const page = { fetch: async (url, init) => {
    trace.push(['page', url, init.method])
    return Response.json(latest)
  } }
  const store = new SessionSettings('case/1', settingsTransport(page))
  await store.load()
  page.__DSH_TRANSPORT__ = { fetch: async (url, init) => {
    trace.push(['carrier', url, init.method])
    assert.equal(init.cache, 'no-store')
    if (init.method === 'POST') {
      assert.equal(new Headers(init.headers).get('Content-Type'), 'application/json')
      assert.deepEqual(JSON.parse(init.body), { sessionId: 'case/1', revision: 0, models: [a] })
      latest = { ...base, revision: 1, models: [a] }
    }
    return Response.json(latest)
  } }
  await store.load({ models: [a] })
  assert.deepEqual(trace, [
    ['page', 'api/nexus/dispatch?sessionId=case%2F1', 'GET'],
    ['carrier', 'api/nexus/dispatch', 'POST'],
    ['carrier', 'api/nexus/dispatch?sessionId=case%2F1', 'GET'],
  ])
  assert.deepEqual(store.snapshot(), { data: latest, busy: false })
})

test('失败分类、回读最新选择和继续操作，异常不重发 POST、错误不锁定列表', async () => {
  for (const [error, response] of [
    ['stale', () => Response.json({ error: 'stale' }, { status: 409 })],
    ['session', () => Response.json({ error: 'session' }, { status: 409 })],
    ['removed', () => Response.json({ error: 'models' }, { status: 422 })],
    ['unsupported', () => Response.json({ error: 'effort' }, { status: 422 })],
    ['unavailable', () => Response.json({ error: 'unavailable' }, { status: 503 })],
    ['storage', () => Response.json({ error: 'storage' }, { status: 503 })],
    ['access', () => new Response('not authenticated', { status: 401 })],
    ['network', () => { throw new Error('disconnected') }],
    ['response', () => new Response('<html>not JSON</html>')],
    ['response', () => Response.json({ revision: 1 })],
    ['unconfirmed', () => Response.json(base)],
    ['unconfirmed', () => Response.json({ ...base, revision: 1, models: [a] })],
  ]) {
    let writes = 0, reads = 0, data = base
    const store = new SessionSettings('s', async (_, init) => {
      if (init.method === 'GET') { reads++; return Response.json(data) }
      if (++writes === 1) {
        if (error === 'stale') data = { ...base, revision: 2, followParent: true }
        return response()
      }
      assert.equal(JSON.parse(init.body).revision, data.revision)
      data = { ...base, revision: data.revision + 1, models: [b] }
      return Response.json(data)
    })
    await store.load()
    const target = () => targetFor(store, store.snapshot().data, ready, t, false)
    assert.equal(await target().change({ kind: 'toggle', route: a }), error)
    assert.equal(writes, 1); assert.equal(reads, 2)
    assert.deepEqual(target().models, [])
    assert.equal(target().locked, false)
    assert.deepEqual(target().resets.map(r => r.id), ['parent'])
    assert.equal(await target().change({ kind: 'toggle', route: b }), undefined)
    assert.deepEqual(target().models, [b])
    assert.equal(writes, 2); assert.equal(reads, 3)
    store.dispose()
  }
})

test('提交必须核实版本、顺序、供应商、强度、继承和预设；丢失响应后只信已提交的独立读数', async () => {
  for (const [change, snapshot, expected] of [
    [{ models: [a] }, { ...base, revision: 1, models: [b] }, 'unconfirmed'],
    [{ models: [a, b] }, { ...base, revision: 1, models: [b, a] }, 'unconfirmed'],
    [{ models: [a], reasoningEffort: 'high' }, { ...base, revision: 1, models: [a] }, 'unconfirmed'],
    [{ models: [], followParent: true }, { ...base, revision: 1 }, 'unconfirmed'],
    [{ preset: 'review' }, { ...base, revision: 1 }, 'unconfirmed'],
    [{ models: [a] }, { ...base, models: [a] }, 'unconfirmed'],
    [{ models: [a] }, { ...base, models: [a], revision: 1 }, undefined],
  ]) {
    let submitted = false
    const store = new SessionSettings('s', async (_, init) => {
      if (init.method === 'POST') { submitted = true; throw new Error('connection lost') }
      return Response.json(submitted ? snapshot : base)
    })
    await store.load()
    await store.load(change)
    assert.equal(store.snapshot().error, expected ? 'retry' : undefined)
    if (snapshot.revision === 0) assert.deepEqual(store.snapshot().data, base)
    submitted = false
    const ack = new SessionSettings('s', async (_, init) => {
      if (init.method === 'POST') submitted = true
      return Response.json(submitted ? snapshot : base)
    })
    await ack.load(); await ack.load(change)
    assert.equal(ack.snapshot().error, expected)
  }
})

test('冷会话按原 ID 恢复，默认偏好持久化失败时还原会话，下次可继续选模并派遣', async () => {
  const host = await setup({ saved: { models: [a], reasoningEffort: 'high' } })
  host.cold = true
  const initial = await host.ok()
  assert.equal(host.resumes, 1)
  host.rejectDefaults = true
  const denied = await host.request({ models: [b] })
  assert.equal(denied.status, 503)
  assert.deepEqual(await denied.json(), { error: 'storage' })
  assert.deepEqual(await host.ok(), initial)
  assert.equal(host.defaults, '')
  host.rejectDefaults = false
  await host.ok({ models: [b] })
  await host.start()
  assert.deepEqual(host.launches.at(-1).agentOptions, { ...b, reasoningEffort: undefined })
  assert.deepEqual(parseGlobalDefaults(host.defaults).models, [b])
})

test('未启用子代理选模时仅派遣用户指定的路由，代理不得使用同目录未选项', async () => {
  for (const mounted of [true, false]) {
    const host = await setup({ mounted })
    assert.deepEqual((await host.ok({ models: [a, b] })).models, [a, b])
    assert.deepEqual(await host.models(), [a, b])
    await host.start()
    assert.deepEqual(host.launches.at(-1).agentOptions, { ...a, reasoningEffort: undefined })
    await host.start(b)
    assert.deepEqual(host.launches.at(-1).agentOptions, { ...b, reasoningEffort: undefined })
    await assert.rejects(host.start(c), /model-unavailable/)
    assert.equal((await host.request({ models: [{ provider: 'one', model: 'ghost' }] })).status, 422)
    host.catalog = [b, c]
    assert.deepEqual(await host.models(), [b])
    await assert.rejects(host.start(), /model-unavailable/)
    await host.ok({ models: [b] })
    assert.deepEqual(parseGlobalDefaults(host.defaults).models, [b])
    await assert.rejects(host.start(a), /model-unavailable/)
    assert.equal(host.launches.length, 2)
  }
})

test('用户在异步预检期间修改会话范围，旧派遣不得启动', async () => {
  const host = await setup({ saved: { models: [a, b] } })
  const entered = Promise.withResolvers()
  const gate = Promise.withResolvers()
  host.resolve = async () => { entered.resolve(); await gate.promise }
  const pending = host.start({ ...a, reasoningEffort: 'high' })
  await entered.promise
  await host.ok({ models: [b] })
  gate.resolve()
  await assert.rejects(pending, /selection changed/)
  assert.equal(host.launches.length, 0)
})

test('DSH 默认路由与模型授权独立；明确跟随主代理不覆盖派遣选项，延迟服务不读取旧授权', async () => {
  const host = await setup({ mounted: false })
  assert(!('allowed' in await host.ok()))
  host.mounted = true
  host.defaultModel = b
  assert.deepEqual((await host.ok()).defaultModel, b)
  await host.start()
  assert.deepEqual(host.launches.at(-1).agentOptions, { ...b, reasoningEffort: undefined })
  assert.deepEqual(host.rows.get('s').workers[0].route, b)
  await assert.rejects(host.start(b), /model-unavailable/)
  assert.equal((await host.request({ reasoningEffort: 'high' })).status, 422)
  assert.equal((await host.ok({ models: [], followParent: true })).followParent, true)
  await host.start()
  assert(!('agentOptions' in host.launches.at(-1)))
  assert.equal(host.rows.get('s').workers[1].route, undefined)
  assert.equal(parseGlobalDefaults(host.defaults).followParent, true)
})

test('所选模型沿用自己的强度，单次显式档位可覆盖，切换供应商、多选和取消均不串用', async () => {
  const host = await setup()
  await host.ok({ models: [a], reasoningEffort: 'high' })
  await host.start()
  assert.deepEqual(host.launches.at(-1).agentOptions, { ...a, reasoningEffort: 'high' })
  await host.start(a)
  assert.deepEqual(host.launches.at(-1).agentOptions, { ...a, reasoningEffort: 'high' })
  await host.start({ ...a, reasoningEffort: 'adaptive-x' })
  assert.equal(host.launches.at(-1).agentOptions.reasoningEffort, 'adaptive-x')
  assert.equal((await host.ok({ models: [b] })).reasoningEffort, undefined)
  await host.ok({ reasoningEffort: 'adaptive-x' })
  assert.deepEqual(parseGlobalDefaults(host.defaults).models, [b])
  assert.equal((await host.ok({ reasoningEffort: '' })).reasoningEffort, undefined)
  await host.ok({ reasoningEffort: 'high' })
  assert.equal((await host.ok({ models: [a, b] })).reasoningEffort, undefined)
  assert.equal((await host.request({ reasoningEffort: 'high' })).status, 422)
  assert.equal((await host.ok({ models: [] })).reasoningEffort, undefined)
  const legacy = JSON.stringify({ preset: 'standard', models: [a, b], reasoningEffort: 'high' })
  assert.equal(initialChoice(legacy, base.presets, [b]).reasoningEffort, undefined)
  const recovered = await setup({ defaults: legacy, saved: { models: [a, b], reasoningEffort: 'high' } })
  assert.equal(recovered.rows.get('s').reasoningEffort, undefined)
  assert.equal(JSON.parse(recovered.defaults).reasoningEffort, undefined)
})

test('预检期间目录下架：最终读取不含强度、写入拒绝、派遣不启动', async () => {
  for (const action of ['read', 'save', 'dispatch']) {
    const saved = action === 'save' ? { models: [] } : { models: [a], reasoningEffort: 'high' }
    const host = await setup({ saved })
    const entered = Promise.withResolvers()
    const gate = Promise.withResolvers()
    host.resolve = async () => { entered.resolve(); await gate.promise }
    const result = action === 'read' ? host.ok() : action === 'save' ? host.request({ models: [a], reasoningEffort: 'high' }) : host.start()
    await entered.promise
    host.catalog = []
    gate.resolve()
    if (action === 'read') {
      const snapshot = await result
      assert.deepEqual(snapshot.models, [a])
      assert.equal(snapshot.reasoningEffort, undefined)
      assert.equal(host.rows.get('s').reasoningEffort, undefined)
    } else if (action === 'save') {
      assert.equal((await result).status, 422)
      assert.deepEqual(host.rows.get('s').models, [])
    } else {
      await assert.rejects(result, /model-unavailable/)
    }
    assert.equal(host.launches.length, 0)
  }
})

test('恢复会话时短暂错误保留选择，明确移除档位后快照、账本和派遣一致', async () => {
  const host = await setup({ saved: { models: [a], reasoningEffort: 'high' } })
  host.resolve = async () => { throw new Error('offline') }
  assert.equal((await host.ok()).reasoningEffort, 'high')
  await assert.rejects(host.start(), /offline/)
  assert.equal(host.launches.length, 0)
  host.resolve = async () => { throw Object.assign(new Error('removed'), { code: 'UNSUPPORTED_REASONING_EFFORT' }) }
  await host.preStep()
  assert.equal(host.rows.get('s').reasoningEffort, undefined)
  assert.equal((await host.ok()).reasoningEffort, undefined)
  await host.start()
  assert.deepEqual(host.launches[0].agentOptions, { ...a, reasoningEffort: undefined })
  assert.equal(host.rows.get('s').workers[0].reasoningEffort, undefined)
})
