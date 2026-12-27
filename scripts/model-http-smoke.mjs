// Exercise Nexus through the Desktop distribution's real loopback WebServer and Connection.
// No user profile, persistent listener, real account, credentials or upstream adapter.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { SessionSettings, settingsTransport } from '../src/client/store.ts'
import { modelGroups, targetFor, effortOptions } from '../src/client/models.ts'
import { settingFor } from '../src/shared.ts'
import { createTask } from './session-smoke.mjs'

const id = 'session-' + randomUUID()
const account = { provider: 'deepseek-account', model: 'deepseek-v4-pro' }
const official = { provider: 'deepseek-official', model: account.model }
const levels = { defaultEffort: 'high', efforts: [{ id: 'high', name: 'High' }, { id: 'max', name: 'Max' }] }
const calls = []

async function open({ ctx, adapter, load, catalogOf, assertNoModelGrants }) {
  const { WebServer } = await load('dsh-host-webserver')
  const nonce = randomUUID()
  ctx.connection.authentication?.register({
    authenticate: request => request.headers['x-nexus-fixture'] === nonce ? ctx.connection.browserPeer : undefined,
  })
  await ctx.plugin(WebServer, { host: '127.0.0.1', port: 0, compression: 'gzip', compressionLevel: 1, compressionThresholdBytes: 1 })
  const origin = ctx.webServer.getOrigin()
  const auth = { 'x-nexus-fixture': nonce }
  if (!ctx.connection.authentication) {
    ctx.effect(() => ctx.webServer.register({ kind: 'exact', path: '/', handler(req, res) {
      if (ctx.connection.authorizeIndex(req, res)) res.end()
    } }))
    const response = await fetch(ctx.connection.authenticatedUrl(origin), { redirect: 'manual' })
    assert.equal(response.status, 303)
    const cookie = response.headers.getSetCookie()[0]
    assert(cookie, 'native browser launch must set a cookie')
    auth.cookie = cookie.split(';')[0]
    delete auth['x-nexus-fixture']
  }
  const send = settingsTransport({ fetch: async (path, init) => {
    assert.match(path, /^api\/nexus\/dispatch(?:\?|$)/)
    assert.equal(init.cache, 'no-store')
    const url = new URL(path, origin)
    assert.equal(url.origin, origin)
    const response = await fetch(url, { ...init, headers: { ...init.headers, origin, ...auth } })
    calls.push([init.method, response.status])
    return response
  } })
  const listed = adapter.listModels.bind(adapter)
  const resolve = adapter.resolveModel.bind(adapter)
  let hide = false, offline = false
  adapter.listModels = async provider => provider === 'offline' ? listed(provider)
    : hide && provider === account.provider ? [] : [{ provider, id: account.model, name: 'DeepSeek V4 Pro' }]
  adapter.resolveModel = async (provider, model) => {
    if (provider === 'offline') return resolve(provider, model)
    if (offline) throw new Error('offline fixture')
    return { provider, id: model, name: 'DeepSeek V4 Pro', reasoning: levels }
  }
  ctx.llm.registerAdapter([official.provider, account.provider], adapter)
  adapter.respond = async request => ({ type: 'text', text: request.model + ' OK' })
  const catalog = { ...await catalogOf(ctx), status: 'ready' }
  assert.deepEqual(catalog.failures, [])
  assertNoModelGrants(ctx)
  const options = modelGroups(catalog, 'v4', String, 'DeepSeek 账号').flatMap(g => g.models)
  assert.deepEqual(options.map(r => r.route), [account, official])
  const entry = store => targetFor(store, store.snapshot().data, catalog, String, false)
  return { send, catalog, entry, hideAccount(value) { hide = value }, setOffline(value) { offline = value } }
}

export async function verifyModelHttp({ withHost, createSession, load, route, version, catalogOf, assertNoModelGrants }) {
  await withHost(async (ctx, adapter) => {
    const { send, entry, catalog, hideAccount, setOffline } = await open({ ctx, adapter, load, catalogOf, assertNoModelGrants })
    const handle = await createSession(ctx, id, 'standard')
    const { agent } = handle
    const store = new SessionSettings(id, send)
    const peer = new SessionSettings(id, send)
    try {
      await ctx.agentPresets.select(agent, 'nexus')
      const parent = agent.model.current()
      const closeHeader = store.mount(false)
      const closePane = store.mount(false)
      await store.load()
      assert.deepEqual(store.snapshot().data?.models, [], JSON.stringify(calls))
      const header = () => entry(store)
      const pane = () => entry(store)
      const toggle = route => ({ kind: 'toggle', route })
      await store.load({ dispatchLimit: 1 })
      assert.equal(store.snapshot().error, undefined)
      assert.equal(store.snapshot().data.dispatchCount, 0)
      assert.equal(store.snapshot().data.dispatchLimit, 1)
      assert.equal(settingFor(store.snapshot().data, account)?.scenario, undefined)
      assert.equal(await header().change({ kind: 'scenario', route: account, scenario: '代码审查' }), undefined)
      assert.deepEqual(pane().models, [])
      assert.equal(await header().change(toggle(account)), undefined, JSON.stringify(calls))
      assert.deepEqual(pane().models, [account])
      assert.equal(await pane().change(toggle(official)), undefined)
      assert.deepEqual(header().models, [account, official])
      assert.deepEqual(effortOptions(store.snapshot().data, catalog, String), [])
      assert.equal(await pane().change({ kind: 'effort', route: account, effort: 'high' }), undefined)
      assert.equal(await header().change({ kind: 'effort', route: official, effort: 'max' }), undefined)
      assert.equal(await pane().change({ kind: 'scenario', route: official, scenario: '界面设计' }), undefined)
      assert.deepEqual(await ctx.nexusDispatch.models(agent), [{ ...account, scenario: '代码审查' }, { ...official, scenario: '界面设计' }])
      assert.equal(await header().change(toggle(account)), undefined)
      closeHeader(); closePane()
      const closeReopened = store.mount(false)
      await store.load()
      assert.deepEqual(header().models, [official])
      assert.equal(store.snapshot().data.reasoningEffort, 'max')
      assert.deepEqual(agent.model.current(), parent)
      await peer.load()
      await peer.load({ models: [], followParent: true })
      assert.equal(peer.snapshot().error, undefined)
      assert.equal(await header().change(toggle(account)), 'stale', JSON.stringify(calls))
      assert.deepEqual(pane().models, [])
      hideAccount(true)
      assert.equal(await pane().change(toggle(account)), 'removed')
      assert.deepEqual(header().models, [])
      hideAccount(false)
      setOffline(true)
      assert.equal(await header().change(toggle(account)), 'unavailable')
      assert.deepEqual(pane().models, [])
      setOffline(false)
      assert.equal(await pane().change(toggle(official)), undefined)
      assert.equal(settingFor(store.snapshot().data, official).reasoningEffort, 'max')
      assert.equal(await pane().change(toggle(account)), undefined)
      assert.deepEqual(agent.model.current(), parent)
      // Configure the library with no conversation bound. It must not rewrite an open Session.
      const page = new SessionSettings('', send)
      const apply = async (target, change) => {
        await target.load(change)
        assert.equal(target.snapshot().error, undefined, JSON.stringify({ change, calls }))
        return target.snapshot().data
      }
      try {
        const base = await apply(page)
        const copy = await apply(page, { profile: { kind: 'create', name: '分析' } })
        assert.notEqual(copy.profileId, base.profileId)
        await apply(page, { profile: { kind: 'rename', name: '审查' } })
        assert.equal(await entry(page).change({ kind: 'configure', route: account, primary: true, effort: 'high', scenario: '审查变更' }), undefined)
        assert.equal((await apply(page, { dispatchLimit: 3 })).dispatchCount, undefined)
        await apply(page, { profile: { kind: 'default' } })
        const original = await apply(store)
        assert.equal(original.dispatchLimit, 1)
        assert.deepEqual(original.models, [official, account])
        assert.equal(settingFor(original, account).scenario, '代码审查')
        const nextId = 'session-' + randomUUID()
        const fresh = await createSession(ctx, nextId, 'nexus')
        const next = new SessionSettings(nextId, send)
        try {
          const inherited = await apply(next)
          assert.equal(inherited.dispatchLimit, 3)
          assert.equal(inherited.dispatchCount, 0)
          assert.equal(inherited.profileId, copy.profileId)
          assert.deepEqual(inherited.models, [account, official])
          assert.equal(settingFor(inherited, account).scenario, '审查变更')
        } finally { next.dispose(); await fresh.dispose() }
        await apply(store, { profile: { kind: 'use', id: copy.profileId } })
        assert.deepEqual(await ctx.nexusDispatch.models(agent), [{ ...account, scenario: '审查变更' }, { ...official, scenario: '界面设计' }])
        await apply(store, { profile: { kind: 'use', id: base.profileId } })
        assert.deepEqual(agent.model.current(), parent)
      } finally { page.dispose() }
      closeReopened()
    } finally { store.dispose(); peer.dispose(); await handle.dispose() }
  })
  await withHost(async (ctx, adapter) => {
    const { send, entry } = await open({ ctx, adapter, load, catalogOf, assertNoModelGrants })
    const restored = await ctx.agents.resume({
      resumeSessionId: id, agentOptions: { provider: route.provider, model: 'coordinator' },
      setup: async scope => { await ctx.agentPresets.mount(scope, 'nexus') },
    })
    const store = new SessionSettings(id, send)
    try {
      await store.load()
      assert.deepEqual(entry(store).models, [official, account])
      assert.equal(store.snapshot().data.dispatchLimit, 1)
      const page = new SessionSettings('', send)
      try {
        await page.load()
        const book = page.snapshot().data.library
        assert.equal(book.profiles.find(p => p.id === book.defaultId).name, '审查')
        assert.deepEqual(entry(page).models, [account, official])
        await page.load({ profile: { kind: 'delete' } })
        assert.equal(page.snapshot().error, undefined)
        assert.equal(page.snapshot().data.library.profiles.length, 1)
      } finally { page.dispose() }
      assert.deepEqual(settingFor(store.snapshot().data, official), { ...official, reasoningEffort: 'max', scenario: '界面设计' })
      assert.deepEqual(settingFor(store.snapshot().data, account), { ...account, reasoningEffort: 'high', scenario: '代码审查' })
      let worker
      const settled = Promise.withResolvers()
      ctx.on('subagent/start', info => { if (info.parentSessionId === id) worker = ctx.agents.get(info.id).model.current() })
      ctx.on('subagent/end', info => { if (info.parentSessionId === id) settled.resolve(info.stopReason) })
      const taskId = await createTask(ctx, restored.agent, 'Check model')
      const receipt = await ctx.nexusDispatch.start(restored.agent, { description: 'Check model', prompt: 'Offline', name: 'reader', taskId }, new AbortController().signal)
      assert.deepEqual(receipt, { kind: 'activation', name: 'reader', remaining: 0 })
      assert.equal(await settled.promise, 'completed')
      await restored.agent.whenIdle()
      assert.deepEqual(worker, { ...official, reasoningEffort: 'max' })
      await store.refresh()
      assert.equal(store.snapshot().data.dispatchCount, 1)
      await assert.rejects(ctx.nexusDispatch.start(restored.agent, { description: 'Over limit', prompt: 'Offline' }, new AbortController().signal), /dispatch limit/i)
      assert.equal(restored.agent.model.current().model, 'coordinator')
    } finally { store.dispose(); await restored.dispose() }
  })
  assert(calls.some(([method, status]) => method === 'POST' && status === 409))
  assert(calls.some(([method, status]) => method === 'POST' && status === 422))
  assert(calls.some(([method, status]) => method === 'POST' && status === 503))
  for (const [i, [method]] of calls.entries()) if (method === 'POST') assert.deepEqual(calls[i + 1], ['GET', 200])
  console.log(`DSH ${version}: ${calls.length} real HTTP requests; profile CRUD, default selection, session independence, per-model settings, conflicts, restart, cold worker and unchanged parent OK`)
}
