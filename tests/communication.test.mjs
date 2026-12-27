import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bindPeerMessages, bindWorkerPrompt } from '../src/communication.ts'

test('消息只发给本树正在工作的同伴，不能按旧实例或截短路径投递', () => {
  const { sender, peer, guard, agents, live, workers } = peers()
  for (const name of ['lead', 'root', 'writer', sender.id, 'reader', 'unknown', '', undefined]) {
    assert.equal(typeof guard(name), 'string')
  }
  assert.equal(guard('review/reader'), undefined)
  assert.equal(guard(peer.id), undefined)
  assert.match(guard(peer.id, {}, 'decision'), /only for escalations/)
  assert.equal(guard('lead', {}, 'blocker'), undefined)
  assert.equal(guard('root', {}, 'decision'), undefined)
  assert.match(guard('root', {}, 'progress'), /final reply/)
  live.delete(sender.id)
  assert.match(guard('lead', {}, 'blocker'), /unavailable/)
  live.add(sender.id)
  workers.set(peer, { rootId: 'foreign' })
  assert.match(guard('review/reader'), /active peer/)
  assert.match(guard(peer.id), /active peer/)
  workers.set(peer, { rootId: 'root' })
  peer.status = 'idle'
  assert.match(guard(peer.id), /active peer/)
  peer.status = 'running'
  live.delete(peer.id)
  assert.match(guard(peer.id), /active peer/)
  live.add(peer.id)
  agents.set(peer.id, { ...peer })
  assert.match(guard(peer.id), /active peer/)
})

test('投递与收件代理结束并发时取消发送，恢复后不复用旧信号，调用方仍可取消', async () => {
  const { peer, guard, events, close } = peers()
  const execute = events.get('tools/execute')
  const caller = new AbortController()
  const request = () => {
    const run = { signal: caller.signal }
    assert.equal(guard(peer.id, run), undefined)
    return run
  }
  const first = request()
  const queued = request()
  await execute(first, async () => {
    assert(!first.signal.aborted)
    events.get('agent/status')({ agent: peer, status: 'idle' })
    assert(first.signal.aborted)
  })
  assert.equal(first.signal, caller.signal)
  assert(!caller.signal.aborted)
  await execute(queued, async () => assert(queued.signal.aborted))
  const next = request()
  await execute(next, async () => {
    assert(!next.signal.aborted)
    close(peer)
    assert(next.signal.aborted)
  })
  const last = request()
  await assert.rejects(execute(last, async () => {
    caller.abort()
    last.signal.throwIfAborted()
  }), { name: 'AbortError' })
  assert.equal(last.signal, caller.signal)
  const other = { signal: new AbortController().signal }
  const original = other.signal
  await execute(other, async () => assert.equal(other.signal, original))
})

test('子代理仅覆盖汇报指令，卸载时释放所有提示注册', () => {
  const entries = new Map()
  const register = entry => {
    entries.set(entry.name, entry)
    return () => entries.delete(entry.name)
  }
  const agent = { ctx: { systemPrompt: { section: register, context: register } } }
  const dispose = bindWorkerPrompt(agent, { namesOf: () => ({ self: 'a/b', parent: 'a' }) }, () => 'nexus_card read: evidence')
  assert.equal(entries.get('behavior:progress-updates').text, '')
  assert.match(entries.get('subagent:identity').text(), /"a\/b".*"a"/)
  const scope = entries.get('nexus:collaboration').text()
  assert.match(scope, /only on your assigned branch.*nexus_tasks only/i)
  assert.match(scope, /update without id or version.*mark blockers/i)
  assert.match(scope, /active peers.*lead only for blockers or decisions.*final reply/is)
  assert.match(scope, /never ask or decide for the user/i)
  assert.match(scope, /verify affected paths only/i)
  assert.match(scope, /nexus_card read: evidence/)
  assert.doesNotMatch(scope, /permission|sandbox|worktree|read-only|do not repeat successful checks/i)
  dispose()
  assert.equal(entries.size, 0)
})

function peers() {
  const sender = { id: 'one', name: 'writer', status: 'running' }
  const peer = { id: 'two', name: 'review/reader', status: 'running' }
  const root = { id: 'root' }
  const agents = new Map([[sender.id, sender], [peer.id, peer], [root.id, root]])
  const live = new Set(agents.keys())
  const workers = new Map([[sender, { rootId: 'root' }], [peer, { rootId: 'root' }]])
  const events = new Map()
  const { check, close } = bindPeerMessages({
    agents, subagents: { namesOf: agent => ({ self: agent.name }), rootOf: () => root },
    on: (event, listener) => events.set(event, listener),
  }, workers, live)
  const guard = (agent, run = {}, reason) => {
    run.arguments = { agent, reason }
    return check(sender, 'root', run)
  }
  return { sender, peer, agents, live, workers, guard, events, close }
}
