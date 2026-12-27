// Run through runtime-smoke.mjs --sessions; all model responses are local, event-driven fixtures.
import assert from 'node:assert/strict'

const text = text => ({ type: 'text', text })
const finish = (kind, extra = {}) => ({ type: 'finish', reason: { kind, ...extra } })
let nextCall = 0
const call = (name, args) => ({ type: 'tool-call', name, id: `call-${++nextCall}`, arguments: JSON.stringify(args) })
const snapshots = events => events.filter(e => e.type === 'user/message' && e.data.source.kind === 'runtime-context')
const contexts = request => request.messages.filter(m => m.source?.kind === 'runtime-context')
const notices = request => request.messages.filter(m => m.source?.kind === 'subagent-settled')
const readEvents = session => session.readEvents?.() ?? session.snapshotEvents()
const user = (events, value) => events.find(e => e.type === 'user/message' && e.data.source.kind === 'user' && e.data.content[0].text === value)
const large = 'Large user message for a real DSH compaction. '.repeat(185)
const answer = 'Verified result.\n' + 'evidence:actual '.repeat(30) + 'end-of-proof'

export async function createTask(ctx, agent, title) {
  const signal = new AbortController().signal
  const tasks = args => ctx.nexusDispatch.tasks(agent, args, signal)
  const { revision } = await tasks({ action: 'list', limit: 1 })
  const { changes } = await tasks({ action: 'create', revision, title })
  return changes[0].id
}

function checkSnapshot(message, version) {
  assert.equal(message.source.kind, 'runtime-context')
  const sections = new Map(message.source.sections.map(s => [s.name, s.text]))
  for (const key of ['working-directory:current', 'harness:source', 'app:web-surface', 'subagent:identity', 'smoke:optional', 'smoke:required']) {
    assert(sections.get(key), `missing ${key}: ${[...sections.keys()]}`)
  }
  assert.equal(sections.get('smoke:optional'), `optional:${version}`)
  assert.equal(sections.get('smoke:required'), `required:${version}`)
  assert.deepEqual([...sections.keys()].filter(key => key.startsWith('nexus:')), ['nexus:dispatch-limit', 'nexus:catalog'])
  assert.deepEqual(JSON.parse(sections.get('nexus:catalog').split('\n').at(-1)), { phases: [], cards: [] })
  assert.match(sections.get('nexus:dispatch-limit'), /unlimited/)
  assert(!message.content.some(b => b.text?.includes('Worker ledger:')))
}

function scenarios(ctx, adapter, createUserMessage) {
  const calls = new Map()
  const actions = new Map()
  const children = []
  const clock = { value: 1 }
  for (const [index, kind] of ['optional', 'required'].entries()) {
    ctx.systemPrompt.context({
      name: 'smoke:' + kind, order: 300 + index, required: index === 1,
      text: () => `${kind}:${clock.value}`,
    })
  }
  ctx.on('subagent/start', info => { children.push(info) })
  const next = (id, ...replies) => {
    const queue = actions.get(id) ?? []
    queue.push(...replies)
    actions.set(id, queue)
  }
  const seen = id => calls.get(id) ?? []
  adapter.respond = async request => {
    const key = request.purpose === 'compaction' ? 'compact' : request.sessionId
    const requests = seen(key)
    requests.push(request)
    calls.set(key, requests)
    const action = actions.get(key)?.shift() ?? (request.model === 'worker' ? clock.worker : undefined)
    if (action) return typeof action === 'function' ? action(request) : action
    return text(key === 'compact' ? 'Local checkpoint.' : 'OK')
  }
  const send = async (agent, input) => {
    agent.followup(createUserMessage({ source: { kind: 'user' }, content: [text(input)] }))
    await agent.whenIdle()
    const events = await readEvents(agent.session)
    const end = events.findLast(event => event.type === 'turn/end')
    assert.equal(end?.data.reason.kind, 'completed', JSON.stringify(end?.data))
    assert(user(events, input))
    return events
  }
  const engine = agent => {
    const service = ctx.agentPresets.serviceFor(agent, 'compaction')
    assert(service, 'Nexus compaction service missing')
    return service
  }
  return { calls, next, seen, send, clock, children, engine }
}

async function configureWorker(ctx, agent, route, board) {
  const handler = ctx.connection.createSharedFetchHandler('/api')
  const write = data => handler.fetch(new Request('http://localhost/api/nexus/dispatch', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sessionId: agent.id, ...data }),
  }), ctx.connection.browserPeer)
  const response = await write({ revision: 0, models: [route] })
  const settings = await response.json()
  assert.equal(response.status, 200, JSON.stringify(settings))
  if (board) {
    const configured = await write({ revision: settings.revision, libraryRevision: settings.library.revision, board })
    assert.equal(configured.status, 200, await configured.text())
  }
}

// Native tools, delivery, persistence and cold continuation; only model replies are scripted.
export async function verifyCommunication({ ctx, adapter, createSession, createUserMessage, route, version, standardProgress }) {
  // Legacy tool masks require every denied global name even in this minimal host.
  const removePlanningTools = typeof ctx.tools.setRoot === 'function' ? []
    : ['timeline_tree', 'timeline_tasks', 'timeline_pull', 'timeline_read', 'timeline_reply'].map(name => ctx.tools.register({
      name, host: 'independent', description: name, parameters: { type: 'object', properties: {} },
      output: { schema: { type: 'string' }, render: () => [] }, execute: () => assert.fail('Unexpected planning tool'),
    }))
  const handle = await createSession(ctx, 'nexus-communication', 'nexus')
  const { agent } = handle
  const reviewReady = Promise.withResolvers()
  const sent = Promise.withResolvers()
  const done = Promise.withResolvers()
  const starts = [], deliveries = [], workerRequests = []
  const deliveryErrors = []
  const phase = { name: '复核新任务', description: '检查新任务结果' }
  const signal = new AbortController().signal
  const tasks = args => ctx.nexusDispatch.tasks(agent, args, signal)
  const list = () => tasks({ action: 'list' })
  let oldTask, newTaskId
  const delegate = async (name, prompt, details = {}) => call('subagent', {
    name, prompt, description: name, task_id: await createTask(ctx, agent, name), ...details,
  })
  const send = (agent, message, task_id) => call('send_message', { agent, message, task_id })
  const contains = (messages, value) => messages.some(m => m.content.some(b => b.text === value))
  try {
    await configureWorker(ctx, agent, route, { phases: [phase] })
    ctx.on('subagent/start', ({ id }) => starts.push(id))
    ctx.on('tools/result', (run, result) => {
      if (run.name !== 'send_message') return
      deliveries.push([run.arguments.agent, !result.isError])
      if (result.isError) deliveryErrors.push([run.arguments.agent, result.error?.message])
    })
    let stage = 0, reviewerStep = 0, writerStep = 0
    adapter.respond = async request => {
      if (request.sessionId === agent.id) {
        const received = notices(request)
        if (stage === 0) {
          const sendTool = request.tools.find(tool => tool.name === 'send_message')
          assert.equal(sendTool.parameters.properties.task_id.type, 'string')
          assert(!sendTool.parameters.required.includes('task_id'))
          stage++
          return delegate('probe', 'Inspect')
        }
        if (stage === 1 && contains(received, 'Finding A')) { stage++; return delegate('review', 'Review A') }
        if (stage === 2) {
          await reviewReady.promise
          stage++
          return delegate('writer', 'Implement A', { verification: 'Review A only', persistent_tests: 'none' })
        }
        if (stage === 3 && contains(received, 'Choose A or B?') && contains(received, 'Reviewed')) {
          const book = await list()
          oldTask = book.tasks.find(task => task.title === 'writer')
          assert.equal(oldTask.status, 'completed')
          const created = await tasks({ action: 'create', revision: book.revision, title: 'Apply decision' })
          newTaskId = created.changes[0].id
          await tasks({ action: 'assign', revision: created.revision, id: newTaskId, owners: ['writer'] })
          stage++
          return send('writer', 'Choose A', newTaskId)
        }
        if (stage === 4 && contains(received, 'Done A')) { done.resolve(request); return text('Summary') }
        return finish('stop')
      }
      workerRequests.push(request)
      const { self } = ctx.subagents.namesOf(ctx.agents.get(request.sessionId))
      if (self === 'probe') return text('Finding A')
      if (self === 'review') {
        if (reviewerStep++) return text('Reviewed')
        reviewReady.resolve()
        await sent.promise
        return call('list_agents', {})
      }
      switch (++writerStep) {
        case 1: return send('lead', 'Routine progress')
        case 2: return call('send_message', { agent: agent.id, message: 'Need decision', reason: 'decision' })
        case 3: return send('probe', 'Wake idle reader')
        case 4: return send('review', 'Check field A')
        case 5: sent.resolve(); return text('Choose A or B?')
        case 6: {
          const { tasks } = await list()
          assert(contains(request.messages, `Nexus task ID: ${newTaskId}`))
          const scope = contexts(request).at(-1).source.sections.find(s => s.name === 'nexus:collaboration')
          assert.deepEqual(JSON.parse(scope.text.split('\n').at(-1)).task, { id: newTaskId, title: 'Apply decision' })
          assert.deepEqual(tasks.find(task => task.id === oldTask.id), oldTask)
          const active = tasks.find(task => task.id === newTaskId)
          assert.equal(active.status, 'running')
          assert.equal(active.runs[0].agentId, request.sessionId)
          assert.notEqual(active.runs[0].runId, oldTask.runs[0].runId)
          return call('nexus_tasks', { action: 'update', phase: phase.name })
        }
        default: return text('Done A')
      }
    }
    agent.followup(createUserMessage({ source: { kind: 'user' }, content: [text('Implement the change')] }))
    const last = await done.promise
    await agent.whenIdle()
    assert.deepEqual(deliveries, [['lead', false], [agent.id, true], ['probe', false], ['review', true], ['writer', true]], JSON.stringify(deliveryErrors))
    assert.equal(starts.length, 4)
    assert.equal(starts[2], starts[3])
    assert.equal(ctx.nexusDispatch.budget(agent.id).used, 3)
    assert.equal(notices(last).length, 4)
    assert.equal(new Set(notices(last).map(m => m.id)).size, 4)
    assert.equal(notices(last).filter(m => m.source.senderSessionId === starts[2]).length, 2)
    const alerts = last.messages.filter(m => m.source?.kind === 'agent-message')
    assert.equal(alerts.length, 1)
    assert(contains(alerts, 'Need decision'))
    assert.match(JSON.stringify(last.messages), /completion notice.*assignment once.*end your turn.*do not poll/i)
    assert(contains(workerRequests.findLast(r => r.sessionId === starts[1]).messages, 'Check field A'))
    assert(contains(workerRequests.at(-1).messages, 'Choose A'))
    const handler = ctx.connection.createSharedFetchHandler('/api')
    const response = await handler.fetch(new Request('http://localhost/api/nexus/dispatch?view=live&sessionId=' + encodeURIComponent(agent.id)), ctx.connection.browserPeer)
    assert.equal(response.status, 200)
    const { messages, tasks: book, activity } = await response.json()
    assert.deepEqual(book.tasks.find(task => task.id === oldTask.id), oldTask)
    const next = book.tasks.find(task => task.id === newTaskId)
    assert.equal(next.status, 'completed')
    assert.equal(next.phase, phase.name)
    assert.deepEqual(next.runs.map(run => [run.agentId, run.status]), [[starts[2], 'completed']])
    const reports = activity.events.filter(event => event.phase === phase.name)
    assert.deepEqual(reports.map(event => event.taskId), [newTaskId])
    assert.deepEqual(messages.map(m => [m.from, m.to, m.text]), [
      [starts[2], agent.id, 'Need decision'],
      [starts[2], starts[1], 'Check field A'], [agent.id, starts[2], 'Choose A'],
    ])
    assert.equal(new Set(messages.map(m => m.id)).size, 3)
    for (const req of workerRequests) {
      const messages = JSON.stringify(req.messages)
      assert.doesNotMatch(messages, /When you finish, use send_message|Send the user a 1–2 sentence update/)
      assert.match(messages, /active peers.*lead only for blockers or decisions.*final reply/i)
      assert.match(messages, /work only on your assigned branch.*update without id or version/i)
      assert(req.tools.some(t => t.name === 'nexus_tasks'))
    }
    const control = await createSession(ctx, 'communication-control', 'standard')
    try {
      const baseline = await ctx.systemPrompt.assemble({ scope: control.agent, agent: control.agent })
      if (standardProgress) assert(baseline.sections.some(s => s.name === 'behavior:progress-updates' && s.text))
      assert(baseline.contexts.some(s => s.name === 'subagent:identity' && s.text.includes('send_message')))
      assert(!ctx.tools.get('send_message', control.agent).parameters.properties.task_id)
    } finally { await control.dispose() }
    console.log(`DSH ${version}: worker escalation and peer delivery, explicit continuation, phase and settlement OK.`)
  } finally {
    reviewReady.resolve()
    sent.resolve()
    await ctx.subagents.drainDescendants([agent])
    await handle.dispose()
    for (const remove of removePlanningTools) remove()
  }
}

async function runWorker(ctx, agent, s, active) {
  const { next, clock, seen, send, children } = s
  const id = agent.id
  const name = active ? 'active-reader' : 'idle-reader'
  const entered = Promise.withResolvers()
  const release = Promise.withResolvers()
  const ended = Promise.withResolvers()
  const off = ctx.on('subagent/end', info => { if (info.parentSessionId === id) ended.resolve(info) })
  clock.worker = async () => {
    entered.resolve()
    await release.promise
    return active ? finish('max-tokens') : text(answer)
  }
  const initial = clock.value
  const task_id = await createTask(ctx, agent, name)
  next(id, call('subagent', { description: 'Offline inspection', prompt: 'Inspect the workspace', name, task_id }), async () => {
    clock.value++
    if (active) {
      await entered.promise
      release.resolve()
      await ended.promise
    }
    return finish('stop')
  }, text('Coordinator resumed'))
  try {
    const events = await send(agent, (active ? 'Active' : 'Idle') + large)
    if (!active) {
      await entered.promise
      assert.equal(agent.status, 'idle')
      assert.equal(seen(id).length, 2)
      assert.equal(seen(id).flatMap(notices).length, 0)
      assert.equal(snapshots(events).length, 1)
      release.resolve()
    }
    const info = await ended.promise
    await agent.whenIdle()
    const history = await readEvents(agent.session)
    const reason = active ? 'max-tokens' : 'completed'
    assert.equal(info.stopReason, reason)
    assert.equal(children.filter(c => c.parentSessionId === id).length, 1)
    assert.equal(seen(id).length, 3, `no automatic continuation: ${seen(id).length} parent requests`)
    for (const req of seen(id)) {
      assert.equal(contexts(req).length, 1)
      checkSnapshot(contexts(req)[0], initial)
      const persona = req.messages.filter(m => m.role === 'system').flatMap(m => m.content).find(b => /nexus_tasks.*task_id/.test(b.text ?? ''))
      assert(persona)
      assert.match(persona.text, /completion notice.*assignment once.*end your turn.*do not poll/i)
    }
    const worker = seen(info.id)[0]
    const collaboration = contexts(worker)[0].source.sections.find(s => s.name === 'nexus:collaboration')
    assert.match(collaboration.text, /work only on your assigned branch.*update without id or version/is)
    assert.equal(JSON.parse(collaboration.text.split('\n').at(-1)).task.id, task_id)
    for (const name of ['write', 'edit', 'nexus_tasks', 'nexus_card']) assert(worker.tools.some(t => t.name === name), name)
    assert(!worker.tools.some(t => ['ask_user_question', 'subagent'].includes(t.name)))
    const notice = notices(seen(id)[2])
    assert.equal(notice.length, 1)
    assert.equal(notice[0].source.senderSessionId, info.id)
    assert.equal(notice[0].source.stopReason, reason)
    if (!active) assert(notice[0].content.some(b => b.text === answer))
    assert.equal(history.filter(e => e.type === 'turn/start').length, active ? 1 : 2)
    assert.equal(history.filter(e => e.type === 'user/message' && e.data.source.kind === 'subagent-settled').length, 1)
    assert(!history.some(e => e.type === 'user/message' && e.data.source.kind === 'agent-message'))
    assert.equal(history.findLast(e => e.type === 'assistant/message').data.message.content[0].text, 'Coordinator resumed')
    assert.equal(snapshots(history).length, 1)
  } finally {
    release.resolve()
    off()
    delete clock.worker
  }
}

async function afterCompaction(agent, s, input, expected) {
  const count = s.children.length
  const before = s.seen(agent.id).length
  const history = await s.send(agent, input)
  assert.equal(s.seen(agent.id).length, before + 1)
  assert.equal(s.children.length, count)
  assert.equal(snapshots(history).length, expected)
  const last = s.seen(agent.id).at(-1)
  assert.equal(notices(last).length, 0)
  assert(!JSON.stringify(last.messages).includes('end-of-proof'))
  return history
}

async function verifyCompaction(ctx, agent, s) {
  const { clock, next, send, seen } = s
  const engine = s.engine(agent)
  const compact = () => engine.compactNow(agent, new AbortController().signal)
  next('compact', () => { throw new Error('Offline summary error') })
  await assert.rejects(compact())
  const cancel = new AbortController()
  next('compact', () => { cancel.abort(); return text('cancelled') })
  await assert.rejects(engine.compactNow(agent, cancel.signal))
  clock.value++
  const afterFailures = await send(agent, 'After failed and cancelled compaction')
  assert.equal(afterFailures.filter(e => e.type === 'compaction/end' && e.data.error !== undefined).length, 2)
  assert.equal(snapshots(afterFailures).length, 1)

  // An ordinary attempt retry must not reopen admission, even if a required provider changes.
  const onRetry = async (event, next) => {
    const failure = event.failure ?? event.reason?.failure
    if (event.agent === agent && failure?.message === 'Offline retry') {
      clock.value++
      return { kind: 'retry' }
    }
    return next()
  }
  const retryError = ctx.on('agent/request-error', onRetry)
  const retryFinish = ctx.on('agent/request-finish', onRetry)
  try {
    const n = seen(agent.id).length
    next(agent.id, finish('error', { failure: { code: 'UNKNOWN', message: 'Offline retry' } }), text('Retried'))
    const history = await send(agent, 'Retry once')
    assert.equal(seen(agent.id).length - n, 2)
    assert.equal(snapshots(history).length, 1)
  } finally { retryError(); retryFinish() }

  assert(await compact())
  clock.value++
  const input = 'Continue after compaction. ' + large
  const history = await afterCompaction(agent, s, input, 2)
  const admitted = snapshots(history).at(-1)
  checkSnapshot(admitted.data, clock.value)
  const req = seen(agent.id).at(-1)
  assert.equal(contexts(req).length, 1)
  checkSnapshot(contexts(req)[0], clock.value)
  assert(JSON.stringify(req.messages).includes('Local checkpoint.'))

  // Compact only the long user message, leaving the equally-valued snapshot on the live tail.
  const position = user(history, input).seq
  assert(position < admitted.seq)
  let pending = true
  const off = ctx.on('agent/pre-step', async (event, next) => {
    if (event.agent === agent && pending) {
      pending = false
      const compacted = await engine.compactRegion(position, position, agent, event.signal)
      assert.deepEqual(compacted.shadowedSeqs, [position])
    }
    return next()
  })
  try {
    const refreshed = await send(agent, 'After partial compaction')
    assert.equal(pending, false)
    assert.equal(snapshots(refreshed).length, 3)
    const actual = contexts(seen(agent.id).at(-1))
    assert.equal(actual.length, 2)
    assert.deepEqual(actual[0].source.sections, actual[1].source.sections)
    assert.notEqual(actual[0].id, actual[1].id)
    clock.value++
    assert.equal(snapshots(await send(agent, 'Ordinary followup')).length, 3)
  } finally { off() }
}

async function comparePreset(ctx, createSession, s) {
  const handle = await createSession(ctx, 'ordinary-control', 'standard')
  const { agent } = handle
  try {
    const native = agent.runtimeContext.project
    await ctx.agentPresets.select(agent, 'nexus')
    assert.notEqual(agent.runtimeContext.project, native)
    await ctx.agentPresets.select(agent, 'standard')
    assert.equal(agent.runtimeContext.project, native)
    assert(!ctx.tools.get('nexus_tasks', agent))
    assert.equal(snapshots(await s.send(agent, 'Other preset first')).length, 1)
    s.clock.value++
    assert.equal(snapshots(await s.send(agent, 'Other preset second')).length, 2)
    assert.equal(contexts(s.seen(agent.id).at(-1)).length, 2)
  } finally { await handle.dispose() }
}

async function verifyDispatchLimit(ctx, agent, s) {
  const handler = ctx.connection.createSharedFetchHandler('/api')
  let revision = 0
  const update = async dispatchLimit => {
    const response = await handler.fetch(new Request('http://localhost/api/nexus/dispatch', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId: agent.id, revision, dispatchLimit }),
    }), ctx.connection.browserPeer)
    assert.equal(response.status, 200)
    const data = await response.json()
    revision = data.revision
    assert.equal(data.dispatchLimit, dispatchLimit ?? undefined)
    return data.dispatchCount
  }
  const read = () => new Map(contexts(s.seen(agent.id).at(-1)).at(-1).source.sections.map(row => [row.name, row.text]))
  assert.equal(await update(1), 0)
  assert.equal(s.seen(agent.id).length, 0)
  await s.send(agent, 'Budget start')
  assert.match(read().get('nexus:dispatch-limit'), /: 1[.]/)
  assert.equal(read().get('nexus:dispatch-balance'), 'New-worker slots left: 1.')
  const signal = new AbortController().signal
  const settled = Promise.withResolvers()
  const off = ctx.on('subagent/end', info => { if (info.parentSessionId === agent.id) settled.resolve() })
  try {
    const taskId = await createTask(ctx, agent, 'Read')
    const result = await ctx.nexusDispatch.start(agent, { name: 'last-slot', description: 'Read', prompt: 'Offline check', taskId }, signal)
    assert.equal(result.remaining, 0)
    await settled.promise
    await agent.whenIdle()
    await assert.rejects(ctx.nexusDispatch.start(agent, { description: 'Over', prompt: 'Stop' }, signal), /dispatch limit/i)
  } finally { off() }
  assert.equal(snapshots(await readEvents(agent.session)).length, 1)
  const before = s.seen(agent.id).length
  assert.equal(await update(4), 1)
  assert.equal(await update(3), 1)
  assert.equal(s.seen(agent.id).length, before)
  assert.equal(agent.status, 'idle')
  assert.equal(snapshots(await s.send(agent, 'Read edited budget. ' + large)).length, 1)
  assert.deepEqual(ctx.nexusDispatch.budget(agent.id), { limit: 3, used: 1 })
  assert.match(read().get('nexus:dispatch-limit'), /: 1[.]/)
  assert(await s.engine(agent).compactNow(agent, signal))
  assert.equal(snapshots(await s.send(agent, 'Budget after compaction. ' + large)).length, 2)
  assert.match(read().get('nexus:dispatch-limit'), /: 3[.]/)
  assert.equal(read().get('nexus:dispatch-balance'), 'New-worker slots left: 2.')
  assert.equal(snapshots(await s.send(agent, 'Same limit')).length, 2)
  assert.equal(await update(null), 1)
  assert.equal(snapshots(await s.send(agent, 'Unlimited again')).length, 2)
  assert.match(read().get('nexus:dispatch-limit'), /: 3[.]/)
  assert(await s.engine(agent).compactNow(agent, signal))
  assert.equal(snapshots(await s.send(agent, 'Unlimited after compaction')).length, 3)
  assert.match(read().get('nexus:dispatch-limit'), /unlimited/)
  assert(!read().has('nexus:dispatch-balance'))
  console.log('Nexus dispatch limit: edits take effect immediately but refresh the snapshot only after compaction.')
}

export async function verifySessions({ withHost, createSession, createUserMessage, route, version }) {
  const id = 'nexus-resumable'
  await withHost(async (ctx, adapter) => {
    const s = scenarios(ctx, adapter, createUserMessage)
    const handle = await createSession(ctx, id, 'nexus')
    try {
      await configureWorker(ctx, handle.agent, route)
      await runWorker(ctx, handle.agent, s, false)
      await verifyCompaction(ctx, handle.agent, s)
      await ctx.sessions.flush(handle.agent.session)
    } finally { await handle.dispose() }
    const active = await createSession(ctx, 'nexus-active', 'nexus')
    try {
      await runWorker(ctx, active.agent, s, true)
    } finally { await active.dispose() }
    await comparePreset(ctx, createSession, s)
    const limited = await createSession(ctx, 'nexus-budget', 'nexus')
    try { await verifyDispatchLimit(ctx, limited.agent, s) } finally { await limited.dispose() }
  })

  // Start a new Cordis host over the same temporary JSONL and storage-domain records.
  await withHost(async (ctx, adapter) => {
    const s = scenarios(ctx, adapter, createUserMessage)
    s.clock.value = 90
    const resume = () => ctx.agents.resume({
      resumeSessionId: id,
      agentOptions: { provider: route.provider, model: 'coordinator' },
      setup: async scope => { await ctx.agentPresets.mount(scope, 'nexus') },
    })
    const restored = await resume()
    try {
      await afterCompaction(restored.agent, s, 'After restart: ' + large, 3)
      assert.equal(s.children.length, 0)
      assert(await s.engine(restored.agent).compactNow(restored.agent, new AbortController().signal))
    } finally { await restored.dispose() }
    const pending = await resume()
    try {
      s.clock.value++
      const events = await afterCompaction(pending.agent, s, 'After compaction and restore', 4)
      checkSnapshot(snapshots(events).at(-1).data, s.clock.value)
      checkSnapshot(contexts(s.seen(id).at(-1)).at(-1), s.clock.value)
      assert.equal(s.children.length, 0)
    } finally { await pending.dispose() }
  })
  console.log(`DSH ${version}: idle completion resumed in turn 2; active max-tokens arrived in turn 1; one notice each. Runtime-context 1 -> failed/cancelled/retry 1 -> full 2 -> same-tail 3 -> restart 3 -> compact+resume 4; control 1 -> 2. No notification replay after compaction or restart.`)
}
