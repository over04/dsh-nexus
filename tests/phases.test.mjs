import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compressTimeline } from '../src/activity.ts'
import { commandMatches, defaultBoard, isBoardConfig, matchPhase } from '../src/phases.ts'

test('board settings validate bounded rules, safe ids, color literals, switches and thresholds', () => {
  const valid = structuredClone(defaultBoard)
  valid.phases = [{ id: 'docs-1', name: '说明', color: '#00aA05', tools: ['search_*'], commands: ['git diff'], paths: ['docs/*'] }]
  assert.equal(isBoardConfig(valid), true)
  for (const patch of [
    { phases: [] }, { phases: [...valid.phases, ...valid.phases] }, { repeatLimit: 0 }, { repeatLimit: 1.2 },
    { repeatEnabled: 1 }, { testShareLimit: 0 }, { testShareLimit: NaN }, { streakLimit: 101 },
    { idleGapMs: -1 }, { idleGapMs: Infinity }, { stabilityPatterns: Array(33).fill('x') }, { unexpected: true },
  ]) assert.equal(isBoardConfig({ ...valid, ...patch }), false, JSON.stringify(patch))
  for (const patch of [
    { id: '__proto__' }, { id: 'constructor' }, { name: ' ' }, { color: 'var(--bad)' }, { color: '#123' },
    { commands: ['a'.repeat(121)] }, { paths: ['bad\nentry'] }, { tools: [1] }, { extra: true },
  ]) assert.equal(isBoardConfig({ ...valid, phases: [{ ...valid.phases[0], ...patch }] }), false, JSON.stringify(patch))
  assert.equal(isBoardConfig(defaultBoard), true)
})

test('patterns are literal except for wildcard runs and token-boundary command prefixes', () => {
  assert.equal(commandMatches('npm test -- x', 'npm test'), true)
  assert.equal(commandMatches('npm tester', 'npm test'), false)
  assert.equal(commandMatches('pnpm --filter api exec vitest run', 'pnpm * exec vitest'), true)
  assert.equal(commandMatches('git diff', 'git .*'), false)
  const board = structuredClone(defaultBoard)
  board.phases[0].paths = ['docs/*/[1].md']
  assert.equal(matchPhase(board, 'edit', undefined, ['docs\\zh\\[1].md'], 'execute'), 'research')
  assert.equal(matchPhase(board, 'edit', undefined, ['docs/zh/1.md'], 'execute'), 'execute')
  assert.equal(matchPhase(board, 'unknown', undefined, []), undefined)
})

test('only global idle gaps shrink; overlapping, live and zero-length calls retain real timing', () => {
  const events = [
    { start: 1_000, end: 1_030 }, { start: 100, end: 110 }, { start: 108, end: 300 },
    { start: 3_000 }, { start: 2_000, end: 2_000 }, { start: 1_040, end: 1_050 },
  ]
  const real = structuredClone(events)
  const axis = compressTimeline(events, 3_005, 50)
  assert.deepEqual(axis.gaps, [{ start: 300, end: 1_000 }, { start: 1_050, end: 2_000 }, { start: 2_000, end: 3_000 }])
  assert.deepEqual([axis.start, axis.end, axis.span], [100, 3_005, 405])
  assert.equal(axis.offset(650), 225)
  assert.equal(axis.offset(50), 0)
  assert.equal(axis.offset(4_000), axis.span)
  for (const { start, end = 3_005 } of events) assert.equal(axis.offset(end) - axis.offset(start), end - start)
  assert.deepEqual(events, real)
  for (const limit of [0, Infinity]) assert.equal(compressTimeline(events, 3_005, limit).span, 2_905)
  assert.equal(compressTimeline([], 50, 5).span, 0)
  assert.equal(compressTimeline([{ start: 77, end: 77 }], 90, 5).offset(77), 0)
})
