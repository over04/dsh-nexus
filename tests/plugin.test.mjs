import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { name } from '../src/index.ts'
import { apply } from './host-fixture.mjs'
import { registerDispatch as register } from '../src/dispatch.ts'
import { SessionSettings } from '../src/client/store.ts'
import { parse } from 'yaml'
import { allowedCoordinatorTools, coreCoordinatorTools, coordinatorOnlyTools } from '../src/policy.ts'
import {
  availablePresets, initialChoice, parseGlobalDefaults,
  resolveRoute, serializeGlobalDefaults, validWorkerName,
} from '../src/shared.ts'

const a = { provider: 'one', model: 'shared' }
const b = { provider: 'two', model: 'shared' }
const catalog = [{ id: 'nexus' }, { id: 'broken', broken: {} }, { id: 'review' }, { id: 'standard' }]
const presets = availablePresets(catalog)

test('Nexus 的代码只从可热更新的宿主条目加载，驻留预设仅含内置插件', () => {
  const [{ insert }] = parse(readFileSync(new URL('../cordis.patch.yml', import.meta.url), 'utf8'),
    { customTags: [{ tag: 'tag:yaml.org,2002:js', resolve: value => value }] })
  const provider = row => /tool-(?:executor|registry)-native$|^dsh-nexus\/tools$/.test(row.name)
  assert.equal(insert.some(provider), false)
  const { plugins } = insert.find(row => row.id === 'preset-nexus').config
  assert.deepEqual(insert.filter(row => row.name === name), [{ id: name, name }])
  assert(!plugins.some(provider))
  const check = rows => {
    for (const row of rows) {
      assert(row.name.startsWith('@deepseek-ai/') || row.name.startsWith('cordis:'), row.name)
      if (row.group) check(row.config)
    }
  }
  check(plugins)
  const { prefix } = plugins.find(row => row.id === 'persona').config
  assert.match(prefix, /nexus_tasks.*task_id/i)
  assert.match(prefix, /reuse|reusing/i)
  assert.match(prefix, /idle agents.*nexus_tasks assign.*send_message.*task ID/i)
  assert.match(prefix, /do not spawn without slots/i)
  assert.match(prefix, /completion notice.*assignment once.*end your turn.*do not poll/i)
  assert.match(prefix, /before every reply to the user.*at any stage.*each card's description.*available catalog.*when to use it/i)
  assert.match(prefix, /choose the best fit.*plain text only if no card is suitable/i)
  assert.match(prefix, /nexus_card with ask.*interactive card.*user decision.*deliver.*display card/i)
  assert.match(prefix, /deliver only when the reply can end the turn.*not for interim updates.*waiting for workers.*before reviewing outstanding completion notices/i)
  assert.match(prefix, /publish action updates the task board.*does not deliver a card in the conversation/i)
  assert.match(prefix, /group related decisions.*reuse confirmed answers/i)
})

test('主代理固定开放模板管理与技能加载，只有选模工具按模型数量提供', () => {
  const base = ['subagent', 'send_message', 'interrupt_agent', 'list_agents', 'nexus_tasks', 'nexus_card', 'nexus_template', 'skill']
  assert.deepEqual([...coreCoordinatorTools], base)
  assert.deepEqual(allowedCoordinatorTools(false), base)
  assert.deepEqual(allowedCoordinatorTools(true), [...base, 'list_subagent_models'])
  assert.deepEqual(coordinatorOnlyTools, [
    'ask_user_question', 'present', 'subagent', 'subagent_fork',
    'session_send_message', 'nexus_template',
  ])
})

test('选择器排除主预设与无效预设，首次优先标准模式，随后记住上一次预设、有效模型与推理强度', () => {
  assert.equal(name, 'dsh-nexus')
  assert.equal(typeof apply, 'function')
  assert.deepEqual(presets, [{ id: 'review' }, { id: 'standard' }])
  assert.equal(initialChoice(null, presets).preset, 'standard')
  assert.equal(initialChoice('review', presets).preset, 'review')
  assert.equal(initialChoice('removed', presets).preset, 'standard')
  assert.equal(initialChoice('nexus', []).preset, '')

  assert.deepEqual(parseGlobalDefaults('review'), { preset: 'review', models: [] })
  const savedGlobal = serializeGlobalDefaults({ preset: 'review', models: [a, b], reasoningEffort: 'high' })
  const next = initialChoice(savedGlobal, presets, [b])
  assert.equal(next.preset, 'review')
  assert.deepEqual(next.models, [b])
  assert.equal(next.reasoningEffort, undefined)
  assert.equal(initialChoice({ preset: 'review', models: [b], reasoningEffort: 'turbo' }, presets, [b]).reasoningEffort, 'turbo')
  assert.equal(initialChoice({ preset: 'review', models: [a], reasoningEffort: 'turbo' }, presets, [b]).reasoningEffort, undefined)
})

test('未选模型时跟随主代理，显式选择不得超出用户指定的提供商和模型', () => {
  assert.equal(resolveRoute([]), undefined)
  assert.equal(resolveRoute([a, b]), a)
  assert.equal(resolveRoute([a, b], b), b)
  assert.throws(() => resolveRoute([a], b), /model-unavailable/)
  assert.throws(() => resolveRoute([], a), /model-unavailable/)
})

test('派遣仅接收业务字段，转发任务标识、选模和按需验证，不提供结果轮询工具', async () => {
  assert.equal(validWorkerName('worker-1'), true)
  assert.equal(validWorkerName('lead'), false)
  assert.equal(validWorkerName('BadName'), false)
  assert.equal(validWorkerName('1abc'), false)

  const tools = new Map()
  let guard
  const calls = []
  let allowed = [...coreCoordinatorTools]
  const contexts = new Map()
  register({
    systemPrompt: { context: entry => contexts.set(entry.name, entry) },
    tools: { register: tool => tools.set(tool.name, tool), guard: fn => { guard = fn } },
    nexusDispatch: {
      budget: id => ({ limit: id === 'parent' ? 3 : undefined, used: 2 }),
      start: async (...args) => { calls.push(args); return { kind: 'activation', name: 'w' } },
      models: async () => [],
      tasks: async (agent, input) => ({ agent: agent.id, action: input.action }),
      template: async () => ({ revision: 0, templates: [] }),
      allowedTools: () => allowed,
    },
  })
  const run = { agent: { id: 'parent' }, signal: new AbortController().signal }
  const limit = contexts.get('nexus:dispatch-limit'), balance = contexts.get('nexus:dispatch-balance')
  assert.equal(limit.required, true)
  assert.match(limit.text({ session: run.agent }), /: 3[.]/)
  assert.equal(balance.text({ session: run.agent }), 'New-worker slots left: 1.')
  assert.deepEqual([...tools.keys()].sort(), ['list_subagent_models', 'nexus_card', 'nexus_tasks', 'nexus_template', 'subagent'])
  assert.deepEqual(JSON.parse(await tools.get('nexus_tasks').execute({ action: 'list' }, run)), {
    agent: 'parent', action: 'list',
  })
  assert.match(tools.get('subagent').description, /new worker/i)
  const fields = tools.get('subagent').parameters.properties
  assert.match(fields.prompt.description, /constraints and acceptance criteria/i)
  assert.deepEqual(Object.keys(fields).sort(), ['description', 'model', 'name', 'persistent_tests', 'prompt', 'provider', 'reasoning_effort', 'task_id', 'verification'])
  assert.deepEqual(Object.keys(tools.get('subagent').output.schema.properties).sort(), ['kind', 'name', 'remaining'])
  assert.match(limit.text({ session: { id: 'other' } }), /unlimited/)
  assert.equal(balance.text({ session: { id: 'other' } }), '')
  assert.match(tools.get('subagent').output.render({}, { remaining: 0 })[0].text, /remaining: 0/)
  assert.equal(guard({ ...run, name: 'subagent' }), undefined)
  assert.equal(guard({ ...run, name: 'list_subagent_models' }).info.code, 'UNKNOWN_TOOL')
  allowed = [...coreCoordinatorTools, 'list_subagent_models']
  assert.equal(guard({ ...run, name: 'list_subagent_models' }), undefined)
  for (const name of ['bash', 'task_create', 'cua_run_code', 'mcp__fixture__search']) {
    assert.equal(guard({ ...run, name }).info.code, 'UNKNOWN_TOOL')
  }
  assert.equal(guard({ ...run, name: 'send_message', arguments: { agent: 'w1' } }), undefined)

  const call = tools.get('subagent').execute
  const task = { description: 'Review', prompt: 'Read the brief' }
  const job = { ...task, task_id: 't1' }
  assert(tools.get('subagent').parameters.required.includes('task_id'))
  assert.throws(() => call(task, run), /task_id/)
  assert.throws(() => call({ ...job, agent_preset: 'other' }, run), /Invalid field/)
  assert.throws(() => call({ ...job, description: 'x'.repeat(1025) }, run), /1024/)
  assert.throws(() => call({ ...job, name: 'lead' }, run), /Invalid worker name/)
  assert.throws(() => call({ ...job, name: 'Upper' }, run), /Invalid worker name/)
  assert.throws(() => call({ ...job, mode: 'write' }, run), /Invalid field/)
  assert.throws(() => call({ ...job, isolation: 'shared' }, run), /Invalid field/)
  assert.throws(() => call({ ...job, task_id: '' }, run), /Invalid field/)
  assert.throws(() => call({ ...job, task_id: 'x'.repeat(1025) }, run), /1024/)
  assert.throws(() => call({ ...job, model: 'other' }, run), /together/)
  assert.throws(() => call(job, { signal: run.signal }), /live parent/)
  assert.throws(() => call(job, { ...run, signal: AbortSignal.abort() }), /abort/i)

  await call(job, run)
  assert.deepEqual(calls[0][1], { ...task, taskId: 't1' })
  assert.throws(() => call({ ...job, reasoning_effort: 'medium' }, run), /requires provider and model/)
  await call({ ...job, ...a, name: 'auditor-1', task_id: 't1', reasoning_effort: 'medium' }, run)
  assert.deepEqual(calls[1][1], { ...a, ...task, name: 'auditor-1', taskId: 't1', reasoningEffort: 'medium' })
  const write = { ...job, verification: 'Check save only', persistent_tests: 'none' }
  assert.throws(() => call({ ...write, persistent_tests: 'all' }, run), /persistent_tests/)
  assert.throws(() => call({ ...job, verification: 'v'.repeat(1025) }, run), /1024/)
  await call({ ...job, persistent_tests: 'update' }, run)
  assert.equal(calls.at(-1)[1].persistentTests, 'update')
  await call(write, run)
  assert.equal(calls.at(-1)[1].verification, write.verification)
  assert.equal(calls.at(-1)[1].persistentTests, 'none')
})

test('前端 Store 队列合并等待真实结算、支持在途 reload、409 locked 自动同步与 503 错报', async () => {
  const initial = { preset: 'standard', models: [], revision: 0, presets, locked: false }
  const calls = []
  const firstPost = Promise.withResolvers()
  const secondPost = Promise.withResolvers()
  const thirdGet = Promise.withResolvers()
  const store = new SessionSettings('case/1', async (url, init) => {
    calls.push({ url, init })
    if (calls.length === 1) return Response.json(initial)
    if (calls.length === 2) return firstPost.promise
    if (calls.length === 3) return secondPost.promise
    return thirdGet.promise
  })
  await store.load()
  assert.equal(calls[0].url, '/api/nexus/dispatch?sessionId=case%2F1')

  // 排队变更必须等待整个批次结算（不提前 resolve），从而 reportFailure 不会漏报
  const p1 = store.load({ preset: 'review' })
  let queuedResolved = false
  const p2 = store.load({ models: [a], reasoningEffort: 'high' }).then(() => { queuedResolved = true })
  await Promise.resolve()
  assert.equal(queuedResolved, false)

  firstPost.resolve(Response.json({ ...initial, preset: 'review', revision: 1 }))
  // 等待进入第二次 POST 后再触发无参 reload，验证在途 POST 期间的 reload 不会被吞掉
  await new Promise(r => setTimeout(r, 10))
  const p3 = store.load()
  secondPost.resolve(Response.json({ ...initial, preset: 'review', models: [a], reasoningEffort: 'high', revision: 2 }))
  thirdGet.resolve(Response.json({ ...initial, preset: 'review', models: [a], reasoningEffort: 'high', revision: 2, locked: true }))
  await Promise.all([p1, p2, p3])
  assert.equal(queuedResolved, true)
  assert.equal(calls.length, 4)
  assert.equal(calls[3].init.method, 'GET')
  assert.equal(store.snapshot().data.locked, true)

  // 排队中的第二次 POST 遇 503 失败时，调用方 await 后可立即观测到 error
  const fail1 = Promise.withResolvers()
  const fail2 = Promise.withResolvers()
  let n = 0
  const store2 = new SessionSettings('case/2', async (_url, init) => {
    n++
    if (n === 1) return Response.json(initial)
    if (n === 2) return fail1.promise
    if (n === 3) return fail2.promise
    return Response.json({ ...initial, locked: true, revision: 1 })
  })
  await store2.load()
  const fp1 = store2.load({ models: [a] })
  const fp2 = store2.load({ models: [a, b] })
  fail1.resolve(Response.json({ ...initial, models: [a], revision: 1 }))
  fail2.resolve(Response.json({ error: 'unavailable' }, { status: 503 }))
  await fp2
  await fp1
  assert.equal(store2.snapshot().error, 'unavailable')
  assert.deepEqual(store2.snapshot().data.models, [a])

  // preset 遇到 409 locked 自动通过 GET 同步锁定态而不毒化模型面板
  n = 0
  const store3 = new SessionSettings('case/3', async (_url, init) => {
    n++
    if (n === 1) return Response.json(initial)
    if (n === 2 && init.method === 'POST') return Response.json({ error: 'locked' }, { status: 409 })
    return Response.json({ ...initial, locked: true, revision: 0 })
  })
  await store3.load()
  await store3.load({ preset: 'review' })
  assert.equal(store3.snapshot().error, undefined)
  assert.equal(store3.snapshot().data.locked, true)

  store.dispose()
  store2.dispose()
  store3.dispose()
})

async function harness() {
  const old = { id: 'interrupted', name: 'old-worker', label: 'Interrupted job', status: 'running', startedAt: 100 }
  const rows = new Map([['s-old', { preset: 'review', models: [a], revision: 1, workers: [old] }]])
  const tables = new Map([['sessions', rows]])
  let defaults = serializeGlobalDefaults({ preset: 'review', models: [a, b] })
  const launches = [], notices = [], effects = []
  const mainTools = new Map(), deliveries = []
  const listeners = new Map()
  const emit = (event, payload, ...args) => Promise.all((listeners.get(event) ?? []).map(fn => fn(payload, ...args)))
  const agent = {
    id: 's', status: 'running', session: { id: 's', header: {} }, inbox: { nextStep: [], nextTurn: [] },
    step: input => input, runtimeContext: { project: () => undefined },
    options: { provider: 'one', model: 'shared' }, inject: message => notices.push(message),
    ctx: { tools: { register: tool => { mainTools.set(tool.name, tool); return () => mainTools.delete(tool.name) },
      restrict: () => () => {} } },
  }
  const agents = new Map([[agent.id, agent]])
  const signal = new AbortController().signal
  let api, route, sequence = 0
  const hooks = {}
  async function activate(id, name, status = 'running') {
    const tools = new Map(), prompts = new Map(), guards = new Set(), masks = new Set()
    const prompt = entry => { prompts.set(entry.name, entry); return () => prompts.delete(entry.name) }
    const child = { id, name, root: agent, status, session: { id, header: { parentSession: agent.id },
      append: () => assert.fail('Nexus 不应改写宿主会话策略') },
      ctx: { tools: {
        register: tool => { tools.set(tool.name, tool); return () => tools.delete(tool.name) },
        restrict: filter => { masks.add(filter); return () => masks.delete(filter) },
        guard: fn => { guards.add(fn); return () => guards.delete(fn) },
      }, systemPrompt: { context: prompt, section: prompt } },
    }
    agents.set(id, child)
    const run = { id, parentSessionId: agent.id, runId: 'run-' + ++sequence, local: true }
    await emit('agent/created', { agent: child })
    assert.equal(guards.size, 0, 'A parent header is not proof of membership')
    await emit('subagent/start', run)
    const guard = (name, args = {}) => [...guards].map(fn => fn({ name, arguments: args, agent: child, signal })).find(Boolean)
    const dispose = async () => {
      agents.delete(id)
      await emit('agent/disposed', { agent: child })
      assert.equal(tools.size + prompts.size + guards.size + masks.size, 0)
    }
    const end = (stopReason, lastAssistantMessage) => emit('subagent/end', { ...run, stopReason, lastAssistantMessage })
    return { child, tools, prompts, masks, guards, guard, run, dispose, end }
  }
  const ctx = {
    effect: setup => effects.push(setup()),
    on(event, listener) {
      const list = listeners.get(event) ?? []
      list.push(listener)
      listeners.set(event, list)
      return () => list.splice(list.indexOf(listener), 1)
    },
    provide: (key, service) => { if (key === 'nexusDispatch') api = service },
    sessionProjections: { register: async definition => ({ stateOf: () => ({ ...definition.init({}, 0), correction: 'needed' }) }) },
    storageDomain: { open: async () => ({
      global: { get: () => defaults, set: async value => { await hooks.beforeGlobalWrite?.(); defaults = value } },
      table(name) {
        if (!tables.has(name)) tables.set(name, new Map())
        const data = tables.get(name)
        return { get: id => data.get(id), entries: () => data.entries(), put: async (id, row) => { data.set(id, row) } }
      },
      close: async () => {},
    }) },
    get: key => {
      if (key === 'llm') return {
        isModelInCatalog: async (provider, model) => [a, b].some(r => r.provider === provider && r.model === model),
        resolveCallConfig: async config => {
          if (config.reasoningEffort === 'invalid') throw Object.assign(new Error('unsupported'), { code: 'UNSUPPORTED_REASONING_EFFORT' })
          return config
        },
      }
    },
    tools: { setRoot() {}, get: () => undefined },
    agents: { get: id => agents.get(id), list: () => [...agents.values()], turnBoundaryOf: () => ({ lastTurn: 0 }) },
    agentPresets: { list: async () => catalog, composedPreset: c => c === agent.ctx ? 'nexus' : 'review' },
    subagents: {
      rootOf: current => current.root ?? current, namesOf: current => ({ self: current.name, parent: 'lead' }),
      resolveName: async (_, name) => rows.get(agent.id)?.workers?.find(row => row.name === name)?.id ?? name,
      async sendMessage(sender, target, content, { signal }) {
        const row = rows.get(sender.id)?.workers?.find(row => row.id === target)
        if (!row) throw new Error('Native target unavailable')
        const active = agents.get(target)
        const activation = active ? undefined : await activate(target, row.name, 'idle')
        if (content[0].text === 'Reject delivery') {
          await activation.dispose()
          await activation.end('error')
          throw new Error('Native inbox rejected the message')
        }
        signal.throwIfAborted()
        const child = active ?? activation.child
        child.status = 'running'
        const id = 'message-' + (deliveries.length + 1)
        await emit('agent/inbox/inserted', { agent: child, message: { id,
          source: { kind: 'agent-message', form: 'relay', senderSessionId: sender.id }, content } })
        deliveries.push({ activation, content })
        return id
      },
      resolveMaxDepth: () => 2,
      startActivation: async payload => {
        if (payload.name === 'failed') throw new Error('activation rejected')
        const name = payload.name ?? 'worker'
        const handle = await activate(payload.childId, name)
        launches.push({ payload, ...handle })
        if (name === 'fast') {
          await handle.dispose()
          await handle.end('completed', [{ type: 'text', text: 'Instant' }])
        }
        return { childId: payload.childId, name }
      },
    },
    connection: { fetch: { register: entry => { route = entry.fetch; return () => {} } } },
  }
  await apply(ctx)
  await emit('agent/created', { agent })
  const start = async (name, options) => {
    const { changes } = await api.tasks(agent, { action: 'create', title: name, revision: book()?.revision ?? 0 }, signal)
    return api.start(agent, { description: name, prompt: 'Check', name, taskId: changes[0].id, ...options }, signal)
  }
  const row = name => rows.get(agent.id)?.workers?.find(worker => worker.name === name)
  const stop = () => emit('agent/turn-stopping', { agent, signal, turn: 1 })
  const dispose = async () => { for (const effect of effects.reverse()) await effect() }
  const request = (query, body) => route(new Request(`http://local/api/nexus/dispatch?${query}`, body ? {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  } : {}))
  const send = (args, caller = agent) => mainTools.get('send_message').execute(args, { agent: caller, signal })
  const book = () => tables.get('boards').get(agent.id)
  return { api, agent, rows, row, emit, launches, notices, start, activate, stop, dispose, request, agents, hooks, send, book, deliveries }
}

const managementTemplate = { id: 'review-result', name: '复核结果', description: '用于复核汇报', mode: 'display', sections: [],
  ui: [{ id: 'result', type: 'text', bind: 'summary' }] }

function templateRegistration(host) {
  const tools = new Map()
  let guard
  register({ nexusDispatch: host.api, systemPrompt: { context() {} }, tools: {
    register: tool => tools.set(tool.name, tool), guard: check => { guard = check },
  } })
  return { tool: tools.get('nexus_template'), guard, run: { agent: host.agent, signal: new AbortController().signal } }
}

test('模板管理默认可用，只有当前 Nexus 主代理可访问全局模板库', async t => {
  const h = await harness()
  t.after(h.dispose)
  const { tool, guard, run } = templateRegistration(h)
  assert(h.api.allowedTools(h.agent).includes('nexus_template'))
  assert.equal(guard({ ...run, name: 'nexus_template' }), undefined)
  assert.deepEqual(tool.parameters.properties.action.enum, ['list', 'read', 'save', 'remove'])
  assert.equal(tool.parameters.properties.template.properties, undefined)
  const ordinary = { id: 'ordinary', session: { id: 'ordinary' }, ctx: {} }
  h.agents.set(ordinary.id, ordinary)
  await h.emit('agent/created', { agent: ordinary })
  await h.start('worker')
  const [worker] = h.launches
  assert(!worker.tools.has('nexus_template'))
  assert.match(worker.guard('nexus_template'), /coordinator/)
  for (const agent of [worker.child, ordinary, { ...h.agent }]) {
    assert(!h.api.allowedTools(agent).includes('nexus_template'))
    assert.equal(guard({ ...run, agent, name: 'nexus_template' }).info.code, 'UNKNOWN_TOOL')
    await assert.rejects(tool.execute({ action: 'list' }, { ...run, agent }), /active Nexus coordinator/)
  }
  await worker.dispose()
  await worker.end('completed')
})

test('卸载插件后原主代理不能再调用已取得的模板工具', async () => {
  const h = await harness()
  const { tool, run } = templateRegistration(h)
  await h.dispose()
  await assert.rejects(tool.execute({ action: 'list' }, run), /active Nexus coordinator/)
})

test('模板工具与设置共用库版本，支持增修读删并且不写会话配置', async t => {
  const h = await harness()
  t.after(h.dispose)
  const { tool, run } = templateRegistration(h)
  const call = cmd => tool.execute(cmd, run).then(JSON.parse)
  assert.equal((await h.request(`sessionId=${h.agent.id}`)).status, 200)
  const beforeSessions = structuredClone(h.rows)
  const beforeHttp = await (await h.request('view=profiles')).json()
  const cardList = () => h.api.card(h.agent, { action: 'list' }, run.signal)
  const listing = await call({ action: 'list' })
  assert.deepEqual(listing, { revision: beforeHttp.library.revision, templates: [] })
  assert.deepEqual((await cardList()).cards, [])
  await assert.rejects(call({ action: 'save', revision: listing.revision, template: { ...managementTemplate, ui: [] } }), /Invalid card template/)
  await assert.rejects(call({ action: 'save', revision: listing.revision, template: managementTemplate, models: [] }))
  await assert.rejects(call({ action: 'save', template: managementTemplate }))
  const { ui: _ui, sections: _sections, ...entry } = managementTemplate
  const saved = await call({ action: 'save', revision: listing.revision, template: managementTemplate })
  assert.deepEqual(saved, { id: managementTemplate.id, revision: listing.revision + 1 })
  assert.deepEqual(await call({ action: 'list' }), { revision: saved.revision, templates: [entry] })
  assert.deepEqual(await call({ action: 'read', id: saved.id }), { revision: saved.revision, template: managementTemplate })
  assert((await cardList()).cards.some(card => card.id === saved.id))
  assert.equal((await h.request('view=profiles', { profileId: beforeHttp.profileId, revision: beforeHttp.revision,
    libraryRevision: beforeHttp.library.revision, deleteTemplate: saved.id })).status, 409)
  await assert.rejects(call({ action: 'remove', id: saved.id, revision: listing.revision }), /revision conflict/)
  await assert.rejects(call({ action: 'save', revision: saved.revision, template: { ...managementTemplate, id: 'duplicate' } }), /already in use/)
  const updated = { ...managementTemplate, name: '最终复核' }
  const edit = await call({ action: 'save', revision: saved.revision, template: updated })
  assert.equal(edit.revision, saved.revision + 1)
  assert.deepEqual((await call({ action: 'read', id: saved.id })).template, updated)
  const configured = await (await h.request('view=profiles')).json()
  assert.deepEqual(configured.library.templates, [updated])
  assert.deepEqual(configured.library.profiles, beforeHttp.library.profiles)
  const removed = await call({ action: 'remove', id: saved.id, revision: edit.revision })
  assert.deepEqual(await call({ action: 'list' }), { revision: removed.revision, templates: [] })
  assert.deepEqual((await cardList()).cards, [])
  for (const cmd of [{ action: 'read', id: saved.id }, { action: 'remove', revision: removed.revision, id: saved.id }]) {
    await assert.rejects(call(cmd), /Unknown card template/)
  }
  assert.deepEqual(h.rows, beforeSessions)
})

test('模板全局写入串行处理，排队提交重新验证当前主代理身份', async t => {
  const h = await harness()
  t.after(h.dispose)
  const { tool, run } = templateRegistration(h)
  const call = cmd => tool.execute(cmd, run).then(JSON.parse)
  const save = (revision, template) => call({ action: 'save', revision, template })
  const { revision } = await call({ action: 'list' })
  const other = { ...managementTemplate, id: 'other', name: '候选模板' }
  const writes = await Promise.allSettled([save(revision, managementTemplate), save(revision, other)])
  assert.equal(writes.filter(result => result.status === 'fulfilled').length, 1)
  assert.match(writes.find(result => result.status === 'rejected').reason.message, /revision conflict/)
  const before = await call({ action: 'list' })
  const entered = Promise.withResolvers(), release = Promise.withResolvers()
  h.hooks.beforeGlobalWrite = () => { entered.resolve(); return release.promise }
  const inFlight = save(before.revision, { ...managementTemplate, name: '已进入提交' })
  await entered.promise
  const queued = save(before.revision, { ...other, name: '身份已失效' })
  const rejected = assert.rejects(queued, /active Nexus coordinator/)
  try {
    await new Promise(resolve => setImmediate(resolve))
    h.agents.set(h.agent.id, { ...h.agent })
  } finally { release.resolve() }
  await inFlight
  await rejected
  const { library } = await (await h.request('view=profiles')).json()
  assert.equal(library.revision, before.revision + 1)
  assert(!library.templates.some(row => row.name === '身份已失效'))
})

test('子代理不能经会话工具唤醒主会话或其他工作区，普通会话不受限制', async t => {
  const h = await harness()
  t.after(h.dispose)
  await h.start('worker')
  const [worker] = h.launches
  assert([...worker.masks].some(mask => mask.deny.includes('session_send_message')))
  for (const session_id of [h.agent.id, 'other-workspace-session']) {
    assert.match(worker.guard('session_send_message', { session_id, message: 'Update' }), /coordinator/)
  }
  const unexpected = () => assert.fail('普通会话不应安装 Nexus 工具限制')
  const ordinary = { id: 'other-workspace-session', session: {}, ctx: { tools: { restrict: unexpected, guard: unexpected } } }
  await h.emit('agent/created', { agent: ordinary })
  await h.emit('agent/pre-step', { agent: ordinary }, async () => {})
  await worker.dispose()
  await worker.end('completed')
})

test('原生并行派遣只转发模型、深度、验证和指令，保留任务工具与业务边界', async t => {
  const h = await harness()
  t.after(h.dispose)
  assert.equal(h.rows.get('s-old').workers[0].status, 'aborted')
  await assert.rejects(h.start('unsupported', { ...a, reasoningEffort: 'invalid' }), /unsupported/)
  assert.equal(h.launches.length, 0)
  await assert.rejects(h.start('failed'), /activation rejected/)
  assert.equal(h.api.budget(h.agent.id).used, 0)
  const jobs = await Promise.all([h.start('one', { ...a, reasoningEffort: 'deep', verification: 'Check this', persistentTests: 'none' }), h.start('two')])
  assert.deepEqual(jobs, [{ kind: 'activation', name: 'one' }, { kind: 'activation', name: 'two' }])
  assert.equal(h.api.budget(h.agent.id).used, 2)
  const one = h.launches.find(x => x.child.name === 'one')
  const two = h.launches.find(x => x.child.name === 'two')
  assert.deepEqual(Object.keys(one.payload).sort(), ['agentOptions', 'agentPreset', 'childId', 'delivery', 'label', 'maxDepth', 'name', 'parent', 'prompt', 'provider', 'signal'])
  assert.deepEqual(one.payload.agentOptions, { ...a, reasoningEffort: 'deep' })
  assert.equal(one.payload.agentPreset, 'review')
  assert.equal(one.payload.maxDepth, 2)
  assert.equal(one.payload.parent, h.agent)
  assert.equal(one.payload.delivery, 'parent')
  assert.match(one.payload.prompt[0].text, /Verify only: Check this.*verify temporarily; do not create persistent test files/is)
  assert.equal(two.payload.prompt[0].text, 'Check')
  const task = h.book().tasks.find(item => item.title === 'one')
  assert.equal(one.payload.prompt[1].text, `Nexus task ID: ${task.id}`)
  assert.deepEqual([...one.tools.keys()], ['nexus_tasks', 'nexus_card', 'send_message'])
  assert.deepEqual(one.tools.get('send_message').parameters.properties.reason.enum, ['blocker', 'decision'])
  assert.deepEqual(one.tools.get('nexus_card').parameters.properties.action.enum, ['list', 'read', 'publish', 'update'])
  const catalog = one.prompts.get('nexus:collaboration').text()
  assert.match(catalog, /assigned branch.*nexus_tasks only/i)
  assert.deepEqual(JSON.parse(catalog.split('\n').at(-1)), { task: { id: task.id, title: task.title }, phases: [], cards: [] })
  assert.doesNotMatch(catalog, /publish a matching card|report phases/i)
  assert.deepEqual([...one.masks], [{ deny: coordinatorOnlyTools }])
  for (const name of coordinatorOnlyTools) assert.match(one.guard(name), /coordinator/)
  for (const name of ['read', 'edit', 'bash', 'run_code', 'nexus_tasks', 'plugin_manager', 'schedule_list']) {
    assert.equal(one.guard(name), undefined)
  }
  assert.equal(one.guard('send_message', { agent: 'two' }), undefined)
  assert.match(one.guard('send_message', { agent: 'two', task_id: 's:2' }), /only the coordinator/i)
  assert.match(one.guard('send_message', { agent: 'lead' }), /final reply/)
  assert.equal(one.guard('send_message', { agent: 'lead', reason: 'decision' }), undefined)
  await h.emit('tools/change')
  await h.emit('agent/pre-step', { agent: one.child }, async () => {})
  assert.equal(one.guards.size, 1)
  await h.stop()
  assert.equal(h.notices.length, 0)
  await one.dispose()
  await one.end('completed')
  await two.dispose()
  await two.end('aborted')
  assert.equal(h.row('two').superseded, true)
})

test('结算先于派遣返回时仅消费一次，同一代理续派不采纳上一轮的迟到结果', async t => {
  const h = await harness()
  t.after(h.dispose)
  await h.start('fast')
  const first = h.launches[0]
  assert.equal(h.row('fast').summary, 'Instant')
  assert.equal(h.row('fast').status, 'completed')
  await first.end('aborted')
  assert.equal(h.row('fast').status, 'completed')
  const old = structuredClone(h.book().tasks[0])
  const tasks = args => h.api.tasks(h.agent, args, new AbortController().signal)
  const create = async title => (await tasks({ action: 'create', revision: h.book().revision, title })).changes[0].id
  const taskId = await create('New task')
  const send = (task_id = taskId, message = 'New assignment', agent = 'fast') => h.send({ agent, message, task_id })
  await assert.rejects(send(undefined, undefined, 'foreign-worker'), /existing worker/i)
  await assert.rejects(send('other:1'), /unknown task.*this session/i)
  await assert.rejects(send(old.id), /unfinished task/i)
  await assert.rejects(send(), /assign the task/i)
  await assert.rejects(h.send({ agent: 'fast', message: 'Worker assignment', task_id: taskId }, first.child), /only the Nexus coordinator/i)
  await tasks({ action: 'assign', id: taskId, revision: h.book().revision, owners: [first.child.id] })
  const dependency = await create('Dependency')
  await tasks({ action: 'update', id: taskId, revision: h.book().revision, dependsOn: [dependency] })
  await assert.rejects(send(), /unfinished dependencies/i)
  await tasks({ action: 'update', id: taskId, revision: h.book().revision, dependsOn: [] })
  const beforeDelivery = structuredClone(h.book())
  await assert.rejects(send(taskId, 'Reject delivery'), /native inbox rejected/i)
  assert.deepEqual(h.book(), beforeDelivery)
  assert.equal(h.row('fast').summary, 'Instant')
  assert.deepEqual(await send(), { messageId: 'message-1' })
  const { activation: second, content } = h.deliveries[0]
  assert.equal(second.child.id, first.child.id)
  assert(content.some(block => block.text === `Nexus task ID: ${taskId}`))
  assert.deepEqual(h.book().tasks[0], old)
  assert.equal(h.book().tasks.find(task => task.id === taskId).runs[0].runId, second.run.runId)
  assert.equal(h.row('fast').status, 'running')
  assert.equal(h.row('fast').summary, undefined)
  await assert.rejects(send(), /worker is running/i)
  assert.deepEqual(await h.send({ agent: 'fast', message: 'Ordinary message' }), { messageId: 'message-2' })
  assert.deepEqual(h.deliveries[1].content, [{ type: 'text', text: 'Ordinary message' }])
  await first.end('completed', [{ type: 'text', text: 'Late' }])
  await h.emit('subagent/end', { ...second.run, parentSessionId: 'foreign', stopReason: 'error' })
  assert.equal(h.row('fast').status, 'running')
  await second.dispose()
  await h.stop()
  assert.equal(h.notices.length, 0)
  await second.end('error')
  await second.end('completed', [{ type: 'text', text: 'Duplicate' }])
  assert.equal(h.row('fast').status, 'error')
  assert.equal(h.row('fast').summary, undefined)
  assert.deepEqual(h.book().tasks[0], old)
  assert.equal(h.book().tasks.find(task => task.id === taskId).status, 'blocked')
  assert.equal(h.book().tasks.find(task => task.id === taskId).runs[0].status, 'blocked')
  assert.equal(h.notices.length, 0, 'Only DSH delivers the completion notice')
  h.agent.inbox.nextTurn.push({ source: { kind: 'subagent-settled', stopReason: 'error' } })
  await h.stop()
  assert.equal(h.notices.length, 0)
  h.agent.inbox.nextTurn.length = 0
  await h.stop()
  assert.equal(h.notices.length, 0)
  await assert.rejects(h.send({ agent: 'fast', message: 'Continue the same task' }), /task_id/)
  assert.deepEqual(await send(taskId, 'Continue the same task'), { messageId: 'message-3' })
  const third = h.deliveries[2].activation
  assert.equal(h.book().tasks.find(task => task.id === taskId).runs[0].runId, third.run.runId)
  await third.dispose()
  await third.end('completed')
  assert.equal(h.book().tasks.find(task => task.id === taskId).status, 'completed')
  assert.deepEqual(h.book().tasks[0], old)
  assert.equal(h.api.budget(h.agent.id).used, 1)
})

test('停止、拒绝、超出长度及未知退出不能标为成功，记录仅保留有界的文本', async t => {
  const h = await harness()
  t.after(h.dispose)
  await h.start('reader')
  const child = h.launches[0]
  await child.dispose()
  await child.end('completed', [{ type: 'reasoning', text: 'private' }, { type: 'text', text: 'x'.repeat(8191) + '🙂y' }])
  assert.equal(h.row('reader').summary, 'x'.repeat(8191))
  assert.equal(h.row('reader').truncated, true)
  for (const reason of ['aborted', 'refusal', 'max-tokens', 'unrecognized']) {
    const next = await h.activate(child.child.id, 'reader')
    await next.dispose()
    await next.end(reason)
    const row = h.row('reader')
    assert.equal(row.status, reason === 'unrecognized' ? 'error' : reason)
    assert.equal(row.summary, undefined)
    assert.equal(row.truncated, undefined)
    assert.equal(!!row.superseded, reason === 'aborted')
  }
})
