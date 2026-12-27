import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dispatchTask, emptyTaskBook, isTaskBook, runTaskCommand, settleTask, taskDiff, taskScopeVersion, taskSnapshot, validateContinuation, validateDispatch } from '../src/tasks.ts'
import { taskBookSchema, taskTool } from '../src/task-tool.ts'
const phases = ['调研需求', '执行改动', '验证结果'].map(name => ({ name, description: name + '的介绍' }))

const a = { id: 'id-a', name: 'alice', label: '核对字段' }
const b = { id: 'id-b', name: 'bob', label: '接口验证' }
const root = { sessionId: 'alpha', agentId: 'alpha', turn: 1, phases, workerNames: { alice: a.id, bob: b.id }, workerIds: [a.id, b.id] }
const alice = { ...root, agentId: a.id }
const bob = { ...root, agentId: b.id }
const empty = () => emptyTaskBook(root.sessionId)
function write(book, input, actor = root) {
  const next = runTaskCommand(book, { now: book.revision + 1, ...actor }, { revision: book.revision, ...input }).book
  assert.equal(next.revision, book.revision + 1)
  assert.ok(isTaskBook(next))
  return next
}
const create = (book, title, extra = {}) => write(book, { action: 'create', title, ...extra })
const node = (book, title) => book.tasks.find(task => task.title === title)
const goal = () => create(empty(), '上线目标', { kind: 'goal' })

test('工具复用宿主身份和取消信号，不接受会话、轮次或身份注入', async () => {
  let book = empty()
  const agent = { id: root.agentId }
  const run = { agent, signal: new AbortController().signal }
  const tool = taskTool(async (caller, input, signal) => {
    assert.equal(caller, agent)
    assert.equal(signal, run.signal)
    const result = runTaskCommand(book, root, input)
    book = result.book
    return result.result
  })
  assert.equal(tool.name, 'nexus_tasks')
  assert.equal(tool.host, 'independent')
  assert.equal(tool.isConcurrencySafe(), false)
  const worker = taskTool(() => {}, true)
  const branches = (definition, action) => definition.parameters.oneOf.filter(row => row.properties.action.const === action)
  for (const definition of [tool, worker]) {
    assert.doesNotMatch(JSON.stringify(definition.parameters), /minimum|maximum|anyOf/)
    assert(definition.parameters.oneOf.every(row => !row.additionalProperties && row.required.includes('action')))
    assert(branches(definition, 'update').filter(row => row.properties.phase)
      .every(row => row.required.includes('phase') && row.properties.status.const === 'running'))
    assert.equal(branches(definition, 'reopen')[0].properties.note.type, 'string')
    assert(!branches(definition, 'split')[0].properties.note)
  }
  assert(branches(tool, 'update').every(row => row.required.includes('id') && row.required.includes('version')))
  assert(branches(worker, 'update').some(row => row.properties.phase && !row.properties.id && !row.properties.version))
  assert(branches(worker, 'create').every(row => row.required.includes('parentId') && !row.properties.owners && !row.properties.kind))
  assert.equal(branches(worker, 'assign').length, 0)
  assert.equal(branches(tool, 'assign').length, 1)
  await assert.rejects(tool.execute({ action: 'list' }, { signal: run.signal }), /live Nexus/)
  await assert.rejects(tool.execute({ action: 'list' }, { agent, signal: AbortSignal.abort() }), { name: 'AbortError' })
  const input = { action: 'create', revision: 0, title: '内容' }
  for (const spoof of [{ sessionId: 'beta' }, { agentId: a.id }, { turn: 99 }, { id: 'custom' }, { actor: root }]) {
    await assert.rejects(tool.execute({ ...input, ...spoof }, run))
  }
  const value = await tool.execute(input, run)
  assert.deepEqual(tool.output.render(input, value), [{ type: 'text', text: value }])
  const call = async input => JSON.parse(await tool.execute(input, run))
  const view = await call({ action: 'list' })
  assert.equal(view.revision, 1)
  assert.equal(view.agentNames[a.id], a.name)
  const [{ id, version }] = view.tasks
  await assert.rejects(call({ action: 'update', id, version, status: 'done' }), /^Error: Use status: .*completed/)
  await assert.rejects(call({ action: 'split', id, revision: 1, parts: ['甲', '乙'], note: '不支持' }), /unsupported field: note/)
  await assert.rejects(call({ action: 'list', limit: 21 }), /^Error: Invalid limit:/)
  assert.deepEqual(JSON.parse(value), { revision: 1, changes: [{ id, version }] })
  assert.deepEqual(await call({ action: 'split', id, revision: 1, parts: ['左', '右'] }), { revision: 2, changes: [
    { id, version: 2 }, { id: 'alpha:2', version: 1 }, { id: 'alpha:3', version: 1 },
  ] })
  assert.deepEqual(await call({ action: 'update', id: 'alpha:2', version: 1, note: '以独立用例验证' }),
    { revision: 3, changes: [{ id: 'alpha:2', version: 2 }] })
  assert.equal((await call({ action: 'list', id: 'alpha:2' })).tasks[0].note, '以独立用例验证')
  assert.deepEqual(await call({ action: 'history', from: 0 }), await call({ action: 'diff', from: 0 }))
  for (const actor of [{ ...root, sessionId: 'beta' }, { ...root, agentId: 'id-z' }]) {
    assert.throws(() => runTaskCommand(book, actor, { action: 'list' }), /session/)
  }
  const other = runTaskCommand(emptyTaskBook('beta'), { ...root, sessionId: 'beta', agentId: 'beta' }, input).book
  assert.throws(() => runTaskCommand(other, { ...root, sessionId: 'beta', agentId: 'beta' }, { action: 'list', id: view.tasks[0].id }), /Unknown task/)
})

test('目标仅主代理管理，子代理只能拆分和修改授权分支；移交撤销旧权限', () => {
  let book = goal()
  const goalId = book.tasks[0].id
  book = create(book, '分支', { parentId: goalId, owners: [a.name] })
  const { id, kind } = node(book, '分支')
  assert.equal(kind, 'task')
  for (const input of [
    { action: 'create', title: '另立目标', kind: 'goal' }, { action: 'update', id: goalId, title: '修改目标' },
    { action: 'create', parentId: goalId, title: '越权同级' }, { action: 'assign', id, owners: [b.name] },
    { action: 'create', parentId: id, title: '指定他人', owners: [b.id] },
  ]) assert.throws(() => write(book, input, alice), /coordinator|authorized/)
  for (const owners of [[], ['outside'], [a.id, a.name], ['constructor']]) {
    assert.throws(() => write(book, { action: 'assign', id, owners }))
  }
  book = write(book, { action: 'split', id, parts: ['独立', '继承'] }, alice)
  const child = node(book, '继承')
  assert.equal(child.kind, 'subtask')
  assert.deepEqual(child.owners, [a.id])
  book = write(book, { action: 'create', parentId: child.id, title: '内层任务' }, alice)
  const independentId = node(book, '独立').id
  book = write(book, { action: 'assign', id: independentId, owners: ['lead'] })
  book = write(book, { action: 'assign', id, owners: [b.name] })
  assert.deepEqual(node(book, '内层任务').owners, [b.id])
  assert.deepEqual(node(book, '独立').owners, [root.agentId])
  const change = { action: 'update', id: child.id, status: 'running' }
  assert.throws(() => write(book, change, alice), /authorized/)
  assert.throws(() => write(book, { ...change, id: independentId }, bob), /authorized/)
  assert.equal(node(write(book, change, bob), '继承').status, 'running')
})

test('分支读取只返回本次授权内的任务和备注，移交从列表、混合历史、快照和双向差异撤销旧权限', () => {
  let book = goal()
  const goalId = book.tasks[0].id
  book = create(book, '受托', { parentId: goalId, owners: [a.id] })
  const { id } = node(book, '受托')
  book = write(book, { action: 'split', id, parts: ['保留', '移交'] }, alice)
  const keep = node(book, '保留').id, moved = node(book, '移交').id
  book = dispatchTask(book, { ...a, runId: 'private-run' }, 1, moved, 4)
  book = write(book, { action: 'update', id: moved, note: '移交前备注' }, alice)
  const old = book.revision
  book = write(book, { action: 'assign', id: moved, owners: [b.id] })
  const assigned = book.revision
  const query = (actor, input) => runTaskCommand(book, actor, input).result
  const list = query(alice, { action: 'list', limit: 1 })
  assert.equal(list.total, 2)
  assert.equal(list.tasks[0].id, id)
  assert.equal(list.tasks[0].parentId, goalId)
  assert.equal(list.agentNames[b.id], undefined)
  assert.equal(query(alice, { action: 'list', offset: list.nextOffset }).tasks[0].id, keep)
  for (const key of [goalId, moved]) assert.throws(() => query(alice, { action: 'list', id: key }), /Unknown task/)
  assert.deepEqual(query(alice, { action: 'history' }).history.map(row => row.ids), [[id, keep], [id]])
  assert.equal(query(alice, { action: 'history', id: moved }).total, 0)
  for (const actor of [alice, bob, root]) for (const input of [
    { action: 'snapshot', revision: old }, { action: 'snapshot', turn: 1 },
    { action: 'diff', from: old }, { action: 'diff', from: assigned, to: old, limit: 1 },
  ]) assert.deepEqual(query(actor, { ...input, action: 'history' }), query(actor, input))
  assert.deepEqual(query(alice, { action: 'snapshot', revision: old }).tasks.map(t => t.id), [id, keep])
  assert.equal(query(alice, { action: 'diff', from: old, to: assigned }).total, 0)
  assert.equal(query(bob, { action: 'snapshot', revision: old }).total, 0)
  assert.deepEqual(query(bob, { action: 'history' }).history.map(row => row.revision), [assigned])
  const granted = query(bob, { action: 'list' }).tasks[0]
  assert.equal(granted.id, moved)
  assert.equal(granted.note, undefined)
  assert.deepEqual(granted.runs, [])
  assert.deepEqual(query(bob, { action: 'diff', from: old }).changes, [{ after: granted }])
  assert.deepEqual(query(bob, { action: 'diff', from: assigned, to: old }).changes, [{ before: granted }])
  const update = runTaskCommand(book, bob, { action: 'update', id: moved, phase: '执行改动', revision: assigned })
  assert.equal(update.result.changes[0].note, undefined)
  book = write(update.book, { action: 'update', id: moved, note: '移交后备注' }, bob)
  assert.equal(query(bob, { action: 'snapshot', turn: 1 }).tasks[0].note, '移交后备注')
  assert.deepEqual(query(root, { action: 'list' }).tasks, book.tasks)
  assert.deepEqual(query(root, { action: 'diff', from: old }).changes, taskDiff(book, old))
  assert.equal(query(root, { action: 'snapshot', revision: old }).tasks.at(-1).note, '移交前备注')
  book = write(book, { action: 'assign', id, owners: [b.id] })
  for (const input of [{ action: 'list' }, { action: 'history' }, { action: 'snapshot', revision: old }, { action: 'diff', from: 0 }]) {
    assert.equal(query(alice, input).total, 0)
  }
})

test('依赖与父子等待边共同查环，禁止提前启动、提前结清或错误派遣', () => {
  let book = create(empty(), '前置')
  const first = book.tasks[0].id
  book = create(book, '后续', { dependsOn: [first] })
  const second = node(book, '后续').id
  assert.throws(() => validateDispatch(book, second), /dependencies/)
  assert.throws(() => validateDispatch(book, 'outside'), /Unknown/)
  assert.throws(() => validateDispatch(goal(), goal().tasks[0].id), /dispatchable/)
  for (const dependsOn of [[first], [second], ['outside'], [second, second]]) {
    assert.throws(() => write(book, { action: 'update', id: first, dependsOn }))
  }
  for (const status of ['running', 'completed']) assert.throws(() => write(book, { action: 'update', id: second, status }), /dependencies/)
  book = create(book, '内层', { parentId: first })
  const id = node(book, '内层').id
  assert.throws(() => write(book, { action: 'update', id, dependsOn: [second] }), /cycle/)
  assert.throws(() => write(book, { action: 'update', id: first, status: 'completed' }), /subtasks/)
  book = write(book, { action: 'update', id, status: 'completed' })
  book = write(book, { action: 'update', id: first, status: 'completed' })
  assert.doesNotThrow(() => validateDispatch(book, second))
})

test('合并保留逻辑 ID，原子迁移子任务和依赖，不允许间接改写他人任务', () => {
  let book = create(empty(), '保留', { owners: [a.id] })
  const target = book.tasks[0].id
  book = create(book, '并入', { owners: [a.id] })
  const source = node(book, '并入').id
  book = create(book, '下级', { parentId: source })
  book = create(book, '外部', { dependsOn: [source, target], owners: [b.id] })
  const command = { action: 'merge', id: target, ids: [source] }
  const original = structuredClone(book)
  assert.throws(() => write(book, command, alice), /authorized/)
  assert.deepEqual(book, original)
  book = write(book, command)
  assert.equal(node(book, '保留').id, target)
  assert.equal(node(book, '并入').mergedInto, target)
  assert.deepEqual(node(book, '外部').dependsOn, [target])
  assert.equal(node(book, '下级').parentId, target)
  assert.deepEqual(taskSnapshot(book, original.revision), original.tasks)
  assert.throws(() => write(book, { action: 'reopen', id: source }))
  assert.throws(() => write(book, { ...command, ids: [node(book, '下级').id] }), /sibling/)
})

test('共同负责人不能通过合并绕过他人仍未解除的阻塞', () => {
  const shared = { owners: [a.id, b.id] }
  let book = create(create(empty(), '并入', shared), '保留', shared)
  const [source, target] = book.tasks
  const merge = { action: 'merge', id: target.id, ids: [source.id] }
  book = write(book, { action: 'update', id: source.id, status: 'blocked' }, alice)
  assert.throws(() => write(book, merge, bob), /blocked/)
  const reverse = write(book, { action: 'merge', id: source.id, ids: [target.id] }, bob)
  assert.throws(() => write(reverse, { action: 'update', id: source.id, status: 'cancelled' }, bob), /blocked/)
  book = write(book, { action: 'update', id: source.id, status: 'running' }, alice)
  assert.equal(write(book, merge, bob).tasks[0].mergedInto, target.id)
})

test('并行分支按受影响节点检查版本，同一节点的过期写入不能覆盖', () => {
  let book = create(empty(), '左', { owners: [a.id] })
  book = create(book, '右', { owners: [b.id] })
  const [left, right] = book.tasks
  const start = { action: 'update', id: left.id, version: left.version, status: 'running', phase: '调研需求', progress: 10 }
  const previous = book
  book = runTaskCommand(book, alice, start).book
  assert.throws(() => runTaskCommand(book, alice, start), /version conflict/)
  const stale = { action: 'update', note: '并行', revision: previous.revision }
  assert.equal(write(book, { ...stale, id: right.id }, bob).tasks[1].note, '并行')
  assert.throws(() => write(book, { ...stale, id: left.id }, alice), /revision conflict/)
  assert.throws(() => write(book, { ...stale, id: right.id, revision: book.revision + 1 }, bob), /revision conflict/)
  assert.throws(() => runTaskCommand(book, alice, { action: 'update', id: left.id, note: '缺少版本' }), /revision/)
  for (const patch of [{ progress: 110 }, { progress: 100 }, { title: ' ' }, { note: 'a'.repeat(2049) }, { owners: [b.id] }]) {
    assert.throws(() => write(book, { action: 'update', id: left.id, ...patch }, alice))
  }
  book = runTaskCommand(book, bob, { ...start, id: right.id, version: right.version }).book
  assert.equal(node(previous, '左').progress, undefined)
  assert.equal(node(book, '左').progress, 10)
  assert.equal(node(book, '右').phase, '调研需求')
  assert.equal(taskScopeVersion(previous), taskScopeVersion(book))
  book = write(book, { action: 'update', id: right.id, title: '新要求' }, bob)
  assert.equal(taskScopeVersion(book, right.id), book.revision)
  assert.equal(taskScopeVersion(book, left.id), taskScopeVersion(previous, left.id))
})

test('结构操作忽略无关更新，仍保护父项、依赖、递归移交和合并的间接写入', () => {
  const different = write(goal(), { action: 'create', title: '另一目标', kind: 'goal', revision: 0 })
  assert.equal(different.tasks.length, 2)
  assert.throws(() => write(different, { action: 'create', title: '另一目标', kind: 'goal', revision: 0 }), /revision conflict/)
  const parentId = different.tasks[0].id
  let before = create(different, '前置', { parentId })
  before = create(before, '接收', { parentId })
  before = create(before, '来源', { parentId })
  const dependency = node(before, '前置').id, id = node(before, '接收').id, source = node(before, '来源').id
  before = create(before, '继承', { parentId: id })
  before = create(before, '关联', { parentId, dependsOn: [source] })
  const revision = before.revision
  const settled = write(before, { action: 'update', id: dependency, status: 'completed' })
  const add = { action: 'create', title: '新任务', parentId, revision }
  const assign = { action: 'assign', id, owners: [a.id], revision }
  const split = { action: 'split', id, parts: ['一', '二'], revision }
  const merge = { action: 'merge', id, ids: [source], revision }
  for (const action of [add, assign, split, merge]) assert.doesNotThrow(() => write(settled, action))
  assert.throws(() => write(settled, { ...add, dependsOn: [dependency] }), /revision conflict/)
  const mutate = id => write(before, { action: 'update', id, progress: 10 })
  assert.throws(() => write(mutate(parentId), add), /revision conflict/)
  assert.throws(() => write(mutate(id), split), /revision conflict/)
  assert.throws(() => write(mutate(node(before, '继承').id), assign), /revision conflict/)
  assert.throws(() => write(mutate(node(before, '关联').id), merge), /revision conflict/)
})

test('历史快照与差异按主会话轮次回读，支持分页与跨轮重开', () => {
  let book = create(empty(), '校对')
  const { id } = book.tasks[0]
  book = write(book, { action: 'update', id, status: 'completed' })
  const first = book
  const next = { ...root, turn: 2 }
  book = write(book, { action: 'reopen', id, note: '新增校对要求' }, next)
  assert.equal(book.tasks[0].note, '新增校对要求')
  assert.equal(book.tasks[0].progress, 0)
  assert.throws(() => write(book, { action: 'update', id, status: 'completed' }), /Stale turn/)
  book = write(book, { action: 'update', id, phase: '验证结果', progress: 75, status: 'running' }, next)
  const query = input => runTaskCommand(book, next, input).result
  assert.deepEqual(query({ action: 'snapshot', turn: 1 }).tasks, first.tasks)
  assert.deepEqual(query({ action: 'history', revision: 0 }).tasks, [])
  assert.throws(() => query({ action: 'history', turn: 3 }), /Unknown turn/)
  assert.throws(() => query({ action: 'history', turn: 1, revision: 0 }), /either turn or revision/)
  for (const selectors of [{ from: 0, revision: 1 }, { to: 1 }, { turn: 1, id }]) {
    assert.throws(() => query({ action: 'history', ...selectors }))
  }
  const page = query({ action: 'history', id, limit: 1 })
  assert.equal(page.history[0].revision, 4)
  assert.equal(query({ action: 'history', offset: page.nextOffset }).history[0].action, 'reopen')
  const diff = query({ action: 'diff', from: first.revision }).changes
  assert.deepEqual(diff, [{ before: first.tasks[0], after: book.tasks[0] }])
  assert.deepEqual(taskDiff(book, 4, 0), [{ before: book.tasks[0] }])
  const copy = taskSnapshot(book, 2)
  copy[0].owners.length = 0
  assert.deepEqual(taskSnapshot(book, 2), first.tasks)
  const stored = JSON.parse(JSON.stringify(book))
  assert.deepEqual(taskBookSchema.parse(stored), book)
  stored.history[0].turn = 8
  assert.equal(isTaskBook(stored), false)
  assert.equal(isTaskBook({ ...book, sessionId: 'beta' }), false)
  assert.equal(isTaskBook({ ...book, history: [] }), false)
  assert.equal(isTaskBook({ ...book, tasks: first.tasks }), false)
})

test('自动派遣关联稳定 ID、活跃窗口和历史姓名，续派不重复建行，不接收过期结束事件', () => {
  const original = goal()
  let book = dispatchTask(original, { ...a, runId: 'one' }, 1, undefined, 5)
  assert.ok(isTaskBook(book))
  const task = node(book, a.label)
  assert.equal(task.parentId, original.tasks[0].id)
  assert.equal(book.agentNames[a.id], a.name)
  assert.equal(taskScopeVersion(book), taskScopeVersion(original))
  assert.equal(dispatchTask(book, a, 1), book)
  book = settleTask(book, { id: a.id, runId: 'one', status: 'completed', summary: '已完成' }, 1, 6)
  assert.equal(node(book, a.label).status, 'completed')
  assert.equal(node(book, a.label).runs[0].endedAt, 6)
  assert.equal(settleTask(book, { id: a.id, status: 'error' }, 1), book)
  const completed = book
  assert.equal(dispatchTask(book, { ...a, runId: 'two' }, 2, undefined, 8), book)
  assert.throws(() => validateContinuation(book, task.id, a.id), /unfinished/)
  assert.throws(() => dispatchTask(book, { ...a, runId: 'late' }, 2, task.id, 8), /reopen/)
  book = write(book, { action: 'reopen', id: task.id }, { ...root, turn: 2 })
  book = dispatchTask(book, { ...a, label: '继续', runId: 'two' }, 2, undefined, 8)
  assert.equal(book.tasks.length, 2)
  assert.equal(node(book, a.label).id, task.id)
  assert.equal(node(book, a.label).runs[0].startedAt, 8)
  assert.equal(settleTask(book, { id: a.id, status: 'completed' }, 2), book)
  assert.equal(settleTask(book, { id: a.id, runId: 'one', status: 'completed' }, 2), book)
  book = settleTask(book, { id: a.id, runId: 'two', status: 'aborted' }, 2, 10)
  assert.equal(node(book, a.label).status, 'blocked')
  assert.deepEqual(taskSnapshot(book, completed.revision), completed.tasks)
  assert.ok(isTaskBook(book))
})

test('共同负责人逐一结清；单人完成、未结束子任务或明确阻塞均不会误报全员完成', () => {
  let book = create(empty(), '协作', { owners: [a.name, b.id] })
  const id = book.tasks[0].id
  const done = { action: 'update', id, status: 'completed', progress: 100 }
  const first = write(book, done, alice)
  assert.equal(first.tasks[0].status, 'running')
  assert.equal(first.tasks[0].progress, 50)
  assert.equal(write(first, done, bob).tasks[0].status, 'completed')
  book = dispatchTask(book, a, 1, id, 2)
  book = dispatchTask(book, b, 1, id, 3)
  const both = book
  book = settleTask(book, { id: a.id, status: 'completed' }, 1, 4)
  assert.equal(book.tasks[0].status, 'running')
  book = settleTask(book, { id: b.id, status: 'completed' }, 1, 5)
  assert.equal(book.tasks[0].status, 'completed')
  assert.ok(isTaskBook(book))
  book = settleTask(both, { id: a.id, status: 'error' }, 1, 4)
  book = settleTask(book, { id: b.id, status: 'completed' }, 1, 5)
  assert.equal(book.tasks[0].status, 'blocked')
  book = dispatchTask(book, a, 2, id, 8)
  book = settleTask(book, { id: a.id, status: 'completed' }, 2, 9)
  assert.equal(book.tasks[0].status, 'completed')
  const auto = dispatchTask(empty(), a, 1, undefined, 1)
  const waiting = write(auto, { action: 'update', id, status: 'blocked', note: '等待确认' }, alice)
  assert.equal(settleTask(waiting, { id: a.id, status: 'completed' }, 1, 3).tasks[0].status, 'blocked')
  const split = write(auto, { action: 'split', id, parts: ['子任务一', '子任务二'] }, alice)
  book = settleTask(split, { id: a.id, status: 'completed' }, 1, 3)
  assert.equal(book.tasks[0].status, 'blocked')
  assert.deepEqual(book.tasks[0].blockedBy, [a.id])
  assert.deepEqual(book.tasks[0].doneBy, [])
  assert.equal(validateContinuation(book, id, a.id).id, id)
  book = dispatchTask(book, a, 1, id, 4)
  for (const child of book.tasks.slice(1)) book = write(book, { action: 'update', id: child.id, status: 'completed' }, alice)
  assert.equal(settleTask(book, { id: a.id, status: 'completed' }, 1, 7).tasks[0].status, 'completed')
})

test('显式阻塞者正常结束不计完成，其他负责人可以独立结清但不能代为解除阻塞', () => {
  let book = create(empty(), '协作', { owners: [a.id, b.id] })
  const { id } = book.tasks[0]
  const done = { action: 'update', id, status: 'completed', progress: 100 }
  book = dispatchTask(book, a, 1, id, 2)
  book = dispatchTask(book, b, 1, id, 3)
  book = write(book, { action: 'update', id, status: 'blocked', note: '等待确认' }, alice)
  book = settleTask(book, { id: a.id, status: 'completed' }, 1, 5)
  assert.deepEqual(book.tasks[0].doneBy, [])
  assert.deepEqual(book.tasks[0].blockedBy, [a.id])
  book = write(book, { action: 'update', id, status: 'running' }, bob)
  assert.equal(book.tasks[0].status, 'blocked')
  book = write(book, done, bob)
  assert.equal(book.tasks[0].status, 'blocked')
  assert.equal(book.tasks[0].progress, 50)
  book = settleTask(book, { id: b.id, status: 'completed' }, 1, 8)
  assert.ok(isTaskBook(book))
  assert.deepEqual(book.tasks[0].doneBy, [b.id])
  assert.equal(book.tasks[0].status, 'blocked')
  assert.throws(() => write(book, { action: 'reopen', id }, bob), /blocked/)
  assert.throws(() => write(book, { action: 'update', id, status: 'cancelled' }, bob), /blocked/)
  for (const input of [{ action: 'update', id, status: 'running' }, { action: 'reopen', id }]) {
    const resumed = write(book, input, alice)
    assert.equal(resumed.tasks[0].blockedBy, undefined)
    assert.deepEqual(resumed.tasks[0].doneBy, [b.id])
    assert.equal(write(resumed, done, alice).tasks[0].status, 'completed')
  }
  assert.equal(write(book, done, alice).tasks[0].status, 'completed')
})

test('并行阻塞按负责人分别解除，续派、移交和主代理解除不遗留失效的阻塞记录', () => {
  let book = create(empty(), '协作', { owners: [a.id, b.id] })
  const { id } = book.tasks[0]
  const block = { action: 'update', id, status: 'blocked' }
  book = dispatchTask(book, a, 1, id, 2)
  book = write(book, block, alice)
  book = settleTask(book, { id: a.id, status: 'completed' }, 1, 4)
  book = dispatchTask(book, b, 1, id, 5)
  assert.equal(book.tasks[0].status, 'blocked')
  book = write(book, block, bob)
  book = settleTask(book, { id: b.id, status: 'completed' }, 1, 7)
  assert.deepEqual(book.tasks[0].blockedBy, [a.id, b.id])
  const transferred = write(book, { action: 'assign', id, owners: [a.id] })
  assert.deepEqual(transferred.tasks[0].blockedBy, [a.id])
  assert.equal(write(transferred, { action: 'assign', id, owners: [b.id] }).tasks[0].status, 'pending')
  assert.equal(write(book, { action: 'reopen', id }).tasks[0].blockedBy, undefined)
  book = dispatchTask(book, a, 2, id, 8)
  assert.deepEqual(book.tasks[0].blockedBy, [b.id])
  book = settleTask(book, { id: a.id, status: 'completed' }, 2, 9)
  assert.deepEqual(book.tasks[0].doneBy, [a.id])
  assert.equal(book.tasks[0].status, 'blocked')
  book = dispatchTask(book, b, 2, id, 10)
  assert.equal(book.tasks[0].status, 'running')
  book = settleTask(book, { id: b.id, status: 'completed' }, 2, 11)
  assert.equal(book.tasks[0].status, 'completed')
  assert.ok(isTaskBook(book))
})

test('派遣与移交沿继承的子树生效，迟到的旧负责人回执不再改变任务', () => {
  let book = create(empty(), '父任务')
  const id = book.tasks[0].id
  book = write(book, { action: 'split', id, parts: ['子项', '子项二'] })
  book = dispatchTask(book, a, 1, id, 3)
  assert.deepEqual(node(book, '子项').owners, [a.id])
  book = write(book, { action: 'update', id: node(book, '子项').id, status: 'completed' }, alice)
  book = write(book, { action: 'assign', id, owners: [b.id] })
  assert.equal(book.tasks[0].runs[0].endedAt, 5)
  assert.equal(settleTask(book, { id: a.id, status: 'completed' }, 1, 6), book)
  assert.throws(() => write(book, { action: 'reopen', id: node(book, '子项').id }, alice), /authorized/)
})

test('只有被分配的代理可以上报已配置的阶段，其他任务更新不构成上报', () => {
  let book = create(empty(), '复核', { owners: [a.id] })
  const { id } = book.tasks[0]
  const update = { action: 'update', id, phase: '调研需求' }
  assert.throws(() => write(book, update, bob), /authorized/)
  assert.throws(() => write(book, update), /own tasks/)
  for (const phase of [null, '调研', 'research', ' 调研需求', '__proto__', '', 123]) assert.throws(() => write(book, { ...update, phase }, alice))
  assert.throws(() => write(book, update, { ...alice, phases: [] }), /Unknown phase/)
  assert.throws(() => write(book, { ...update, status: 'completed' }, alice), /phase/)
  book = write(book, update, alice)
  assert.equal(book.history.at(-1).reportedPhase, '调研需求')
  assert.equal(book.tasks[0].status, 'running')
  assert.equal(book.tasks[0].phaseBy, a.id)
  book = write(book, { action: 'update', id, progress: 35 }, alice)
  assert.equal(book.history.at(-1).reportedPhase, undefined)
  assert.equal(book.tasks[0].phase, '调研需求')
  book = write(book, { action: 'update', id, status: 'blocked' }, alice)
  assert.equal(book.tasks[0].phase, '调研需求')
  assert.throws(() => write(book, update, alice), /phase/)
  const changed = { ...alice, phases: [{ name: '评审', description: '审核改动。' }] }
  assert.throws(() => write(book, { ...update, status: 'running' }, changed), /Unknown phase name/)
  book = write(book, { ...update, phase: '评审', status: 'running' }, changed)
  assert.equal(book.tasks[0].phase, '评审')
  book = write(book, { action: 'assign', id, owners: [b.id] })
  assert.equal(book.tasks[0].phase, undefined)
  assert.equal(book.tasks[0].phaseBy, undefined)
})

test('唯一运行可直接上报阶段、进度、备注、阻塞和完成，其他修改仍要求任务和版本', () => {
  const report = { action: 'update', phase: '执行改动' }
  const worker = { ...alice, runId: 'active' }
  let book = create(empty(), '未绑定', { owners: [a.id] })
  assert.throws(() => runTaskCommand(book, worker, report), /dispatched task/)
  assert.equal(dispatchTask(book, { ...a, runId: 'active' }, 1), book)
  book = create(book, a.label, { owners: [a.id] })
  const id = node(book, a.label).id
  book = dispatchTask(book, { ...a, runId: 'active' }, 1, id, 2)
  assert.throws(() => dispatchTask(book, { ...a, runId: 'other' }, 1, id, 3), /active task/)
  assert.throws(() => validateContinuation(book, id, a.id), /active task/)
  assert.throws(() => runTaskCommand(book, root, report), /task ID/)
  assert.throws(() => runTaskCommand(book, alice, report), /dispatched task/)
  assert.throws(() => runTaskCommand(book, { ...worker, runId: 'old' }, report), /dispatched task/)
  assert.throws(() => runTaskCommand(book, worker, { ...report, phase: null }))
  for (const patch of [{ title: '替换' }, { dependsOn: [] }, { version: 2 }, { revision: 3 }, { status: 'cancelled' }, { status: 'pending' }]) {
    assert.throws(() => runTaskCommand(book, worker, { ...report, ...patch }), /task ID/)
  }
  for (const status of ['blocked', 'completed']) assert.throws(() => runTaskCommand(book, worker, { ...report, status }), /Omit phase/)
  assert.throws(() => runTaskCommand(book, worker, { ...report, id }), /revision/)
  const update = fields => runTaskCommand(book, worker, { action: 'update', ...fields }).book
  book = update({ ...report, status: 'running', progress: 30, note: '开始核对' })
  assert.ok(isTaskBook(book))
  assert.equal(node(book, '未绑定').phase, undefined)
  assert.equal(node(book, a.label).phase, '执行改动')
  assert.equal(node(book, a.label).progress, 30)
  assert.equal(node(book, a.label).note, '开始核对')
  book = update({ progress: 60 })
  book = update({ note: '再核对一次' })
  book = update({ status: 'blocked' })
  assert.equal(node(book, a.label).status, 'blocked')
  assert.equal(node(book, a.label).progress, 60)
  assert.equal(node(book, a.label).note, '再核对一次')
  book = update({ status: 'running' })
  const completed = update({ status: 'completed', note: '已核对' })
  assert.equal(node(completed, a.label).status, 'completed')
  assert.equal(node(completed, a.label).progress, 100)
  assert.equal(node(completed, a.label).note, '已核对')
  book = write(book, { action: 'update', id, status: 'blocked' })
  assert.throws(() => validateDispatch(book, id), /coordinator has blocked/)
  assert.throws(() => runTaskCommand(book, worker, report), /coordinator has blocked/)
  book = write(book, { action: 'reopen', id })
  book = runTaskCommand(book, worker, { ...report, phase: '验证结果' }).book
  assert.equal(node(book, a.label).phase, '验证结果')
  book = write(book, { action: 'assign', id, owners: [b.id] })
  assert.throws(() => runTaskCommand(book, worker, report), /dispatched task/)
})

test('重复改派只更新本次运行，空唤醒不回退到更早的未完任务', () => {
  let book = dispatchTask(empty(), { ...a, runId: 'old' }, 1, undefined, 1)
  book = settleTask(book, { ...a, status: 'error', runId: 'old' }, 1, 2)
  for (let n = 1; n <= 8; n++) {
    const runId = `run-${n}`
    book = create(book, `任务 ${n}`, { owners: [a.id] })
    const { id } = book.tasks.at(-1)
    assert.equal(validateContinuation(book, id, a.id).id, id)
    book = dispatchTask(book, { ...a, runId }, 1, id, n * 10)
    const report = { action: 'update', phase: '执行改动', progress: 20, note: runId }
    assert.throws(() => runTaskCommand(book, { ...alice, runId: 'old' }, report), /dispatched task/)
    book = runTaskCommand(book, { ...alice, runId, now: n * 10 + 1 }, report).book
    assert.equal(book.tasks.at(-1).note, runId)
    assert.equal(settleTask(book, { ...a, status: 'completed', runId: 'old' }, 1), book)
    book = settleTask(book, { ...a, status: 'completed', runId }, 1, n * 10 + 2)
    assert.equal(dispatchTask(book, { ...a, runId: 'wake' }, 1), book)
  }
  assert.equal(book.tasks[0].status, 'blocked')
  assert.equal(book.tasks.filter(task => task.status === 'completed').length, 8)
  assert.ok(isTaskBook(book))
})

test('共同任务中各代理只看到自己的最后上报，历史快照不引用将来的阶段', () => {
  let book = create(empty(), '对照检查', { owners: [a.id, b.id] })
  const { id } = book.tasks[0]
  const view = (actor, revision) => runTaskCommand(book, actor, revision === undefined ? { action: 'list' }
    : { action: 'snapshot', revision }).result.tasks[0]
  book = write(book, { action: 'update', id, phase: '调研需求' }, alice)
  const beforeBob = book.revision
  assert.equal(view(bob).phase, undefined)
  book = write(book, { action: 'update', id, phase: '执行改动' }, bob)
  const both = book.revision
  assert.equal(view(alice).phase, '调研需求')
  assert.equal(view(bob).phase, '执行改动')
  book = write(book, { action: 'update', id, phase: '验证结果' }, alice)
  assert.equal(view(alice, both).phase, '调研需求')
  assert.equal(view(bob, beforeBob).phase, undefined)
  assert.equal(view(bob).phase, '执行改动')
  book = write(book, { action: 'update', id, status: 'blocked' })
  book = write(book, { action: 'reopen', id })
  book = write(book, { action: 'update', id, phase: '验证结果' }, alice)
  assert.equal(view(bob).phase, undefined)
})
