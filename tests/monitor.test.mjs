import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fileKind, isActivity, telemetryAt } from '../src/activity.ts'
import { defaultBoard } from '../src/phases.ts'
import { dispatchTask, emptyTaskBook, runTaskCommand, settleTask } from '../src/tasks.ts'
import { createMonitor } from '../src/monitor.ts'

const root = { id: 'r', root: 'r' }
const child = { id: 'c', root: 'r' }
const other = { id: 'o', root: 'o' }
const ok = value => ({ isError: false, value, content: [{ type: 'text', text: 'PRIVATE_OUTPUT' }] })
const foreground = (exitCode, extra = {}) => ok({ kind: 'foreground', exitCode, stdout: { text: 'PRIVATE_LOG' }, ...extra })

function fixture(jobs, board, taskOf) {
  const listeners = new Map()
  const updates = []
  const monitor = createMonitor({
    on: (event, handler) => listeners.set(event, handler),
    get: name => name === 'jobs' ? jobs : undefined,
  }, agent => agent.root, id => updates.push(id), () => board, taskOf)
  const emit = (event, ...args) => listeners.get(event)(...args)
  const claim = (turn, kind = 'user', agent = root) => emit('agent/inbox/claimed', { agent, message: { source: { kind } }, turn })
  function start(name, args, agent = child, parent) {
    const run = Object.freeze({ name, agent, token: Symbol('call'), arguments: args, parent })
    const unchanged = Promise.resolve('untouched')
    assert.equal(emit('tools/execute', run, () => unchanged), unchanged)
    return run
  }
  const end = (run, result) => emit('tools/result', { ...run }, result)
  const call = (name, args, result, agent) => end(start(name, args, agent), result)
  const view = (workers = []) => monitor.snapshot(root.id, workers)
  return { ...monitor, emit, updates, start, end, call, claim, view }
}

test('tracks overlapping PTC bindings by token, not wrappers, model text or result object identity', t => {
  let now = 100
  t.mock.method(Date, 'now', () => now)
  const { claim, start, end, call, updates, view } = fixture()
  claim(1)
  const wrapper = start('run_code', { code: 'await tools.write({ file_path: "fiction.ts" })' })
  for (const name of ['send_message', 'subagent', 'list_agents', 'ask_user_question', 'job_output', 'unknown']) {
    call(name, { command: 'npm test' }, ok({}))
  }
  call('bash', { command: 'npm test' }, foreground(0), { id: 'unrelated' })
  const command = start('bash', { command: 'TOKEN=PRIVATE_ENV node --test --token PRIVATE_ARG' }, child, wrapper)
  now = 105
  const read = start('read', { file_path: 'a.ts' }, child, wrapper)
  now = 111
  end(read, ok({ lines: ['PRIVATE_CONTENT'] }))
  const running = view()
  assert.equal(running.sampledAt, 111)
  assert.deepEqual(running.durations, {})
  assert.deepEqual(running.usage, { toolMs: 17, verificationMs: 11 })
  assert.deepEqual(running.events.map(e => e.end), [undefined, 111])
  assert.equal(running.pending, 1)
  now = 120
  end(command, foreground(7))
  end(command, foreground(0))
  end(wrapper, ok({}))
  const done = view()
  assert.deepEqual(done.events.map(e => [e.agentId, e.tool, e.outcome]), [['c', 'bash', 'failed'], ['c', 'read', 'passed']])
  assert.deepEqual(done.durations, {})
  assert.equal(done.usage.verificationMs, 20)
  assert.deepEqual([done.passed, done.failed, done.pending], [0, 1, 0])
  assert.equal(running.events[0].end, undefined)
  assert.doesNotMatch(JSON.stringify(done), /PRIVATE|fiction/)
  assert.deepEqual(updates, Array(5).fill('r'))
})

test('human turns accumulate per root and keep calls in their start turn across notices and disposal', t => {
  let now = 100
  t.mock.method(Date, 'now', () => now)
  const { claim, call, start, end, emit, clear, view, snapshot } = fixture()
  claim(1)
  call('glob', {}, ok({}), root)
  call('web_fetch', {}, ok({}), other)
  claim(2, 'subagent-settled')
  claim(3, 'agent-message')
  claim(2, 'user', child)
  claim(1)
  const old = start('write', { file_path: 'old.js' })
  assert.equal(view().events.length, 2)
  now = 120
  claim(4)
  end(old, ok({ operation: 'create', path: '/old.js', before: null, after: 'data' }))
  assert.deepEqual(view().files.map(f => f.path), ['/old.js'])
  assert.deepEqual(view().turns, [{ turn: 1, startedAt: 100 }, { turn: 4, startedAt: 120 }])
  assert.deepEqual(view().durations, {})
  assert.equal(view().usage.toolMs, 20)
  assert.equal(snapshot('o', []).events.length, 1)
  call('read', { file_path: 'new.js' }, ok({}))
  const late = start('bash', { command: 'go test ./...' })
  emit('agent/disposed', { agent: child })
  end(late, foreground(0))
  const worker = { name: 'agent', label: 'title', startedAt: 110, status: 'completed', summary: 'PRIVATE_SUMMARY' }
  const current = view([{ ...worker, id: 'earlier' }, { ...worker, id: 'c' }, { ...worker, id: 'new', startedAt: 125 }])
  assert.deepEqual(current.workers.map(w => w.id), ['earlier', 'c', 'new'])
  assert.doesNotMatch(JSON.stringify(current), /PRIVATE_SUMMARY/)
  assert.deepEqual(current.events.map(e => e.turn), [1, 1, 4, 4])
  assert.deepEqual(current.events.map(e => e.outcome), ['passed', 'passed', 'passed', 'unknown'])
  emit('agent/disposed', { agent: root })
  assert.deepEqual(view().events, [])
  clear('o')
  assert.deepEqual(snapshot('o', []).events, [])
})

test('classifies test files and verification scripts without marking source, docs and project configs as tests', () => {
  for (const path of ['src/__tests__/foo.ts', 'tests/helpers.json', 'ui/app.spec.tsx', 'test_api.py',
    'src/main_test.go', 'scripts/check.ts', 'scripts/runtime-smoke.mjs', 'c:\\app\\spec\\a.rb', 'src/ClientTest.java']) {
    assert.equal(fileKind(path), 'test', path)
  }
  for (const path of ['src/contest.ts', '/app/src/request.ts', 'latest.rs', 'src/component.vue']) assert.equal(fileKind(path), 'source')
  for (const path of ['README.md', 'package.json', 'vitest.config.ts', '.env']) assert.equal(fileKind(path), 'other')
})

test('projects canonical successful changes and partial patch effects, not failed, skipped or no-op writes', () => {
  const { call, view } = fixture()
  const file = '/project/tests/a.spec.ts'
  call('write', { file_path: 'tests/a.spec.ts', content: 'PRIVATE_INPUT' }, ok({ path: file, operation: 'create', before: null, after: 'a' }))
  call('edit', { file_path: 'tests/a.spec.ts' }, ok({ path: file, before: 'a', after: 'PRIVATE_BODY' }), root)
  call('write', { file_path: 'noop.ts' }, ok({ path: '/noop.ts', operation: 'update', before: 'a', after: 'a' }))
  call('edit', { file_path: 'failed.js' }, { isError: true, error: { message: 'PRIVATE_ERROR' } })
  call('str_replace_editor', { path: '/test/test.py', command: 'view' }, ok('PRIVATE_TEXT'))
  call('str_replace_editor', { path: '/test/test.py', command: 'create' }, ok('PRIVATE_TEXT'))
  const input = ['*** Begin Patch', '*** Add File: src/x.ts', '+s', '*** Add File: test/b.js', '+t', '*** End Patch'].join('\n')
  call('apply_patch', { input }, ok({ phase: 'commit', cancelled: false, operations: [
    { status: 'completed', kind: 'add', changes: [{ path: '/src/x.ts', before: 'old', after: 's' }] },
    { status: 'completed', kind: 'add', changes: [{ path: '/test/b.js', before: null, after: 't' }] },
    { status: 'completed', kind: 'delete', changes: [{ path: '/README.md', before: 'old', after: null }] },
    { status: 'failed', kind: 'move', changes: [{ path: '/dest.css', before: null, after: 'moved' }] },
    { status: 'unknown', path: '/missed.js' }, { status: 'skipped', path: '/skip.js' },
  ] }))
  const activity = view()
  assert.deepEqual(activity.files.map(f => [f.path, f.kind, f.created]), [
    [file, 'test', true], ['/test/test.py', 'test', true], ['/src/x.ts', 'source', false],
    ['/test/b.js', 'test', true], ['/README.md', 'other', false], ['/dest.css', 'source', false],
  ])
  assert.equal(activity.events.at(-1).phase, undefined)
  assert.equal(activity.events.at(-1).outcome, 'failed')
  assert.deepEqual([activity.passed, activity.failed, activity.pending], [0, 0, 0])
  assert.doesNotMatch(JSON.stringify(activity), /PRIVATE/)
  activity.files[0].path = 'mutated'
  assert.equal(view().files[0].path, file)
})

test('verification counts require process exit status and never parse tool text as proof', () => {
  const { call, view } = fixture()
  for (const [command, result, outcome] of [
    ['npm run build', foreground(0), 'passed'],
    ['pnpm --filter ui run typecheck', foreground(0), 'passed'],
    ['cd web && npx vitest run', foreground(5), 'failed'],
    ['npm test || true', foreground(0), 'unknown'],
    ['pytest | tee log', foreground(0), 'unknown'],
    ['python -m unittest', foreground(null), 'unknown'],
    ['cargo test', foreground(0, { timedOut: true }), 'failed'],
    ['go build', foreground(0, { signal: 'SIGTERM' }), 'failed'],
    ['node scripts/runtime-smoke.mjs', foreground(0, { aborted: true }), 'failed'],
    ['tsc --noEmit', foreground(0, { sandbox: { denied: true } }), 'failed'],
    ['node --check a.js', { isError: true }, 'failed'],
    ['npm test', ok('[exit code: 0]'), 'unknown'],
    ['npm test', ok({ kind: 'background', jobId: 'id' }), 'unknown'],
  ]) {
    call('bash', { command }, result)
    assert.equal(view().events.at(-1).outcome, outcome, command)
  }
  call('pwsh', { command: 'dotnet test' }, foreground(0))
  call('bash', { command: 'git diff -- tests/', description: 'npm test' }, foreground(0))
  call('bash', { command: 'echo "npm test && pytest"' }, foreground(0))
  const state = view()
  assert.deepEqual(state.counts, {})
  assert(state.events.every(e => e.phase === undefined))
  assert.deepEqual([state.passed, state.failed, state.pending], [3, 6, 5])
})

test('background commands settle by owner and job ID, including jobs finished before tool result', () => {
  let emitJob
  const job = { kind: 'bash', owner: 'c', status: 'running' }
  const { call, view, claim } = fixture({
    get: id => id === 'early' ? { ...job, id, status: 'completed', exitCode: 0 } : { ...job, id },
    events: { subscribe: (_, listen) => { emitJob = listen } },
  })
  const run = jobId => call('bash', { command: 'pnpm test' }, ok({ kind: 'promoted', jobId }))
  const settle = overrides => emitJob({ type: 'settled', job: { ...job, status: 'completed', ...overrides } })
  claim(1)
  run('long')
  run('early')
  settle({ id: 'long', owner: 'different', exitCode: 0 })
  assert.equal(view().pending, 1)
  assert.equal(view().events[0].end, undefined)
  settle({ id: 'long', exitCode: 2 })
  settle({ id: 'long', exitCode: 0 })
  run('uncertain')
  settle({ id: 'uncertain', detail: 'exit code: 0' })
  run('cancelled')
  settle({ id: 'cancelled', status: 'killed' })
  const state = view()
  assert.deepEqual([state.passed, state.failed, state.pending], [1, 2, 1])
  run('old')
  claim(2)
  settle({ id: 'old', exitCode: 0 })
  assert.equal(view().passed, 2)
  assert.equal(view().events.at(-1).turn, 1)
})

test('duration share and per-agent streaks have independent switches and live thresholds', t => {
  let now = 100
  t.mock.method(Date, 'now', () => now)
  const board = { ...defaultBoard, repeatEnabled: false, testShareEnabled: true }
  const { call, start, end, view, clear } = fixture(undefined, board)
  const find = start('grep', {}, root)
  now += 60
  end(find, ok({}))
  const check = start('bash', { command: 'npm test' })
  now += 40
  assert.equal(view().warning, false)
  now += 20
  assert.deepEqual(view().hints, [{ kind: 'share', count: 0.5, limit: 0.4 }])
  end(check, foreground(0))
  board.testShareEnabled = false
  assert.equal(view().warning, false)
  clear('r')
  board.streakEnabled = true
  for (let i = 0; i < 3; i++) {
    call('bash', { command: 'npm test' }, foreground(0))
    call('grep', {}, ok({}), root)
  }
  assert.deepEqual(view().hints, [{ kind: 'streak', agentId: 'c', count: 3, limit: 3 }])
  call('grep', {}, ok({}))
  assert.equal(view().warning, false)
})

test('passes require the same invocation and unchanged committed inputs before a repeat is flagged', () => {
  const board = structuredClone(defaultBoard)
  const { call, claim, view } = fixture(undefined, board)
  const command = 'node --test tests/a.test.mjs --token PRIVATE_TOKEN'
  function run(exitCode = 0, args = {}, agent = child) {
    call('bash', { command, ...args }, foreground(exitCode), agent)
    return view().events.at(-1).attempt
  }
  const edit = (path, before, after, agent = child) => call('edit', { file_path: path }, ok({ path, before, after }), agent)
  claim(1)
  assert.equal(run(), 'first')
  assert.equal(run(0, { command: 'node --test tests/b.test.mjs' }), 'first')
  assert.equal(run(0, { workdir: 'packages/web' }), 'first')
  edit('README.md', 'old', 'updated')
  edit('app.ts', 'no-op', 'no-op')
  call('write', { file_path: 'app.ts' }, { isError: true })
  edit('app.ts', 'x', 'y', { ...child, id: 'other-worker', session: { header: { cwd: '/another/tree' } } })
  claim(3)
  assert.equal(run(0, { command: '  ' + command.replace(' --test', '  --test') + '; ' }, root), 'repeat')
  assert.equal(view().warning, false)
  assert.equal(run(), 'repeat')
  assert.deepEqual(view().hints, [{ kind: 'repeat', agentId: 'c', count: 2, limit: 2 }])
  board.repeatEnabled = false
  assert.equal(view().warning, false)
  board.repeatEnabled = true
  edit('src/app.ts', 'first', 'new', root)
  assert.equal(view().warning, false)
  assert.equal(run(1), 'changed')
  assert.equal(run(), 'retry')
  assert.equal(run(), 'repeat')
  assert.equal(view().events.at(-1).repeatCount, 1)
  edit('tests/helper.js', 'before', 'after')
  assert.equal(run(), 'changed')
  edit('tsconfig.json', 'before', 'after')
  assert.equal(run(), 'changed')
  call('bash', { command }, foreground(null))
  assert.equal(run(), 'first')
  assert.doesNotMatch(JSON.stringify(view()), /PRIVATE|another\/tree|--token/)
})

test('explicit stability runs, failed retries and overlapping attempts never imply a prior pass', () => {
  const board = { ...defaultBoard, repeatLimit: 1, stabilityPatterns: ['*--soak*'] }
  const { start, end, call, view } = fixture(undefined, board)
  const run = (command, description) => call('bash', { command, description }, foreground(0))
  for (const command of ['npx playwright test --repeat-each=4', 'go test -count=3', 'pytest --count 10', 'npm test -- --soak']) {
    run(command)
    run(command)
    assert.equal(view().events.at(-1).attempt, 'stability')
  }
  run('npm test', '稳定性复测')
  assert.equal(view().events.at(-1).attempt, 'stability')
  run('go test -count=1')
  assert.equal(view().events.at(-1).attempt, 'first')
  const check = start('bash', { command: 'npm test' })
  run('npm test')
  assert.equal(view().events.at(-1).attempt, 'first')
  call('edit', { file_path: 'src/app.ts' }, ok({ path: 'src/app.ts', before: '', after: 'new' }))
  end(check, foreground(0))
  run('npm test')
  assert.equal(view().events.at(-1).attempt, 'changed')
  assert.equal(view().warning, false)
  run('npm test')
  assert.equal(view().warning, true)
})

test('restore seals live calls at sampled time, preserves input history and does not accept another root', t => {
  let now = 100
  t.mock.method(Date, 'now', () => now)
  const first = fixture()
  first.claim(1)
  const test = first.start('bash', { command: 'npm test' })
  now += 15
  first.end(test, foreground(0))
  first.start('bash', { command: 'npm run build' })
  now += 20
  const stored = JSON.parse(JSON.stringify(first.view([{ id: 'c', name: 'a', label: 'test', status: 'running', startedAt: 98 }])))
  assert.equal(isActivity(stored), true)
  now = 25_000
  const resumed = fixture()
  resumed.restore('o', stored)
  assert.equal(resumed.snapshot('o').events.length, 0)
  resumed.restore('r', stored)
  assert.equal(resumed.view().usage.verificationMs, 35)
  assert.equal(resumed.view().events.at(-1).end, 135)
  assert.equal(resumed.view().events.at(-1).outcome, 'unknown')
  assert.equal(resumed.view().workers[0].status, 'aborted')
  assert.equal(stored.events.at(-1).end, undefined)
  resumed.claim(2)
  resumed.call('bash', { command: 'npm test' }, foreground(0))
  resumed.restore('r', stored)
  assert.equal(resumed.view().events.at(-1).attempt, 'repeat')
  assert.equal(resumed.view().events.at(-1).turn, 2)
  assert.equal(resumed.view().usage.verificationMs, 35)
  assert.deepEqual(resumed.view().durations, {})
  assert.equal(resumed.view().pending, 1)
  assert.equal(isActivity(resumed.view()), true)
  assert.equal(isActivity({ ...stored, checks: [{ ...stored.checks[0], key: 'raw string' }] }), false)
  const snapshot = { ...stored, counts: { 校验: 1 }, durations: { 校验: 5 } }
  assert.equal(isActivity(snapshot), true)
  assert.equal(isActivity({ ...snapshot, durations: { 校验: -1 } }), false)
  assert.equal(isActivity({ ...snapshot, durations: { 复核: 5 } }), false)
  for (const name of ['__proto__', 'constructor', 'toString', '', ' 校验']) {
    assert.equal(isActivity({ ...stored, counts: { [name]: 1 }, durations: { [name]: 5 } }), false)
  }
})

function phaseBoard(...names) {
  return { ...defaultBoard, phases: names.map(name => ({ name, description: `执行${name}` })) }
}

test('explicit reports time phase intervals independently of tool calls, preserve historic names and close on settlement', t => {
  let now = 10
  t.mock.method(Date, 'now', () => now)
  const board = phaseBoard('审阅', '整理文档', '复查 · 结果')
  let book = dispatchTask(emptyTaskBook('r'), { id: child.id, label: 'Review' }, 1, undefined, now)
  const { id } = book.tasks[0]
  const { view, call, start, end, recordTasks } = fixture(undefined, board, () => id)
  const update = changes => {
    const input = changes.phase ? changes : { id, revision: book.revision, ...changes }
    const { book: next } = runTaskCommand(book, { sessionId: root.id, agentId: child.id, turn: 1, now,
      workerIds: [child.id], phases: board.phases }, { action: 'update', ...input })
    recordTasks(book, next)
    book = next
  }
  call('nexus_tasks', { action: 'update', phase: '审阅' }, { isError: true })
  call('read', { file_path: 'docs/index.md' }, ok({}))
  update({ progress: 10 })
  assert.equal(view().counts.审阅, 0)
  now = 15
  update({ phase: '审阅' })
  const write = start('write', { file_path: 'tests/one.js' })
  now = 35
  end(write, ok({ operation: 'create', path: '/tests/one.js', before: null, after: 'new' }))
  assert.equal(view().files[0].taskId, id)
  const build = start('bash', { command: 'npm run build -- PRIVATE' })
  update({ progress: 50 })
  update({ phase: '审阅' })
  now = 65
  end(build, foreground(0))
  assert.equal(view().durations.审阅, 50)
  assert.equal(view().passed, 1)
  assert.deepEqual(view().counts, { 审阅: 1, 整理文档: 0, '复查 · 结果': 0 })
  update({ phase: '整理文档' })
  now = 75
  update({ status: 'pending' })
  now = 100
  update({ phase: '复查 · 结果' })
  board.phases = []
  recordTasks(book, settleTask(book, { id: child.id, status: 'completed' }, 1, 135))
  now = 180
  const result = view()
  assert.deepEqual(result.events.filter(e => e.phase).map(e => [e.tool, e.phase, e.start, e.end, e.taskId]), [
    ['nexus_tasks', '审阅', 15, 65, id], ['nexus_tasks', '整理文档', 65, 75, id], ['nexus_tasks', '复查 · 结果', 100, 135, id],
  ])
  assert.deepEqual(result.durations, { 审阅: 50, 整理文档: 10, '复查 · 结果': 35 })
  const filtered = telemetryAt(result, result.events.filter(e => e.phase === '复查 · 结果'), now)
  assert.deepEqual(filtered.durations, { 审阅: 0, 整理文档: 0, '复查 · 结果': 35 })
  assert.deepEqual(filtered.counts, { 审阅: 0, 整理文档: 0, '复查 · 结果': 1 })
  assert.deepEqual(result.usage, { toolMs: 50, verificationMs: 30 })
  assert.equal(isActivity(result), true)
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE/)
})

function coOwners(...names) {
  const board = phaseBoard(...names)
  const host = fixture(undefined, board)
  const actor = { sessionId: 'r', agentId: 'r', turn: 1, phases: board.phases, workerIds: ['a', 'b'] }
  let book = runTaskCommand(emptyTaskBook('r'), actor, { action: 'create', revision: 0, title: '多人协作', owners: actor.workerIds }).book
  const { id } = book.tasks[0]
  const update = (agentId, input) => {
    const next = runTaskCommand(book, { ...actor, agentId }, { action: 'update', id, revision: book.revision, ...input }).book
    host.recordTasks(book, next)
    book = next
  }
  return { ...host, board, update }
}

test('co-owners keep independent clocks, transfer revokes the old owner, restore excludes downtime', t => {
  let now = 50
  t.mock.method(Date, 'now', () => now)
  const { update, view } = coOwners('调研', '核对')
  update('a', { phase: '调研' })
  now = 75
  update('b', { phase: '核对' })
  now = 100
  update('a', { status: 'completed' })
  now = 110
  update('b', { progress: 85 })
  const checkpoint = view()
  assert.deepEqual(telemetryAt(checkpoint, checkpoint.events, 125).durations, { 调研: 50, 核对: 50 })
  assert.deepEqual(checkpoint.durations, { 调研: 50, 核对: 35 })
  now = 125
  update('r', { action: 'assign', owners: ['a'] })
  now = 5000
  assert.deepEqual(view().durations, { 调研: 50, 核对: 50 })
  const restored = fixture()
  restored.restore('r', checkpoint)
  assert.deepEqual(restored.view().durations, checkpoint.durations)
  assert.equal(restored.view().events.at(-1).end, 110)
  assert.equal(isActivity(restored.view()), true)
})

test('individual blockers stop only their own phase, root blockers and disposal end the remaining intervals', t => {
  let now = 10
  t.mock.method(Date, 'now', () => now)
  const { update, view, emit } = coOwners('质检')
  update('a', { phase: '质检' })
  update('b', { phase: '质检' })
  now = 20
  update('a', { status: 'blocked' })
  now = 30
  update('b', { progress: 50 })
  assert.deepEqual(view().durations, { 质检: 30 })
  now = 40
  update('r', { status: 'blocked' })
  now = 60
  update('r', { status: 'running' })
  now = 80
  assert.deepEqual(view().durations, { 质检: 40 })
  update('b', { phase: '质检' })
  now = 95
  emit('agent/disposed', { agent: { id: 'b', root: 'r' } })
  now = 150
  assert.deepEqual(view().durations, { 质检: 55 })
  assert.deepEqual(view().events.map(e => [e.agentId, e.start, e.end]), [['a', 10, 20], ['b', 10, 40], ['b', 80, 95]])
})

test('configuration edits close only removed names once, retaining history without resuming on rename', t => {
  let now = 10
  t.mock.method(Date, 'now', () => now)
  const { update, view, board, closeMissingPhases, updates } = coOwners('设计', '构建')
  update('a', { phase: '设计' })
  update('b', { phase: '构建' })
  updates.length = 0
  now = 20
  board.phases[1].description = '生成可发布的构建产物'
  closeMissingPhases('r')
  assert.deepEqual(updates, [])
  now = 30
  board.phases[0].name = '界面设计'
  closeMissingPhases('r')
  closeMissingPhases('r')
  now = 40
  assert.deepEqual(view().durations, { 设计: 20, 界面设计: 0, 构建: 30 })
  assert.deepEqual(updates, ['r'])
  board.phases = []
  closeMissingPhases('r')
  now = 100
  assert.deepEqual(view().durations, { 设计: 20, 构建: 30 })
  assert.deepEqual(view().events.map(e => [e.phase, e.end]), [['设计', 30], ['构建', 40]])
  assert.deepEqual(updates, ['r', 'r'])
  assert.equal(isActivity(view()), true)
})

test('activity admission rejects obsolete lookup maps and unexpected fields', () => {
  const snapshot = fixture(undefined, phaseBoard('设计')).view()
  assert.equal(isActivity(snapshot), true)
  for (const key of ['phaseNames', 'phaseColors', 'unknown']) {
    assert.equal(isActivity({ ...snapshot, [key]: {} }), false)
  }
})

test('a worker can change active subtasks without billing the original assignment or turning test phases into checks', t => {
  let now = 100
  t.mock.method(Date, 'now', () => now)
  const board = { ...phaseBoard('测试'), streakEnabled: true, streakLimit: 1, testShareEnabled: true }
  let book = dispatchTask(emptyTaskBook('r'), { id: 'c', label: 'Main' }, 1, undefined, now)
  const parent = book.tasks[0].id
  const host = fixture(undefined, board, () => parent)
  const actor = { agentId: 'c', sessionId: 'r', turn: 1, workerIds: ['c'], phases: board.phases }
  function update(command) {
    const next = runTaskCommand(book, { ...actor, now }, { revision: book.revision, ...command }).book
    host.recordTasks(book, next)
    book = next
  }
  update({ action: 'split', id: parent, parts: ['One', 'Two'] })
  const [, one, two] = book.tasks
  update({ action: 'update', id: one.id, phase: '测试' })
  now = 125
  host.call('read', { file_path: 'x.ts' }, ok({}))
  assert.equal(host.view().events.at(-1).taskId, one.id)
  update({ action: 'update', id: two.id, phase: '测试' })
  now = 150
  host.call('write', { file_path: 'two.ts' }, ok({ path: '/two.ts', before: '', after: 'source' }))
  assert.equal(host.view().files[0].taskId, two.id)
  assert.deepEqual(host.view().hints, [])
  const restored = fixture()
  restored.restore('r', host.view())
  assert.equal(restored.view().events.filter(e => e.phase).at(-1).outcome, undefined)
  host.recordTasks(book, settleTask(book, { id: child.id, status: 'aborted' }, 1, now))
  now = 250
  assert.equal(host.view().durations.测试, 50)
  assert.equal(host.view().counts.测试, 2)
  assert.deepEqual(host.view().events.filter(e => e.phase).map(e => e.end), [125, 150])
})

test('retention bounds keep live calls and lifetime totals while removing old details', () => {
  const { call, view, start, end } = fixture()
  const live = start('bash', { command: 'npm run check' })
  for (let i = 0; i < 530; i++) {
    const path = `/src/file${i}.ts`
    call('write', { file_path: path }, ok({ operation: 'create', path, before: null, after: 'x'.repeat(5000) }))
  }
  const state = view()
  assert.equal(state.coordinatorId, 'r')
  assert.equal(state.truncated, true)
  assert.ok(state.events.length < 530 && state.files.length < 530)
  assert.equal(state.events[0].end, undefined)
  assert.deepEqual(state.counts, {})
  end(live, foreground(0))
  assert.equal(view().passed, 1)
  assert.ok(JSON.stringify(view()).length < 200_000)
})
