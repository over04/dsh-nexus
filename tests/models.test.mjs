import assert from 'node:assert/strict'
import { test } from 'node:test'
import { apply } from '../lib/index.js'
import { effortOptions, modelGroups, modelSummary, targetFor } from '../src/client/models.ts'
import { SessionSettings, settingsTransport } from '../src/client/store.ts'
import { initialChoice, maxScenarioLength, parseGlobalDefaults, settingFor } from '../src/shared.ts'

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
  const events = new Map()
  const launches = []
  const host = { catalog: [a, b, c], mounted, resolve: async cfg => cfg, launches, rows, defaults }
  const agent = {
    id: 's', session: { header: {} },
    step: input => input,
    runtimeContext: { project: () => undefined },
    ctx: { tools: { restrict: () => () => {} }, systemPrompt: { context: () => assert.fail('模型变更不应注册上下文') } },
  }
  const service = { allowedRoutes: () => assert.fail('手选不得读取子代理授权'), defaultRoute: () => host.defaultModel }
  await apply({
    effect: fn => fn(), on: (event, fn) => events.set(event, fn),
    provide: (_, api) => { host.api = api },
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
    agents: { get: id => !host.cold && id === agent.id ? agent : undefined, turnBoundaryOf: () => ({ lastTurn: 0 }) },
    agentPresets: { list: async () => base.presets, composedPreset: () => 'nexus' },
    connection: { fetch: { register: spec => { host.fetch = spec.fetch } } },
    tools: { get: () => ({}) },
    sessionProjections: { register: async definition => {
      assert.equal(definition.key, 'nexusContextWindows')
      return { stateOf: () => definition.init({}, 0) }
    } },
    subagents: {
      rootOf: value => value, resolveMaxDepth: () => 2,
      startActivation: async args => { launches.push(args); return { childId: args.childId, name: 'worker-' + launches.length } },
    },
    storageDomain: { open: async () => ({
      global: { get: () => host.defaults, set: async value => {
        if (host.rejectDefaults) throw new Error('storage failed')
        host.defaults = value
      } },
      table: () => ({ get: id => rows.get(id), entries: () => rows.entries(), put: async (id, v) => rows.set(id, v) }),
      close: async () => {},
    }) },
  })
  host.models = () => host.api.models(agent)
  host.preStep = () => events.get('agent/pre-step')({ agent }, () => {})
  host.start = job => host.api.start(agent, { description: 'task', prompt: 'task', ...job }, new AbortController().signal)
  host.request = change => host.fetch(new Request('http://local/?sessionId=s', change ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId: 's', revision: rows.get('s')?.revision ?? 0, ...change }),
  } : {}))
  host.ok = async change => { const r = await host.request(change); assert.equal(r.status, 200); return r.json() }
  return host
}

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
