import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dispatchTask, emptyTaskBook, runTaskCommand, settleTask } from '../src/tasks.ts'
import { projectSession } from '../src/client/board-data.ts'
import { agentMessages, assignedTasks, createDrafts, decisionNotes } from '../src/client/board-records.ts'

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
  tasks = dispatchTask(tasks, { id: 'a', label: 'Check' }, 1, undefined, 150)
  tasks = settleTask(tasks, { id: 'a', status: 'completed', summary: 'automatic result' }, 1, 200)
  const session = { id: 'root', title: 'Nexus', tasks, activity: { workers: [], files: [], events: [] } }
  const notes = (kind, id) => decisionNotes(session, { kind, id }).map(({ author, text }) => [author, text])
  assert.deepEqual(notes('task', task), [['b', 'Use signed fixture'], ['a', 'Use fixture']])
  assert.deepEqual(notes('task', goal), [...notes('task', task), ['root', 'Stay offline']])
  assert.deepEqual(notes('agent', 'a'), [['a', 'Use fixture']])
  assert.deepEqual(notes('agent', 'root'), [['root', 'Stay offline']])
  const view = projectSession(session, { query: '', phase: '', status: '' }, 'Lead')
  assert.deepEqual(assignedTasks(view.rows, 'root').map(row => row.task.title), ['Direct'])
  assert.deepEqual(assignedTasks(view.rows, 'b').map(row => row.task.title), ['Review'])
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
