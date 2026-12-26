import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { apply, name } from '../lib/index.js'
import { apply as register } from '../lib/dispatch.js'
import { SessionSettings } from '../src/client/store.ts'
import { parse } from 'yaml'
import { allowedCoordinatorTools, coreCoordinatorTools, deniedWorkerTools } from '../src/policy.ts'
import {
  availablePresets, initialChoice, parseGlobalDefaults,
  resolveRoute, serializeGlobalDefaults, validWorkerName,
} from '../src/shared.ts'
import { removeWorkerWorktree } from '../src/worktree.ts'

const a = { provider: 'one', model: 'shared' }
const b = { provider: 'two', model: 'shared' }
const catalog = [{ id: 'nexus' }, { id: 'broken', broken: {} }, { id: 'review' }, { id: 'standard' }]
const presets = availablePresets(catalog)

test('跨代工具入口仅挂载于 Nexus 预设，不改变宿主默认工具根', () => {
  const [{ insert }] = parse(readFileSync(new URL('../cordis.patch.yml', import.meta.url), 'utf8'))
  const provider = row => /tool-(?:executor|registry)-native$|^dsh-nexus\/tools$/.test(row.name)
  assert.equal(insert.some(provider), false)
  const { plugins } = insert.find(row => row.id === 'preset-nexus').config
  const roots = plugins.filter(provider)
  assert.deepEqual(roots, [{ id: 'nexus-tools', name: 'dsh-nexus/tools' }])
  const { prefix } = plugins.find(row => row.id === 'persona').config
  assert.match(prefix, /delegate read-only investigation first, then assign work from findings/i)
  assert.match(prefix, /ask the user only via nexus_decide/i)
  assert.match(prefix, /nexus_deliver alone/)
})

test('主代理开放协调、决策和交付工具，条件选模不变，子代理不参与用户决策', () => {
  const base = ['subagent', 'send_message', 'interrupt_agent', 'list_agents', 'get_subagent_result', 'nexus_decide', 'nexus_deliver']
  assert.deepEqual([...coreCoordinatorTools], base)
  assert.deepEqual(allowedCoordinatorTools(false), base)
  assert.deepEqual(allowedCoordinatorTools(true), [...base, 'list_subagent_models'])
  for (const tool of ['nexus_decide', 'nexus_deliver']) assert(deniedWorkerTools('write').includes(tool))

  const writeDenied = deniedWorkerTools('write')
  for (const tool of ['ask_user_question', 'plan', 'schedule_edit', 'schedule_view', 'enter_worktree', 'exit_worktree', 'wait_agent']) {
    assert(writeDenied.includes(tool), `expected ${tool} in workerDeniedTools`)
  }
  assert(!writeDenied.includes('write'))

  const readonlyDenied = deniedWorkerTools('readonly')
  for (const tool of [
    'ask_user_question', 'write', 'edit', 'apply_patch', 'str_replace_editor', 'bash',
    'terminal_open', 'terminal_send', 'terminal_signal', 'terminal_close',
    'cua', 'cua_run_code', 'workflow', 'team_task_create', 'team_task_update', 'subagent', 'subagent_fork',
  ]) {
    assert(readonlyDenied.includes(tool), `expected ${tool} in readonlyDeniedTools`)
  }
})

test('选择器排除主预设与无效预设，首次优先标准模式，随后记住上一次预设、有效模型与推理强度', () => {
  assert.equal(name, 'dsh-nexus')
  assert.equal(typeof apply, 'function')
  assert.deepEqual(presets, [{ id: 'review' }, { id: 'standard' }])
  assert.equal(initialChoice(null, presets).preset, 'standard')
  assert.equal(initialChoice('review', presets).preset, 'review')
  assert.equal(initialChoice('removed', presets).preset, 'standard')
  assert.equal(initialChoice('nexus', []).preset, '')

  assert.deepEqual(parseGlobalDefaults('review'), { preset: 'review', models: [] })
  const savedGlobal = serializeGlobalDefaults({ preset: 'review', models: [a, b], reasoningEffort: 'high' })
  const next = initialChoice(savedGlobal, presets, [b])
  assert.equal(next.preset, 'review')
  assert.deepEqual(next.models, [b])
  assert.equal(next.reasoningEffort, undefined)
  assert.equal(initialChoice({ preset: 'review', models: [b], reasoningEffort: 'turbo' }, presets, [b]).reasoningEffort, 'turbo')
  assert.equal(initialChoice({ preset: 'review', models: [a], reasoningEffort: 'turbo' }, presets, [b]).reasoningEffort, undefined)
})

test('未选模型时跟随主代理，显式选择不得超出用户指定的提供商和模型', () => {
  assert.equal(resolveRoute([]), undefined)
  assert.equal(resolveRoute([a, b]), a)
  assert.equal(resolveRoute([a, b], b), b)
  assert.throws(() => resolveRoute([a], b), /model-unavailable/)
  assert.throws(() => resolveRoute([], a), /model-unavailable/)
})

test('派遣工具默认 fail-closed 为 readonly，校验名称、长度上限、模式、隔离和 send_message 写锁', async () => {
  assert.equal(validWorkerName('worker-1'), true)
  assert.equal(validWorkerName('lead'), false)
  assert.equal(validWorkerName('BadName'), false)
  assert.equal(validWorkerName('1abc'), false)

  const tools = new Map()
  let guard
  const calls = []
  let allowed = [...coreCoordinatorTools]
  let sendMessageDenial
  const contexts = new Map()
  register({
    systemPrompt: { context: entry => contexts.set(entry.name, entry) },
    tools: { register: tool => tools.set(tool.name, tool), guard: fn => { guard = fn } },
    nexusDispatch: {
      budget: id => ({ limit: id === 'parent' ? 3 : undefined, used: 2 }),
      start: async (...args) => { calls.push(args); return { kind: 'activation', name: 'w', mode: 'readonly', isolation: 'shared' } },
      models: async () => [],
      result: async (agent, name) => ({ agent: agent.id, name, status: 'unknown' }),
      allowedTools: () => allowed,
      checkToolCall: run => run.name === 'send_message' ? sendMessageDenial : undefined,
    },
  })
  const run = { agent: { id: 'parent' }, signal: new AbortController().signal }
  const limit = contexts.get('nexus:dispatch-limit'), balance = contexts.get('nexus:dispatch-balance')
  assert.equal(limit.required, true)
  assert.match(limit.text({ session: run.agent }), /: 3[.]/)
  assert.equal(balance.text({ session: run.agent }), 'Used: 2; remaining: 1.')
  for (const name of ['subagent', 'get_subagent_result']) {
    assert.doesNotMatch(tools.get(name).description, /poll|waking|receipt|automatically/i)
  }
  const fields = tools.get('subagent').parameters.properties
  assert.match(fields.prompt.description, /constraints, known findings and acceptance criteria/)
  assert.deepEqual(fields.mode, { type: 'string', enum: ['readonly', 'write'] })
  assert.deepEqual(fields.isolation, { type: 'string', enum: ['shared', 'worktree'] })
  assert.match(limit.text({ session: { id: 'other' } }), /unlimited/)
  assert.equal(balance.text({ session: { id: 'other' } }), '')
  assert.match(tools.get('subagent').output.render({}, { remaining: 0 })[0].text, /remaining: 0/)
  assert.equal(guard({ ...run, name: 'subagent' }), undefined)
  assert.equal(guard({ ...run, name: 'list_subagent_models' }).info.code, 'UNKNOWN_TOOL')
  allowed = [...coreCoordinatorTools, 'list_subagent_models']
  assert.equal(guard({ ...run, name: 'list_subagent_models' }), undefined)
  for (const name of ['bash', 'task_create', 'cua_run_code', 'mcp__fixture__search']) {
    assert.equal(guard({ ...run, name }).info.code, 'UNKNOWN_TOOL')
  }
  sendMessageDenial = 'shared write lock held'
  assert.equal(guard({ ...run, name: 'send_message', arguments: { agent: 'w1' } }), 'shared write lock held')

  const lookup = tools.get('get_subagent_result').execute
  assert.equal(guard({ ...run, name: 'get_subagent_result' }), undefined)
  assert.deepEqual(JSON.parse(await lookup({ name: 'reader' }, run)), { agent: 'parent', name: 'reader', status: 'unknown' })
  await assert.rejects(lookup({ name: 'lead' }, run), /Invalid worker/)
  await assert.rejects(lookup({ sessionId: 'foreign' }, run), /optional worker name/)
  await assert.rejects(lookup({}, { ...run, signal: AbortSignal.abort() }), /abort/i)

  const call = tools.get('subagent').execute
  const job = { description: 'Review', prompt: 'Read the brief' }
  assert.throws(() => call({ ...job, agent_preset: 'other' }, run), /Invalid field/)
  assert.throws(() => call({ ...job, description: 'x'.repeat(1025) }, run), /1024/)
  assert.throws(() => call({ ...job, name: 'lead' }, run), /Invalid worker name/)
  assert.throws(() => call({ ...job, name: 'Upper' }, run), /Invalid worker name/)
  assert.throws(() => call({ ...job, mode: 'admin' }, run), /Invalid mode/)
  assert.throws(() => call({ ...job, isolation: 'docker' }, run), /Invalid isolation/)
  assert.throws(() => call({ ...job, model: 'other' }, run), /together/)
  assert.throws(() => call(job, { signal: run.signal }), /live parent/)
  assert.throws(() => call(job, { ...run, signal: AbortSignal.abort() }), /abort/i)

  // 省略 mode 默认 fail-closed 为 readonly
  await call(job, run)
  assert.equal(calls[0][1].mode, 'readonly')
  assert.equal(calls[0][1].isolation, 'shared')

  assert.throws(() => call({ ...job, reasoning_effort: 'medium' }, run), /requires provider and model/)
  await call({ ...job, ...a, name: 'auditor-1', mode: 'readonly', isolation: 'worktree', reasoning_effort: 'medium' }, run)
  assert.deepEqual(calls[1][1], {
    ...a, description: 'Review', prompt: 'Read the brief',
    name: 'auditor-1', mode: 'readonly', isolation: 'shared', reasoningEffort: 'medium',
  })
  const write = { ...job, mode: 'write', verification: 'Check save only', persistent_tests: 'none' }
  assert.throws(() => call({ ...job, mode: 'write' }, run), /verification/)
  assert.throws(() => call({ ...write, persistent_tests: 'all' }, run), /persistent_tests/)
  assert.throws(() => call({ ...job, persistent_tests: 'update' }, run), /Read-only/)
  await call(write, run)
  assert.equal(calls.at(-1)[1].verification, write.verification)
  assert.equal(calls.at(-1)[1].persistentTests, 'none')
})

test('前端 Store 队列合并等待真实结算、支持在途 reload、409 locked 自动同步与 503 错报', async () => {
  const initial = { preset: 'standard', models: [], revision: 0, presets, locked: false }
  const calls = []
  const firstPost = Promise.withResolvers()
  const secondPost = Promise.withResolvers()
  const thirdGet = Promise.withResolvers()
  const store = new SessionSettings('case/1', async (url, init) => {
    calls.push({ url, init })
    if (calls.length === 1) return Response.json(initial)
    if (calls.length === 2) return firstPost.promise
    if (calls.length === 3) return secondPost.promise
    return thirdGet.promise
  })
  await store.load()
  assert.equal(calls[0].url, '/api/nexus/dispatch?sessionId=case%2F1')

  // 排队变更必须等待整个批次结算（不提前 resolve），从而 reportFailure 不会漏报
  const p1 = store.load({ preset: 'review' })
  let queuedResolved = false
  const p2 = store.load({ models: [a], reasoningEffort: 'high' }).then(() => { queuedResolved = true })
  await Promise.resolve()
  assert.equal(queuedResolved, false)

  firstPost.resolve(Response.json({ ...initial, preset: 'review', revision: 1 }))
  // 等待进入第二次 POST 后再触发无参 reload，验证在途 POST 期间的 reload 不会被吞掉
  await new Promise(r => setTimeout(r, 10))
  const p3 = store.load()
  secondPost.resolve(Response.json({ ...initial, preset: 'review', models: [a], reasoningEffort: 'high', revision: 2 }))
  thirdGet.resolve(Response.json({ ...initial, preset: 'review', models: [a], reasoningEffort: 'high', revision: 2, locked: true }))
  await Promise.all([p1, p2, p3])
  assert.equal(queuedResolved, true)
  assert.equal(calls.length, 4)
  assert.equal(calls[3].init.method, 'GET')
  assert.equal(store.snapshot().data.locked, true)

  // 排队中的第二次 POST 遇 503 失败时，调用方 await 后可立即观测到 error
  const fail1 = Promise.withResolvers()
  const fail2 = Promise.withResolvers()
  let n = 0
  const store2 = new SessionSettings('case/2', async (_url, init) => {
    n++
    if (n === 1) return Response.json(initial)
    if (n === 2) return fail1.promise
    if (n === 3) return fail2.promise
    return Response.json({ ...initial, locked: true, revision: 1 })
  })
  await store2.load()
  const fp1 = store2.load({ models: [a] })
  const fp2 = store2.load({ models: [a, b] })
  fail1.resolve(Response.json({ ...initial, models: [a], revision: 1 }))
  fail2.resolve(Response.json({ error: 'unavailable' }, { status: 503 }))
  await fp2
  await fp1
  assert.equal(store2.snapshot().error, 'unavailable')
  assert.deepEqual(store2.snapshot().data.models, [a])

  // preset 遇到 409 locked 自动通过 GET 同步锁定态而不毒化模型面板
  n = 0
  const store3 = new SessionSettings('case/3', async (_url, init) => {
    n++
    if (n === 1) return Response.json(initial)
    if (n === 2 && init.method === 'POST') return Response.json({ error: 'locked' }, { status: 409 })
    return Response.json({ ...initial, locked: true, revision: 0 })
  })
  await store3.load()
  await store3.load({ preset: 'review' })
  assert.equal(store3.snapshot().error, undefined)
  assert.equal(store3.snapshot().data.locked, true)

  store.dispose()
  store2.dispose()
  store3.dispose()
})

test('宿主修复全量回归：重启 stale 恢复、单轮并行双写原子串行/worktree、子目录保留、失败不漏分支、只读 run_code 与孙代理拦截', async () => {
  const catalogRoutes = [a, b]
  let route
  let api
  let globalVal = serializeGlobalDefaults({ preset: 'review', models: [a, b], reasoningEffort: 'high' })
  const rows = new Map([
    ['s-old', {
      preset: 'review',
      models: [a],
      revision: 1,
      workers: [{
        id: 'crashed-1', name: 'crashed-writer', label: 'Interrupted job',
        mode: 'write', isolation: 'shared', status: 'running', startedAt: 100,
      }],
      workerModes: { 'evicted-ro': 'readonly' },
    }],
  ])
  const launches = []
  const listeners = new Map()
  const emit = (event, payload) => { for (const fn of listeners.get(event) ?? []) fn(payload) }
  const restrictCalls = []
  const childRestrictCalls = []
  const childGuards = []
  const childSandboxEvents = []
  const workerContexts = []
  const workerSections = []
  const workerPrompt = {
    context: entry => { workerContexts.push(entry); return () => {} },
    section: entry => { workerSections.push(entry); return () => {} },
  }

  const repo = mkdtempSync(join(tmpdir(), 'nexus-git-test-'))
  const subdir = join(repo, 'packages', 'app')
  mkdirSync(subdir, { recursive: true })
  try {
    execFileSync('git', ['init', '-q'], { cwd: repo })
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repo })
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: repo })
    writeFileSync(join(subdir, '.keep'), '')
    execFileSync('git', ['add', 'packages/app/.keep'], { cwd: repo })
    execFileSync('git', ['commit', '-m', 'init', '-q'], { cwd: repo })
    const untrackedSubdir = join(repo, 'packages', 'untracked')
    mkdirSync(untrackedSubdir, { recursive: true })
    let currentCwd = subdir

    const agent = {
      id: 's',
      step: input => input,
      runtimeContext: { project: () => undefined },
      options: { provider: 'one', model: 'shared' },
      session: { header: { cwd: subdir } },
      ctx: {
        tools: { restrict: filter => { restrictCalls.push(filter); return () => {} } },
        systemPrompt: { context: () => assert.fail('主代理不得注册 Nexus 自有动态上下文') },
      },
    }
    const agentsMap = new Map([['s', agent]])
    const sandboxModes = new Map()
    let failEffort = false
    const ctx = {
      effect: fn => fn(),
      sessionProjections: { register: async definition => ({ stateOf: () => definition.init({}, 0) }) },
      on(event, fn) {
        const list = listeners.get(event) ?? []
        list.push(fn)
        listeners.set(event, list)
      },
      get: key => {
        if (key === 'subagentModelSelection') return { allowedRoutes: () => [] }
        if (key === 'workingDirectory') return { get: () => currentCwd, host: () => undefined }
        if (key === 'sandboxPolicy') {
          return {
            overrideOf: s => sandboxModes.get(s),
            resolve: req => ({ mode: sandboxModes.get(req?.session) ?? 'workspace-write' }),
          }
        }
        if (key === 'llm') {
          return {
            isModelInCatalog: async (provider, model) => catalogRoutes.some(r => r.provider === provider && r.model === model),
            resolveCallConfig: async cfg => {
              if (failEffort && cfg.reasoningEffort) {
                const err = new Error('unsupported')
                err.code = 'UNSUPPORTED_REASONING_EFFORT'
                throw err
              }
              return cfg
            },
          }
        }
        return undefined
      },
      provide: (_, value) => { api = value },
      storageDomain: {
        open: async () => ({
          global: { get: () => globalVal, set: async v => { globalVal = v } },
          table: () => ({ get: k => rows.get(k), put: async (k, v) => rows.set(k, v), entries: () => rows.entries() }),
          close: async () => {},
        }),
      },
      tools: {
        get: (toolName, target) => {
          if (target === agent) return ['subagent', 'send_message', 'interrupt_agent', 'list_agents', 'get_subagent_result', 'list_subagent_models'].includes(toolName) ? {} : undefined
          return ['read', 'write', 'edit', 'bash', 'ask_user_question', 'wait_agent'].includes(toolName) ? {} : undefined
        },
      },
      agents: { get: id => agentsMap.get(id), turnBoundaryOf: () => ({ lastTurn: 0 }) },
      agentPresets: { list: async () => catalog, composedPreset: c => c === agent.ctx ? 'nexus' : 'review' },
      subagents: {
        rootOf: x => x === agent ? agent : agent,
        namesOf: x => ({ self: launches.find(p => p.childId === x.id)?.name, parent: 'lead' }),
        resolveMaxDepth: () => 2,
        startActivation: async payload => {
          launches.push(payload)
          // 模拟短暂异步延迟，验证并行双写不会竞态击穿共享写锁
          await new Promise(r => setTimeout(r, 15))
          const session = {
            header: { parentSession: payload.parent.id },
            append: (type, data) => {
              if (type === 'sandbox/mode') {
                sandboxModes.set(session, data.mode)
                childSandboxEvents.push({ id: payload.childId, mode: data.mode })
              }
            },
          }
          const child = {
            id: payload.childId,
            status: 'running',
            session,
            ctx: {
              tools: {
                restrict: filter => { childRestrictCalls.push({ id: payload.childId, filter }); return () => {} },
                guard: fn => { childGuards.push({ id: payload.childId, fn }); return () => {} },
              },
              systemPrompt: workerPrompt,
            },
          }
          agentsMap.set(payload.childId, child)
          emit('agent/created', { agent: child })
          return { childId: payload.childId, name: payload.name ?? `agent-${launches.length}` }
        },
      },
      connection: { fetch: { register: r => { route = r } } },
    }
    await apply(ctx)

    // [H5] 启动时磁盘残留的 running 共享写行必须自动回收为 aborted/superseded
    assert.equal(rows.get('s-old').workers[0].status, 'aborted')
    assert.equal(rows.get('s-old').workers[0].superseded, true)

    // [H3] 全局已存 2 个有效模型，新建会话 agent/created 时 Turn 1 就应放行 list_subagent_models
    emit('agent/created', { agent })
    assert.deepEqual(restrictCalls.at(-1).allow, ['subagent', 'send_message', 'interrupt_agent', 'list_agents', 'get_subagent_result', 'list_subagent_models'])

    const signal = new AbortController().signal

    // [H6] 显式不支持的 reasoningEffort 抛错前不能创建或泄漏 worktree/分支
    failEffort = true
    await assert.rejects(
      api.start(agent, { ...a, description: 'Leak test', prompt: 'Go', mode: 'write', isolation: 'worktree', reasoningEffort: 'max' }, signal),
      /unsupported/,
    )
    const branchesAfterFail = execFileSync('git', ['branch', '--list', 'nexus/*'], { cwd: repo, encoding: 'utf8' }).trim()
    assert.equal(branchesAfterFail, '')
    failEffort = false

    // [H1] + [M2] 单轮并行双写：一个占 shared，另一个自动建 worktree 并保留已提交子目录 packages/app
    const [w1, w2] = await Promise.all([
      api.start(agent, { description: 'Write A', prompt: 'Edit A', mode: 'write', name: 'writer-a' }, signal),
      api.start(agent, { description: 'Write B', prompt: 'Edit B', mode: 'write', name: 'writer-b' }, signal),
    ])
    assert.equal(w1.isolation, 'shared')
    assert.equal(w2.isolation, 'worktree')
    assert(w2.cwd?.endsWith(join('packages', 'app')), `expected subdir preserved, got ${w2.cwd}`)
    assert.equal(existsSync(w2.cwd), true)

    // [N2] 未提交子目录建 worktree 时优雅回退到 worktree 根目录，不返回不存在的路径
    currentCwd = untrackedSubdir
    const w3 = await api.start(agent, { description: 'Write U', prompt: 'Edit U', mode: 'write', isolation: 'worktree', name: 'writer-u' }, signal)
    assert.equal(w3.isolation, 'worktree')
    assert.equal(existsSync(w3.cwd), true)
    assert(!w3.cwd.endsWith(join('packages', 'untracked')))
    emit('subagent/end', { id: launches[2].childId, parentSessionId: 's', stopReason: 'aborted' })
    currentCwd = subdir

    // [L2] 共享写锁持有期间，send_message 续跑其他共享写子代理会被 checkToolCall 拦截
    const w1Id = launches[0].childId
    const w2Id = launches[1].childId
    assert.equal(api.checkToolCall({ name: 'send_message', agent, signal, arguments: { agent: 'writer-a' } }), undefined)

    // [C1] 只读子代理钉死 sandbox/mode = read-only，拦截 run_code 提权，放行普通 read-only run_code
    const ro = await api.start(agent, { description: 'Inspect', prompt: 'Read', mode: 'readonly', name: 'reader' }, signal)
    const roId = launches[3].childId
    assert.equal(ro.mode, 'readonly')
    assert.equal(launches[3].delivery, 'parent')
    assert.equal(workerSections.length, launches.length)
    assert(workerSections.every(entry => entry.name === 'behavior:progress-updates' && entry.text === ''))
    assert.deepEqual(workerContexts.slice(-2).map(entry => entry.name), ['subagent:identity', 'nexus:worker-mandate'])
    assert.match(workerContexts.at(-2).text(), /"reader".*"lead"/)
    assert.match(workerContexts.at(-1).text(), /active peers.*critical decisions/)
    assert(workerContexts.some(entry => entry.text().includes(w2.cwd)))
    for (const entry of workerContexts) {
      assert.doesNotMatch(entry.text(), /silently|waiting|send_message|automatically/i)
    }
    assert.match(workerContexts.at(-1).text(), /Read-only assignment/)
    assert(childSandboxEvents.some(e => e.id === roId && e.mode === 'read-only'))
    const roGuard = childGuards.find(g => g.id === roId).fn
    const writeGuard = childGuards.find(g => g.id === w1Id).fn
    for (const denial of [roGuard({ name: 'edit', signal }), writeGuard({ name: 'ask_user_question', signal }),
      roGuard({ name: 'run_code', signal, arguments: { sandbox_permissions: 'workspace-write' } })]) {
      assert.equal(typeof denial, 'string')
      assert.doesNotMatch(denial, /lead|coordinator|report/i)
    }
    assert.equal(roGuard({ name: 'run_code', signal, arguments: { code: '1+1' } }), undefined)
    const message = agent => ({ name: 'send_message', signal, arguments: { agent, message: 'Progress' } })
    for (const guard of [roGuard, writeGuard]) {
      for (const target of ['lead', agent.id]) assert.match(guard(message(target)), /final reply/)
      assert.match(guard(message('writer-u')), /active peer/)
    }
    assert.equal(roGuard(message('writer-a')), undefined)
    assert.equal(writeGuard(message(roId)), undefined)

    // [H4] depth >= 2 孙代理必须继承 workerDeniedTools（不逃逸 ask_user_question）
    const grandChild = {
      id: 'grandchild-1',
      session: { header: { parentSession: w1Id } },
      ctx: {
        tools: {
          restrict: filter => { childRestrictCalls.push({ id: 'grandchild-1', filter }); return () => {} },
          guard: fn => { childGuards.push({ id: 'grandchild-1', fn }); return () => {} },
        },
        systemPrompt: workerPrompt,
      },
    }
    emit('agent/created', { agent: grandChild })
    const grandchildGuard = childGuards.find(g => g.id === grandChild.id).fn
    assert.match(grandchildGuard(message(agent.id)), /final reply/)
    assert.equal(grandchildGuard(message('reader')), undefined)
    const gcRestrict = childRestrictCalls.find(c => c.id === 'grandchild-1')
    assert(gcRestrict && gcRestrict.filter.deny.includes('ask_user_question'))

    // [M5] 被裁剪的历史只读子代理冷恢复时从 workerModes 恢复 readonly；未知历史子代理 fail-closed 为 readonly
    const evictedRo = {
      id: 'evicted-ro',
      session: { header: { parentSession: 's-old' }, append: () => {} },
      ctx: {
        tools: { restrict: filter => { childRestrictCalls.push({ id: 'evicted-ro', filter }); return () => {} }, guard: () => () => {} },
        systemPrompt: workerPrompt,
      },
    }
    emit('agent/created', { agent: evictedRo })
    assert(childRestrictCalls.find(c => c.id === 'evicted-ro').filter.deny.includes('write'))

    const unknownOld = {
      id: 'evicted-unknown',
      session: { header: { parentSession: 's-old' }, append: () => {} },
      ctx: {
        tools: { restrict: filter => { childRestrictCalls.push({ id: 'evicted-unknown', filter }); return () => {} }, guard: () => () => {} },
        systemPrompt: workerPrompt,
      },
    }
    emit('agent/created', { agent: unknownOld })
    assert(childRestrictCalls.find(c => c.id === 'evicted-unknown').filter.deny.includes('write'))

    // [M2] 空改动 worktree 在 aborted 结束时自动回收，避免泄漏
    emit('subagent/end', { id: w2Id, parentSessionId: 's', stopReason: 'aborted' })
    await new Promise(r => setTimeout(r, 120))
    const branchesAfterAbort = execFileSync('git', ['branch', '--list', 'nexus/*'], { cwd: repo, encoding: 'utf8' }).trim()
    assert.equal(branchesAfterAbort, '')

    // 清理 w1
    emit('subagent/end', {
      id: w1Id, parentSessionId: 's', stopReason: 'completed',
      lastAssistantMessage: [{ type: 'text', text: 'Done A' }],
    })
    assert.equal((await api.result(agent, 'writer-a')).text, 'Done A')
    assert.equal((await api.result(agent, 'writer-b')).status, 'aborted')
    assert.equal((await api.result(agent, 'reader')).status, 'running')
    assert.equal((await api.result(agent, 'crashed-writer')).status, 'unknown')
    await assert.rejects(api.result({ ...agent }, 'writer-a'), /Session unavailable/)
    assert.equal(launches.length, 4)
    emit('subagent/start', { id: w1Id, parentSessionId: 's' })
    const resumed = await api.result(agent, 'writer-a')
    assert.equal(resumed.status, 'running')
    assert(!('text' in resumed))
    emit('subagent/end', { id: w1Id, parentSessionId: 's', stopReason: 'refusal' })
    assert.equal((await api.result(agent, 'writer-a')).status, 'refusal')
    assert(!('text' in await api.result(agent, 'writer-a')))
    emit('agent/disposed', { agent: agentsMap.get(roId) })
    assert.equal((await api.result(agent, 'reader')).status, 'unknown')
    emit('subagent/end', { id: roId, parentSessionId: 's', stopReason: 'completed', lastAssistantMessage: [
      { type: 'reasoning', text: 'private' }, { type: 'text', text: 'x'.repeat(8191) + '🙂y' },
    ] })
    const full = await api.result(agent, 'reader')
    assert.equal(full.text, 'x'.repeat(8191))
    assert.equal(full.truncated, true)
    assert((await api.result(agent)).every(item => !('text' in item)))
  } finally {
    rmSync(realpathSync(repo), { recursive: true, force: true })
  }
})
