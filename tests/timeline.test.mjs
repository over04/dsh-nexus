import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bindTimelineIsolation } from '../src/timeline.ts'
import { createTimelinePanel } from '../src/client/timeline.ts'

const names = ['timeline_tree', 'timeline_tasks', 'timeline_pull', 'timeline_read', 'timeline_reply', 'todo_write']

function fixture(id) {
  const bindings = new Map()
  function add(key, value) {
    assert(!bindings.has(key))
    bindings.set(key, value)
    return () => assert(bindings.delete(key))
  }
  const agent = { id, ctx: {
    on: add,
    tools: { restrict: filter => add('mask', filter), guard: rule => add('guard', rule) },
    systemPrompt: { section: entry => add(entry.name, entry), context: entry => add(entry.name, entry) },
  } }
  return { agent, bindings }
}

test('仅按实例接管 Timeline 和 Todo，根会话和已核验的子代理可独立释放', () => {
  const root = fixture('nexus'), worker = fixture('worker'), other = fixture('worker')
  const off = bindTimelineIsolation(root.agent)
  const detach = bindTimelineIsolation(worker.agent)
  for (const { agent, bindings } of [root, worker]) {
    const global = { scope: undefined }
    const installations = [global]
    bindings.get('timeline/installation')(installations)
    assert.equal(installations[0], global)
    assert.equal(installations.length, 2)
    assert.equal(installations[1].scope, agent)
    assert.notEqual(installations[1].scope, other.agent)
    assert.deepEqual(bindings.get('mask'), { deny: names })
    const guard = bindings.get('guard')
    for (const name of names) assert.match(guard({ name }), /nexus_tasks/)
    for (const name of ['read', 'timeline_custom', 'todo_custom', 'nexus_tasks']) assert.equal(guard({ name }), undefined)
    for (const key of ['timeline:planning', 'timeline:state', 'timeline:maintenance']) assert.equal(bindings.get(key).text, '')
  }
  assert.equal(other.bindings.size, 0)
  off(); off()
  assert.equal(root.bindings.size, 0)
  assert(worker.bindings.has('timeline/installation'))
  detach()
  assert.equal(worker.bindings.size, 0)
})

test('注册中途失败时撤回本次所有权、提示和执行限制', () => {
  const { agent, bindings } = fixture('nexus')
  agent.ctx.tools.restrict = () => { throw new Error('registry unavailable') }
  assert.throws(() => bindTimelineIsolation(agent), /registry unavailable/)
  assert.equal(bindings.size, 0)
})

test('进入 Nexus 仅关闭当前会话已挂载的原生时间线，手动打开后不追踪或反复关闭', () => {
  let mounted = 'one', release
  const tabs = [ { id: 't1', kind: 'timeline' }, { id: 'files', kind: 'files' }, { id: 't2', kind: 'timeline' } ]
  const closed = []
  const enter = createTimelinePanel({ inject(keys, run) {
    assert.deepEqual(keys, ['sidebarRight'])
    run({ effect: setup => { release = setup() }, sidebarRight: {
      mounted: { getSnapshot: () => mounted },
      tabsIn: id => { assert.equal(id, mounted); return tabs },
      close: id => closed.push([mounted, id]),
    } })
  } })
  enter('two', true); enter('one', false)
  assert.deepEqual(closed, [])
  enter('one', true); enter('one', true)
  assert.deepEqual(closed, [['one', 't1'], ['one', 't2']])
  mounted = 'two'
  enter('one', false); enter('two', true)
  assert.deepEqual(closed.slice(2), [['two', 't1'], ['two', 't2']])
  mounted = 'one'
  enter('one', true)
  assert.equal(closed.length, 4)
  enter('one', false); enter('one', true)
  assert.equal(closed.length, 6)
  release()
  enter('one', true)
  assert.equal(closed.length, 6)
})

test('无法识别面板会话时不操作；关闭途中切换会话时不继续处理旧标签', () => {
  let mounted = 'one'
  const closed = []
  const sidebarRight = {
    mounted: { getSnapshot: () => mounted },
    tabsIn: () => [{ id: 'a', kind: 'timeline' }, { id: 'b', kind: 'timeline' }],
    close: id => { closed.push(id); mounted = 'two' },
  }
  const panel = service => createTimelinePanel({ inject: (_, run) => run({ sidebarRight: service, effect: setup => setup() }) })
  panel({ ...sidebarRight, mounted: undefined })('one', true)
  panel({ ...sidebarRight, tabsIn: undefined })('one', true)
  assert.deepEqual(closed, [])
  panel(sidebarRight)('one', true)
  assert.deepEqual(closed, ['a'])
})
