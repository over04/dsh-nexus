import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bindContextWindow, contextWindows, hasPendingSettlement } from '../src/runtime-context.ts'

const snapshot = { type: 'user/message', data: { source: { kind: 'runtime-context', form: 'snapshot' } } }
const event = (type, compactionId = 'a', error) => ({ type, data: { compactionId, error } })
const fold = (events, inherited = 0) => events.reduce((s, item, seq) =>
  contextWindows.apply(s, { ...item, seq }), contextWindows.init({}, inherited))

test('首次准入以实际写入为准；恢复、重试、裁剪、失败或取消不得重新开放', () => {
  const log = [snapshot]
  for (const item of [
    event('session/end-seed'), event('request/header'), event('agent-preset/selected'),
    event('turn/start'), event('compaction/prune'), event('compaction/end'),
    event('compaction/start'), event('compaction/end', 'a', 'cancelled'),
    event('compaction/start'), event('compaction/summary'), event('compaction/end', 'a', 'failed'),
    event('compaction/start'), event('compaction/summary'), event('session/end-seed'), event('compaction/end'),
    event('compaction/start'), event('compaction/summary'), event('compaction/end', 'b'),
  ]) {
    log.push(item)
    assert.equal(fold(log).admitted, true)
  }
  assert.equal(fold(log, log.length).admitted, false)
  log.push(event('compaction/start', 'c'), event('compaction/summary', 'c'), event('compaction/end', 'c'))
  log.push(event('session/end-seed'))
  assert.equal(fold(log).admitted, false)
  log.push(snapshot)
  assert.equal(fold(log).admitted, true)
})

test('提案不消耗窗口，同内容的尾部快照压缩后仍补一次，卸载只还原本实例', () => {
  const history = []
  class Renderer {
    project(sections) {
      return this.retained?.sections === sections ? undefined : { sections }
    }
  }
  const target = new Renderer()
  const other = new Renderer()
  const old = target.project
  const unbind = bindContextWindow({ runtimeContext: target, session: {} }, { stateOf: () => fold(history) })
  const sections = [{ name: 'required', text: 'A' }]
  assert.deepEqual(target.project(sections), { sections })
  assert.deepEqual(target.project(sections), { sections })
  history.push(snapshot)
  target.retained = { sections }
  assert.equal(target.project([{ name: 'required', text: 'B' }]), undefined)
  assert.equal(other.project, old)
  history.push(event('compaction/start'), event('compaction/summary'), event('compaction/end'))
  assert.deepEqual(target.project(sections), { sections })
  assert.equal(target.retained.sections, sections)
  history.push(snapshot)
  assert.equal(target.project([]), undefined)
  unbind()
  assert.equal(target.project, old)
  assert.equal(Object.hasOwn(target, 'project'), false)
})

test('派发额度、阶段和卡片目录变化只在成功压缩后进入下一份快照', () => {
  const history = []
  const target = { project: sections => ({ sections }) }
  const restore = bindContextWindow({ runtimeContext: target, session: {} }, { stateOf: () => fold(history) })
  const proposal = (limit, used, phases = [], cards = []) => [
    { name: 'nexus:dispatch-limit', text: String(limit) },
    { name: 'nexus:dispatch-balance', text: String(limit - used) },
    { name: 'nexus:catalog', text: JSON.stringify({ phases, cards }) },
  ]
  const commit = sections => history.push({ type: 'user/message', data: { source: { kind: 'runtime-context', sections } } })
  const first = proposal(2, 0)
  assert.deepEqual(target.project(first), { sections: first })
  commit(first)
  assert.equal(target.project(proposal(2, 1)), undefined)
  assert.equal(target.project(proposal(1, 1)), undefined)
  assert.equal(target.project(proposal(2, 0, ['review'])), undefined)
  const edit = proposal(2, 0, [], ['summary'])
  assert.equal(target.project(edit), undefined)
  history.push(event('compaction/start'), event('compaction/summary'), event('compaction/end'))
  assert.deepEqual(target.project(edit), { sections: edit })
  commit(edit)
  assert.equal(target.project(first), undefined)
  restore()
})

test('完成通知尚未进入下一步或下一回合时保留处理机会，读取状态不消费通知', () => {
  const ordinary = { source: { kind: 'user' } }
  const notice = { source: { kind: 'subagent-settled', senderSessionId: 'a', stopReason: 'error' } }
  const inbox = { nextStep: [ordinary], nextTurn: [] }
  const agent = { inbox }
  assert.equal(hasPendingSettlement(agent), false)
  for (const queue of [inbox.nextStep, inbox.nextTurn]) {
    queue.push(notice)
    assert.equal(hasPendingSettlement(agent), true)
    assert.equal(queue.pop(), notice)
    assert.equal(hasPendingSettlement(agent), false)
  }
  assert.deepEqual(inbox.nextStep, [ordinary])
})
