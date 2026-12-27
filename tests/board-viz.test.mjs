import assert from 'node:assert/strict'
import { test } from 'node:test'
import { en, fileSlices, phaseSlices, phaseTone, tones, zh } from '../src/client/board-charts.ts'
import { agentTimeline } from '../src/client/board-timeline.ts'

const report = (agentId, phase, start, end, taskId) => ({ agentId, phase, start, end, taskId, label: agentId, tool: 'nexus_tasks' })
const worker = (id, startedAt, endedAt) => ({ id, name: id, label: id, startedAt, endedAt, status: endedAt === undefined ? 'running' : 'completed' })
const tool = { agentId: 'observer', tool: 'read', label: 'read', start: 0, end: 90000 }
function session() {
  const phases = ['复核 & QA', '查阅资料', '零耗时'].map(name => ({ name, description: name }))
  return { id: 'root', config: { phases }, activity: { workers: [], files: [], sampledAt: 100,
    counts: { 查阅资料: 5, '复核 & QA': 1, 零耗时: 1, 旧阶段: 1 }, durations: { 查阅资料: 600, '复核 & QA': 20, 零耗时: 0, 旧阶段: 80 },
    events: [report('a', '查阅资料', 10, 50, 'first'), report('a', '复核 & QA', 80, undefined, 'second'), tool],
    passed: 0, failed: 0, pending: 0, truncated: true } }
}

test('phase slices keep lifetime telemetry, extend only unsampled time and deduplicate node events', () => {
  const source = session()
  const before = structuredClone(source)
  const { events } = source.activity
  const all = phaseSlices(source, events, 190)
  assert.deepEqual(all.map(p => [p.id, p.value]), [['复核 & QA', 110], ['查阅资料', 600], ['旧阶段', 80]])
  const node = phaseSlices(source, [events[0], events[0], tool], 190)
  assert.deepEqual(node, [{ ...all[1], value: 40 }])
  assert.deepEqual(phaseSlices(source, [events[1]], 190), [all[0]])
  assert.deepEqual(phaseSlices(source, [tool], 190), [])
  assert.deepEqual(phaseSlices({ ...source, config: { phases: [] } }, events, 190), [])
  assert.deepEqual(source, before)
  assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort())
})

test('phase colors use the same configured and historical slots across the anchor, global and node charts', () => {
  const source = session()
  const { activity, config } = source
  config.phases.unshift({ name: '尚未开始', description: '尚未开始' })
  config.phases.push({ name: '暂未上报', description: '暂未上报' })
  const all = phaseSlices(source, activity.events, 190)
  for (const { id, color } of all) assert.equal(phaseTone(id, activity, config), color)
  assert.equal(all[0].color, tones.done)
  assert.match(all[2].color, /^color-mix/)
  assert.equal(phaseSlices(source, [activity.events[0]], 190)[0].color, phaseTone('查阅资料', activity, config))
  assert.equal(phaseTone('查阅资料', activity), tones.active)
})

test('file shares count each normalized path once and give documentation precedence over the file kind', () => {
  const file = (path, kind) => ({ path, kind, created: false, agentId: 'a' })
  const rows = fileSlices([
    file('tests/NOTES.MDX', 'test'), file('review.docx', 'other'), file('docs/readme.pdf', 'other'),
    file('src/app.ts', 'source'), file('src/./app.ts', 'source'), file('tests/app.test.ts', 'test'),
    file('config.json', 'other'), file('', 'other'),
  ])
  assert.deepEqual(rows.map(r => [r.id, r.value]), [
    ['vizDocuments', 3], ['vizSource', 1], ['vizTests', 1], ['vizOther', 1],
  ])
  assert.deepEqual(fileSlices([]), [])
  assert.deepEqual(fileSlices([file('src/app.ts', 'source')]), [rows[1]])
})

test('timeline overlays reports on actual runs once and keeps live agents missing from the phase feed or roster', () => {
  const source = session()
  source.activity.workers = [worker('a', 10, 100), worker('b', 30)]
  source.tasks = { tasks: [
    { id: 'first', title: 'A', runs: [{ agentId: 'a', startedAt: 10, endedAt: 100 }] },
    { id: 'second', title: 'B', runs: [{ agentId: 'c', startedAt: 60 }] },
  ] }
  source.activity.events = [tool, report('a', '查阅资料', 20, 40, 'first'), report('a', '复核 & QA', 40, 60, 'first'),
    report('root', '旧阶段', 5, 10), report('d', '复核 & QA', 80, undefined)]
  const before = structuredClone(source)
  const graph = agentTimeline(source, 110)
  assert.deepEqual(graph.rows.map(row => row.id), ['root', 'a', 'b', 'c', 'd'])
  assert.deepEqual(graph.rows.filter(row => row.live).map(row => row.id), ['b', 'c', 'd'])
  assert.deepEqual([graph.start, graph.end, graph.peak], [5, 110, 4])
  assert.deepEqual(graph.rows[1].bars.map(b => [b.start, b.end, b.taskId, b.phase]), [
    [10, 20, 'first', undefined], [20, 40, 'first', '查阅资料'], [40, 60, 'first', '复核 & QA'], [60, 100, 'first', undefined],
  ])
  assert.equal(graph.rows[3].bars[0].taskId, 'second')
  assert.deepEqual(source, before)
})

test('history preserves settled runs and idle gaps across redispatch, merge and truncated tool history', () => {
  const source = session()
  const first = { agentId: 'a', runId: 'one', startedAt: 10, status: 'running' }
  const next = { agentId: 'a', runId: 'two', startedAt: 60, status: 'running' }
  const task = { id: 'branch', title: 'Branch', turn: 1, createdAt: 5, updatedAt: 10, runs: [first] }
  const settled = { ...task, updatedAt: 40, runs: [{ ...first, endedAt: 40, status: 'completed' }] }
  const again = { ...task, turn: 2, updatedAt: 60, runs: [next] }
  const merged = { ...again, status: 'merged', mergedInto: 'target', updatedAt: 90, runs: [{ ...next, endedAt: 90, status: 'blocked' }] }
  source.tasks = { tasks: [merged, { id: 'target', title: 'Target', createdAt: 90, updatedAt: 98 }],
    history: [task, task, settled, again, merged].map(change => ({ changes: [change] })) }
  source.activity.startedAt = 0
  source.activity.workers = [worker('a', 60)]
  source.activity.events = [report('a', '查阅资料', 20, 30, 'branch'), tool]
  const before = structuredClone(source)
  const graph = agentTimeline(source, 150)
  assert.deepEqual([graph.start, graph.end, graph.peak, graph.rows[1].live], [0, 98, 1, false])
  assert.deepEqual(graph.rows[1].bars.map(bar => [bar.start, bar.end, bar.phase, bar.taskId]), [
    [10, 20, undefined, 'branch'], [20, 30, '查阅资料', 'branch'], [30, 40, undefined, 'branch'], [60, 90, undefined, 'branch'],
  ])
  assert.deepEqual(source, before)
})

test('unconfigured phases never turn tool observations into durations or hide actual worker runs', () => {
  const source = session()
  source.config = { phases: [] }
  assert.equal(agentTimeline(source, 200), undefined)
  source.activity.workers = [worker('active', 100)]
  const graph = agentTimeline(source, 200)
  assert.deepEqual([graph.start, graph.end, graph.peak], [100, 200, 1])
  assert.equal(graph.rows[1].bars[0].phase, undefined)
  assert.equal(graph.rows[1].live, true)
})

test('timeline preserves idle gaps with bounded minute, sub-second and multi-day ticks', () => {
  const source = session()
  source.activity.events = [report('a', '查阅资料', 0, 1000), report('a', '查阅资料', 590000, 600000)]
  const normal = agentTimeline(source, 700000)
  assert.equal(normal.step, 60000)
  assert.equal(normal.width, 780)
  assert.equal(normal.ticks.length, 11)
  assert.equal(normal.rows[1].bars[1].start, 590000)
  source.activity.events = [report('a', '复核 & QA', 0, undefined)]
  assert.deepEqual(agentTimeline(source, 0).ticks, [0])
  assert.deepEqual(agentTimeline(source, 4).ticks, [0, 1, 2, 3, 4])
  const long = agentTimeline(source, 365 * 86400000)
  assert.ok(long.ticks.length <= 121)
  assert.equal(long.end, 365 * 86400000)
})
