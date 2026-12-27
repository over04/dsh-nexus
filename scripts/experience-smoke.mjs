// --experience: real DSH loops, sandboxed tools, routes and durable events. Only model replies are scripted.
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { SessionSettings } from '../src/client/store.ts'
import { createLiveStore } from '../src/client/live-store.ts'
import { agentTime, boardSources, projectSession } from '../src/client/board-data.ts'
import { currentAssignment } from '../src/client/board-records.ts'
import { agentTimeline } from '../src/client/board-timeline.ts'
import { cardDefinition } from '../src/client/surfaces.ts'
import { defaultBoard } from '../src/phases.ts'
import { isTaskBook, taskSnapshot } from '../src/tasks.ts'
import { unknownCardMessage } from '../src/templates.ts'

const text = text => ({ type: 'text', text })
let next = 0
const call = (name, args) => ({ type: 'tool-call', id: `exp-${++next}`, name, arguments: JSON.stringify(args) })
const tasks = args => call('nexus_tasks', args)
const stop = () => ({ type: 'finish', reason: { kind: 'stop' } })
const status = session => session.readEvents?.() ?? session.snapshotEvents()
const catalogPrompt = req => req.messages.filter(m => m.source?.kind === 'runtime-context').at(-1)?.source.sections
  .find(s => s.name === 'nexus:catalog')?.text
const catalogData = req => JSON.parse(catalogPrompt(req).split('\n').at(-1))

function decision(taskId) {
  return [{
    taskId, question: 'Scope?', context: 'Choose scope', options: [
      { label: 'A', description: 'Keep the session setting', impact: ['Local'] },
      { label: 'B', description: 'Remove every setting', impact: ['Global'], excluded: 'Out of scope' },
      { label: 'C', description: 'Use preset defaults', impact: ['Preset'] },
    ],
  }, { taskId, question: 'Output?', context: 'Choose the detail level', options: [
      { label: 'Brief', description: 'Summary only', impact: ['Length'] },
      { label: 'Detailed', description: 'Include evidence', impact: ['Evidence'] },
  ] }]
}

function delivery(file) {
  return call('nexus_card', { action: 'deliver', cardId: 'case-one', data: { sections: {
    summary: { text: 'Reviewed.' },
    changes: { items: [{ title: 'Scope', text: 'Checked the value', file, line: 1 }] },
    files: { files: [{ path: file }] },
    boundary: { items: [{ title: 'Only A', text: 'Kept the current setting', reason: 'Local only' }] },
  } } })
}

// Exercise the client selectors against live native activations and a fresh host over the same storage.
export async function verifyLiveBoard({ withHost, createSession, route, cwd, version }) {
  const id = 'nexus-live-board', name = 'reader', phase = '核查范围'
  const signal = new AbortController().signal
  const input = join(cwd, 'evidence.txt')
  await writeFile(input, 'Review')
  let workerId, taskId, first
  async function view(ctx) {
    const api = ctx.connection.createSharedFetchHandler('/api')
    const response = await api.fetch(new Request(`http://localhost/api/nexus/dispatch?view=live&sessionId=${id}`), ctx.connection.browserPeer)
    assert.equal(response.status, 200)
    const [session] = boardSources({ ...await response.json(), sessionId: id }, 'Review')
    return projectSession(session, { query: '' }, 'Lead')
  }
  await withHost(async (ctx, adapter) => {
    const handle = await createSession(ctx, id, 'nexus')
    const { agent } = handle
    const api = ctx.connection.createSharedFetchHandler('/api')
    const store = new SessionSettings(id, (path, init) => api.fetch(new Request(new URL(path, 'http://localhost'), init), ctx.connection.browserPeer))
    const command = args => ctx.nexusDispatch.tasks(agent, args, signal)
    const create = async (title, extra) => {
      const { revision } = await command({ action: 'list' })
      const { changes } = await command({ action: 'create', title, revision, ...extra })
      return changes.at(-1).id
    }
    const ready = Promise.withResolvers(), release = Promise.withResolvers()
    adapter.respond = async req => {
      if (req.sessionId === id) return text('Received')
      if (taskId) { ready.resolve(req.sessionId); await release.promise }
      return text('Checked')
    }
    try {
      await store.load()
      await store.load({ models: [route] })
      await store.load({ board: { ...defaultBoard, phases: [{ name: phase, description: '核查文件' }] } })
      assert.equal(store.snapshot().error, undefined)
      const oldGoal = await create('Earlier goal', { kind: 'goal' })
      first = await create('Earlier review', { parentId: oldGoal })
      await ctx.nexusDispatch.start(agent, { taskId: first, name, description: 'Earlier review', prompt: 'Review' }, signal)
      await ctx.subagents.waitForTreeWork(agent)
      await agent.whenIdle()
      const parentId = await create('Current goal', { kind: 'goal' })
      taskId = await create('Current review', { parentId, owners: [name] })
      const resumed = await ctx.tools.execute({ agent, signal, calls: [call('send_message', { agent: name, message: 'Next', task_id: taskId })] })
      assert(!resumed.results[0].result.isError, JSON.stringify(resumed.results[0].result.error))
      workerId = await ready.promise
      const execute = async calls => (await ctx.tools.execute({ agent: ctx.agents.get(workerId), signal, calls })).results
      const read = () => call('read', { file_path: input })
      const [denied] = await execute([read()])
      assert.match(denied.result.error.message, /phase/i)
      const [report] = await execute([tasks({ action: 'update', phase, note: 'Reviewing', progress: 45 })])
      assert(!report.result.isError, JSON.stringify(report.result.error))
      for (let i = 0; i < 13; i++) {
        const reads = await execute(Array.from({ length: 30 }, read))
        assert.equal(reads.filter(row => !row.result.isError).length, 30)
      }
      const current = await view(ctx)
      const active = currentAssignment(current, workerId)
      assert.equal(active.parent.task.id, parentId)
      assert.deepEqual([active.row.task.id, active.row.progress, active.phase, active.note], [taskId, 45, phase, 'Reviewing'])
      release.resolve()
      await ctx.subagents.waitForTreeWork(agent)
      await agent.whenIdle()
    } finally { release.resolve(); store.dispose(); await handle.dispose() }
  })
  await withHost(async ctx => {
    const handle = await ctx.agents.resume({ resumeSessionId: id, agentOptions: { provider: route.provider, model: 'coordinator' },
      setup: async scope => { await ctx.agentPresets.mount(scope, 'nexus') } })
    try {
      const restored = await view(ctx), { activity } = restored.session
      assert.equal(currentAssignment(restored, workerId), undefined)
      assert.equal(activity.events.filter(event => !event.phase).length, 384)
      assert.deepEqual(activity.events.filter(event => event.phase).map(event => event.taskId), [taskId])
      const runs = restored.runs.get(workerId)
      assert.deepEqual(runs.map(r => r.taskId), [first, taskId])
      assert(runs.every(r => r.status === 'completed'))
      const { bars } = agentTimeline(restored.session, activity.sampledAt, restored.runs).rows.find(row => row.id === workerId)
      assert(bars.some(b => b.taskId === first && !b.phase))
      assert(bars.some(b => b.taskId === taskId && b.phase === phase))
      assert.equal(bars.reduce((sum, b) => sum + b.end - b.start, 0), agentTime(restored, workerId, activity.sampledAt))
    } finally { await handle.dispose() }
  })
  console.log(`DSH ${version}: live assignment, phase guard, 390 reads, two runs and timeline after restart OK`)
}

export async function verifyExperience({ ctx, adapter, createSession, createUserMessage, route, cwd, version, shell }) {
  const handle = await createSession(ctx, 'nexus-experience', 'nexus')
  const { agent } = handle
  const api = ctx.connection.createSharedFetchHandler('/api')
  const send = (path, init) => api.fetch(new Request(new URL(path, 'http://localhost'), init), ctx.connection.browserPeer)
  const store = new SessionSettings(agent.id, send)
  const feed = createLiveStore(send, () => true)
  const source = feed.source(agent.id)
  const awaiting = Promise.withResolvers(), workerDone = Promise.withResolvers(), delivered = Promise.withResolvers()
  const release = Promise.withResolvers(), failed = Promise.withResolvers()
  const wait = promise => Promise.race([promise, failed.promise])
  const requests = [], outcomes = []
  let firstId
  const off = source.subscribe(() => {
    const { update, error } = source.snapshot()
    if (error) failed.reject(new Error('Live read failed'))
    if (!update?.decision) return
    firstId ??= update.decision.id
    if (update.decision.id !== firstId) failed.reject(new Error('An unchanged decision reopened'))
    awaiting.resolve(update.decision)
  })
  ctx.on('tools/result', (run, result) => {
    if (run.name === 'nexus_card' && run.arguments?.cardId === 'review') {
      if (!result.isError || result.error.message !== unknownCardMessage) failed.reject(new Error('Expected an unknown-card failure'))
      return
    }
    if (result.isError) failed.reject(new Error(`${run.name}: ${result.error.message}`))
    outcomes.push({ name: run.name, agentId: run.agent?.id, value: result.value })
    if (run.name === 'nexus_card' && !result.isError && JSON.parse(result.value).terminal) delivered.resolve()
  })
  const latest = (id, name = 'nexus_tasks') => JSON.parse(outcomes.findLast(row => row.agentId === id && row.name === name).value)
  ctx.on('subagent/end', event => { if (event.parentSessionId === agent.id) workerDone.resolve(event) })
  const follow = input => agent.followup(createUserMessage({ source: { kind: 'user' }, content: [text(input)] }))
  const changes = async change => {
    await wait(store.load(change))
    assert.equal(store.snapshot().error, undefined, JSON.stringify(change))
    return store.snapshot().data
  }
  const live = async (compare = false) => {
    const response = await send(`/api/nexus/dispatch?view=live&sessionId=${agent.id}${compare ? '&compare=1' : ''}`)
    assert.equal(response.status, 200)
    return response.json()
  }
  try {
    assert.deepEqual((await changes()).library.templates, [])
    await changes({ models: [route] })
    const custom = { id: 'case-one', name: '验收卡片', description: '任务验收后说明工作结果', mode: 'display', sections: [
      { id: 'summary', kind: 'summary', title: '结论', limit: 100, required: true },
      { id: 'changes', kind: 'items', title: '改动', limit: 200, required: true },
      { id: 'files', kind: 'files', title: '文件', limit: 800, required: true },
      { id: 'boundary', kind: 'items', title: '范围', limit: 200, required: true },
      { id: 'telemetry', kind: 'telemetry', title: '验证', limit: 100, required: false },
    ], ui: [
      { id: 'summary-text', type: 'heading', bind: 'blocks.summary.text' },
      ...['agents', 'tasks'].map(bind => ({ id: bind, type: bind, bind })),
    ] }
    const form = { id: 'case-form', name: '验收选项', description: '确认验收方式', mode: 'interactive', sections: [], ui: [
      { id: 'pick', type: 'choices', bind: 'options', event: 'select', required: true },
      { id: 'note', type: 'input', bind: 'note', event: 'note', required: true },
      { id: 'send', type: 'submit', event: 'confirm' },
    ] }
    const progress = { id: 'case-work', name: '核查进度', description: '发布核查中的进度', mode: 'display', sections: [], ui: [
      { id: 'note', type: 'text', bind: 'summary' }, { id: 'progress', type: 'progress', bind: 'progress' },
    ] }
    const review = { name: '核查范围', description: '核对当前设置和改动' }
    const check = { name: '验证改动', description: '运行必要的检查' }
    const board = { ...defaultBoard, phases: [review, check] }
    adapter.respond = async req => { requests.push(req); return text('First observation. Second observation.') }
    follow('One short answer')
    await wait(agent.whenIdle())
    assert.equal(requests.length, 1)
    assert.deepEqual(catalogData(requests[0]), { phases: [], cards: [] })
    assert.doesNotMatch(catalogPrompt(requests[0]), /publish a matching card|report phases/i)
    assert(requests[0].tools.some(t => t.name === 'nexus_card'))
    assert(requests[0].tools.some(t => t.name === 'nexus_tasks'))
    assert(!requests[0].tools.some(t => ['wait_agent', 'get_subagent_result', 'read', 'write'].includes(t.name)))
    const assignment = requests[0].tools.find(t => t.name === 'subagent').parameters.properties
    assert(assignment.task_id && !assignment.mode && !assignment.isolation)

    // Consecutive template saves change the live catalog, not the current runtime snapshot.
    const { library } = await changes({ board })
    const templates = [custom, form, progress]
    let saved = 0
    adapter.respond = async req => {
      if (req.purpose === 'compaction') return text('Templates saved.')
      requests.push(req)
      if (saved === templates.length) return text('Done.')
      const revision = saved ? latest(agent.id, 'nexus_template').revision : library.revision
      return call('nexus_template', { action: 'save', revision, template: templates[saved++] })
    }
    follow('Save the templates')
    await wait(agent.whenIdle())
    assert.deepEqual((await changes()).library.templates, templates)
    assert.equal((await status(agent.session)).filter(e => e.type === 'user/message' && e.data.source?.kind === 'runtime-context').length, 1)
    assert.deepEqual(catalogData(requests.at(-1)), { phases: [], cards: [] })
    const engine = ctx.agentPresets.serviceFor(agent, 'compaction')
    assert(await engine.compactNow(agent, new AbortController().signal))

    const input = join(cwd, 'scope.ts'), file = join(cwd, 'review.cjs')
    await writeFile(input, 'export const scope = 1')
    let rootStep = 0, workerStep = 0, workerRequest, taskId, goalId, beforeReopen, earlyDelivery
    function coordinator(req) {
      switch (++rootStep) {
        case 1: {
          const { phases, cards } = catalogData(req)
          assert.deepEqual(phases, board.phases)
          assert.deepEqual(cards.map(({ schemaVersion, ...entry }) => {
            assert.match(schemaVersion, /^v1-[a-f0-9]{16}$/)
            return entry
          }), [custom, form, progress].map(({ id, name, description }) => ({ id, name, description })))
          const cardParameters = request => request.tools.find(t => t.name === 'nexus_card').parameters
          assert.deepEqual(cardParameters(req), cardParameters(requests[0]))
          return tasks({ action: 'list' })
        }
        case 2: return tasks({ action: 'create', revision: latest(agent.id).revision, kind: 'goal', title: 'Check scope' })
        case 3: {
          const { changes, revision } = latest(agent.id)
          assert.equal(changes.length, 1)
          goalId = changes[0].id
          return tasks({ action: 'create', revision, parentId: goalId, title: 'Review' })
        }
        case 4:
          taskId = latest(agent.id).changes.find(t => t.version === 1).id
          return call('nexus_card', { action: 'ask', cardId: form.id, questions: decision(taskId) })
        case 5: {
          const choice = latest(agent.id, 'nexus_card')
          assert.equal(choice.label, 'A')
          assert.equal(choice.related[0].label, 'Detailed')
          return call('subagent', { name: 'writer', task_id: taskId, description: 'Scoped review', prompt: 'Inspect the current setting.',
            verification: 'Only check review.cjs', persistent_tests: 'none' })
        }
        case 6:
          earlyDelivery = delivery(file)
          return earlyDelivery
        case 7: {
          const waiting = req.messages.find(m => m.role === 'tool' && m.source?.callId === earlyDelivery.id)
          assert.equal(waiting?.isError, false)
          assert.deepEqual(waiting.content, [text('尚未交付：仍有子代理结果待处理。')])
          return stop() // The child is still held. Only the native settlement can wake the parent.
        }
        case 8: {
          const notices = req.messages.filter(m => m.source?.kind === 'subagent-settled')
          assert.equal(notices.length, 1)
          assert.equal(notices[0].source.senderSessionId, workerRequest.sessionId)
          assert(notices[0].content.some(b => b.text === 'Checked'))
          const [again, ...related] = decision(taskId)
          again.options.reverse()
          return call('nexus_card', { action: 'ask', cardId: form.id, decision: { ...again, related } })
        }
        case 9: {
          const reused = latest(agent.id, 'nexus_card')
          assert.equal(reused.index, 2)
          assert.equal(reused.note, 'Keep it')
          assert.equal(reused.related[0].label, 'Detailed')
          return call('nexus_card', { action: 'read', cardId: custom.id })
        }
        case 10:
          assert.deepEqual(latest(agent.id, 'nexus_card').data.properties.sections.required, ['summary', 'changes', 'files', 'boundary'])
          return delivery(file)
        case 11: return tasks({ action: 'list', id: taskId })
        case 12: {
          const view = latest(agent.id)
          beforeReopen = view.revision
          assert.equal(view.tasks[0].status, 'completed')
          return tasks({ action: 'reopen', id: taskId, version: view.tasks[0].version, note: '复核新改动' })
        }
        case 13: return tasks({ action: 'history', from: beforeReopen })
        case 14: return call('nexus_card', { action: 'deliver', cardId: 'review' })
        case 15: return text('Reopened')
        default: throw new Error('Unexpected coordinator continuation')
      }
    }
    async function worker(req) {
      await release.promise
      switch (++workerStep) {
        case 1: {
          workerRequest = req
          const child = ctx.agents.get(req.sessionId)
          const policy = ctx.sandboxPolicy.resolve({ session: child.session })
          assert.equal(policy.mode, 'workspace-write')
          assert.equal(policy.workspaceRoot, ctx.sandboxPolicy.resolve({ session: agent.session }).workspaceRoot)
          assert.equal(ctx.workingDirectory.get(child.session), ctx.workingDirectory.get(agent.session))
          for (const name of ['nexus_tasks', 'nexus_card', 'read', 'write', shell]) assert(req.tools.some(t => t.name === name), name)
          assert(!req.tools.some(t => ['ask_user_question', 'subagent'].includes(t.name)))
          assert.deepEqual(req.tools.find(t => t.name === 'nexus_card').parameters.properties.action.enum, ['list', 'read', 'publish', 'update'])
          assert.match(JSON.stringify(req.messages), /核对当前设置和改动/)
          assert.match(JSON.stringify(req.messages), /publish a matching card on your task/i)
          assert(!JSON.stringify(req.messages).includes(form.id))
          const variants = req.tools.find(t => t.name === 'nexus_tasks').parameters.oneOf
          assert(variants.some(v => v.properties.phase?.type === 'string'))
          assert(!variants.some(v => v.properties.action.const === 'assign'))
          return tasks({ action: 'update', phase: review.name })
        }
        case 2: {
          const [receipt] = latest(req.sessionId).changes
          assert.deepEqual(receipt, { id: taskId, version: receipt.version })
          return tasks({ action: 'update', progress: 40 })
        }
        case 3: return call('read', { file_path: input })
        case 4: return call('write', { file_path: file, content: 'module.exports = 1' })
        case 5: return call('read', { file_path: file })
        case 6: return tasks({ action: 'update', phase: check.name })
        case 7: return call(shell, { description: 'Check the generated review file', command: 'node --check review.cjs' })
        case 8: {
          const check = outcomes.findLast(result => result.name === shell).value
          assert.equal(check.kind, 'foreground')
          assert.equal(check.exitCode, 0, JSON.stringify(check))
          assert.equal(check.sandbox?.mode, 'workspace-write')
          return call('nexus_card', { action: 'publish', taskId, cardId: progress.id, data: { summary: 'Working' } })
        }
        case 9: {
          const { publicationId } = latest(req.sessionId, 'nexus_card')
          assert(publicationId)
          return call('nexus_card', { action: 'update', publicationId, summary: 'Checked scope' })
        }
        case 10: {
          return text('Checked')
        }
        default: throw new Error('Unexpected worker continuation')
      }
    }
    adapter.respond = async req => {
      requests.push(req)
      try { return req.sessionId === agent.id ? coordinator(req) : await worker(req) }
      catch (error) { failed.reject(error); return stop() }
    }
    follow('Review a setting')
    const pending = await wait(awaiting.promise)
    assert.equal(pending.question, 'Scope?')
    assert.equal(pending.related[0].question, 'Output?')
    assert.deepEqual(pending.template, form)
    assert.match(catalogPrompt(requests.at(-1)), /验收卡片/)
    const answer = { id: pending.id, index: 0, note: 'Keep it', related: [{ index: 1, note: 'Include evidence' }] }
    await assert.rejects(feed.answer(agent.id, { ...answer, index: 1 }), /stale/)
    await assert.rejects(feed.answer(agent.id, { ...answer, related: [] }), /stale/)
    await wait(feed.answer(agent.id, answer))
    await wait(agent.whenIdle())
    assert.equal(rootStep, 7)
    const beforeSettlement = await status(agent.session)
    const waiting = beforeSettlement.find(e => e.type === 'tool/result' && e.data.message.source.callId === earlyDelivery.id)
    assert.deepEqual(waiting?.data.meta, {})
    assert(!beforeSettlement.some(e => e.type === 'tool/result' && e.data.meta?.nexusDelivery === 1))
    assert.deepEqual((await live()).cards, [])
    release.resolve()
    const child = await wait(workerDone.promise)
    assert.equal(child.stopReason, 'completed')
    await wait(delivered.promise)
    await wait(agent.whenIdle())
    assert.equal(rootStep, 10)
    const log = await status(agent.session)
    assert.equal(log.findLast(e => e.type === 'turn/end').data.reason.kind, 'completed')
    assert.equal(log.filter(e => e.type === 'user/message' && e.data.source?.kind === 'runtime-context').length, 2)
    assert.match(JSON.stringify(workerRequest.messages), /Verify only: Only check review\.cjs/)
    assert.match(JSON.stringify(workerRequest.messages), /verify temporarily; do not create persistent test files/i)
    assert.doesNotMatch(JSON.stringify(workerRequest.messages), /do not repeat successful checks/i)
    assert.equal(log.filter(e => e.type === 'user/message' && e.data.source?.kind === 'subagent-settled').length, 1)
    assert(!log.some(e => e.data.source?.kind === 'nexus-format'))
    const results = log.filter(e => e.type === 'tool/result' && e.data.meta?.nexusDelivery === 1)
    assert.equal(results.length, 1)
    const [result] = results
    assert(cardDefinition.match(result), 'A terminal card requires a host with concludeTurn and a live card surface')
    const state = cardDefinition.start({}, { event: structuredClone(result) })
    const card = cardDefinition.buildLocationData({ state }, 'turn').value
    assert.deepEqual(card.template, custom)
    assert.equal(card.blocks.files.files[0].kind, 'source')
    const { activity, tasks: book, config, cards, sessions } = await live(true)
    assert.deepEqual(config, board)
    assert.equal(cards.length, 1)
    assert.equal(cards[0].taskId, taskId)
    assert.equal(cards[0].authorId, child.id)
    assert.equal(cards[0].card.work.summary, 'Checked scope')
    assert.equal(cards[0].card.work.progress, 40)
    assert.deepEqual(sessions, []) // The isolated host has no workspace registry.
    assert(isTaskBook(book))
    assert.equal(book.tasks.length, 2)
    assert.equal(book.tasks.find(t => t.id === taskId).status, 'completed')
    const reported = book.history.find(row => row.actorId === child.id && row.reportedPhase === review.name)?.changes.find(task => task.id === taskId)
    assert.equal(reported?.status, 'running')
    assert.equal(reported.phase, review.name)
    assert.equal(reported.parentId, goalId)
    assert.deepEqual(reported.owners, [child.id])
    assert(book.history.some(row => row.actorId === child.id && row.changes.some(t => t.id === taskId && t.progress === 40)))
    assert.equal(activity.workers[0].id, child.id)
    assert.equal(activity.workers[0].status, 'completed')
    assert.deepEqual(activity.events.map(event => event.tool), ['nexus_tasks', 'read', 'write', 'read', 'nexus_tasks', shell])
    const reports = activity.events.filter(event => event.phase)
    assert.deepEqual(reports.map(e => e.phase), [review.name, check.name])
    assert.equal(reports[0].end, reports[1].start)
    // DSH can dispose the worker before sending its settlement notice.
    const settledAt = book.history.find(e => e.action === 'settle').at
    assert(activity.events.at(-1).end <= reports[1].end && reports[1].end <= settledAt)
    for (const event of reports) assert.equal(activity.durations[event.phase], event.end - event.start)
    assert(activity.events.every(event => event.agentId === child.id && event.taskId === taskId && event.end >= event.start))
    assert(activity.files.some(item => item.path.endsWith('review.cjs') && item.created && item.kind === 'source'))
    assert.equal(activity.events.at(-1).outcome, 'passed')
    assert.doesNotMatch(JSON.stringify(activity), /"(?:hints|checks|usage|warning|attempt|repeatCount)":/)
    const metrics = card.blocks.telemetry.data
    assert.deepEqual(metrics.counts, activity.counts)
    assert.deepEqual(metrics.durations, activity.durations)
    assert(!('phaseNames' in metrics || 'phaseColors' in metrics))
    assert.deepEqual(metrics.counts, { 核查范围: 1, 验证改动: 1 })
    assert.equal(metrics.passed, 1)
    assert.equal(metrics.failed + metrics.pending, 0)
    assert.equal(metrics.warning, false)
    assert(card.work.agents.some(row => row.id === child.id && row.status === 'completed'))
    assert(card.work.tasks.some(row => row.id === taskId && row.status === 'completed'))
    follow('Reopen the review')
    await wait(agent.whenIdle())
    assert.equal(rootStep, 15)
    const error = (await status(agent.session)).findLast(e => e.type === 'tool/result' && e.data.message.isError)
    assert.deepEqual(error?.data.message.content, [text(`Error: ${unknownCardMessage}`)])
    assert.equal(error.data.meta, undefined)
    const [diff] = latest(agent.id).changes
    assert.equal(diff.before.id, taskId)
    assert.equal(diff.before.status, 'completed')
    assert.equal(diff.after.id, taskId)
    assert.equal(diff.after.status, 'pending')
    assert.equal(diff.after.note, '复核新改动')
    assert(diff.after.turn > diff.before.turn)
    const current = await live()
    assert(!('sessions' in current))
    assert.deepEqual(taskSnapshot(current.tasks, beforeReopen), book.tasks)
    await changes({ saveTemplate: { ...custom, name: '新名字' } })
    assert.equal(card.template.name, '验收卡片')
    assert.match(ctx.nexusDispatch.catalog(agent.id), /新名字/)
    console.log(`DSH ${version}: real two-field Chinese phase reports, switch, automatic stop, task handoff/reopen, measured ${shell} check and durable card OK`)
  } finally {
    release.resolve()
    off(); feed.dispose(); store.dispose()
    await ctx.subagents.drainDescendants([agent])
    await handle.dispose()
  }
}
