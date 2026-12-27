import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isActivity } from '../src/activity.ts'
import { createBoardHost } from '../src/board-host.ts'
import { isBoardMessages, maxMessageLength, messageLimits } from '../src/dashboard.ts'
import { appendMessage } from '../src/discussion.ts'
import { openStorage } from '../src/storage.ts'

const text = text => ({ type: 'text', text })
const user = rpcId => ({ kind: 'user', rpcId })
const relay = senderSessionId => ({ kind: 'agent-message', form: 'relay', senderSessionId })

async function board(t, tables = new Map()) {
  const listeners = new Map()
  const data = await openStorage({ async open(spec) {
    for (const name of Object.keys(spec.tables)) if (!tables.has(name)) tables.set(name, new Map())
    return { global: { get: () => '' }, table(name) {
      const rows = tables.get(name)
      return { get: id => rows.get(id), delete: async id => rows.delete(id),
        put: async (id, value) => rows.set(id, spec.tables[name].valueSchema.parse(structuredClone(value))) }
    } }
  } })
  const member = (id, root) => ({ id, root, session: { id }, status: 'running' })
  const main = member('main'), other = member('other'), a = member('a', main), b = member('b', main)
  const agents = new Map([main, other, a, b].map(agent => [agent.id, agent]))
  const runs = new Map([a, b].map(child => [child.id, { child, parent: main, parentSessionId: main.id }]))
  const archived = []
  const registry = { archivedSessionIds: archived, resolveBySession: () => ({ id: 'project', sessionIds: ['main', 'other'] }) }
  const catalog = ['a', 'b', 'retired', 'unknown'].map(id => ({ id, mode: 'continuable' }))
  const controller = { prompt() { assert.fail('the board must not submit user input from the Host') } }
  const ctx = { agents,
    on(name, fn) { listeners.set(name, [...listeners.get(name) ?? [], fn]) },
    get: key => ({ sessionController: controller, workspaceRegistry: registry })[key],
    subagents: { rootOf: agent => agent.root ?? agent, prompt: controller.prompt },
    sessionProjections: { getProjections: session => ({ values: { subagentCatalog: session === main.session ? catalog : [] } }) },
  }
  await data.table('sessions').put('main', { preset: 'review', models: [], revision: 0,
    workers: ['a', 'b', 'retired', 'once'].map(id => ({ id, name: id, label: id, startedAt: 1, status: 'completed' })) })
  const host = createBoardHost(ctx, data, (_id, run) => run(), id => {
    const agent = agents.get(id)
    return agent && !agent.root ? agent : undefined
  }, runs)
  t.after(() => host.dispose())
  const emit = (event, ...args) => Promise.all(listeners.get(event).map(fn => fn(...args)))
  return { main, other, a, b, agents, runs, catalog, controller, archived, ctx, tables, data, emit,
    insert: (agent, id, source, content = [text('hello')]) => emit('agent/inbox/inserted',
      { agent, message: { role: 'user', id, source, content } }),
    result: (agent, messageId, message, isError = false) => emit('tools/result',
      { name: 'send_message', agent, arguments: { message } }, { isError, value: { messageId } }),
    async view(id = 'main', params = {}) {
      const req = new Request('http://board.test/', { signal: AbortSignal.timeout(1000) })
      const response = await host.live.fetch(id, new URLSearchParams(params), req)
      assert.equal(response.status, 200)
      return response.json()
    },
  }
}

test('按真实入箱身份和原生成功回执配对，拒绝初始派发、失败、系统通知、过期实例和外部会话', async t => {
  const h = await board(t)
  const { a, b, main, other, insert, result } = h
  await insert(a, 'initial', relay('main'))
  await insert(main, 'system', { kind: 'subagent-settled', senderSessionId: 'a', form: 'notice' })
  await insert(b, 'denied', relay('a'))
  await result(a, 'denied', 'denied', true)
  await result(main, 'missing', 'no receipt')
  await insert(b, 'foreign', relay('other'))
  await result(other, 'foreign', 'wrong root')
  await insert({ ...a }, 'stale', relay('main'))
  await result(main, 'stale', 'stale recipient')
  await insert(a, 'self', relay('a'))
  await result(a, 'self', 'self')
  assert.deepEqual((await h.view()).messages ?? [], [])
  await insert(a, 'id1', relay('main'))
  await insert(b, 'id2', relay('a'))
  await result(main, 'id2', 'sender mismatch')
  await result(main, 'id1', '给子代理的消息')
  await result(main, 'id1', '不应重复')
  h.agents.delete(b.id)
  await result(a, 'id2', '已送达后对方才结束')
  const { messages } = await h.view()
  assert.deepEqual(messages.map(({ at, ...row }) => row), [
    { id: 'id1', from: 'main', to: 'a', text: '给子代理的消息' },
    { id: 'id2', from: 'a', to: 'b', text: '已送达后对方才结束' },
  ])
  assert(isBoardMessages(messages))
})

test('只回显带看板请求编号的真实用户入箱，按消息 ID 去重，不把内容带到同工作区比较摘要', async t => {
  const h = await board(t)
  const { main, a, insert, view } = h
  await insert(main, 'normal', user('other-rpc'))
  await insert(a, 'retry', { kind: 'retry', rpcId: 'nexus-retry' })
  await insert(a, 'empty', user('nexus-1'), [text('  ')])
  await insert(a, 'file', user('nexus-2'), [{ type: 'image' }])
  const before = await view(), compare = await view('other', { compare: '1' })
  const pending = view('main', { since: before.revision })
  await insert(main, 'user1', user('nexus-client1'))
  assert.equal((await pending).messages[0].to, 'main')
  await insert(a, 'user2', user('nexus-client2'), [text('A\nB')])
  await insert(a, 'user2', user('nexus-client2'))
  const own = await view()
  assert.deepEqual(own.messages.map(m => [m.from, m.to, m.text]), [
    [null, 'main', 'hello'], [null, 'a', 'A\nB'],
  ])
  const peer = await view('other', { compare: '1' })
  assert.equal(peer.revision, compare.revision)
  assert.equal(peer.sessions.length, 1)
  assert.doesNotMatch(JSON.stringify(peer), /user1|user2|hello/)
  assert.equal(peer.sessions[0].messageTargets, undefined)
  assert(isActivity(own.activity))
})

test('用户目标限定为本树目录可继续的已知成员，排除归档、跨树复用、旧宿主和不可用投影', async t => {
  const h = await board(t)
  const targets = async () => (await h.view()).messageTargets
  h.catalog.push({ id: 'once', mode: 'one-shot' })
  assert.deepEqual(await targets(), ['main', 'a', 'b', 'retired'])
  h.archived.push('a')
  h.agents.set('b', { ...h.b, root: h.other })
  assert.deepEqual(await targets(), ['main', 'retired'])
  h.ctx.sessionProjections.getProjections = () => { throw new Error() }
  assert.deepEqual(await targets(), ['main'])
  delete h.controller.prompt
  delete h.ctx.subagents.prompt
  assert.deepEqual(await targets(), [])
  h.controller.prompt = () => {}
  h.archived.push('main')
  assert.deepEqual(await targets(), [])
})

test('与活动快照合并保存，恢复不会混入另一根会话，删除同步清理', async t => {
  const h = await board(t)
  await h.insert(h.a, 'mid', user('nexus-1'))
  await h.emit('agent/inbox/claimed', { agent: h.main, message: { source: user('ordinary') }, turn: 1 })
  await h.emit('agent/status', { agent: h.main, status: 'idle' })
  const saved = h.tables.get('activities').get('main')
  assert.equal(saved.messages[0].id, 'mid')
  assert.equal(saved.turns.length, 1)
  h.tables.get('activities').set('other', saved)
  const next = await board(t, h.tables)
  assert.deepEqual((await next.view()).messages, saved.messages)
  assert.equal((await next.view('other')).messages, undefined)
  await next.emit('workspace/session-deleted', { sessionIds: ['main'] })
  assert.equal(h.tables.get('activities').has('main'), false)
  assert.equal((await next.view()).messages, undefined)
})

test('限制文本、条数和历史总量；截断不拆开代理对，畸形消息不进入持久层', async t => {
  const h = await board(t)
  const head = 'a'.repeat(maxMessageLength - 2)
  await h.insert(h.main, 'long', user('nexus-1'), [text(head + '🍵后文')])
  const { messages } = await h.view()
  assert.equal(messages[0].text, head + '…')
  const row = messages[0]
  const saved = { ...(await h.view()).activity, messages: [{ ...row, at: -1 }] }
  await assert.rejects(h.data.table('activities').put('main', saved))
  assert(!isBoardMessages([row, row]))
  let rows = []
  for (let i = 0; i < messageLimits.count + 1; i++) {
    rows = appendMessage(rows, { ...row, id: String(i), text: '短' })
  }
  assert.equal(rows.length, messageLimits.count)
  assert.equal(rows[0].id, '1')
  for (let i = 0; i < messageLimits.chars / maxMessageLength + 2; i++) {
    rows = appendMessage(rows, { ...row, id: 'long' + i })
  }
  assert(isBoardMessages(rows))
  assert(rows.length < messageLimits.count)
})
