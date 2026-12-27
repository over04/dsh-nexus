// dsh-plugin-tools compat exec --version 0.4.0-alpha.2 --offline -- node scripts/runtime-smoke.mjs --experience
// dsh-plugin-tools compat exec --version 0.4.0-alpha.2 --offline -- node --expose-internals scripts/runtime-smoke.mjs --hot-update
import assert from 'node:assert/strict'
import { cp, mkdir, mkdtempDisposable, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { SessionSettings } from '../src/client/store.ts'
import { effortOptions, modelGroups, targetFor } from '../src/client/models.ts'
import { createTask } from './session-smoke.mjs'

const sessionsOnly = process.argv.includes('--sessions')
const communicationOnly = process.argv.includes('--communication')
const liveBoard = process.argv.includes('--board-live')
const capacityOnly = process.argv.includes('--capacity')
const experienceOnly = process.argv.includes('--experience')
const hotUpdate = process.argv.includes('--hot-update')
let standardProgress = false
const shell = process.platform === 'win32' ? 'pwsh' : 'bash'
assert(process.env.DSH_CLI, 'Run with dsh-plugin-tools compat exec --offline')
const host = createRequire(process.env.DSH_CLI)
const load = name => import(pathToFileURL(host.resolve('@deepseek-ai/' + name)))
const { version } = host('@deepseek-ai/dsh/package.json')
await using temp = await mkdtempDisposable(join(tmpdir(), 'nexus-smoke-'))
process.env.DSH_HOME = join(temp.path, 'dsh')
process.env.DSH_AGENTS_HOME = join(temp.path, 'agents')

const { Context } = await load('cordis')
const { default: Loader } = await load('cordis-plugin-loader')
const { default: Group } = await load('cordis-plugin-group')
const { composeEntries, loadOverlayPatches } = await load('dsh-app-boot')
const { auditRows } = await load('dsh-agent-preset-registry')
const { LlmAdapter, createUserMessage } = await load('dsh-llm')
const { ModelController } = await load('dsh-api-settings-controller')
const { SessionController } = await load('dsh-api-session-controller')
process.env.DSH_INSTALL_DIR = fileURLToPath(new URL('../', pathToFileURL(process.env.DSH_CLI)))
const connection = await load('dsh-client-connection')
const route = { provider: 'offline', model: 'worker' }
const route2 = { provider: 'offline', model: 'worker-fast' }
const web = host('@deepseek-ai/dsh-web-app/package.json')
const hasPtc = web.dsh.bundle.patch.includes('./presets/ptc.patch.yml')
const target = web.dsh.bundle.patch.includes('./presets/chat.patch.yml') ? 'chat' : 'minimal'
const catalogOf = ctx => ctx.modelController?.catalog() ?? SessionController.prototype.modelCatalog.call({ ctx })
const settlements = async session => (await (session.readEvents?.() ?? session.snapshotEvents()))
  .filter(e => e.type === 'user/message' && e.data.source.kind === 'subagent-settled').map(e => e.data)
const assertNoModelGrants = ctx => {
  const policy = ctx.subagentModelSelection
  if (policy.allowedRoutes) assert.equal(policy.allowedRoutes(), undefined)
  else assert.deepEqual(policy.current(), { enabled: false, allowedModels: [] })
}

function entries() {
  const layers = [
    'base/cordis.patch.yml', 'web-app/cordis.patch.yml',
    'web-app/presets/standard.patch.yml', `web-app/presets/${target}.patch.yml`,
    ...(hasPtc ? ['web-app/presets/ptc.patch.yml'] : []),
  ].map(file => loadOverlayPatches('smoke', host.resolve('@deepseek-ai/dsh-' + file)))
  layers.push(loadOverlayPatches('smoke', fileURLToPath(new URL('../cordis.patch.yml', import.meta.url))))
  const ids = new Set([
    'timer', 'agent-default-model', 'llm', 'session', 'user-questions', 'agent', 'session-data-persisted', 'session-persistence-jsonl',
    'working-directory', 'session-projection', 'storage', 'storage-json', 'storage-domain',
    'subprocess', 'sandbox', 'sandbox-policy', 'ptc-runtime',
    ...(experienceOnly ? ['shell-env', `${shell}-sandbox`] : []),
    ...(sessionsOnly ? ['working-directory-context', 'harness-dev-context'] : []),
    ...(communicationOnly || liveBoard ? ['session-query-sqlite'] : []),
    'commands', 'token-meter', 'subagent', 'subagent-spawn-in-process', 'web', 'tools',
    'tool-registry-native', 'tool-executor-native', 'system-prompt', 'agent-loop', 'skill',
    'agent-preset-registry', 'subagent-model-selection-settings', 'preset-standard', `preset-${target}`,
    ...(hasPtc ? ['preset-ptc'] : []),
    'dsh-nexus', 'preset-nexus',
  ])
  const rows = composeEntries(layers).filter(row => ids.has(row.id))
  rows.push({ id: 'fs', name: experienceOnly ? '@deepseek-ai/dsh-fs-sandbox' : '@deepseek-ai/dsh-fs-local', config: { cwd: temp.path } })
  // Exercise the shipped policy and enforcing providers in the disposable workspace, not a user profile.
  if (experienceOnly) rows.find(row => row.id === 'sandbox-policy').config = { mode: 'workspace-write', workspaceRoot: temp.path }
  rows.find(row => row.id === 'storage-json').config = { root: join(temp.path, 'storage') }
  rows.find(row => row.id === 'session-persistence-jsonl').config = { root: join(temp.path, 'sessions') }
  rows.find(row => row.id === 'agent-default-model').config = { provider: route.provider, model: 'coordinator' }
  if (capacityOnly) rows.find(row => row.id === 'subagent').config = { maxActiveSubagents: 1 }
  rows.find(row => row.id === 'subagent-model-selection-settings').config = { enabled: false, allowedModels: [] }
  const standard = rows.find(row => row.id === 'preset-standard').config
  const groupedControls = standard.plugins.find(row => row.id === 'delegation')?.config?.find(row => row.id === 'tool-subagent-control')
  const scopeTools = process.argv.includes('--tool-scope') ? ['tool-todo', 'tool-skill'] : []
  standard.plugins = standard.plugins.filter(row => ['persona', 'agent-instructions', 'time-context', 'tool-fs', 'tool-ask-user', 'tool-subagent',
    ...scopeTools,
    ...(experienceOnly ? [`tool-${shell}`] : []),
    ...(communicationOnly ? ['progress-updates', 'tool-subagent-control'] : [])].includes(row.id))
  if (communicationOnly && groupedControls && !standard.plugins.some(row => row.id === groupedControls.id)) {
    standard.plugins.push(groupedControls)
  }
  standardProgress = standard.plugins.some(row => row.id === 'progress-updates')
  if (sessionsOnly) standard.plugins.push({ id: 'tool-subagent-control', name: '@deepseek-ai/dsh-tool-subagent-control' })
  if (hasPtc) {
    const ptc = rows.find(row => row.id === 'preset-ptc').config
    ptc.plugins = ptc.plugins.filter(row => ['persona', 'time-context', 'tool-fs', 'tool-ask-user', 'tool-registry-ptc', 'tool-executor-ptc',
      ...scopeTools].includes(row.id))
  }
  if (scopeTools.length) for (const row of rows.filter(r => r.id === 'preset-standard' || r.id === 'preset-ptc')) {
    row.config.plugins.find(p => p.id === 'tool-todo').config.reminder = { enabled: true, intervalSteps: 1 }
  }
  if (target === 'minimal') {
    const minimal = rows.find(row => row.id === 'preset-minimal').config
    minimal.plugins = minimal.plugins.filter(row => row.id !== 'persistent-shell')
  }
  rows.find(row => row.id === 'dsh-nexus').name = import.meta.resolve('dsh-nexus')
  if (hotUpdate) rows.push({ id: 'hmr', name: '@deepseek-ai/dsh-hmr', config: { root: [] } })
  return rows
}

class Offline extends LlmAdapter {
  step = 0
  seenToolsBySession = []
  ptcAttempted = false

  async listModels(provider) {
    return [route.model, route2.model, 'worker-ptc', 'coordinator', 'spare'].map((id, i) => ({
      provider, id, name: i < 2 ? 'Worker' : id,
      ...(i === 0 ? { badge: { text: 'v1', tone: 'info' }, inputModalities: ['text', 'image'] } : {}),
    }))
  }

  async resolveModel(provider, id) {
    const reasoning = id === route.model ? { efforts: [{ id: 'deep', name: 'Deep' }, { id: 'fast', name: 'Quick' }], defaultEffort: 'fast' } : undefined
    return { provider, id, name: id, ...(reasoning ? { reasoning } : {}) }
  }

  async *stream(request) {
    const { model, tools } = request
    if (model === 'coordinator') {
      this.seenToolsBySession.push((tools ?? []).map(t => t.name).sort())
    }
    let block
    if (this.respond) {
      block = await this.respond(request)
      if (block.type === 'finish') { yield block; return }
    } else if (model === 'coordinator' && this.step === 0) {
      this.step = 1
      block = {
        type: 'tool-call', id: 'smoke-dispatch', name: 'subagent',
        arguments: JSON.stringify({ description: 'Offline inspect', prompt: 'Reply OK', name: 'reader', task_id: this.taskId }),
      }
    } else if (model === 'worker-ptc' && !this.ptcAttempted) {
      this.ptcAttempted = true
      block = {
        type: 'tool-call', id: 'ptc-tools', name: 'run_code',
        arguments: JSON.stringify({
          description: 'Inspect the worker tool bindings',
          code: [
            "const names = new Set(Object.keys(tools))",
            "inspect(['write', 'edit', 'nexus_tasks', 'ask_user_question', 'nexus_card', 'subagent'].map(n => n + ':' + names.has(n)).join(';'))",
            "inspect(await tools.nexus_tasks({ action: 'update', progress: 50, note: 'PTC milestone' }))",
          ].join('\n'),
        }),
      }
    } else {
      block = { type: 'text', text: model + ' OK' }
    }
    yield { type: 'block-start', index: 0, blockType: block.type }
    yield block.type === 'tool-call'
      ? { type: 'tool-call-delta', index: 0, id: block.id, name: block.name, argumentsDelta: block.arguments }
      : { type: 'text-delta', index: 0, text: block.text }
    yield { type: 'block-end', index: 0, block }
    yield { type: 'finish', reason: { kind: block.type === 'tool-call' ? 'tool-calls' : 'stop' } }
  }
}

async function verify(ctx, agent, adapter) {
  const presets = ctx.agentPresets
  assert.equal(presets.composedPreset(agent.ctx), 'nexus')
  assert.equal(presets.presetForSession(agent.session), 'nexus')

  // Simulate third-party and legacy global tools to verify Nexus hides them from the coordinator.
  const stubTool = name => ({
    name, host: 'independent', description: 'stub ' + name,
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    output: { schema: { type: 'string' }, render: () => [{ type: 'text', text: 'ok' }] },
    isConcurrencySafe: () => true,
    execute: async () => 'ok',
  })
  const removeTask = ctx.tools.register(stubTool('task_create'))
  const removeTimeline = ctx.tools.register(stubTool('timeline_tree'))
  const removeThirdParty = ctx.tools.register(stubTool('third_party_tool'))

  assert(ctx.tools.get('subagent', agent))
  assert(ctx.tools.get('send_message', agent))
  assert(ctx.tools.get('interrupt_agent', agent))
  assert(ctx.tools.get('list_agents', agent))
  assert(ctx.tools.get('nexus_tasks', agent))
  assert.equal(ctx.tools.get('list_subagent_models', agent), undefined)
  assert.equal(ctx.tools.get('wait_agent', agent), undefined)
  assert.equal(ctx.tools.get('ask_user_question', agent), undefined)
  assert.equal(ctx.tools.get('task_create', agent), undefined)
  assert.equal(ctx.tools.get('timeline_tree', agent), undefined)
  assert.equal(ctx.tools.get('third_party_tool', agent), undefined)
  const removeLate = ctx.tools.register(stubTool('late_third_party_tool'))
  assert.equal(ctx.tools.get('late_third_party_tool', agent), undefined)
  removeTask(); removeTimeline(); removeThirdParty(); removeLate()

  const handler = ctx.connection.createSharedFetchHandler('/api')
  const transport = (path, init) => handler.fetch(new Request(new URL(path, 'http://localhost'), init), ctx.connection.browserPeer)
  const store = new SessionSettings(agent.id, transport)
  await store.load()
  assert.equal(store.snapshot().data?.preset, 'standard')
  const request = async (change, status = 200, sessionId = agent.id) => {
    const url = new URL('http://localhost/api/nexus/dispatch')
    url.searchParams.set('sessionId', sessionId)
    const response = await handler.fetch(new Request(url, change && {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId, ...change }),
    }), ctx.connection.browserPeer)
    const body = await response.json()
    assert.equal(response.status, status, JSON.stringify(body))
    return body
  }
  const initial = await request()
  assert.equal(initial.preset, 'standard')
  assert.equal(initial.locked, false)
  assert(!('allowed' in initial))
  assertNoModelGrants(ctx)
  const before = agent.model.current()
  const catalog = await catalogOf(ctx)
  assert.deepEqual(catalog.failures, [])
  const state = { ...catalog, status: 'ready' }
  const groups = modelGroups(state, '', value => String(value), 'Account')
  const available = groups.flatMap(g => g.models)
  const options = () => targetFor(store, store.snapshot().data, state, key => key, false)
  const choose = async (edit) => { assert.equal(await options().change(edit), undefined) }
  assert(available.length > 4)
  assert.deepEqual(modelGroups(state, 'wkr-f', String, 'Account')[0].models[0].route, route2)
  assert.equal(available[0].badge, 'v1')
  assert.deepEqual(available[1].route, route2)
  const images = store.imageRoutes(catalog.groups)
  assert.equal(store.imageRoutes(catalog.groups), images)
  assert.deepEqual(await images, [route])
  assert.deepEqual(effortOptions(initial, state, String), [])
  assert.equal((await request({ revision: initial.revision, preset: 'nexus' }, 422)).error, 'preset')

  // Use the settings panel's model actions. No subagent model authorization is configured.
  await choose({ kind: 'toggle', route: available[0].route })
  assert.deepEqual(store.snapshot().data.models, [route])
  assert.deepEqual(effortOptions(store.snapshot().data, state, String).map(level => level.id), ['deep', 'fast'])
  await choose({ kind: 'toggle', route: available[1].route })
  assert.deepEqual(await ctx.nexusDispatch.models(agent), [route, route2])
  assert.deepEqual(effortOptions(store.snapshot().data, state, String), [])
  await assert.rejects(ctx.nexusDispatch.start(agent, { description: 'Not selected', prompt: 'No', ...available[2].route }, new AbortController().signal), /model-unavailable/)
  assert.deepEqual(agent.model.current(), before)
  assert(ctx.tools.get('list_subagent_models', agent))
  assert.equal(store.snapshot().data.reasoningEffort, undefined)
  await request({ revision: store.snapshot().data.revision, reasoningEffort: 'deep' }, 422)

  // [H3] Verify a brand-new Nexus session inheriting 2 global models sees list_subagent_models on Turn 1 immediately.
  const turn1Check = await createSession(ctx, 'nexus-turn1', 'nexus')
  try {
    adapter.seenToolsBySession = []
    adapter.step = 99 // reply stop directly so we capture Turn 1 tools
    turn1Check.agent.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'Ping' }] }))
    await turn1Check.agent.whenIdle()
    assert(adapter.seenToolsBySession[0]?.includes('list_subagent_models'), `Turn 1 tools missing list_subagent_models: ${JSON.stringify(adapter.seenToolsBySession)}`)
  } finally {
    await turn1Check.dispose()
    adapter.step = 0
  }

  // Drop back to 1 model: list_subagent_models hides again.
  await choose({ kind: 'toggle', route: route2 })
  await choose({ kind: 'effort', route, effort: 'deep' })
  assert.equal(store.snapshot().data.reasoningEffort, 'deep')
  assert.equal(ctx.tools.get('list_subagent_models', agent), undefined)
  const saved = store.snapshot().data
  assert.equal((await request({ revision: initial.revision, preset: target }, 409)).error, 'stale')
  assert.equal((await request({ revision: saved.revision, models: [{ provider: 'unlisted', model: 'worker' }] }, 422)).error, 'models')

  const next = await createSession(ctx, 'nexus-next', 'standard')
  try {
    assert(ctx.tools.get('read', next.agent))
    await presets.select(next.agent, 'nexus')
    assert.equal(ctx.tools.get('read', next.agent), undefined)
    assert(ctx.tools.get('subagent', next.agent))
    const second = new SessionSettings(next.agent.id, transport)
    await second.load()
    const inherited = second.snapshot().data
    assert.equal(inherited.preset, 'standard')
    assert.deepEqual(inherited.models, [route])
    assert.equal(inherited.reasoningEffort, 'deep')
    assert.equal(inherited.locked, false)
    await second.load({ preset: target })
    assert.equal(second.snapshot().data.preset, target)
    assert.equal((await request()).preset, 'standard')
    await presets.select(next.agent, 'standard')
    assert(ctx.tools.get('read', next.agent))
    assert.equal((await request(undefined, 409, next.agent.id)).error, 'session')
    second.dispose()
  } finally {
    await next.dispose()
  }

  // Delegate using an adapter-specific effort not hard-coded by the UI.
  let child, result
  const end = Promise.withResolvers()
  ctx.on('subagent/start', info => {
    const live = ctx.agents.get(info.id)
    if (live && info.parentSessionId === agent.id) child = {
      id: live.id,
      mounted: presets.composedPreset(live.ctx),
      selection: live.model.current(),
      recorded: presets.presetForSession(live.session),
      canRead: !!ctx.tools.get('read', live),
      canWrite: !!ctx.tools.get('write', live),
      canEdit: !!ctx.tools.get('edit', live),
      canManageTasks: !!ctx.tools.get('nexus_tasks', live),
      canAskUser: !!ctx.tools.get('ask_user_question', live),
      directory: ctx.workingDirectory.get(live.session),
      canDelegate: !!ctx.tools.get('subagent', live),
    }
  })
  ctx.on('subagent/end', info => { if (info.parentSessionId === agent.id) end.resolve(info) })
  ctx.on('tools/result', (exec, outcome) => { if (exec.name === 'subagent') result = outcome })
  adapter.taskId = await createTask(ctx, agent, 'Offline inspect')
  agent.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'Inspect workspace' }] }))
  await agent.whenIdle()
  assert.deepEqual(result?.value, { kind: 'activation', name: 'reader' }, JSON.stringify(result?.error))
  assert(child, 'spawn did not publish a child')
  assert.equal(child.mounted, 'standard')
  assert.equal(child.recorded, 'standard')
  assert.deepEqual(child.selection, { ...route, reasoningEffort: 'deep' })
  assert.equal(agent.model.current().model, 'coordinator')
  assert.equal(child.canRead, true)
  assert.equal(child.canWrite, true)
  assert.equal(child.canEdit, true)
  assert.equal(child.canManageTasks, true)
  assert.equal(child.directory, ctx.workingDirectory.get(agent.session))
  assert.equal(child.canAskUser, false)
  assert.equal(child.canDelegate, false)
  const info = await end.promise
  assert.equal(info.id, child.id)
  assert.equal(info.parentSessionId, agent.id)
  assert.equal(info.stopReason, 'completed')
  assert.equal(info.lastAssistantMessage[0].text, 'worker OK')
  await agent.whenIdle()

  // Coordinator system instructions stay in place; worker outcomes are never prompt providers.
  const assembled = await ctx.systemPrompt.assemble({ scope: agent, agent, session: agent.session })
  assert.equal(assembled.sections.length, 1)
  assert.equal(assembled.sections[0].name, 'deployment:persona-prefix')
  const prompt = assembled.sections[0].text
  assert.match(prompt, /nexus_tasks.*task_id/i)
  assert.match(prompt, /reuse|reusing/i)
  assert.match(prompt, /idle agents.*assign.*send_message.*task ID.*do not spawn without slots/i)
  assert.match(prompt, /before every reply to the user.*description.*available catalog.*plain text only if no card is suitable/is)
  assert.match(prompt, /nexus_card with ask.*interactive card.*deliver.*display card.*deliver only when the reply can end the turn/is)
  assert.match(prompt, /completion notice.*assignment once.*end your turn.*do not poll/i)
  assert.doesNotMatch(prompt, /without repeating (it )?in prose/i)
  if (process.argv.includes('--prompt-evidence')) {
    console.log(prompt.split('\n').filter(line => /before every reply to the user|nexus_card with ask|do not spawn without slots/i.test(line)).join('\n'))
  }
  const cardCatalog = assembled.contexts.find(c => c.name === 'nexus:catalog')?.text
  assert.deepEqual(JSON.parse(cardCatalog.split('\n').at(-1)), { phases: [], cards: [] })
  const notices = await settlements(agent.session)
  assert.equal(notices.length, 1)
  assert.equal(notices[0].source.senderSessionId, child.id)
  assert(notices[0].content.some(block => block.text === 'worker OK'))
  assert.equal((await request()).locked, true)
  assert.equal((await request({ revision: saved.revision, preset: target }, 409)).error, 'locked')

  // Verify native PTC bindings and the coordinator-only boundary together.
  if (hasPtc) {
    const ptcSession = await createSession(ctx, 'nexus-ptc', 'nexus')
    try {
      const ptcStore = new SessionSettings(ptcSession.agent.id, transport)
      await ptcStore.load()
      await ptcStore.load({ preset: 'ptc', models: [{ provider: route.provider, model: 'worker-ptc' }] })
      let ptcRunOutput = ''
      const ptcEnd = Promise.withResolvers()
      ctx.on('tools/result', (exec, outcome) => {
        if (exec.name === 'run_code') ptcRunOutput = JSON.stringify(outcome)
      })
      ctx.on('subagent/end', ev => { if (ev.parentSessionId === ptcSession.agent.id) ptcEnd.resolve(ev) })
      const act = await ctx.nexusDispatch.start(
        ptcSession.agent,
        { description: 'PTC tools', prompt: 'Inspect available tools', name: 'ptc-reader', taskId: await createTask(ctx, ptcSession.agent, 'PTC tools') },
        new AbortController().signal,
      )
      assert.deepEqual(act, { kind: 'activation', name: 'ptc-reader' })
      const ptcInfo = await ptcEnd.promise
      assert.equal(ptcInfo.stopReason, 'completed')
      await ptcSession.agent.whenIdle()
      assert.match(ptcRunOutput, /write:true;edit:true;nexus_tasks:true;ask_user_question:false;nexus_card:true;subagent:false/)
      const { tasks } = await ctx.nexusDispatch.tasks(ptcSession.agent, { action: 'list' }, new AbortController().signal)
      assert.equal(tasks[0].note, 'PTC milestone', ptcRunOutput)
      assert.equal(tasks[0].status, 'completed')
      ptcStore.dispose()
    } finally {
      await ptcSession.dispose()
    }
  }

  // Returning from the other sessions remounts the bar and refreshes the library revision.
  await store.refresh()
  await choose({ kind: 'parent' })
  assert.equal(store.snapshot().data.followParent, true)
  assert.deepEqual(store.snapshot().data.models, [])
  assert.equal(store.snapshot().data.reasoningEffort, undefined)
  assert.equal(store.snapshot().data.locked, true)
  store.dispose()
  console.log(`DSH ${version}: ${available.length} catalog entries with no model grants; filtered search, multi-select, constrained tools, worker/deep and unchanged coordinator -> OK`)
}

function createSession(ctx, sessionId, agentPreset, cwd = temp.path) {
  return ctx.agents.create({
    sessionId, meta: { cwd, agentPreset },
    agentOptions: { provider: route.provider, model: 'coordinator' },
    setup: async scope => { await ctx.agentPresets.mount(scope, agentPreset) },
  })
}

async function verifyWorkspaceInstructions(ctx, adapter) {
  const parent = join(temp.path, 'workspace-instructions')
  const fixture = 'Nexus workspace instruction fixture.'
  const outside = 'Outside the project boundary.'
  for (const name of ['with-file', 'without-file']) {
    await mkdir(join(parent, name, '.git'), { recursive: true })
  }
  await writeFile(join(parent, 'AGENTS.md'), outside)
  await writeFile(join(parent, 'with-file', 'AGENTS.md'), fixture)
  const previous = adapter.respond
  try {
    for (const preset of ['standard', 'nexus']) {
      for (const name of ['without-file', 'with-file']) {
        const { agent, dispose } = await createSession(ctx, `${preset}-${name}`, preset, join(parent, name))
        try {
          const instructions = messages => messages.filter(message => message.source?.kind === 'agent-instructions')
          const requests = []
          adapter.respond = request => { requests.push(request.messages); return { type: 'text', text: 'OK' } }
          for (const input of ['First request', 'Second request']) {
            agent.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: input }] }))
            await agent.whenIdle()
          }
          const log = await (agent.session.readEvents?.() ?? agent.session.snapshotEvents())
          const persisted = instructions(log.filter(event => event.type === 'user/message').map(event => event.data))
          const expected = name === 'with-file' ? 1 : 0
          assert.equal(requests.length, 2, `${preset}/${name} model requests`)
          for (const messages of [persisted, ...requests.map(instructions)]) {
            assert.equal(messages.length, expected, `${preset}/${name} workspace instruction count`)
            if (expected) {
              const [message] = messages
              assert.equal(message.source.baseline, true)
              assert.deepEqual(message.source.changes.map(change => change.path), ['AGENTS.md'])
              const text = message.content.map(block => block.text).join('\n')
              assert(text.includes(fixture))
              assert(!text.includes(outside))
            }
          }
        } finally {
          await dispose()
        }
      }
    }
  } finally {
    adapter.respond = previous
  }
}

async function withHost(run) {
  const ctx = new Context()
  try {
    await ctx.plugin(Loader, { baseUrl: pathToFileURL(process.env.DSH_CLI).href })
    ctx.loader.builtins.group = Group
    if (connection.inject.includes('credentials')) await ctx.plugin((await load('dsh-credentials-local')).default)
    await ctx.plugin(connection)
    // Real harness-dev-context plugin; advertise a local fixture URL, never start a web server.
    if (sessionsOnly) ctx.provide('webApp', { getAdvertisedUrl: () => 'http://127.0.0.1:12345/' })
    await ctx.loader.root.update(entries())
    const { failed, pending } = await auditRows(ctx.loader)
    assert.deepEqual([...failed, ...pending], [])
    for (const preset of await ctx.agentPresets.list()) assert(!preset.broken, preset.broken)
    const adapter = new Offline()
    ctx.llm.registerAdapter([route.provider], adapter)
    if (ModelController) await ctx.plugin(ModelController)
    await run(ctx, adapter)
  } finally {
    await ctx.fiber.dispose()
  }
}

async function verifyCapacity(ctx, adapter) {
  const nexus = await createSession(ctx, 'nexus-capacity', 'nexus')
  const standard = await createSession(ctx, 'standard-capacity', 'standard')
  const { agent } = nexus
  const api = ctx.connection.createSharedFetchHandler('/api')
  const store = new SessionSettings(agent.id, (path, init) =>
    api.fetch(new Request(new URL(path, 'http://localhost'), init), ctx.connection.browserPeer))
  const gate = Promise.withResolvers()
  const signal = new AbortController().signal
  adapter.respond = async request => {
    if (request.model === route.model) await gate.promise
    return { type: 'text', text: 'OK' }
  }
  const native = (parent, name) => ctx.subagents.startActivation({
    parent, name, label: name, provider: 'spawn', agentOptions: route, delivery: 'caller', signal,
    prompt: [{ type: 'text', text: 'Wait' }],
  })
  try {
    await store.load()
    await store.load({ models: [route], dispatchLimit: 2 })
    assert.equal(store.snapshot().error, undefined)
    const control = await native(standard.agent, 'control')
    const names = ['first', 'second']
    const ids = await Promise.all(names.map(name => createTask(ctx, agent, name)))
    const { results } = await ctx.tools.execute({
      agent, signal,
      calls: names.map((name, i) => ({
        type: 'tool-call', id: name, name: 'subagent', arguments: JSON.stringify({ name, description: name, prompt: 'Wait', task_id: ids[i] }),
      })),
    })
    for (const { result } of results) assert(!result.isError, JSON.stringify(result.error))
    assert.deepEqual(results.map(row => row.result.value.name).sort(), ['first', 'second'])
    assert.deepEqual(ctx.subagents.capacityOf(agent), { running: 2, limit: 1 })
    assert.deepEqual(ctx.subagents.capacityOf(standard.agent), { running: 1, limit: 1 })
    for (const parent of [standard.agent, agent]) {
      await assert.rejects(native(parent, 'extra'), { code: 'ACTIVATION_LIMIT_REACHED' })
    }
    await assert.rejects(ctx.nexusDispatch.start(agent, { description: 'Over', prompt: 'Stop' }, signal), /dispatch limit/i)
    gate.resolve()
    await control.result
    await ctx.subagents.waitForTreeWork(agent)
    await agent.whenIdle()
    assert.equal(ctx.subagents.capacityOf(agent).running, 0)
    assert.deepEqual(ctx.nexusDispatch.budget(agent.id), { used: 2, limit: 2 })
    const notices = await settlements(agent.session)
    assert.equal(notices.length, 2)
    assert.equal(new Set(notices.map(m => m.source.senderSessionId)).size, 2)
    assert(notices.every(m => m.source.stopReason === 'completed' && m.content.some(block => block.text === 'OK')))
    console.log(`DSH ${version}: Nexus started 2 concurrent workers with host limit 1; native limit, session budget and settlement OK`)
  } finally {
    gate.resolve()
    store.dispose()
    await ctx.subagents.drainDescendants([agent, standard.agent])
    await Promise.all([nexus.dispose(), standard.dispose()])
  }
}

async function verifyHotUpdate(ctx, adapter) {
  const current = await createSession(ctx, 'hot-resident', 'nexus')
  const normal = await createSession(ctx, 'hot-control', 'standard')
  const { agent } = current
  const read = ctx.tools.get('read', normal.agent)
  const checkControl = () => {
    assert.equal(ctx.tools.get('read', normal.agent), read)
    assert.equal(ctx.tools.get('nexus_tasks', normal.agent), undefined)
  }
  let fresh
  const ready = Promise.withResolvers(), resume = Promise.withResolvers()
  adapter.respond = async request => {
    if (request.sessionId !== agent.id) {
      ready.resolve(ctx.agents.get(request.sessionId))
      await resume.promise
    }
    return { type: 'text', text: 'OK' }
  }
  try {
    assert(read)
    const before = ctx.tools.get('nexus_tasks', agent)
    assert(before)
    const id = await createTask(ctx, agent, 'Survive the update')
    const signal = new AbortController().signal
    await ctx.nexusDispatch.start(agent, { name: 'live', description: 'Live task', prompt: 'Reply OK', taskId: id }, signal)
    const worker = await ready.promise
    const previousTool = ctx.tools.get('nexus_tasks', worker)
    assert(previousTool)
    // Ask the shipped HMR planner about all loaded Nexus modules, not just the host entry.
    const entry = import.meta.resolve('dsh-nexus')
    const roots = [fileURLToPath(new URL('.', entry))]
    const changed = new Set(ctx.hmr.profileModules(roots))
    assert(changed.has(entry))
    const plan = await ctx.hmr.planReplacement(changed, roots)
    assert.deepEqual(plan.pending, [])
    assert(plan.fibers.size > 0)

    // As in Plugin Manager, drop both rows before loading the next package. Keep both Agents alive.
    const ids = ['preset-nexus', 'dsh-nexus']
    const fibers = ids.map(key => ctx.loader.resolve(key).fiber)
    for (const key of ids) ctx.loader.remove(key)
    await Promise.all(fibers.map(fiber => fiber.await()))
    assert.equal(ctx.tools.getRegistration('nexus_tasks', agent), undefined)
    checkControl()
    const replacement = join(temp.path, 'lib', 'nexus-next.mjs')
    await cp(new URL(entry), replacement)
    await cp(new URL('../skills/', entry), join(temp.path, 'skills'), { recursive: true })
    for (const row of entries().filter(row => ids.includes(row.id))) {
      if (row.id === 'dsh-nexus') row.name = pathToFileURL(replacement).href
      await ctx.loader.create(row)
    }
    const { failed, pending } = await auditRows(ctx.loader)
    assert.deepEqual([...failed, ...pending], [])
    assert.notEqual(ctx.tools.get('nexus_tasks', agent), before)
    assert(ctx.tools.get('nexus_tasks', worker))
    assert.notEqual(ctx.tools.get('nexus_tasks', worker), previousTool)
    assert.equal(ctx.tools.get('subagent', worker), undefined)
    const status = async () => (await ctx.nexusDispatch.tasks(agent, { action: 'list' }, signal)).tasks[0].status
    assert.equal(await status(), 'running')
    resume.resolve()
    await ctx.subagents.waitForTreeWork(agent)
    await agent.whenIdle()
    assert.equal(await status(), 'completed')
    fresh = await createSession(ctx, 'hot-new', 'nexus')
    for (const caller of [agent, fresh.agent]) {
      const skills = ctx.agentPresets.serviceFor(caller, 'skills')
      const designer = await skills.get('nexus-card-designer', { scope: caller })
      assert.equal(designer.path, join(temp.path, 'skills', designer.name, 'SKILL.md'))
      assert(ctx.tools.get('subagent', caller))
      assert.equal(ctx.tools.get('read', caller), undefined)
      const { results: [{ result }] } = await ctx.tools.execute({
        agent: caller, signal: new AbortController().signal,
        calls: [{ type: 'tool-call', id: 'check', name: 'nexus_tasks', arguments: JSON.stringify({ action: 'list' }) }],
      })
      assert(!result.isError, JSON.stringify(result.error))
      assert.deepEqual(JSON.parse(result.value).tasks.map(task => task.id), caller === agent ? [id] : [])
    }
    checkControl()
    console.log(`DSH ${version}: no pending HMR modules; existing and new Nexus sessions, task persistence and standard mode OK`)
  } finally {
    resume.resolve()
    await Promise.all([fresh?.dispose(), current.dispose(), normal.dispose()])
  }
}

async function main() {
  if (hotUpdate) return withHost(verifyHotUpdate)
  if (liveBoard) {
    const { verifyLiveBoard } = await import('./experience-smoke.mjs')
    return verifyLiveBoard({ withHost, createSession, route, cwd: temp.path, version })
  }
  if (experienceOnly) {
    const { verifyExperience } = await import('./experience-smoke.mjs')
    return withHost((ctx, adapter) => verifyExperience({ ctx, adapter, createSession, createUserMessage, route, version, cwd: temp.path, shell }))
  }
  if (capacityOnly) return withHost(verifyCapacity)
  if (communicationOnly) {
    const { verifyCommunication } = await import('./session-smoke.mjs')
    return withHost((ctx, adapter) => verifyCommunication({ ctx, adapter, createSession, createUserMessage, route, version, standardProgress }))
  }
  if (process.argv.includes('--model-http')) {
    const { verifyModelHttp } = await import('./model-http-smoke.mjs')
    return verifyModelHttp({ withHost, createSession, load, route, version, catalogOf, assertNoModelGrants })
  }
  if (process.argv.includes('--tool-scope')) {
    const { verifyToolScope } = await import('./tool-scope-smoke.mjs')
    return withHost((ctx, adapter) => verifyToolScope({ ctx, adapter, load, createSession, createUserMessage, route, route2, version }))
  }
  if (sessionsOnly) {
    const { verifySessions } = await import('./session-smoke.mjs')
    return verifySessions({ withHost, createSession, createUserMessage, route, version })
  }
  await withHost(async (ctx, adapter) => {
    await verifyWorkspaceInstructions(ctx, adapter)
    const handle = await createSession(ctx, 'nexus-smoke', 'nexus')
    try {
      await verify(ctx, handle.agent, adapter)
    } finally {
      await handle.dispose()
    }
  })
}

const deadline = Promise.withResolvers()
using timer = setTimeout(() => deadline.reject(new Error('Nexus run timed out')), 25_000)
await Promise.race([main(), deadline.promise])
