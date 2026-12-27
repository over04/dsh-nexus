import assert from 'node:assert/strict'
import { test } from 'node:test'
import { apply } from './host-fixture.mjs'
import { cardTool } from '../src/card-tool.ts'
import { defaultBoard } from '../src/phases.ts'
import { projectSession, sessionTime, taskTime } from '../src/client/board-data.ts'

const signal = new AbortController().signal
const decision = { question: '发布渠道', context: '选择产品的分发方式。', options: [
  { label: '应用商店', description: '等待审核。', impact: ['审核'] },
  { label: '独立下载', description: '自行管理升级。', impact: ['维护'] },
] }
const form = { id: 'decision-a', name: '选项', description: '确认发布方式', mode: 'interactive', sections: [], ui: [
  { id: 'pick', type: 'choices', bind: 'options', event: 'select', required: true },
  { id: 'note', type: 'input', bind: 'note', event: 'note' },
  { id: 'send', type: 'submit', event: 'confirm' },
] }
const progress = { id: 'task-report', name: '核对情况', description: '查看任务的核对情况', mode: 'display', sections: [], ui: [
  { id: 'note', type: 'text', bind: 'summary' },
  ...['progress', 'tasks', 'phases'].map(bind => ({ id: bind, type: bind, bind })),
] }
const delivery = { id: 'delivery-a', name: '验收交付', description: '说明验收结果', mode: 'display', sections: [
  { id: 'summary', title: '结论', kind: 'summary', limit: 80, required: true },
  ...['points', 'boundary'].map(id => ({ id, title: id, kind: 'items', limit: 120, required: true })),
], ui: [
  { id: 'conclusion', type: 'heading', bind: 'blocks.summary.text' },
  ...['tasks', 'rounds', 'progress'].map(bind => ({ id: bind, type: bind, bind })),
  { id: 'state-of-work', type: 'badge', bind: 'status' },
] }
function storage(templates = [form, delivery, progress]) {
  const board = { ...defaultBoard, phases: [{ name: '阅读', description: '核实材料' }] }
  return { tables: new Map(), global: JSON.stringify({ defaultId: 'initial', revision: 0, templates,
    profiles: [{ id: 'initial', name: '主配置', models: [], preset: 'review', board }] }) }
}

// Like storageDomain, expose immutable per-table records and separate synchronous reads from asynchronous commits.
async function harness(state = storage()) {
  const listeners = new Map(), effects = [], agents = new Map(), projects = new Map()
  let sequence = 0
  const h = { state, agents, archived: [], writes: [], children: [],
    table: name => state.tables.get(name),
    emit: (name, ...args) => Promise.all((listeners.get(name) ?? []).map(fn => fn(...args))),
    close: async () => { for (const fn of effects.reverse()) await fn() },
  }
  function member(id, parent, name) {
    const tools = new Map()
    const install = () => () => {}
    return { id, parent, name, status: 'running', step: x => x, runtimeContext: { project() {} }, tools,
      session: { id, title: '项目 ' + id, turn: 1, header: parent ? { parentSession: parent.id, origin: 'subagent' } : {} },
      ctx: { preset: parent ? 'review' : 'nexus', systemPrompt: { context: install, section: install },
        tools: { restrict: install, guard: install, register(tool) { tools.set(tool.name, tool); return () => tools.delete(tool.name) } } },
    }
  }
  h.root = async (id, workspace = 'main', preset = 'nexus') => {
    const agent = member(id)
    agent.ctx.preset = preset
    projects.set(id, workspace)
    agents.set(id, agent)
    await h.emit('agent/created', { agent })
    return agent
  }
  h.activate = async (id, parent, name) => {
    const agent = member(id, parent, name)
    agents.set(id, agent)
    await h.emit('agent/created', { agent })
    const run = { id, parentSessionId: parent.id, runId: 'run-' + ++sequence, local: true }
    await h.emit('subagent/start', run)
    const tool = agent.tools.get('nexus_tasks')
    const child = { agent, run, task: input => tool.execute(input, { agent, signal }).then(JSON.parse),
      end: stopReason => h.emit('subagent/end', { ...run, stopReason }),
      dispose: () => { agents.delete(id); return h.emit('agent/disposed', { agent }) },
    }
    h.children.push(child)
    return child
  }
  const registry = {
    archivedSessionIds: h.archived,
    resolveBySession(key) {
      const id = projects.get(key)
      return id && { id, sessionIds: [...projects].filter(([, project]) => id === project).map(([key]) => key) }
    },
  }
  await apply({
    effect: setup => effects.push(setup()),
    on(name, fn) { listeners.set(name, [...listeners.get(name) ?? [], fn]) },
    provide(key, service) { assert.equal(key, 'nexusDispatch'); h.api = service },
    sessionProjections: { register: async definition => ({ stateOf: () => definition.init({}, 0) }) },
    storageDomain: { async open(spec) {
      for (const [name, { valueSchema }] of Object.entries(spec.tables)) {
        const table = state.tables.get(name) ?? new Map()
        for (const [id, row] of table) table.set(id, valueSchema.parse(row))
        state.tables.set(name, table)
      }
      return { global: { get: () => state.global, set: async raw => { state.global = raw } },
        table(name) {
          const table = h.table(name)
          return { get: key => table.get(key), entries: () => table.entries(), delete: async key => table.delete(key),
            async put(key, row) {
              await h.beforeWrite?.(name, key, row)
              table.set(key, spec.tables[name].valueSchema.parse(JSON.parse(JSON.stringify(row))))
              h.writes.push([name, key])
            },
          }
        },
        close: async () => {},
      }
    } },
    get: key => ({ workspaceRegistry: registry, sessionTitle: { get: session => ({ title: session.title }) } })[key],
    agents: { get: id => agents.get(id), list: () => [...agents.values()], turnBoundaryOf: session => ({ lastTurn: session.turn }) },
    agentPresets: { list: async () => [{ id: 'nexus' }, { id: 'review' }], composedPreset: ctx => ctx.preset },
    connection: { fetch: { register: ({ fetch }) => { h.fetch = fetch } } },
    tools: { setRoot() {}, get: () => undefined },
    subagents: { rootOf: agent => agent.parent ?? agent, namesOf: agent => ({ self: agent.name }), resolveMaxDepth: () => 1,
      async startActivation({ parent, childId, name }) {
        const child = await h.activate(childId, parent, name)
        await h.beforeReceipt?.(child)
        return { childId, name }
      },
    },
  })
  h.request = (query, body, signal) => h.fetch(new Request('http://localhost/?' + query, { signal,
    ...body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
  }))
  h.live = async (id, query = '') => {
    const res = await h.request('view=live&sessionId=' + id + query, undefined, AbortSignal.timeout(2000))
    assert.equal(res.status, 200)
    return res.json()
  }
  h.answer = (id, input) => h.request('view=live&sessionId=' + id, input)
  h.task = (agent, input) => h.api.tasks(agent, input, signal)
  h.ask = (agent, decision, signal) => h.api.card(agent, { action: 'ask', cardId: form.id, decision }, signal)
  h.create = async (agent, title, extra = {}) => (await h.task(agent, { action: 'create', title,
    revision: h.table('boards').get(agent.id)?.revision ?? 0, ...extra })).changes.at(-1)
  h.start = async (parent, name, taskId) => h.api.start(parent, { name, description: name, prompt: '核查',
    taskId: taskId ?? (await h.create(parent, name)).id }, signal)
  h.begin = async (agent, name, args) => {
    const run = { agent, name, arguments: args, token: Symbol(), signal }
    await h.emit('tools/execute', run, async () => {})
    return value => h.emit('tools/result', run, { isError: false, value })
  }
  return h
}

test('只按精确的根与原生运行绑定授权，派遣回执前首步和并发编辑共用本会话队列', async t => {
  const h = await harness()
  t.after(h.close)
  const a = await h.root('a'), b = await h.root('b')
  const left = await h.create(a, '左侧'), right = await h.create(a, '右侧')
  const foreign = await h.create(b, '外部')
  await assert.rejects(h.start(a, 'intruder', foreign.id), /Unknown task/)
  assert.equal(h.api.budget('a').used, 0)
  assert.equal(h.children.length, 0)
  h.beforeReceipt = async child => {
    const list = await child.task({ action: 'list' })
    assert.equal(list.agentId, child.agent.id)
    assert.deepEqual(list.tasks[0].owners, [child.agent.id])
    assert.equal(list.tasks[0].status, 'running')
    await assert.rejects(child.task({ action: 'update', id: right.id, version: 1, progress: 50 }), /outside/)
    await assert.rejects(child.task({ action: 'list', agentId: a.id }))
  }
  await h.start(a, 'reader', left.id)
  const child = h.children[0]
  const race = await Promise.allSettled([10, 30].map(progress => child.task({ action: 'update', id: left.id, version: 2, progress })))
  assert.equal(race.filter(row => row.status === 'fulfilled').length, 1)
  assert.match(String(race.find(row => row.status === 'rejected').reason), /conflict/)
  await assert.rejects(h.task({ ...child.agent }, { action: 'list' }), /live Nexus/)
  await assert.rejects(h.task({ ...a }, { action: 'list' }), /live Nexus/)
  await assert.rejects(h.task(b, { action: 'assign', id: foreign.id, revision: 1, owners: ['reader'] }), /Unknown worker/)
  await h.task(a, { action: 'assign', id: left.id, revision: 4, owners: ['lead'] })
  await assert.rejects(child.task({ action: 'update', id: left.id, version: 4, progress: 60 }), /outside/)
  await child.end('completed')
  await assert.rejects(child.task({ action: 'list' }), /live Nexus/)
  assert.equal((await h.live('b')).tasks.revision, 1)
  assert.equal((await h.live('a')).tasks.tasks[0].status, 'running')
})

test('早到结果、复用、迟到事件和失败启动只影响对应运行，重启恢复中断任务', async t => {
  const h = await harness()
  const a = await h.root('a')
  h.beforeReceipt = async child => {
    await child.dispose()
    await child.end('completed')
  }
  await h.start(a, 'fast')
  const first = h.children[0]
  const task = (await h.live('a')).tasks.tasks[0]
  assert.equal(task.status, 'completed')
  a.session.turn = 2
  await h.task(a, { action: 'reopen', id: task.id, version: task.version, note: '复核本轮结果' })
  const next = await h.activate(first.agent.id, a, 'fast')
  await first.end('error')
  await h.emit('subagent/end', { ...next.run, parentSessionId: 'foreign', stopReason: 'error' })
  await assert.rejects(first.task({ action: 'list' }), /live Nexus/)
  const { tasks } = await next.task({ action: 'list' })
  assert.equal(tasks.length, 1)
  assert.equal(tasks[0].id, task.id)
  assert.equal(tasks[0].status, 'running')
  assert.equal(tasks[0].turn, 2)
  assert.equal(tasks[0].runs[0].runId, next.run.runId)
  h.beforeReceipt = async child => { await child.dispose(); await child.end('error'); throw new Error('not admitted') }
  await assert.rejects(h.start(a, 'failed'), /not admitted/)
  assert.equal(h.api.budget('a').used, 1)
  const pending = (await h.live('a')).tasks.tasks[1]
  assert.equal(pending.status, 'pending')
  assert.equal(pending.runs?.length ?? 0, 0)
  const interrupted = structuredClone(h.state)
  await h.close()
  const restarted = await harness(interrupted)
  t.after(restarted.close)
  const root = await restarted.root('a')
  root.session.turn = 3
  const snapshot = await restarted.live('a')
  assert.equal(snapshot.tasks.tasks[0].status, 'blocked')
  assert.equal(snapshot.activity.workers[0].status, 'aborted')
  const historical = await restarted.task(root, { action: 'snapshot', turn: 1 })
  assert.equal(historical.tasks[0].status, 'completed')
  await restarted.task(root, { action: 'reopen', id: task.id, revision: snapshot.tasks.revision })
  assert.equal((await restarted.live('a')).tasks.turn, 3)
})

test('活动合并落盘，关闭前同步截取未完成调用，恢复先于首次读取和新轮采集', async t => {
  const h = await harness()
  const a = await h.root('a')
  await h.emit('agent/inbox/claimed', { agent: a, turn: 1, message: { source: { kind: 'user' } } })
  await h.start(a, 'reader')
  const child = h.children[0]
  await (await h.begin(child.agent, 'read', { file_path: 'one.ts' }))({})
  await (await h.begin(child.agent, 'bash', { command: 'node --test unit.mjs' }))({ kind: 'foreground', exitCode: 0 })
  await h.begin(child.agent, 'edit', { file_path: 'two.ts' })
  assert.equal(h.writes.filter(([table]) => table === 'activities').length, 0)
  const live = await h.live('a')
  assert.deepEqual(live.config.phases, [{ name: '阅读', description: '核实材料' }])
  assert.equal(live.activity.counts.阅读, 0)
  assert(live.activity.events.every(event => !event.phase))
  assert.equal(live.activity.passed, 1)
  assert(live.activity.events.every(event => event.taskId === live.tasks.tasks[0].id))
  assert(!('checks' in live.activity))
  await h.close()
  const saved = h.table('activities').get('a')
  assert.equal(saved.events.length, 3)
  assert.equal(saved.events.at(-1).outcome, 'unknown')
  assert(Number.isFinite(saved.events.at(-1).end))
  assert.equal(h.writes.filter(([table]) => table === 'activities').length, 1)
  const next = await harness(h.state)
  t.after(next.close)
  const root = await next.root('a')
  assert.equal((await next.live('a')).activity.passed, 1)
  root.session.turn = 2
  await next.emit('agent/inbox/claimed', { agent: root, turn: 2, message: { source: { kind: 'user' } } })
  await (await next.begin(root, 'read', { file_path: 'later.ts' }))({})
  await next.emit('agent/status', { agent: root, status: 'idle' })
  const resumed = next.table('activities').get('a')
  assert.deepEqual(resumed.turns.map(row => row.turn), [1, 2])
  assert.equal(resumed.counts.阅读, 0)
  assert.equal(resumed.events.at(-1).turn, 2)
})

test('决策只在持久化成功后放行，相关依赖变更使旧答复和未决请求失效', async t => {
  const h = await harness()
  const a = await h.root('a')
  const dependency = await h.create(a, '前置'), branch = await h.create(a, '方案', { dependsOn: [dependency.id] })
  const question = { ...decision, taskId: branch.id }
  const answer = h.ask(a, question, signal)
  const { decision: shown } = await h.live('a')
  assert.equal(shown.template.id, form.id)
  const input = { id: shown.id, index: 1 }
  h.beforeWrite = name => { if (name === 'decisions') throw new Error('offline') }
  assert.equal((await h.answer('a', input)).status, 503)
  assert.equal((await h.live('a')).decision.id, shown.id)
  h.beforeWrite = undefined
  assert.equal((await h.answer('a', input)).status, 200)
  const result = await answer
  assert.equal((await h.answer('a', input)).status, 409)
  assert.equal(typeof h.table('decisions').get('a'), 'string')
  await h.task(a, { action: 'update', id: branch.id, version: 1, progress: 30 })
  await h.create(a, '无关任务')
  await h.close()
  const next = await harness(h.state)
  t.after(next.close)
  const main = await next.root('a')
  main.session.turn = 2
  const cached = next.ask(main, question, signal)
  assert.equal((await next.live('a')).decision, undefined)
  assert.deepEqual(await cached, result)
  await next.task(main, { action: 'update', id: dependency.id, version: 1, title: '重新核对' })
  const opened = next.ask(main, question, signal)
  const cancelled = assert.rejects(opened, { name: 'AbortError' })
  const fresh = (await next.live('a')).decision
  assert.notEqual(fresh.id, shown.id)
  await next.task(main, { action: 'update', id: branch.id, version: 2, title: '新的范围' })
  await cancelled
  assert.equal((await next.answer('a', { id: fresh.id, index: 1 })).status, 409)
  await assert.rejects(next.ask(main, { ...question, taskId: 'b:1' }, signal), /Unknown task/)
  await next.emit('workspace/session-deleted', { sessionIds: ['a'] })
  for (const rows of h.state.tables.values()) assert(!rows.has('a'))
})

test('只读比较按可见工作区分离投影与订阅，不复制决策也不能越会话提交', async t => {
  const h = await harness()
  t.after(h.close)
  const a = await h.root('a'), b = await h.root('b')
  await h.root('standard', 'main', 'standard')
  await h.root('secret', 'private')
  await h.root('hidden')
  h.archived.push('hidden')
  const pending = h.ask(b, decision, signal)
  const own = await h.live('a')
  assert(!('sessions' in own))
  const combined = await h.live('a', '&compare=1')
  assert.deepEqual(combined.sessions.map(row => row.id), ['b'])
  assert.equal(combined.title, '项目 a')
  assert.equal(combined.sessions[0].title, '项目 b')
  assert(!('decision' in combined.sessions[0]))
  const choice = { id: (await h.live('b')).decision.id, index: 0 }
  assert.equal((await h.answer('a', choice)).status, 409)
  assert.equal((await h.request('view=live&sessionId=b&compare=1', choice)).status, 409)
  const compared = h.live('a', '&compare=1&since=' + combined.revision)
  await h.create(b, '组件')
  const updated = await compared
  assert.equal(updated.sessions[0].tasks.tasks[0].title, '组件')
  assert.equal((await h.live('a')).revision, own.revision)
  assert.equal((await h.answer('b', choice)).status, 200)
  await pending
  const answered = await h.live('a', '&compare=1&since=' + updated.revision)
  assert.equal(answered.sessions[0].pendingDecision, false)
  const closing = h.live('a', '&compare=1&since=' + answered.revision)
  h.archived.push('b')
  await h.emit('domain/changed', { domain: 'workspace' })
  assert.deepEqual((await closing).sessions, [])
  const active = h.ask(a, decision, signal)
  const cancelled = assert.rejects(active, { name: 'AbortError' })
  a.ctx.preset = 'standard'
  await h.emit('agent-preset/selected', 'a', 'standard')
  await cancelled
  assert.equal((await h.request('view=live&sessionId=a')).status, 409)
})

test('比较订阅只收到待决策标记，提问、提交和取消均更新且不广播表单与答复', async t => {
  const h = await harness()
  t.after(h.close)
  await h.root('a')
  const b = await h.root('b')
  const toolbar = await h.live('a')
  const first = await h.live('a', '&compare=1')
  assert.equal(first.pendingDecision, false)
  assert.equal(first.sessions[0].pendingDecision, false)
  const next = update => h.live('a', '&compare=1&since=' + update.revision)
  const opening = next(first)
  const answer = h.ask(b, decision, signal)
  const shown = await opening
  const own = await h.live('b', '&compare=1')
  assert.equal(own.pendingDecision, true)
  assert.equal(own.decision.template.id, form.id)
  assert.equal(shown.sessions[0].pendingDecision, true)
  assert.deepEqual(shown.sessions[0].cards, [])
  const closing = next(shown)
  const input = { id: own.decision.id, index: 1, note: '未公开的备注' }
  assert.equal((await h.answer('b', input)).status, 200)
  await answer
  const done = await closing
  assert.equal(done.sessions[0].pendingDecision, false)
  for (const update of [first, shown, done]) {
    const peer = update.sessions[0]
    assert.equal(peer.decision, undefined)
    assert.equal(peer.templates, undefined)
    for (const text of [form.id, decision.question, decision.context, decision.options[1].label, input.id, input.note]) {
      assert(!JSON.stringify(peer).includes(text))
    }
  }
  const cancel = new AbortController()
  const waiting = h.ask(b, { ...decision, question: '其他取舍' }, cancel.signal)
  const rejected = assert.rejects(waiting, { name: 'AbortError' })
  const active = await next(done)
  assert.equal(active.sessions[0].pendingDecision, true)
  const inactive = next(active)
  cancel.abort()
  await rejected
  assert.equal((await inactive).sessions[0].pendingDecision, false)
  assert.equal((await h.live('a')).revision, toolbar.revision)
})

test('绑定任务按中文阶段名上报，更名和清空立即收尾，不再提示上报', async t => {
  const h = await harness()
  t.after(h.close)
  const a = await h.root('a')
  await h.start(a, 'worker')
  const child = h.children[0]
  const report = phase => child.task({ action: 'update', phase })
  const setPhases = async phases => {
    const { revision, library } = await (await h.request('sessionId=a')).json()
    const res = await h.request('', { sessionId: 'a', revision, libraryRevision: library.revision, board: { ...defaultBoard, phases } })
    assert.equal(res.status, 200)
  }
  await assert.rejects(report('inspect'), /Unknown phase name/)
  await assert.rejects(report(null))
  const { changes: [receipt] } = await report('阅读')
  const { tasks: [task] } = await child.task({ action: 'list', id: receipt.id })
  assert.deepEqual(receipt, { id: task.id, version: task.version })
  assert.equal(task.phase, '阅读')
  assert.match(h.api.catalog('a'), /阅读/)
  await report('阅读')
  assert.equal((await h.live('a')).activity.events.length, 1)
  await setPhases([{ name: '复核材料', description: '核实材料' }])
  await assert.rejects(report('阅读'), /Unknown phase name/)
  assert.ok(Number.isFinite((await h.live('a')).activity.events[0].end))
  await report('复核材料')
  await setPhases([])
  const empty = await h.live('a')
  assert.deepEqual(empty.config.phases, [])
  assert.deepEqual(empty.activity.events.map(e => e.phase), ['阅读', '复核材料'])
  assert(empty.activity.events.every(e => Number.isFinite(e.end)))
  assert.doesNotMatch(h.api.catalog('a'), /Report phase|复核材料/)
  await assert.rejects(report('复核材料'), /Unknown phase name/)
  await child.end('completed')
})

test('清空阶段不改写已有卡片，新任务卡片和交付只保留验证统计', async t => {
  const h = await harness()
  t.after(h.close)
  const root = await h.root('a')
  const task = await h.create(root, '核对')
  await h.task(root, { action: 'update', id: task.id, version: task.version, phase: '阅读' })
  await (await h.begin(root, 'bash', { command: 'node --test check.mjs' }))({ kind: 'foreground', exitCode: 0 })
  const send = action => h.api.card(root, { action, cardId: progress.id, ...(action === 'publish' && { taskId: task.id }) }, signal)
  await send('publish')
  const { revision, library } = await (await h.request('sessionId=a')).json()
  const res = await h.request('', { sessionId: 'a', revision, libraryRevision: library.revision, board: defaultBoard })
  assert.equal(res.status, 200)
  await send('publish')
  const { activity, cards: [existing, created] } = await h.live('a')
  assert.equal(activity.counts.阅读, 1)
  assert.equal(existing.card.work.phases.counts.阅读, 1)
  for (const card of [created.card, await send('deliver')]) {
    assert.deepEqual(card.work.phases.counts, {})
    assert.deepEqual(card.work.phases.durations, {})
    assert.equal(card.work.phases.passed, 1)
  }
})

test('子代理可读卡和更新发布，主代理等待其完成通知后才交付', async t => {
  const h = await harness()
  const a = await h.root('a')
  const task = await h.create(a, '本分支')
  const other = await h.create(a, '其他分支')
  await h.start(a, 'worker', task.id)
  const child = h.children[0]
  const tool = child.agent.tools.get('nexus_card')
  const call = input => tool.execute(input, { agent: child.agent, signal }).then(JSON.parse)
  const coordinator = cardTool({ ...h.api, canRender: () => true })
  const report = { action: 'deliver', cardId: progress.id, data: { summary: '已完成核对' } }
  let concluded = 0
  const run = { agent: a, signal, concludeTurn() { concluded++ } }
  async function stillWaiting() {
    const published = h.table('cards').get(a.id)
    const raw = await coordinator.execute(report, run)
    assert.deepEqual(JSON.parse(raw), { status: 'waiting' })
    assert.deepEqual(coordinator.output.render(report, raw), [{ type: 'text', text: '尚未交付：仍有子代理结果待处理。' }])
    assert.deepEqual(coordinator.output.presentationMeta(report, raw), {})
    assert.equal(concluded, 0)
    assert.equal(h.table('cards').get(a.id), published)
  }
  await stillWaiting()
  await assert.rejects(coordinator.execute({ ...report, cardId: 'missing' }, run), /Unknown card/)
  await assert.rejects(coordinator.execute({ ...report, cardId: form.id }, run), /display card/)
  const catalog = await call({ action: 'list' })
  assert.deepEqual(catalog.phases, [{ name: '阅读', description: '核实材料' }])
  assert.deepEqual(catalog.cards.map(({ schemaVersion, ...entry }) => {
    assert.match(schemaVersion, /^v1-[a-f0-9]{16}$/)
    return entry
  }), [delivery, progress].map(({ id, name, description }) => ({ id, name, description })))
  assert.deepEqual(JSON.parse(h.api.catalog('a', true).split('\n').at(-1)), catalog)
  const fields = await call({ action: 'read', cardId: delivery.id })
  assert.deepEqual(fields.data.properties.sections.required, ['summary', 'points', 'boundary'])
  assert.equal(fields.schemaVersion, catalog.cards[0].schemaVersion)
  assert.deepEqual(Object.keys(fields).sort(), ['data', 'description', 'id', 'measured', 'mode', 'name', 'schemaVersion'])
  assert(!('questions' in tool.parameters.properties))
  const interactive = await h.api.card(a, { action: 'read', cardId: form.id }, signal)
  assert.deepEqual(interactive.questions.items.required, ['question', 'context', 'options'])
  assert.deepEqual(interactive.answerFields, [{ name: 'note', kind: 'input', required: false }])
  await assert.rejects(h.api.card(a, { action: 'ask', cardId: form.id, decision, questions: [decision] }, signal), /Provide questions/)
  await assert.rejects(call({ action: 'ask', cardId: form.id, questions: [decision] }), /Unavailable/)
  await assert.rejects(h.api.card(child.agent, { action: 'deliver', cardId: progress.id }, signal), /coordinator/)
  await assert.rejects(call({ action: 'read', cardId: form.id }), /coordinator/)
  await assert.rejects(call({ action: 'read', cardId: 'missing' }), /Unknown card/)
  const args = { action: 'publish', taskId: task.id, cardId: progress.id, data: { summary: '开始核对' } }
  await assert.rejects(call({ ...args, taskId: other.id }), /outside/)
  await assert.rejects(call({ ...args, data: { progress: 90 } }))
  await assert.rejects(call({ ...args, summary: '混合格式' }), /Do not mix data/)
  const { tasks: [assigned] } = await child.task({ action: 'list' })
  await child.task({ action: 'update', id: task.id, version: assigned.version, phase: '阅读', progress: 40 })
  const before = await h.live('a')
  assert.deepEqual(before.cards, [])
  const watch = h.live('a', '&since=' + before.revision)
  const { publicationId } = await call(args)
  const initial = (await watch).cards[0]
  assert.equal(initial.authorId, child.agent.id)
  assert.equal(initial.card.work.progress, 40)
  assert.equal(initial.card.work.summary, '开始核对')
  assert.deepEqual(initial.card.work.tasks.map(t => t.id), [task.id])
  assert.equal(initial.card.work.phases.counts.阅读, 1)
  const update = { action: 'update', publicationId, data: { summary: '已核对' } }
  const read = { action: 'read', publicationId }
  await assert.rejects(h.api.card(a, update, signal), /author/)
  await assert.rejects(h.api.card(a, read, signal), /author/)
  assert.equal((await call(read)).schemaVersion, catalog.cards[1].schemaVersion)
  await call(update)
  const after = await h.live('a')
  assert.equal(after.cards.length, 1)
  assert.equal(after.cards[0].card.work.summary, '已核对')
  assert.equal((await call({ action: 'list', taskId: task.id }))[0].publicationId, publicationId)
  await h.task(a, { action: 'assign', id: task.id, revision: after.tasks.revision, owners: ['lead'] })
  await assert.rejects(call(update), /outside/)
  await assert.rejects(call(read), /outside/)
  await assert.rejects(child.task({ action: 'update', phase: '阅读' }), /dispatched task/)
  const notice = { source: { kind: 'subagent-settled', senderSessionId: child.agent.id, stopReason: 'completed' } }
  a.inbox = { nextStep: [notice], nextTurn: [] }
  await child.end('completed')
  await stillWaiting()
  a.inbox.nextTurn.push(a.inbox.nextStep.pop())
  await stillWaiting()
  a.inbox.nextTurn.pop()
  const result = await coordinator.execute(report, run)
  const meta = coordinator.output.presentationMeta(report, result)
  assert.equal(concluded, 1)
  assert.equal(meta.nexusDelivery, 1)
  assert.equal(meta.terminal, true)
  assert.equal(meta.card.work.summary, report.data.summary)
  assert.deepEqual(h.table('cards').get(a.id), after.cards)
  await h.close()
  const resumed = await harness(h.state)
  t.after(resumed.close)
  await resumed.root('a')
  assert.deepEqual((await resumed.live('a')).cards, after.cards)
  await resumed.emit('workspace/session-deleted', { sessionIds: ['a'] })
  assert(!resumed.table('cards').has('a'))
})

test('空目录不提供默认交付，显式配置后可交付且目录更新不改写快照', async t => {
  const h = await harness(storage([]))
  t.after(h.close)
  const a = await h.root('a')
  const edit = (change, revision) => h.request('view=profiles', { profileId: 'initial', revision, libraryRevision: revision, ...change })
  const listing = () => h.api.card(a, { action: 'list' }, signal)
  assert.deepEqual(await listing(), { phases: [{ name: '阅读', description: '核实材料' }], cards: [] })
  await assert.rejects(h.api.card(a, { action: 'deliver' }, signal))
  for (const input of [{ action: 'read' }, { action: 'deliver' }, { action: 'ask', decision }]) {
    await assert.rejects(h.api.card(a, { ...input, cardId: 'brief' }, signal), /Unknown card/)
  }
  assert.equal((await edit({ saveTemplate: delivery }, 0)).status, 200)
  const { id, name: originalName, description } = delivery
  const [{ schemaVersion, ...entry }] = (await listing()).cards
  assert.deepEqual(entry, { id, name: originalName, description })
  const catalogs = () => [h.api.catalog('a'), h.api.catalog('a', true)]
  const originalCatalogs = catalogs()
  const task = await h.create(a, '进度')
  await h.task(a, { action: 'update', id: task.id, version: 1, progress: 50, status: 'running' })
  const current = await h.live('a')
  assert.equal(current.templates, undefined)
  const data = { sections: { summary: { text: '进度正常' },
    ...Object.fromEntries(['points', 'boundary'].map(id => [id, { items: [{ title: '数据', text: '核实' }] }])) } }
  const card = await h.api.card(a, { action: 'deliver', cardId: id, data }, signal)
  const { publicationId } = await h.api.card(a, { action: 'publish', taskId: task.id, cardId: id, data }, signal)
  assert.equal(card.work.progress, 50)
  assert.equal(card.work.status, 'running')
  assert.equal(card.work.tasks[0].id, task.id)
  assert.deepEqual(card.work.rounds.map(row => row.turn), [1])
  const styled = { ...delivery, ui: [...delivery.ui, { id: 'decoration', type: 'text', text: '仅界面显示' }] }
  assert.equal((await edit({ saveTemplate: styled }, 1)).status, 200)
  assert.deepEqual(catalogs(), originalCatalogs)
  const changed = { ...styled, sections: styled.sections.map(s => s.id === 'summary' ? { ...s, limit: 2 } : s) }
  assert.equal((await edit({ saveTemplate: changed }, 2)).status, 200)
  const [rootCatalog, workerCatalog] = catalogs().map(text => JSON.parse(text.split('\n').at(-1)))
  assert.notEqual(rootCatalog.cards[0].schemaVersion, schemaVersion)
  assert.equal(rootCatalog.cards[0].schemaVersion, workerCatalog.cards[0].schemaVersion)
  assert.equal((await h.api.card(a, { action: 'read', cardId: id }, signal)).data.properties.sections.properties.summary.properties.text.maxLength, 2)
  assert.equal((await h.api.card(a, { action: 'read', publicationId }, signal)).schemaVersion, schemaVersion)
  await assert.rejects(h.api.card(a, { action: 'deliver', cardId: id, data }, signal), /character limit/)
  await h.api.card(a, { action: 'update', publicationId, data }, signal)
  assert.equal(card.template.name, delivery.name)
})

test('同一子会话先恢复新实例再收到旧实例结束时，旧实例不得结算新任务', async t => {
  const h = await harness()
  t.after(h.close)
  const root = await h.root('a')
  await h.start(root, 'reader')
  const first = h.children[0]
  await first.dispose()
  const second = await h.activate(first.agent.id, root, 'reader')
  await first.end('completed')
  const current = (await second.task({ action: 'list' })).tasks[0]
  assert.equal(current.status, 'running')
  assert.equal(current.runs[0].runId, second.run.runId)
  await second.end('error')
  assert.equal((await h.live('a')).tasks.tasks[0].status, 'blocked')
})

test('同轮并发结束数超过派遣账本容量时所有任务仍能结算', async t => {
  const h = await harness()
  t.after(h.close)
  const root = await h.root('a')
  await Promise.all(Array.from({ length: 34 }, (_, i) => h.start(root, 'worker-' + i)))
  await Promise.all(h.children.slice().reverse().map(child => child.end('completed')))
  const { tasks } = await h.live('a')
  assert.equal(tasks.tasks.length, 34)
  assert.equal(tasks.tasks.filter(task => task.status === 'completed').length, 34)
  assert.equal(h.table('sessions').get('a').workers.length, 32)
})

test('通知唤醒的派遣与子代理工具保留同一根轮次，跨轮结算不重复累计工具耗时', async t => {
  let now = 1000
  t.mock.method(Date, 'now', () => now)
  const h = await harness()
  t.after(h.close)
  const root = await h.root('a')
  await h.emit('agent/inbox/claimed', { agent: root, turn: 1, message: { source: { kind: 'user' } } })
  await h.start(root, 'first')
  await h.children[0].end('completed')
  now = 2000
  root.session.turn = 2
  await h.emit('agent/inbox/claimed', { agent: root, turn: 2, message: { source: { kind: 'subagent-settled' } } })
  await h.start(root, 'second')
  const worker = h.children[1]
  now = 3000
  const finish = await h.begin(worker.agent, 'read', { file_path: 'source.ts' })
  now += 3000
  await finish({})
  root.session.turn = 3
  await h.emit('agent/inbox/claimed', { agent: root, turn: 3, message: { source: { kind: 'user' } } })
  await (await h.begin(worker.agent, 'read', { file_path: 'other.ts' }))({})
  now = 12000
  await worker.end('completed')
  const update = await h.live('a')
  assert.deepEqual(update.activity.events.map(event => event.turn), [2, 2])
  const { rows } = projectSession(update, { query: '', status: '', phase: '' }, 'lead')
  assert.equal(taskTime(rows[1], now), 10000)
  assert.deepEqual(rows[1].rounds.map(round => round.turn), [2, 3])
})

test('异常退出只结算至最后可信采样、事件或派遣起点，不把停机算作工时', async t => {
  let now = 1000
  t.mock.method(Date, 'now', () => now)
  const h = await harness()
  const root = await h.root('a')
  await h.start(root, 'first')
  now = 2000
  const finish = await h.begin(h.children[0].agent, 'read', { file_path: 'one.ts' })
  now = 5000
  await finish({})
  await h.emit('agent/status', { agent: root, status: 'idle' })
  const sampled = structuredClone(h.state)
  const orphan = structuredClone(h.state)
  orphan.tables.get('sessions').delete('a')
  delete orphan.tables.get('activities').get('a').sampledAt
  const noSample = structuredClone(h.state)
  noSample.tables.get('activities').clear()
  await h.close()
  now += 12 * 60 * 60 * 1000
  for (const [state, cutoff] of [[sampled, 5000], [orphan, 5000], [noSample, 1000]]) {
    const next = await harness(state)
    await next.root('a')
    const update = await next.live('a')
    assert.equal(update.tasks.tasks[0].runs[0].endedAt, cutoff)
    assert.equal(update.tasks.tasks[0].updatedAt, cutoff)
    assert.equal(update.activity.workers[0].endedAt, cutoff)
    assert.equal(sessionTime(update, now), cutoff - 1000)
    await next.close()
  }
})
