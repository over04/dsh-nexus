import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dispatchTask, emptyTaskBook, runTaskCommand, settleTask } from '../src/tasks.ts'
import { projectSession } from '../src/client/board-data.ts'
import { agentMessages, assignedTasks, createDrafts, currentAssignment, decisionNotes } from '../src/client/board-records.ts'

test('decision history is author scoped, newest first and not a copy of each task snapshot', () => {
  let tasks = emptyTaskBook('root')
  const append = (agentId, change) => {
    tasks = runTaskCommand(tasks, { sessionId: 'root', agentId, workerIds: ['a', 'b'], now: 100 + tasks.revision, turn: 1 },
      { ...change, revision: tasks.revision }).book
  }
  append('root', { action: 'create', kind: 'goal', title: 'Ship' })
  const goal = tasks.tasks[0].id
  append('root', { action: 'update', id: goal, note: 'Stay offline' })
  append('root', { action: 'create', parentId: goal, title: 'Review' })
  const task = tasks.tasks[1].id
  append('root', { action: 'create', parentId: goal, title: 'Direct' })
  append('root', { action: 'assign', id: task, owners: ['a'] })
  append('a', { action: 'update', id: task, note: 'Use fixture' })
  append('a', { action: 'update', id: task, progress: 30 })
  append('root', { action: 'assign', id: task, owners: ['b'] })
  append('b', { action: 'update', id: task, note: 'Use signed fixture' })
  append('root', { action: 'create', parentId: goal, title: 'Check' })
  const check = tasks.tasks.at(-1).id
  tasks = dispatchTask(tasks, { id: 'a', label: 'Check', runId: 'first' }, 1, check, 150)
  tasks = settleTask(tasks, { id: 'a', runId: 'first', status: 'completed', summary: 'automatic result' }, 1, 200)
  append('root', { action: 'reopen', id: check, note: 'Check a second fixture' })
  const session = { id: 'root', title: 'Nexus', tasks, activity: { workers: [], files: [], events: [] } }
  const notes = (kind, id) => decisionNotes(session, { kind, id }).map(({ author, text }) => [author, text])
  assert.deepEqual(notes('task', task), [['b', 'Use signed fixture'], ['a', 'Use fixture']])
  assert.deepEqual(notes('task', goal), [['root', 'Check a second fixture'], ...notes('task', task), ['root', 'Stay offline']])
  assert.deepEqual(notes('agent', 'a'), [['a', 'Use fixture']])
  assert.deepEqual(notes('agent', 'root'), [['root', 'Check a second fixture'], ['root', 'Stay offline']])
  const view = projectSession(session, { query: '', phase: '', status: '' }, 'Lead')
  assert.deepEqual(assignedTasks(view.rows, 'root').map(row => row.task.title), ['Direct'])
  assert.deepEqual(assignedTasks(view.rows, 'b').map(row => row.task.title), ['Review'])
})

test('agent detail follows the current activation, not the first label, former parents or an idle owner', () => {
  let tasks = emptyTaskBook('root')
  const worker = { id: 'a', name: 'review', label: 'First task', startedAt: 200, status: 'running' }
  const lead = { sessionId: 'root', agentId: 'root', workerIds: ['a'], turn: 1 }
  function create(title, parentId) {
    const change = { action: 'create', title, revision: tasks.revision, ...(parentId ? { parentId } : { kind: 'goal' }) }
    tasks = runTaskCommand(tasks, { ...lead, now: 100 + tasks.revision }, change).book
    return tasks.tasks.at(-1).id
  }
  const old = create('First task', create('Old goal'))
  const id = create('New task', create('Parent', create('New goal')))
  tasks = dispatchTask(tasks, { ...worker, runId: 'first' }, 1, old, 120)
  tasks = settleTask(tasks, { id: 'a', runId: 'first', status: 'completed' }, 1, 140)
  tasks = runTaskCommand(tasks, { ...lead, now: 150 }, { action: 'assign', id, revision: tasks.revision, owners: ['a'] }).book
  tasks = runTaskCommand(tasks, { ...lead, now: 160 }, { action: 'update', id, revision: tasks.revision, note: 'Old request' }).book
  const events = [{ agentId: 'a', taskId: old, start: 121, phase: 'Stale' }]
  const current = () => currentAssignment(projectSession({ id: 'root', title: 'Nexus', tasks, activity: { workers: [worker], files: [], events } },
    { query: '', phase: '', status: '' }, 'Lead'), worker.id)
  assert.equal(current(), undefined)
  tasks = dispatchTask(tasks, { ...worker, runId: 'second' }, 2, id, 200)
  assert.equal(current().parent.task.title, 'Parent')
  assert.equal(current().row.task.title, 'New task')
  assert.equal(current().phase, undefined)
  assert.equal(current().note, undefined)
  const actor = { ...lead, agentId: 'a', turn: 2, runId: 'second', phases: [{ name: 'Review', description: 'Check fixtures' }] }
  tasks = runTaskCommand(tasks, { ...actor, now: 201 }, { action: 'update', phase: 'Review', progress: 35, note: 'New report' }).book
  events.push({ agentId: 'a', taskId: id, start: 201, phase: 'Review' })
  assert.equal(current().row.task.progress, 35)
  assert.equal(current().phase, 'Review')
  assert.equal(current().note, 'New report')
  tasks = runTaskCommand(tasks, { ...actor, now: 204 }, { action: 'update', status: 'completed' }).book
  assert.equal(current().row.task.status, 'completed')
  assert.equal(current().phase, undefined)
  worker.status = 'completed'
  assert.equal(current(), undefined)
  tasks = settleTask(tasks, { id: 'a', runId: 'second', status: 'completed' }, 2, 210)
  assert.equal(current(), undefined)
})

test('a blocked co-owner does not hide a working agent’s live phase', () => {
  const worker = { id: 'b', name: 'second', label: 'Review', startedAt: 20, status: 'running' }
  const task = { id: 'shared', title: 'Review', kind: 'task', owners: ['a', 'b'], status: 'blocked', turn: 1,
    blockedBy: ['a'], runs: [{ agentId: 'b', runId: 'live', status: 'running', startedAt: 20 }] }
  const events = [{ taskId: task.id, agentId: 'b', start: 21, phase: 'Review' }]
  const view = () => projectSession({ id: 'lead', title: 'Nexus', tasks: { tasks: [task], history: [] },
    activity: { workers: [worker], events, files: [] } }, { query: '' }, 'Lead')
  assert.equal(currentAssignment(view(), 'b').phase, 'Review')
  task.blockedBy = ['b']
  assert.equal(currentAssignment(view(), 'b').phase, undefined)
})

test('an agent thread contains only messages it sent or received, once and in time order', () => {
  const msg = (id, from, to, at) => ({ id, from, to, at, text: id })
  const peer = msg('peer', 'a', 'b', 3)
  const session = { messages: [peer, msg('root', 'root', 'b', 4), msg('user', null, 'a', 1), peer] }
  assert.deepEqual(agentMessages(session, 'a').map(m => m.id), ['user', 'peer'])
  assert.deepEqual(agentMessages(session, 'b').map(m => m.id), ['peer', 'root'])
  assert.deepEqual(agentMessages(session, 'root').map(m => m.id), ['root'])
  assert.deepEqual(agentMessages({}, 'a'), [])
})

test('drafts keep a single pending delivery across agent navigation and preserve failed messages for retry', async () => {
  const drafts = createDrafts(), delivery = Promise.withResolvers()
  const sent = []
  const deliver = (id, text) => { sent.push([id, text]); return delivery.promise }
  drafts.edit('a', ' First ')
  const pending = drafts.send('a', deliver)
  drafts.edit('b', 'Second')
  assert.equal(drafts.read('a').state, 'sending')
  await drafts.send('a', deliver)
  assert.deepEqual(sent, [['a', 'First']])
  delivery.reject(new Error('Failed'))
  await pending
  assert.deepEqual(drafts.read('a'), { text: ' First ', state: 'failed' })
  await drafts.send('a', async (id, text) => { sent.push([id, text]) })
  assert.equal(sent.length, 2)
  assert.deepEqual(drafts.read('a'), { text: '' })
  assert.deepEqual(drafts.read('b'), { text: 'Second' })
})
