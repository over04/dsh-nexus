// Isolated DSH host only. No CUA application or MCP connection is opened.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { SessionSettings } from '../src/client/store.ts'
import { allowedCoordinatorTools } from '../src/policy.ts'

const names = entries => entries.map(t => t.name).sort()
const base = allowedCoordinatorTools(false).sort()
const multi = allowedCoordinatorTools(true).sort()
const cua = 'cua_run_code'
const direct = 'mcp__fixture__search'
const late = 'mcp__fixture__late'
const independent = 'fixture_schema_only'
const timeline = ['timeline_tree', 'timeline_tasks', 'timeline_pull', 'timeline_read', 'timeline_reply']
const todo = { todos: [{ content: 'Inspect the tool scope', status: 'in_progress' }] }
const marker = 'ordinary timeline fixture'
const schema = name => ({ name, description: 'offline fixture', parameters: { type: 'object', properties: {}, additionalProperties: false } })

export async function verifyToolScope({ ctx, adapter, load, createSession, createUserMessage, route, route2, version }) {
  const { createScope } = await load('dsh-scope')
  const legacy = typeof ctx.tools.setExecutor === 'function'
  const { PtcToolRegistry, jsonSchemaToTs } = legacy ? {} : await load('dsh-tool-registry-ptc')
  const { NativeToolRegistry } = await load('dsh-tools/pipeline')
  const read = agent => legacy ? ctx.tools.definitions(agent) : ctx.tools.getAll(agent)
  const policyCalls = []
  ctx.on('tools/pre-execute', (exec, next) => { policyCalls.push(exec.name); return next() })
  const executed = []
  const definition = name => ({
    ...schema(name), host: 'independent',
    output: { schema: { type: 'string' }, render: () => [{ type: 'text', text: 'ok' }] },
    isConcurrencySafe: () => true,
    execute: async () => { executed.push(name); return 'ok' },
  })
  // Match the CUA plugin: a named PTC entry included from a scope for the same Agent.
  const include = agent => {
    const scope = createScope(agent.ctx, agent)
    if (legacy) {
      for (const name of [cua, direct]) scope.ctx.tools.register(definition(name))
      return scope.ctx.tools
    }
    const programs = new PtcToolRegistry(scope.ctx, { name: cua })
    scope.ctx.tools.include(programs)
    scope.ctx.tools.register(definition(direct))
    const extra = new NativeToolRegistry()
    scope.ctx.tools.include(extra)
    return extra
  }
  const requests = []
  adapter.respond = request => {
    requests.push(request)
    return { type: 'text', text: 'OK' }
  }
  const send = async (agent, text = 'Inspect tools') => {
    const start = requests.length
    agent.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text }] }))
    await agent.whenIdle()
    const calls = requests.slice(start).filter(r => r.sessionId === agent.id)
    assert.equal(calls.length, 1)
    const request = calls[0]
    assert.deepEqual(names(agent.session.requestHeader().tools), names(request.tools))
    assert(request.messages.some(m => m.source?.kind === 'user' && m.content[0]?.text === text))
    return names(request.tools)
  }
  const assertScope = async (agent, expected) => {
    if (!legacy) assert.deepEqual(names(read(agent)), expected)
    for (const name of expected) assert(ctx.tools.get(name, agent))
    if (!legacy) for (const name of [cua, direct, late]) assert.equal(ctx.tools.get(name, agent), undefined)
    assert.deepEqual(await send(agent), expected)
    const request = requests.at(-1)
    assert(request.messages.some(m => m.role === 'system' && m.content.some(b => /nexus_tasks.*task_id/.test(b.text ?? ''))))
    assert(!JSON.stringify(request.messages).includes(marker), 'Native planning text leaked to coordinator')
    assert(!request.messages.some(m => m.source?.kind === 'todo-reminder'))
    for (const tool of request.tools) {
      if (!legacy && (tool.name.startsWith('nexus_') || tool.name === 'send_message')) {
        assert.notEqual(jsonSchemaToTs(tool.parameters), 'unknown', tool.name)
      }
      const native = ctx.tools.get(tool.name, agent)
      assert.equal(tool.description, native.description)
      assert.deepEqual(tool.parameters, structuredClone(native.parameters))
    }
  }
  const execute = async (agent, name, args = {}) => {
    const { results } = await ctx.tools.execute({
      agent, signal: new AbortController().signal,
      calls: [{ type: 'tool-call', id: `verify-${name}`, name, arguments: JSON.stringify(args) }],
    })
    return results[0].result
  }
  const spawn = async (agent, name) => {
    const signal = new AbortController().signal
    const { changes: [task] } = await ctx.nexusDispatch.tasks(agent, { action: 'create', revision: 0, title: 'Inspect scoped tools' }, signal)
    const end = Promise.withResolvers()
    const off = ctx.on('subagent/end', info => { if (info.parentSessionId === agent.id) end.resolve(info) })
    try {
      await ctx.nexusDispatch.start(agent, { name, description: task.title, taskId: task.id, prompt: 'Reply OK' }, signal)
      const child = await end.promise
      await agent.whenIdle()
      assert.equal(child.stopReason, 'completed')
      return child
    } finally { off() }
  }

  // Synthetic declarations bypass the native registry. A global one must remain
  // visible to the control and worker, but not to any Nexus model request.
  ctx.systemPrompt.tools(() => ({ schemas: [schema(independent)] }))
  // A real shared registration exercises scope shadowing without installing a Timeline bundle.
  for (const name of timeline) ctx.tools.register(definition(name))
  ctx.systemPrompt.section({ name: 'timeline:planning', order: 120, text: marker })
  for (const name of ['timeline:state', 'timeline:maintenance']) {
    ctx.systemPrompt.context({ name, order: 121, text: marker, required: true, interpolate: false })
  }
  const handle = await createSession(ctx, 'nexus-scope', 'nexus')
  const { agent } = handle
  const designer = 'nexus-card-designer'
  const skillBody = readFileSync(new URL(`../skills/${designer}/SKILL.md`, import.meta.url), 'utf8').split('---\n').slice(2).join('---\n').trim()
  const catalog = who => (ctx.agentPresets.serviceFor(who, 'skills') ?? ctx.skills).list({ scope: who })
  ctx.skills.register({ name: 'ordinary-skill', source: 'runtime', description: 'Ordinary session', content: 'Example' })
  const fetch = ctx.connection.createSharedFetchHandler('/api')
  const transport = (path, init) => fetch.fetch(new Request(new URL(path, 'http://localhost'), init), ctx.connection.browserPeer)
  const store = new SessionSettings(agent.id, transport)
  try {
    await store.load()
    const included = include(agent)
    assert.deepEqual(names(await catalog(agent)), [designer])
    await assertScope(agent, base)
    const first = requests.at(-1).messages.find(m => m.source?.kind === 'skill-catalog')
    assert.deepEqual(names(first.source.entries), [designer])
    assert(!JSON.stringify(requests.at(-1).messages).includes('https://json-schema.org/draft/2020-12/schema'))
    const loaded = await execute(agent, 'skill', { name: designer })
    assert.equal(loaded.isError, false, JSON.stringify(loaded.error))
    assert.equal(loaded.value.content.trim(), skillBody)
    assert.equal((await execute(agent, 'skill', { name: 'ordinary-skill' })).isError, true)
    await send(agent, `/${designer} 设计交互卡片`)
    const invoked = requests.at(-1).messages.filter(m => m.source?.kind === 'skill-invocation')
    assert.equal(invoked.length, 1)
    assert.equal(invoked[0].source.name, designer)
    assert(invoked[0].content[0].text.includes(skillBody))
    included.register(definition(late))
    agent.ctx.tools.register(definition('late_direct'))
    ctx.tools.register(definition('late_global'))
    agent.ctx.systemPrompt.tools(() => ({ schemas: [schema('subagent'), schema('list_subagent_models'), schema(cua)] }))
    const raw = await ctx.systemPrompt.assemble({ scope: agent })
    assert(raw.tools.some(t => t.name === independent))
    assert.equal(raw.tools.filter(t => t.name === 'subagent').length, 2)
    await store.load({ models: [route] })
    await assertScope(agent, base)
    assert.equal((await execute(agent, 'list_subagent_models')).isError, true)
    for (const name of [cua, direct, late, 'late_direct']) {
      const result = await execute(agent, name)
      assert.equal(result.isError, true, name)
      assert.equal(result.error.info?.code, 'UNKNOWN_TOOL', name)
    }
    for (const denied of [cua, direct, late, 'late_direct', 'list_subagent_models']) {
      assert(!policyCalls.includes(denied), `denied name must not reach approval policy: ${denied}`)
    }
    assert.deepEqual(executed, [])
    await store.load({ models: [route, route2] })
    await assertScope(agent, multi)
    assert.deepEqual(JSON.parse((await execute(agent, 'list_subagent_models')).value), [route, route2])
    assert(policyCalls.includes('list_subagent_models'))
    await store.load({ models: [route] })
    await assertScope(agent, base)
    assert.equal((await execute(agent, 'list_subagent_models')).isError, true)
    assert(ctx.tools.get('nexus_tasks', agent))
    assert.equal((await execute(agent, 'timeline_tree')).isError, true)
    assert.equal(ctx.tools.get('todo_write', agent), undefined)
    assert.equal((await execute(agent, 'todo_write', todo)).isError, true)
    assert.deepEqual(executed, [])

    // The worker has its own preset root; the parent can still receive its native notice.
    ctx.on('subagent/start', info => { if (info.parentSessionId === agent.id) include(ctx.agents.get(info.id)) })
    const respond = adapter.respond
    let workerTodo
    adapter.respond = async request => {
      if (request.sessionId !== agent.id) {
        const worker = ctx.agents.get(request.sessionId)
        assert.equal(ctx.tools.get('todo_write', worker), undefined)
        workerTodo = await execute(worker, 'todo_write', todo)
      }
      return respond(request)
    }
    const child = await spawn(agent, 'scope-worker')
    adapter.respond = respond
    assert.equal(workerTodo.isError, true)
    const worker = requests.find(r => r.sessionId === child.id)
    const childTools = names(worker.tools)
    assert.deepEqual(names(worker.messages.find(m => m.source?.kind === 'skill-catalog').source.entries), ['ordinary-skill'])
    const message = worker.tools.find(t => t.name === 'send_message').parameters.properties
    assert.deepEqual(message.reason.enum, ['blocker', 'decision'])
    assert(!('task_id' in message))
    assert(!JSON.stringify(worker.messages).includes(marker), 'Native planning text leaked to worker')
    for (const name of [...timeline, 'todo_write']) assert(!childTools.includes(name), name)
    assert(!worker.messages.some(m => m.source?.kind === 'todo-reminder'))
    for (const name of [cua, direct, 'read', 'write', 'edit', 'nexus_tasks', 'nexus_card', independent]) assert(childTools.includes(name), name)
    for (const name of ['ask_user_question', 'subagent', 'subagent_fork', 'nexus_template']) assert(!childTools.includes(name), name)
    assert.equal(requests.at(-1).sessionId, agent.id)
    assert.deepEqual(names(requests.at(-1).tools), base)
    const notices = requests.at(-1).messages.filter(m => m.source?.kind === 'subagent-settled')
    assert.equal(notices.length, 1)
    assert.equal(notices[0].source.senderSessionId, child.id)
    assert.equal(requests.at(-1).messages.filter(m => m.source?.kind === 'runtime-context').length, 1)
    assert.equal((await execute(agent, independent)).isError, true)
    await assertScope(agent, base)

    const manage = async args => {
      const result = await execute(agent, 'nexus_template', args)
      assert.equal(result.isError, false, JSON.stringify(result.error))
      return JSON.parse(result.value)
    }
    const template = { id: 'scope', name: 'Scope', description: 'Tool scope check', mode: 'display', sections: [],
      ui: [{ id: 'result', type: 'text', bind: 'summary' }] }
    const { revision } = await manage({ action: 'list' })
    const saved = await manage({ action: 'save', revision, template })
    assert.deepEqual((await manage({ action: 'read', id: template.id })).template, template)
    await manage({ action: 'remove', revision: saved.revision, id: template.id })
    assert(!(await manage({ action: 'list' })).templates.some(t => t.id === template.id))
  } finally {
    store.dispose()
    await handle.dispose()
  }

  const control = await createSession(ctx, 'standard-scope', 'standard')
  try {
    const other = control.agent
    const nativeStep = other.step
    const included = include(other)
    included.register(definition(late))
    const normal = names(read(other))
    assert(!normal.includes('nexus_template'))
    assert.deepEqual(names(await catalog(other)), ['ordinary-skill'])
    for (const name of [cua, direct, late, 'late_global', 'read', 'write', 'todo_write', ...timeline]) assert(normal.includes(name), name)
    await ctx.agentPresets.select(other, 'nexus')
    assert.deepEqual(names(await catalog(other)), [designer])
    assert.equal(ctx.tools.get('todo_write', other), undefined)
    assert.notEqual(other.step, nativeStep)
    if (!legacy) assert.deepEqual(names(read(other)), base)
    assert.equal((await execute(other, direct)).error.info?.code, 'UNKNOWN_TOOL')
    await ctx.agentPresets.select(other, 'standard')
    assert.deepEqual(names(await catalog(other)), ['ordinary-skill'])
    assert.equal(other.step, nativeStep)
    assert.deepEqual(await send(other), [...normal, independent].sort())
    assert(JSON.stringify(requests.at(-1).messages).includes(marker), 'Native planning text must return on preset switch')
    assert.equal((await execute(other, direct)).isError, false)
    assert.equal((await execute(other, 'timeline_tree')).isError, false)
    assert.equal((await execute(other, 'todo_write', todo)).isError, false)
    // The first completed assistant step ages the open list; the next should receive the reminder.
    await send(other)
    await send(other)
    assert(requests.at(-1).messages.some(m => m.source?.kind === 'todo-reminder'), 'Normal Todo reminders must survive preset changes')
    assert.deepEqual(executed, [direct, 'timeline_tree'])
  } finally { await control.dispose() }

  if (!legacy && (await ctx.agentPresets.list()).some(p => p.id === 'ptc')) {
    const ptc = await createSession(ctx, 'nexus-scope-ptc', 'nexus')
    const settings = new SessionSettings(ptc.agent.id, transport)
    try {
      await settings.load()
      await settings.load({ preset: 'ptc', models: [route] })
      const child = await spawn(ptc.agent, 'ptc-worker')
      const worker = requests.find(r => r.sessionId === child.id)
      assert(names(worker.tools).includes('run_code'))
      const sdk = worker.messages.filter(m => m.role === 'system').flatMap(m => m.content.map(b => b.text)).join('\n')
      for (const name of ['nexus_tasks', 'nexus_card', 'send_message']) {
        assert(sdk.includes(`tools.${name}: (args:`), name)
        assert(!sdk.includes(`tools.${name}: (args: unknown)`), name)
      }
      for (const name of [...timeline, 'todo_write', 'nexus_template']) assert(!sdk.includes(`tools.${name}:`), name)
    } finally { settings.dispose(); await ptc.dispose() }
  }
  console.log(`DSH ${version}: actual Nexus requests and headers ${base.length} -> ${base.length} -> ${multi.length} -> ${base.length}. PTC, late tools and duplicate schemas excluded. Timeline and Todo isolation, worker, wake and control OK.`)
}
