import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fileKind } from '../src/activity.ts'
import { createMonitor } from '../src/monitor.ts'

const root = { id: 'r', root: 'r' }
const child = { id: 'c', root: 'r' }
const other = { id: 'o', root: 'o' }
const ok = value => ({ isError: false, value, content: [{ type: 'text', text: 'PRIVATE_OUTPUT' }] })
const foreground = (exitCode, extra = {}) => ok({ kind: 'foreground', exitCode, stdout: { text: 'PRIVATE_LOG' }, ...extra })

function fixture(jobs) {
  const listeners = new Map()
  const updates = []
  const monitor = createMonitor({
    on: (event, handler) => listeners.set(event, handler),
    get: name => name === 'jobs' ? jobs : undefined,
  }, agent => agent.root, id => updates.push(id))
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
  assert.deepEqual(running.durations, { research: 6, execute: 0, test: 11 })
  assert.deepEqual(running.events.map(e => e.end), [undefined, 111])
  assert.equal(running.pending, 1)
  now = 120
  end(command, foreground(7))
  end(command, foreground(0))
  end(wrapper, ok({}))
  const done = view()
  assert.deepEqual(done.events.map(e => [e.agentId, e.tool, e.outcome]), [['c', 'bash', 'failed'], ['c', 'read', 'passed']])
  assert.equal(done.durations.test, 20)
  assert.deepEqual([done.passed, done.failed, done.pending], [0, 1, 0])
  assert.equal(running.events[0].end, undefined)
  assert.doesNotMatch(JSON.stringify(done), /PRIVATE|fiction/)
  assert.deepEqual(updates, Array(5).fill('r'))
})

test('a new human turn resets only its root; notices, repeated claims and child disposal retain the round', t => {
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
  assert.deepEqual(view().files, [])
  assert.deepEqual(view().events, [])
  assert.equal(snapshot('o', []).events.length, 1)
  call('read', { file_path: 'new.js' }, ok({}))
  const late = start('bash', { command: 'go test ./...' })
  emit('agent/disposed', { agent: child })
  end(late, foreground(0))
  const worker = { name: 'agent', label: 'title', startedAt: 110, status: 'completed', summary: 'PRIVATE_SUMMARY' }
  const current = view([{ ...worker, id: 'stale' }, { ...worker, id: 'c' }, { ...worker, id: 'new', startedAt: 125 }])
  assert.deepEqual(current.workers.map(w => w.id), ['c', 'new'])
  assert.doesNotMatch(JSON.stringify(current), /PRIVATE_SUMMARY/)
  assert.deepEqual(current.events.map(e => e.outcome), ['passed', 'unknown'])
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
  assert.equal(activity.events.at(-1).phase, 'test')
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
  assert.deepEqual(state.counts, { research: 1, execute: 1, test: 14 })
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
  assert.equal(view().passed, 0)
})

test('warning uses the strict share threshold or a streak within one agent', () => {
  const { call, view, clear } = fixture()
  const check = agent => call('bash', { command: 'npm test' }, foreground(0), agent)
  const research = agent => call('grep', {}, ok({}), agent)
  for (let i = 0; i < 3; i++) research(root)
  check(root)
  check(child)
  assert.equal(view().warning, false)
  check(child)
  assert.equal(view().warning, true)
  clear('r')
  for (let i = 0; i < 3; i++) {
    check(child)
    research(root)
    research(root)
  }
  assert.equal(view().warning, true)
  research(child)
  assert.equal(view().warning, false)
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
  assert.equal(state.counts.execute, 530)
  end(live, foreground(0))
  assert.equal(view().passed, 1)
  assert.ok(JSON.stringify(view()).length < 200_000)
})
