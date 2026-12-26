import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dispatchTask, emptyTaskBook, runTaskCommand, settleTask } from '../src/tasks.ts'
import { defaultBoard } from '../src/phases.ts'
import { isTemplate, templateFor } from '../src/templates.ts'
import { activityHints } from '../src/verification.ts'
import { alertCard, selectOwners, taskAlert } from '../src/client/board-tree.ts'
import { boardSources, elapsed, eventCount, projectSession, reopened, roundTime, sessionTime, taskTime, telemetryAt } from '../src/client/board-data.ts'
import { phasePalette } from '../src/client/board-charts.ts'
import { concurrency } from '../src/client/board-timeline.ts'
import { en, zh } from '../src/client/board.ts'

const filter = { query: '', phase: '', status: '' }
const call = (agentId, phase, start, end) => ({ agentId, phase, start, end, tool: 'read', label: 'sample' })
const worker = (id, name) => ({ id, name, status: 'running', startedAt: 200, label: 'work' })
function fixture() {
  const actor = { sessionId: 'root', agentId: 'root', now: 50, turn: 1 }
  const goal = runTaskCommand(emptyTaskBook('root'), actor, { action: 'create', title: 'Restore', kind: 'goal', revision: 0 }).book
  const job = dispatchTask(goal, worker('a', 'Alpha'), 1, undefined, 100)
  const done = settleTask(job, { id: 'a', status: 'completed', summary: 'Retested' }, 1, 140)
  const taskId = job.tasks[1].id
  const tasks = dispatchTask(done, worker('b', 'Beta'), 2, taskId, 200)
  const events = [{ ...call('a', 'test', 110, 125), taskId, turn: 1, verification: true, outcome: 'passed' },
    { ...call('b', 'review', 210), turn: 2 }, { ...call('root', 'research', 160, 180), turn: 1 }]
  const files = [{ agentId: 'a', taskId, path: 'alpha.ts', kind: 'source', created: false }]
  return { id: 'root', title: 'Sessions', tasks, activity: { coordinatorId: 'root', events, files,
    workers: [{ ...worker('a', 'Alpha'), status: 'completed', startedAt: 100, endedAt: 140 }, worker('b', 'Beta')],
    sampledAt: 225, counts: { research: 1, execute: 0, test: 1, review: 1 }, phaseNames: { review: 'Review' },
    durations: { research: 20, execute: 0, test: 15, review: 15 }, passed: 1, failed: 0, pending: 0, warning: false } }
}

test('one task carries both participants, settled and reopened turns without double-counting runs or groups', () => {
  const source = fixture()
  const before = structuredClone(source)
  const view = projectSession(source, filter, 'Lead')
  assert.deepEqual([view.total, view.done], [1, 0])
  const [parent] = view.rows, [row] = parent.children
  assert.deepEqual(row.owners.map(view.name), ['Alpha', 'Beta'])
  assert.deepEqual(row.rounds.map(r => [r.turn, roundTime(r, 260)]), [[1, 40], [2, 60]])
  assert.equal(row.rounds[1].versions.some(reopened), true)
  assert.equal(taskTime(parent, 260), 100)
  assert.equal(sessionTime(source, 260), 210)
  assert.equal(row.events.length, 2)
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
  assert.equal(select({ query: 'Sessions' }).events.length, 3)
  assert.equal(select({ query: 'missing' }).match, false)
  assert.equal(select({ agent: 'b', phase: 'test' }).match, false)
  const checked = select({ phase: 'test' })
  assert.deepEqual(checked.workers.map(w => w.id), ['a'])
  assert.equal(taskTime(checked.rows[0], 260), 15)
  const stats = telemetryAt(session.activity, checked.events, 260)
  assert.deepEqual([eventCount(stats), stats.passed, stats.durations.test, stats.durations.review], [1, 1, 15, 0])
})

test('dynamic phases use measured time and extend only the unsampled portion of open calls', () => {
  const { activity } = fixture()
  activity.counts.research++
  activity.durations.research += 500
  const full = telemetryAt(activity, activity.events, 260)
  assert.equal(full.durations.research, 520)
  assert.equal(full.durations.review, 50)
  assert.equal(activity.durations.review, 15)
  assert.equal(eventCount(full), 4)
  assert.equal(elapsed(3621000), '01:00:21')
  const config = { ...defaultBoard, phases: [{ ...defaultBoard.phases[0], id: 'review', name: 'Review', color: '#654321' }] }
  const palette = phasePalette(key => en[key], activity, config)
  assert.deepEqual(palette.get('review'), { id: 'review', name: 'Review', color: '#654321' })
  assert.equal(palette.has('execute'), false)
  assert.equal(palette.has('test'), true)
  assert.deepEqual(Object.keys(en).sort(), Object.keys(zh).sort())
})

test('concurrency shows a simultaneous peak rather than counting all workers or nested calls in a bucket', () => {
  const events = [call('a', 'research', 0, 100), call('a', 'execute', 10, 40), call('b', 'test', 20, 30), call('c', 'research', 70, 100)]
  const chart = concurrency(events, 100, 0, 1)
  assert.equal(chart.peak, 2)
  assert.deepEqual(Object.fromEntries(chart.bars[0].phases), { execute: 1, test: 1 })
  const gap = [call('a', 'execute', 0, 10), call('a', 'test', 1000, 1000)]
  const squeezed = concurrency(gap, 1010, 90, 10)
  assert.equal(squeezed.saved, 900)
  assert.equal(squeezed.breaks.length, 1)
  assert.equal(squeezed.bars.filter(Boolean).length, 2)
  assert.equal(concurrency(gap, 1010, 0).saved, 0)
  assert.equal(concurrency([], 1010, 90).peak, 0)
})

test('comparison copies never provide the actionable session data', () => {
  const current = fixture()
  current.pendingDecision = false
  const mirror = { id: 'root', title: 'Current', pendingDecision: true, activity: { workers: [] } }
  const remote = { id: 'another', title: 'Remote', pendingDecision: true, activity: { workers: [] } }
  const list = boardSources({ ...current, sessionId: 'root', sessions: [remote, mirror] }, 'Current')
  assert.deepEqual(list.map(s => s.id), ['root', 'another'])
  assert.deepEqual(list.map(s => s.pendingDecision), [false, true])
  assert.equal(list[0].activity, current.activity)
  assert.equal(list[1], remote)
})

test('owner actions toggle a multi-owner detail or focus one contributor, never both', () => {
  const row = projectSession(fixture(), filter, 'Lead').rows[0].children[0]
  const actions = []
  const act = owners => selectOwners(owners, id => actions.push(id), () => actions.push('toggle'))
  act(row.owners)
  act(row.owners)
  act(row.owners.slice(1))
  act([])
  assert.deepEqual(actions, ['toggle', 'toggle', 'b'])
})

test('custom alert cards cover reruns, consecutive checks and testing share without attributing session time to one task', () => {
  const session = fixture()
  const custom = { id: 'verification', name: 'Check time', mode: 'display', sections: [], ui: [
    { id: 'message', type: 'heading', bind: 'summary' }, { id: 'quantity', type: 'stat', bind: 'count' },
    { id: 'cause', type: 'text', bind: 'reason' }] }
  assert.equal(isTemplate(custom), true)
  session.templates = { alert: templateFor('alert', { alert: custom.id }, [custom]) }
  const { activity } = session
  const [first] = activity.events
  const retry = { ...first, attempt: 'repeat', repeatCount: 1, start: 126, end: 130 }
  const last = { ...retry, repeatCount: 2, start: 131, end: 137 }
  activity.events = [first, retry, last]
  activity.counts.test = activity.passed = 3
  activity.durations = { test: 25, research: 15 }
  const history = { events: activity.events, open: new Map(), checks: new Map([['check', last]]) }
  activity.hints = activityHints(history, activity.durations, { ...defaultBoard, streakEnabled: true, testShareEnabled: true })
  const view = projectSession(session, filter, 'Lead')
  const card = hint => alertCard(view, hint, activity, key => zh[key])
  const all = activity.hints.map(card)
  assert.equal(all.every(item => item.template === custom), true)
  assert.deepEqual(all.map(({ data }) => data.summary), ['通过后复跑 2 次', '连续测试 3 次', '测试用时占比 62.5%'])
  assert.deepEqual(all.map(({ data }) => data.count), [2, 3, '62.5%'])
  assert.match(all[0].data.reason, /没有相关文件变更/)
  assert.doesNotMatch(all[1].data.reason, /文件变更/)
  assert.match(all[2].data.reason, /40%/)
  const [repeat, streak, ratio] = activity.hints
  assert.equal(taskAlert(view, [last]), repeat)
  activity.hints = [streak, ratio]
  assert.equal(taskAlert(view, [last]), streak)
  assert.equal(taskAlert(view, [first]), undefined)
  activity.hints = [ratio]
  assert.equal(taskAlert(view, view.events), undefined)
  delete session.tasks
  const sessionOnly = projectSession(session, filter, 'Lead')
  assert.equal(sessionOnly.rows.length, 0)
  assert.equal(alertCard(sessionOnly, ratio, activity, key => en[key]).data.summary, 'Testing time: 62.5%')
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
  const phase = projectSession(source, { ...filter, phase: 'review' }, 'Lead')
  assert.equal(taskTime(phase.rows[0], 500), 45)
})

test('compressed ticks and hover timestamps map back to real call times, including instantaneous calls', () => {
  const calls = [call('a', 'research', 0, 2000), call('b', 'execute', 12000, 13000)]
  const chart = concurrency(calls, 14000, 1000, 8)
  assert.deepEqual(chart.ticks, [0, 1000, 2000, 12000, 13000])
  assert.equal(chart.bars[7].at, 12500)
  assert.equal(chart.bars[4], undefined)
  const pulse = concurrency([call('a', 'test', 100, 100), call('b', 'test', 200, 240)], 250, 0, 7)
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
  session.activity.events = [call('root', 'research', 50, 65),
    { ...call('root', 'execute', 60), taskId: book.tasks[1].id }]
  const view = projectSession(session, filter, 'Lead')
  assert.equal(view.events.length, 2)
  assert.equal(view.current, session.activity.events[1])
  assert.deepEqual(view.rows.map(r => taskTime(r, 90)), [0, 30])
})
