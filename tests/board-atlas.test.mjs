import assert from 'node:assert/strict'
import { test } from 'node:test'
import { projectSession } from '../src/client/board-data.ts'
import { atlasTree } from '../src/client/board-atlas.ts'
import { explorerAgents } from '../src/client/board-explorer.ts'
import { atlasPath, layoutAtlas } from '../src/client/board-atlas-layout.ts'

function task(id, owners, parentId, status = 'completed') {
  const kind = id.startsWith('goal') ? 'goal' : parentId && !parentId.startsWith('goal') ? 'subtask' : 'task'
  return { id, title: id, kind, parentId,
    status, owners, turn: 1, createdAt: 10, updatedAt: 20, version: 1, dependsOn: [] }
}
function fixture(tasks, ids = ['a', 'b']) {
  const workers = ids.map(id => ({ id, name: `Agent ${id}`, status: 'running', startedAt: 30, label: id }))
  return { id: 'main', title: 'Session', activity: { coordinatorId: 'main', workers, events: [], files: [] },
    tasks: { tasks, history: [{ at: 10, revision: 1, changes: tasks }], agentNames: { retired: 'Former' } } }
}
function tree(session, filter = {}, phase = '', sort = '') {
  const all = { query: '', phase: '', status: '' }
  const fullRows = projectSession(session, all, 'Lead').rows
  return atlasTree({ view: projectSession(session, { ...all, ...filter }, 'Lead'), fullRows, now: 100, phase, sort })
}

test('search finds localized worker aliases, original ordinals and direct task labels', () => {
  const session = fixture([task('scope', ['main']), task('audit', ['b'])])
  const labels = { worker: '子代理 {n}', direct: '直属任务' }
  for (const query of ['子代理 02', '子代理02', 'agent b']) {
    const { children } = tree(session, { query, labels })
    assert.deepEqual(children.map(node => [node.id, node.ordinal]), [['b', 2]])
    assert.equal(children[0].children[0].id, 'audit')
  }
  assert.deepEqual(tree(session, { query: '直属任务', labels }).children.map(node => node.id), ['scope'])
})

test('settlement keeps worker numbers stable and blocked tasks agree with the detail view', () => {
  const taskA = { ...task('unfinished', ['a'], undefined, 'blocked'), blockedBy: ['a'] }
  const session = fixture([taskA, task('review', ['b'])])
  const [a, b] = session.activity.workers
  a.startedAt = 10
  assert.equal(tree(session).children.find(n => n.id === 'a').ordinal, 1)
  a.status = 'completed'
  a.endedAt = 40
  session.activity.workers = [b, a]
  const alias = { query: '子代理 01', labels: { worker: '子代理 {n}', direct: '直属任务' } }
  const [node] = tree(session, alias).children
  assert.deepEqual([node.id, node.status, node.ordinal], ['a', 'blocked', 1])
  const view = projectSession(session, alias, 'Lead')
  assert.equal(explorerAgents(view, 50).find(agent => agent.id === 'a').status, node.status)
})

test('one coordinator, worker and group hub per identity; direct and untracked tasks remain visible', () => {
  const session = fixture([task('goal', ['main']), task('one', ['a'], 'goal'), task('two', ['a'], 'goal', 'running'),
    task('direct', ['main']), task('old', ['retired']), task('nobody', [])])
  const before = structuredClone(session)
  const root = tree(session)
  assert.equal(root.key, 'agent:main')
  assert.deepEqual(root.children.map(child => child.key), ['task:direct', 'task:old', 'task:nobody', 'agent:a', 'agent:b'])
  const [direct, old, nobody, worker, idle] = root.children
  assert(direct.direct && old.showOwners && nobody.showOwners)
  assert.equal(idle.children.length, 0)
  assert.equal(worker.children[0].kind, 'group')
  assert.deepEqual(worker.children[0].children.map(child => child.id), ['one', 'two'])
  const filtered = tree(session, { status: 'running' })
  assert.deepEqual(filtered.children.map(child => child.id), ['a'])
  const group = filtered.children[0].children[0]
  assert.deepEqual([group.row.done, group.row.total, group.children[0].id], [1, 2, 'two'])
  assert.deepEqual([filtered.done, filtered.total], [root.done, root.total])
  assert.deepEqual(session, before)
})

test('shared and reassigned tasks keep one identity and phase selection changes only elapsed times', () => {
  const session = fixture([task('job', ['b'], undefined, 'running'), task('pair', ['b', 'a']), task('other', ['main'])])
  session.tasks.history.unshift({ at: 1, revision: 0, changes: [task('job', ['a'])] })
  session.activity.events.push({ taskId: 'job', agentId: 'a', phase: 'Review', start: 5, end: 10 },
    { taskId: 'job', agentId: 'b', phase: 'Build', start: 20, end: 40 },
    { taskId: 'job', agentId: 'b', phase: 'Review', start: 75 })
  const root = tree(session), filtered = tree(session, {}, 'Review')
  assert.deepEqual(root.children.map(node => node.key), ['task:other', 'agent:b', 'agent:a'])
  const worker = root.children[1], timed = filtered.children[1]
  assert.deepEqual([worker.time, timed.time], [80, 25])
  assert.deepEqual([worker.children[0].time, timed.children[0].time], [50, 30])
  assert.equal(worker.children[1].showOwners, true)
  assert.deepEqual(tree(session, { query: 'Agent a' }).children[0].children.map(node => node.id), ['job', 'pair'])
  assert.equal(tree(session, {}, '', 'time').children[0].key, 'agent:b')
})

test('agent and task durations include earlier activations of the same worker, not the intervening gap', () => {
  const job = task('job', ['a'], undefined, 'running')
  const previous = { ...job, runs: [{ agentId: 'a', startedAt: 10, endedAt: 20, status: 'completed' }] }
  job.runs = [{ agentId: 'a', startedAt: 30, status: 'running' }]
  const session = fixture([job], ['a'])
  session.tasks.history.unshift({ at: 5, revision: 0, changes: [previous] })
  session.activity.events.push({ taskId: 'job', agentId: 'a', phase: 'Review', start: 11, end: 19 })
  const [worker] = tree(session).children
  assert.deepEqual([worker.time, worker.children[0].time], [80, 80])
})

test('status filtering does not reassign work returned to the coordinator to its previous owner', () => {
  const session = fixture([task('returned', ['main'])], ['a'])
  session.tasks.history.unshift({ at: 1, revision: 0, changes: [task('returned', ['a'])] })
  const filtered = tree(session, { status: 'completed' })
  assert.deepEqual(filtered.children.map(node => node.key), ['task:returned', 'agent:a'])
  assert.equal(filtered.children[0].direct, true)
})

function checkLayout({ height, boxes }, width) {
  const lines = []
  for (const box of boxes) {
    const { parent, wire, x, y } = box
    assert(x - box.width / 2 >= 0 && x + box.width / 2 <= width && y + box.height <= height)
    for (const other of boxes) if (box !== other) {
      assert(Math.abs(other.x - x) >= (other.width + box.width) / 2 || other.y >= y + box.height || y >= other.y + other.height)
    }
    if (!parent) continue
    assert.deepEqual(wire[0], [parent.x, parent.y + parent.height])
    assert.deepEqual(wire.at(-1), [x, y])
    assert.equal(wire[1][0], parent.x)
    assert.equal(wire.at(-2)[0], x)
    assert(!/NaN|Infinity/.test(atlasPath(wire)))
    wire.slice(1).forEach(([bx, by], i) => {
      const [ax, ay] = wire[i]
      assert(by >= ay && (ay === by || ax === bx))
      const left = Math.min(ax, bx), right = Math.max(ax, bx)
      for (const card of boxes) {
        assert(right <= card.x - card.width / 2 || left >= card.x + card.width / 2 || by <= card.y || ay >= card.y + card.height)
      }
      lines.push({ left, right, top: ay, bottom: by })
    })
  }
  for (const h of lines.filter(line => line.top === line.bottom)) {
    for (const v of lines) assert(!(h.left < v.left && v.left < h.right && v.top < h.top && h.top < v.bottom))
  }
}

test('multi-owner groups and deep splits keep their ancestry, fit narrow panels and route above every card', () => {
  const tasks = [task('goal', ['main']), task('a0', ['a'], 'goal'), task('b0', ['b'], 'goal')]
  for (let i = 1; i <= 8; i++) tasks.push(task(`a${i}`, ['a'], `a${i - 1}`), task(`side${i}`, ['b'], `a${i - 1}`))
  for (let i = 0; i < 7; i++) tasks.push(task(`leaf${i}`, ['b'], 'b0'))
  const root = tree(fixture(tasks))
  for (const width of [210, 282, 320, 412, 560]) {
    const layout = layoutAtlas(root, width, new Set())
    const keys = layout.boxes.map(box => box.node.key)
    assert.deepEqual([...keys].sort(), ['agent:main', 'agent:a', 'agent:b', ...tasks.map(item => 'task:' + item.id)].sort())
    for (const box of layout.boxes) if (box.node.kind === 'task' || box.node.kind === 'group') {
      const parent = box.parent.node.kind === 'worker' ? box.parent.parent : box.parent
      assert.equal(parent.node.id, box.node.row.task.parentId ?? 'main')
    }
    checkLayout(layout, width)
  }
  const closed = layoutAtlas(root, 320, new Set(['agent:a', 'task:b0']))
  assert.deepEqual(closed.boxes.map(box => box.node.key), ['agent:main', 'task:goal', 'agent:a', 'agent:b', 'task:b0'])
  checkLayout(closed, 320)
})
