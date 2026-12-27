import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dispatchTask, emptyTaskBook, runTaskCommand, settleTask } from '../src/tasks.ts'
import { defaultBoard, phaseColor } from '../src/phases.ts'
import { activityHints } from '../src/verification.ts'
import { alertText, createTree, selectOwners, taskAlert } from '../src/client/board-tree.ts'
import { boardSources, elapsed, eventCount, projectSession, reopened, roundTime, sessionTime, taskTime, telemetryAt } from '../src/client/board-data.ts'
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
  const job = dispatchTask(goal, worker('a', 'Alpha'), 1, undefined, 100)
  const done = settleTask(job, { id: 'a', status: 'completed', summary: 'Retested' }, 1, 140)
  const taskId = job.tasks[1].id
  const tasks = dispatchTask(done, worker('b', 'Beta'), 2, taskId, 200)
  const events = [{ ...call('a', '执行检查', 110, 125), taskId, turn: 1 },
    { ...call('b', '复核结果', 210), taskId, turn: 2 }, { ...call('root', '查阅资料', 160, 180), turn: 1 },
    { agentId: 'a', turn: 1, taskId, start: 115, end: 120, tool: 'bash', label: 'test', verification: true, outcome: 'passed' }]
  const files = [{ agentId: 'a', taskId, path: 'alpha.ts', kind: 'source', created: false }]
  return { id: 'root', title: 'Sessions', tasks, activity: { coordinatorId: 'root', events, files,
    workers: [{ ...worker('a', 'Alpha'), status: 'completed', startedAt: 100, endedAt: 140 }, worker('b', 'Beta')],
    sampledAt: 225, counts: { 查阅资料: 1, 修改代码: 0, 执行检查: 1, 复核结果: 1 },
    durations: { 查阅资料: 20, 修改代码: 0, 执行检查: 15, 复核结果: 15 }, passed: 1, failed: 0, pending: 0, warning: false } }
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
  const view = projectSession(session, filter, 'Lead')
  const labels = []
  const { Tree } = createTree({ useEffect() {}, useState: value => [value, () => {}], useRef: () => ({}),
    createElement(type, props, ...children) {
      if (typeof type === 'function') return type(props)
      if (props?.className === 'nx-phase-status') {
        assert.equal(props.style?.color, undefined)
        labels.push([props.title, children[0].style.backgroundColor])
      }
      return props
    },
  })
  Tree({ t: key => en[key], view, sort: '', now: 260, follow: true })
  assert.deepEqual(labels, [['复核结果 · Beta · 50ms', phaseColor('复核结果')], ['交付检查 · Alpha · 40ms', phaseColor('交付检查')]])
  const select = changes => projectSession(session, { ...filter, ...changes }, 'Lead').rows[0].children[0].runningPhases
  assert.deepEqual(select({ phase: '交付检查' }).map(r => r.agentId), ['a'])
  assert.deepEqual(select({ agent: 'b' }).map(r => r.phase), ['复核结果'])
})

test('concurrency shows a simultaneous peak rather than counting all workers or nested calls in a bucket', () => {
  const events = [call('a', '查阅资料', 0, 100), call('a', '修改代码', 10, 40), call('b', '执行检查', 20, 30), call('c', '查阅资料', 70, 100)]
  events.push({ agentId: 'extra', tool: 'read', start: 0, end: 2000 })
  const chart = concurrency(events, 100, 0, 1)
  assert.equal(chart.peak, 2)
  assert.deepEqual(Object.fromEntries(chart.bars[0].phases), { 修改代码: 1, 执行检查: 1 })
  const gap = [call('a', '修改代码', 0, 10), call('a', '执行检查', 1000, 1000)]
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

test('verification badges remain independent of phase timing and published cards', () => {
  const session = fixture()
  const { activity } = session
  const first = activity.events.at(-1)
  const retry = { ...first, attempt: 'repeat', repeatCount: 1, start: 126, end: 130 }
  const last = { ...retry, repeatCount: 2, start: 131, end: 137 }
  activity.events = [first, retry, last]
  activity.passed = 3
  const history = { events: activity.events, open: new Map(), checks: new Map([['check', last]]) }
  activity.hints = activityHints(history, { toolMs: 40, verificationMs: 25 }, { ...defaultBoard, streakEnabled: true, testShareEnabled: true })
  const view = projectSession(session, filter, 'Lead')
  assert.deepEqual(activity.hints.map(hint => alertText(hint, key => zh[key])), ['通过后复跑 2 次', '连续测试 3 次', '测试用时占比 62.5%'])
  assert.equal(session.cards, undefined)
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
  assert.equal(alertText(ratio, key => en[key]), 'Testing time: 62.5%')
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

test('compressed ticks and hover timestamps map back to real call times, including instantaneous calls', () => {
  const calls = [call('a', '查阅资料', 0, 2000), call('b', '修改代码', 12000, 13000)]
  const chart = concurrency(calls, 14000, 1000, 8)
  assert.deepEqual(chart.ticks, [0, 1000, 2000, 12000, 13000])
  assert.equal(chart.bars[7].at, 12500)
  assert.equal(chart.bars[4], undefined)
  const pulse = concurrency([call('a', '执行检查', 100, 100), call('b', '执行检查', 200, 240)], 250, 0, 7)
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
