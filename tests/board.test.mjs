import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dispatchTask, emptyTaskBook, runTaskCommand, settleTask } from '../src/tasks.ts'
import { defaultBoard, phaseColor } from '../src/phases.ts'
import { countTasks, findTask, taskPhases } from '../src/client/board-tree.ts'
import { taskActivity } from '../src/client/task-activity.ts'
import { agentTime, boardSources, elapsed, eventCount, projectSession, reopened, roundTime, sessionTime, taskTime, telemetryAt } from '../src/client/board-data.ts'
import { explorerAgents } from '../src/client/board-explorer.ts'
import { phaseOrder } from '../src/client/board-charts.ts'
import { previewData } from '../src/client/editor-data.ts'
import { createGraphics } from '../src/client/card-graphics.ts'
import { concurrency } from '../src/client/board-timeline.ts'
import { en, zh } from '../src/client/board.ts'

const filter = { query: '', phase: '', status: '' }
const call = (agentId, phase, start, end) => ({ agentId, phase, start, end, tool: 'nexus_tasks', label: 'sample' })
const worker = (id, name) => ({ id, name, status: 'running', startedAt: 200, label: 'work' })
function fixture() {
  const actor = { sessionId: 'root', agentId: 'root', now: 50, turn: 1 }
  const goal = runTaskCommand(emptyTaskBook('root'), actor, { action: 'create', title: 'Restore', kind: 'goal', revision: 0 }).book
  let job = runTaskCommand(goal, { ...actor, now: 60 }, { action: 'create', title: 'work', parentId: goal.tasks[0].id, revision: 1 }).book
  const taskId = job.tasks[1].id
  job = dispatchTask(job, worker('a', 'Alpha'), 1, taskId, 100)
  const phases = ['查阅资料', '执行检查'].map(name => ({ name, description: name }))
  for (const [i, phase] of phases.entries()) {
    job = runTaskCommand(job, { ...actor, agentId: 'a', workerIds: ['a'], phases, now: 105 + i * 5 },
      { action: 'update', id: taskId, version: 2 + i, phase: phase.name }).book
  }
  const done = settleTask(job, { id: 'a', status: 'completed', summary: 'Retested' }, 1, 140)
  const open = runTaskCommand(done, { ...actor, now: 160, turn: 2 },
    { action: 'reopen', id: taskId, version: done.tasks[1].version }).book
  const tasks = dispatchTask(open, worker('b', 'Beta'), 2, taskId, 200)
  const events = [{ ...call('a', '执行检查', 110, 125), taskId, turn: 1 },
    { ...call('b', '复核结果', 210), taskId, turn: 2 }, { ...call('root', '查阅资料', 160, 180), turn: 1 },
    { agentId: 'a', turn: 1, taskId, start: 115, end: 120, tool: 'bash', label: 'test', verification: true, outcome: 'passed' }]
  const files = [{ agentId: 'a', taskId, path: 'alpha.ts', kind: 'source', created: false }]
  return { id: 'root', title: 'Sessions', tasks, activity: { coordinatorId: 'root', events, files,
    workers: [{ ...worker('a', 'Alpha'), status: 'completed', startedAt: 100, endedAt: 140 }, worker('b', 'Beta')],
    sampledAt: 225, counts: { 查阅资料: 1, 修改代码: 0, 执行检查: 1, 复核结果: 1 },
    durations: { 查阅资料: 20, 修改代码: 0, 执行检查: 15, 复核结果: 15 }, passed: 1, failed: 0, pending: 0 } }
}

test('one task carries both participants, settled and reopened turns without double-counting runs or groups', () => {
  const source = fixture()
  const before = structuredClone(source)
  const view = projectSession(source, filter, 'Lead')
  assert.deepEqual([view.total, view.done], [1, 0])
  const [parent] = view.rows, [row] = parent.children
  assert.deepEqual(row.owners.map(view.name), ['Lead', 'Alpha', 'Beta'])
  assert.deepEqual(row.rounds.map(r => [r.turn, roundTime(r, 260)]), [[1, 40], [2, 60]])
  assert.equal(row.rounds[1].versions.some(reopened), true)
  const versions = row.rounds.flatMap(round => round.versions)
  const dynamic = taskActivity(versions, row.events)
  assert.deepEqual(dynamic.filter(entry => entry.version.task.version <= 4).map(entry => [entry.version.task.version, entry.changes]), [
    [4, [{ kind: 'phase', from: '查阅资料', to: '执行检查' }]],
    [3, [{ kind: 'phase', from: undefined, to: '查阅资料' }]],
    [2, [{ kind: 'dispatch', ids: ['a'] }]], [1, [{ kind: 'created' }]],
  ])
  assert(versions.filter(entry => entry.task.version === 3 || entry.task.version === 4).every(entry => entry.task.status === 'running'))
  assert.deepEqual(dynamic.flatMap(entry => entry.revisions).sort((a, b) => a.revision - b.revision), versions)
  assert.equal(taskTime(parent, 260), 100)
  assert.equal(sessionTime(source, 260), 210)
  assert.equal(row.events.length, 3)
  assert.deepEqual(row.files, source.activity.files)
  assert.deepEqual(before, source)
})

test('session, agent and phase filters retain ancestors and scope both the chart and files', () => {
  const session = fixture()
  const select = changes => projectSession(session, { ...filter, ...changes }, 'Lead')
  const beta = select({ query: 'bETA' })
  assert.equal(beta.rows[0].task.title, 'Restore')
  assert.deepEqual(beta.rows[0].children[0].events.map(e => e.agentId), ['b'])
  assert.deepEqual(beta.workers.map(e => e.id), ['b'])
  assert.deepEqual(beta.files, [])
  assert.equal(select({ query: 'Sessions' }).events.length, 4)
  assert.equal(select({ query: 'missing' }).match, false)
  assert.equal(select({ agent: 'b', phase: '执行检查' }).match, false)
  const checked = select({ phase: '执行检查' })
  assert.deepEqual(checked.workers.map(w => w.id), ['a'])
  assert.equal(taskTime(checked.rows[0], 260), 15)
  const stats = telemetryAt(session.activity, checked.events, 260)
  assert.deepEqual([eventCount(stats), stats.passed, stats.durations.执行检查, stats.durations.复核结果], [1, 0, 15, 0])
  const scoped = telemetryAt(session.activity, select({ agent: 'a' }).events, 260)
  assert.deepEqual([eventCount(scoped), scoped.passed, scoped.durations.执行检查], [1, 1, 15])
  assert.deepEqual(Object.keys(scoped.durations), Object.keys(scoped.counts))
  const path = session.activity.files[0].path
  const changes = [{ at: 115, taskId: session.tasks.tasks[1].id, agentId: 'a', status: 'A' },
    { at: 211, taskId: session.tasks.tasks[1].id, agentId: 'b', status: 'M' }]
  session.activity.files = [{ ...session.activity.files[0], agentId: 'b', changes, created: true }]
  assert.deepEqual(select({ agent: 'a' }).files.map(file => [file.path, file.created, file.changes]), [[path, true, [changes[0]]]])
  assert.deepEqual(select({ agent: 'b' }).files.map(file => [file.path, file.created, file.changes]), [[path, false, [changes[1]]]])
})

test('dynamic phases use measured time and extend only the unsampled portion of open calls', () => {
  const { activity } = fixture()
  activity.counts.查阅资料++
  activity.durations.查阅资料 += 500
  const full = telemetryAt(activity, activity.events, 260)
  assert.equal(full.durations.查阅资料, 520)
  assert.equal(full.durations.复核结果, 50)
  assert.equal(activity.durations.复核结果, 15)
  assert.equal(eventCount(full), 4)
  assert.equal(elapsed(3621000), '01:00:21')
  const config = { ...defaultBoard, phases: [{ name: '复核结果', description: '核对交付物。' }, { name: '修改代码', description: '按计划修改。' }] }
  assert.deepEqual(phaseOrder(activity, config), ['复核结果', '查阅资料', '执行检查'])
  assert.deepEqual(phaseOrder(activity, defaultBoard), [])
  assert.deepEqual(phaseOrder({ counts: { 复核结果: 0 } }, config), [])
  assert.deepEqual(Object.keys(en).sort(), Object.keys(zh).sort())
})

test('phase previews use configured names for both work and reply data, empty phases leave checks and files intact', () => {
  const template = { sections: [{ id: 'stats', kind: 'telemetry' }] }
  const t = key => key
  const phases = [{ name: '复核结果', description: '核对交付物。' }, { name: '修改代码', description: '按计划修改。' }]
  const sample = previewData(t, template, phases)
  assert.deepEqual(Object.keys(sample.phases.counts), ['复核结果', '修改代码'])
  assert.deepEqual(Object.keys(sample.phases.durations), ['复核结果', '修改代码'])
  assert.deepEqual(sample.blocks.stats.data, sample.phases)
  const empty = previewData(t, template, [])
  const graphic = createGraphics({ createElement: (type, props, ...children) => ({ type, props, children }) })
  assert.equal(graphic({ type: 'phases' }, empty.phases, t), null)
  assert.equal(graphic({ type: 'checks' }, empty.phases, t).props.className, 'nexus-reply-checks')
  assert.deepEqual(empty.files, sample.files)
})

test('shared tasks show each active agent phase separately and scope them by phase or agent', () => {
  const session = fixture()
  const { activity } = session
  const { taskId } = activity.events[1]
  activity.events.push({ ...call('a', '交付检查', 220), taskId, turn: 2 })
  activity.workers[0] = worker('a', 'Alpha')
  session.config = { ...defaultBoard, phases: ['复核结果', '交付检查'].map(name => ({ name, description: name })) }
  const view = projectSession(session, filter, 'Lead')
  const row = view.rows[0].children[0]
  assert.deepEqual(row.runningPhases.map(({ phase, agentId }) => [phase, view.name(agentId)]), [['复核结果', 'Beta'], ['交付检查', 'Alpha']])
  assert.deepEqual(taskPhases(row, view), ['复核结果', '交付检查'])
  assert.deepEqual(taskPhases(row, { ...view, session: { ...session, config: defaultBoard } }), [])
  const select = changes => projectSession(session, { ...filter, ...changes }, 'Lead').rows[0].children[0].runningPhases
  assert.deepEqual(select({ phase: '交付检查' }).map(r => r.agentId), ['a'])
  assert.deepEqual(select({ agent: 'b' }).map(r => r.phase), ['复核结果'])
})

test('concurrency shows a simultaneous peak rather than counting all workers or nested calls in a bucket', () => {
  const events = [call('a', '查阅资料', 0, 100), call('a', '修改代码', 10, 40), call('b', '执行检查', 20, 30), call('c', '查阅资料', 70, 100)]
  events.push({ agentId: 'extra', tool: 'read', start: 0, end: 2000 })
  const chart = concurrency(events, 100, 1)
  assert.equal(chart.peak, 2)
  assert.deepEqual(Object.fromEntries(chart.bars[0].phases), { 修改代码: 1, 执行检查: 1 })
  assert.deepEqual([chart.start, chart.end], [0, 100])
  assert.equal(concurrency([], 1010).peak, 0)
})

test('comparison copies never provide the actionable session data', () => {
  const current = fixture()
  current.pendingDecision = false
  current.cards = [{ id: 'explicit' }]
  const mirror = { id: 'root', title: 'Current', pendingDecision: true, activity: { workers: [] } }
  const remote = { id: 'another', title: 'Remote', pendingDecision: true, activity: { workers: [] } }
  const list = boardSources({ ...current, sessionId: 'root', sessions: [remote, mirror] }, 'Current')
  assert.deepEqual(list.map(s => s.id), ['root', 'another'])
  assert.deepEqual(list.map(s => s.pendingDecision), [false, true])
  assert.equal(list[0].activity, current.activity)
  assert.equal(list[0].cards, current.cards)
  assert.equal(list[1], remote)
})

test('task details resolve the logical task across owners and filters without counting rounds as tasks', () => {
  const session = fixture()
  const full = projectSession(session, filter, 'Lead')
  const view = projectSession(session, { ...filter, agent: 'b' }, 'Lead')
  const [goal, task] = session.tasks.tasks
  assert.equal(countTasks(full.rows), 2)
  assert.equal(findTask(full.rows, goal.id), full.rows[0])
  assert.deepEqual(findTask(full.rows, task.id).owners, ['root', 'a', 'b'])
  assert.deepEqual(findTask(view.rows, task.id).owners, ['b'])
  assert.equal(findTask(full.rows, 'another-session:1'), undefined)
})

test('recorded verification outcomes remain independent of phase timing and published cards', () => {
  const session = fixture()
  const { activity } = session
  const first = activity.events.at(-1)
  const failed = { ...first, outcome: 'failed', start: 126, end: 130 }
  const last = { ...first, start: 131, end: 137 }
  activity.events = [first, failed, last]
  activity.passed = 2
  activity.failed = 1
  activity.counts = {}
  activity.durations = {}
  const view = projectSession(session, filter, 'Lead')
  assert.equal(session.cards, undefined)
  const telemetry = telemetryAt(activity, view.events, 260)
  assert.deepEqual([telemetry.passed, telemetry.failed, eventCount(telemetry)], [2, 1, 0])
  delete session.tasks
  const sessionOnly = projectSession(session, filter, 'Lead')
  assert.equal(sessionOnly.rows.length, 0)
  assert.deepEqual(sessionOnly.events, [first, failed, last])
})

test('cross-turn settlement preserves the event turn without billing the same dispatch twice', () => {
  const source = fixture()
  source.tasks = settleTask(source.tasks, { id: 'b', status: 'completed' }, 3, 260)
  source.activity.events[1].turn = 3
  source.activity.events[1].end = 255
  const view = projectSession(source, filter, 'Lead')
  const row = view.rows[0].children[0]
  assert.equal(row.rounds.at(-1).events[0].turn, 3)
  assert.equal(taskTime(row, 500), 100)
  const phase = projectSession(source, { ...filter, phase: '复核结果' }, 'Lead')
  assert.equal(taskTime(phase.rows[0], 500), 45)
})

test('agent and task time count each activation once, including nested reports but not idle time or tool observations', () => {
  const source = fixture()
  const [goal, job] = source.tasks.tasks
  source.tasks = settleTask(source.tasks, { id: 'b', status: 'completed' }, 3, 260)
  source.tasks = dispatchTask(source.tasks, { ...worker('b', 'Beta'), runId: 'again' }, 4, job.id, 300)
  source.activity.workers[1].startedAt = 300
  source.activity.events[1].end = 255
  source.activity.events.push({ ...call('b', '查阅资料', 225, 235), taskId: goal.id, turn: 2 },
    { agentId: 'b', tool: 'read', taskId: job.id, start: 278, end: 292, turn: 3 })
  const view = projectSession(source, filter, 'Lead')
  const [row] = view.rows
  assert.deepEqual(view.runs.get('b').map(run => [run.startedAt, run.endedAt, run.runId]), [[200, 260, undefined], [300, undefined, 'again']])
  assert.deepEqual(row.children[0].rounds.map(round => [round.turn, roundTime(round, 330)]), [[1, 40], [2, 60], [3, 0], [4, 30]])
  assert.equal(agentTime(view, 'b', 330), 90)
  assert.deepEqual(explorerAgents(view, 330).map(({ id, time }) => [id, time]), [['root', 20], ['a', 40], ['b', 90]])
  assert.deepEqual([taskTime(row, 330), taskTime(row.children[0], 330), sessionTime(source, 330)], [130, 130, 280])
})

test('timeline keeps idle gaps on the real axis and shows instantaneous events', () => {
  const calls = [call('a', '查阅资料', 0, 2000), call('b', '修改代码', 12000, 13000)]
  const chart = concurrency(calls, 14000, 8)
  assert.deepEqual(chart.ticks, [0, 3250, 6500, 9750, 13000])
  assert.equal(chart.bars[7].at, 12000)
  assert.deepEqual(chart.bars.slice(2, 7), Array(5).fill(undefined))
  const pulse = concurrency([call('a', '执行检查', 100, 100), call('b', '执行检查', 200, 240)], 250, 7)
  assert.deepEqual(pulse.bars.map(bar => bar?.count ?? 0), [1, 0, 0, 0, 0, 1, 1])
})

test('concurrent tasks of the same owner keep ambiguous work in the session, not on each task', () => {
  const session = fixture()
  const actor = { sessionId: 'root', agentId: 'root', turn: 1, now: 20 }
  let book = emptyTaskBook('root')
  for (const title of ['First', 'Second']) {
    book = runTaskCommand(book, actor, { action: 'create', title, revision: book.revision }).book
    book = runTaskCommand(book, actor, { action: 'update', id: book.tasks.at(-1).id, status: 'running', revision: book.revision }).book
  }
  session.tasks = book
  session.activity.events = [call('root', '查阅资料', 50, 65),
    { ...call('root', '修改代码', 60), taskId: book.tasks[1].id }]
  const view = projectSession(session, filter, 'Lead')
  session.activity.events.push({ agentId: 'root', tool: 'read', taskId: book.tasks[1].id, start: 70, end: 85 })
  const withTool = projectSession(session, filter, 'Lead')
  assert.equal(withTool.events.length, 3)
  assert.equal(view.followEvent, session.activity.events[1])
  assert.deepEqual(withTool.rows.map(r => taskTime(r, 90)), [0, 30])
})
