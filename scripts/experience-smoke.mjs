// --experience: real DSH loops, sandboxed tools, routes and durable events. Only model replies are scripted.
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { SessionSettings } from '../src/client/store.ts'
import { createLiveStore } from '../src/client/live-store.ts'
import { cardDefinition } from '../src/client/surfaces.ts'
import { cardMoments, getTemplate } from '../src/templates.ts'
import { defaultBoard } from '../src/phases.ts'
import { isTaskBook, taskSnapshot } from '../src/tasks.ts'

const text = text => ({ type: 'text', text })
let next = 0
const call = (name, args) => ({ type: 'tool-call', id: `exp-${++next}`, name, arguments: JSON.stringify(args) })
const tasks = args => call('nexus_tasks', args)
const stop = () => ({ type: 'finish', reason: { kind: 'stop' } })
const status = session => session.readEvents?.() ?? session.snapshotEvents()
const templatePrompt = req => req.messages.filter(m => m.source?.kind === 'runtime-context').at(-1)?.source.sections
  .find(s => s.name === 'nexus:reply-template')?.text

function decision(taskId) {
  return {
    taskId, question: 'Scope?', context: 'Choose scope', options: [
      { label: 'A', description: 'Keep the session setting', impact: ['Local'] },
      { label: 'B', description: 'Remove every setting', impact: ['Global'], excluded: 'Out of scope' },
      { label: 'C', description: 'Use preset defaults', impact: ['Preset'] },
    ],
    related: [{ taskId, question: 'Output?', context: 'Choose the detail level', options: [
      { label: 'Brief', description: 'Summary only', impact: ['Length'] },
      { label: 'Detailed', description: 'Include evidence', impact: ['Evidence'] },
    ] }],
  }
}

function delivery(file) {
  return call('nexus_deliver', { sections: [
    { id: 'summary', text: 'Reviewed.' },
    { id: 'changes', items: [{ title: 'Scope', text: 'Checked the value', file, line: 1 }] },
    { id: 'files', files: [{ path: file }] },
    { id: 'boundary', items: [{ title: 'Only A', text: 'Kept the current setting', reason: 'Local only' }] },
  ] })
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
    if (result.isError) failed.reject(new Error(`${run.name}: ${result.error.message}`))
    outcomes.push({ name: run.name, agentId: run.agent?.id, value: result.value })
    if (run.name === 'nexus_deliver') delivered.resolve()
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
    await changes()
    await changes({ models: [route] })
    const custom = { ...getTemplate(), id: 'case-one', name: '验收模板' }
    const form = { ...getTemplate('decision'), id: 'case-form', name: '验收选项' }
    form.ui = form.ui.map(node => node.bind === 'note' ? { ...node, required: true } : node)
    const extra = { id: 'audit', name: '核查', color: '#3864AA', tools: [], commands: [], paths: ['*/scope.ts'] }
    const board = { ...defaultBoard, phases: [extra, ...defaultBoard.phases] }
    await changes({ saveTemplate: custom })
    await changes({ saveTemplate: form })
    const bindings = { final: custom.id, decision: form.id, progress: 'progress', round: 'round', change: 'change', alert: 'alert' }
    await changes({ templateBindings: bindings, board })
    const first = await changes({ templateOverride: 'brief' })
    assert.deepEqual(first.library.profiles[0].templateBindings, bindings)
    assert.equal(ctx.nexusDispatch.template(agent.id).id, 'brief')
    adapter.respond = async req => { requests.push(req); return text('OK') }
    follow('One short answer')
    await wait(agent.whenIdle())
    assert.equal(requests.length, 1)
    assert.match(templatePrompt(requests[0]), /关键前提/)
    assert(requests[0].tools.some(t => t.name === 'nexus_tasks'))
    assert(!requests[0].tools.some(t => ['wait_agent', 'get_subagent_result', 'read', 'write'].includes(t.name)))
    const assignment = requests[0].tools.find(t => t.name === 'subagent').parameters.properties
    assert(assignment.task_id && !assignment.mode && !assignment.isolation)
    await changes({ templateOverride: null })
    const input = join(cwd, 'scope.ts'), file = join(cwd, 'review.cjs')
    await writeFile(input, 'export const scope = 1')
    let rootStep = 0, workerStep = 0, workerRequest, taskId, goalId, beforeReopen
    function coordinator(req) {
      switch (++rootStep) {
        case 1: return tasks({ action: 'list' })
        case 2: return tasks({ action: 'create', revision: latest(agent.id).revision, kind: 'goal', title: 'Check scope' })
        case 3: {
          const { changes, revision } = latest(agent.id)
          goalId = changes.find(t => t.kind === 'goal').id
          return tasks({ action: 'create', revision, parentId: goalId, title: 'Review' })
        }
        case 4:
          taskId = latest(agent.id).changes.find(t => t.parentId === goalId).id
          return call('nexus_decide', decision(taskId))
        case 5: {
          const choice = latest(agent.id, 'nexus_decide')
          assert.equal(choice.label, 'A')
          assert.equal(choice.related[0].label, 'Detailed')
          return call('subagent', { name: 'writer', task_id: taskId, description: 'Scoped review', prompt: 'Inspect the current setting.',
            verification: 'Only check review.cjs', persistent_tests: 'none' })
        }
        case 6: return stop() // The child is still held. Only the native settlement can wake the parent.
        case 7: {
          const notices = req.messages.filter(m => m.source?.kind === 'subagent-settled')
          assert.equal(notices.length, 1)
          assert.equal(notices[0].source.senderSessionId, workerRequest.sessionId)
          assert(notices[0].content.some(b => b.text === 'Checked'))
          const again = decision(taskId)
          again.options.reverse()
          return call('nexus_decide', again)
        }
        case 8: {
          const reused = latest(agent.id, 'nexus_decide')
          assert.equal(reused.index, 2)
          assert.equal(reused.note, 'Keep it')
          assert.equal(reused.related[0].label, 'Detailed')
          return text('Sorry, this is an unstructured answer.')
        }
        case 9:
          assert(req.messages.some(m => m.source?.kind === 'nexus-format'))
          return delivery(file)
        case 10: return tasks({ action: 'list', id: taskId })
        case 11: {
          const view = latest(agent.id)
          beforeReopen = view.revision
          assert.equal(view.tasks[0].status, 'completed')
          return tasks({ action: 'reopen', id: taskId, version: view.tasks[0].version })
        }
        case 12: return tasks({ action: 'diff', from: beforeReopen })
        case 13: return text('Reopened')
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
          for (const name of ['nexus_tasks', 'read', 'write', shell]) assert(req.tools.some(t => t.name === name), name)
          assert(!req.tools.some(t => ['nexus_decide', 'nexus_deliver', 'ask_user_question', 'subagent'].includes(t.name)))
          return tasks({ action: 'list', id: taskId })
        }
        case 2: {
          const [task] = latest(req.sessionId).tasks
          assert.equal(task.status, 'running')
          assert.equal(task.parentId, goalId)
          assert.deepEqual(task.owners, [req.sessionId])
          return tasks({ action: 'update', id: task.id, version: task.version, phase: 'audit', progress: 40 })
        }
        case 3: return call('read', { file_path: input })
        case 4: return call('write', { file_path: file, content: 'module.exports = 1' })
        case 5: return call('read', { file_path: file })
        case 6: return call(shell, { description: 'Check the generated review file', command: 'node --check review.cjs' })
        case 7: {
          const check = outcomes.findLast(result => result.name === shell).value
          assert.equal(check.kind, 'foreground')
          assert.equal(check.exitCode, 0, JSON.stringify(check))
          assert.equal(check.sandbox?.mode, 'workspace-write')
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
    assert.match(templatePrompt(requests.at(-1)), /边界设计与自主判断/)
    const answer = { id: pending.id, index: 0, note: 'Keep it', related: [{ index: 1, note: 'Include evidence' }] }
    await assert.rejects(feed.answer(agent.id, { ...answer, index: 1 }), /stale/)
    await assert.rejects(feed.answer(agent.id, { ...answer, related: [] }), /stale/)
    await wait(feed.answer(agent.id, answer))
    await wait(agent.whenIdle())
    assert.equal(rootStep, 6)
    release.resolve()
    const child = await wait(workerDone.promise)
    assert.equal(child.stopReason, 'completed')
    await wait(delivered.promise)
    await wait(agent.whenIdle())
    assert.equal(rootStep, 9)
    const log = await status(agent.session)
    assert.equal(log.findLast(e => e.type === 'turn/end').data.reason.kind, 'completed')
    assert.match(JSON.stringify(workerRequest.messages), /Only check review.cjs/)
    assert.match(JSON.stringify(workerRequest.messages), /Do not create persistent test files/)
    for (const kind of ['subagent-settled', 'nexus-format']) {
      assert.equal(log.filter(e => e.type === 'user/message' && e.data.source?.kind === kind).length, 1, kind)
    }
    const results = log.filter(e => e.type === 'tool/result' && e.data.meta?.nexusDelivery === 1)
    assert.equal(results.length, 1)
    const [result] = results
    assert(cardDefinition.match(result), 'A terminal card requires a host with concludeTurn and a live card surface')
    const state = cardDefinition.start({}, { event: structuredClone(result) })
    const card = cardDefinition.buildLocationData({ state }, 'turn').value
    assert.deepEqual(card.template, custom)
    assert.equal(card.blocks.files.files[0].kind, 'source')
    const { activity, tasks: book, config, templates, sessions } = await live(true)
    assert.deepEqual(config, board)
    assert.deepEqual(cardMoments.map(moment => templates[moment].id), cardMoments.map(moment => bindings[moment]))
    assert.deepEqual(sessions, []) // The isolated host has no workspace registry.
    assert(isTaskBook(book))
    assert.equal(book.tasks.length, 2)
    assert.equal(book.tasks.find(t => t.id === taskId).status, 'completed')
    assert(book.history.some(row => row.actorId === child.id && row.changes.some(t => t.id === taskId && t.progress === 40)))
    assert.equal(activity.workers[0].id, child.id)
    assert.equal(activity.workers[0].status, 'completed')
    assert.deepEqual(activity.events.map(event => event.tool), ['read', 'write', 'read', shell])
    assert.deepEqual(activity.events.map(event => event.phase), ['audit', 'execute', 'research', 'test'])
    assert(activity.events.every(event => event.agentId === child.id && event.taskId === taskId && event.end >= event.start))
    assert(activity.files.some(item => item.path.endsWith('review.cjs') && item.created && item.kind === 'source'))
    assert.equal(activity.events.at(-1).outcome, 'passed')
    const metrics = card.blocks.telemetry.data
    assert.deepEqual(metrics.counts, activity.counts)
    assert.deepEqual(metrics.durations, activity.durations)
    assert.equal(metrics.phaseNames.audit, extra.name)
    assert.equal(metrics.counts.research, 1)
    assert.equal(metrics.passed, 1)
    assert.equal(metrics.failed + metrics.pending, 0)
    assert(card.work.agents.some(row => row.id === child.id && row.status === 'completed'))
    assert(card.work.tasks.some(row => row.id === taskId && row.status === 'completed'))
    follow('Reopen the review')
    await wait(agent.whenIdle())
    assert.equal(rootStep, 13)
    const [diff] = latest(agent.id).changes
    assert.equal(diff.before.id, taskId)
    assert.equal(diff.before.status, 'completed')
    assert.equal(diff.after.id, taskId)
    assert.equal(diff.after.status, 'pending')
    assert(diff.after.turn > diff.before.turn)
    const current = await live()
    assert(!('sessions' in current))
    assert.deepEqual(taskSnapshot(current.tasks, beforeReopen), book.tasks)
    await changes({ saveTemplate: { ...custom, name: '新名字' } })
    assert.equal(card.template.name, '验收模板')
    assert.equal(ctx.nexusDispatch.template(agent.id).name, '新名字')
    console.log(`DSH ${version}: real task handoff/reopen, grouped decision replay, native sandbox and wake, measured ${shell} check and durable card OK`)
  } finally {
    release.resolve()
    off(); feed.dispose(); store.dispose()
    await ctx.subagents.drainDescendants([agent])
    await handle.dispose()
  }
}
