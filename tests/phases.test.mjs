import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compressTimeline } from '../src/activity.ts'
import { defaultBoard, isBoardConfig, phaseColor, isPhaseName } from '../src/phases.ts'
import { commandMatches } from '../src/verification.ts'

test('phase names are unique, exact and sufficient with a description; an empty board is valid', () => {
  assert.deepEqual(defaultBoard.phases, [])
  const valid = { ...defaultBoard, phases: [{ name: '复核结果', description: '查看反馈。\n核对用词。' }] }
  assert.equal(isPhaseName(valid.phases[0].name), true)
  assert.equal(isPhaseName('阶段'.repeat(16)), true)
  assert.match(phaseColor(valid.phases[0].name), /^#[0-9a-f]{6}$/i)
  assert.equal(phaseColor(valid.phases[0].name), phaseColor('复核结果'))
  const phases = Array.from({ length: 16 }, (_, i) => ({ name: `核对 ${i}`, description: '逐项核对。' }))
  assert.equal(isBoardConfig({ ...defaultBoard, phases }), true)
  assert.equal(isBoardConfig({ ...defaultBoard, phases: [...phases, ...valid.phases] }), false)
  assert.equal(isBoardConfig(valid), true)
  for (const patch of [
    { phases: [...valid.phases, { name: '复核结果', description: '不同介绍。' }] }, { repeatLimit: 0 }, { repeatLimit: 1.2 },
    { repeatEnabled: 1 }, { testShareLimit: 0 }, { testShareLimit: NaN }, { streakLimit: 101 },
    { idleGapMs: -1 }, { idleGapMs: Infinity }, { stabilityPatterns: Array(33).fill('x') }, { unexpected: true },
  ]) assert.equal(isBoardConfig({ ...valid, ...patch }), false, JSON.stringify(patch))
  for (const patch of [
    { id: 'review' }, { name: '__proto__' }, { name: 'constructor' }, { name: ' ' }, { name: ' 前置' },
    { name: '尾空格 ' }, { name: '分\n行' }, { name: 'a'.repeat(33) }, { color: '#123456' },
    { description: undefined }, { description: ' ' }, { description: 'bad\0data' }, { description: 'a'.repeat(501) },
    { commands: ['npm run build'] }, { tools: [] }, { paths: ['docs/*'] }, { extra: true },
  ]) assert.equal(isBoardConfig({ ...valid, phases: [{ ...valid.phases[0], ...patch }] }), false, JSON.stringify(patch))
  assert.equal(isBoardConfig(defaultBoard), true)
})

test('stability exceptions support literal patterns, wildcard runs and command prefixes', () => {
  assert.equal(commandMatches('npm test -- x', 'npm test'), true)
  assert.equal(commandMatches('npm tester', 'npm test'), false)
  assert.equal(commandMatches('pnpm --filter api exec vitest run', 'pnpm * exec vitest'), true)
  assert.equal(commandMatches('git diff', 'git .*'), false)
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
