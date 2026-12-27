import assert from 'node:assert/strict'
import { test } from 'node:test'
import { defaultBoard, isBoardConfig, phaseColor, isPhaseName } from '../src/phases.ts'

test('phase names are unique, exact and sufficient with a description; an empty board is valid', () => {
  assert.deepEqual(defaultBoard, { phases: [] })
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
    { phases: [...valid.phases, { name: '复核结果', description: '不同介绍。' }] }, { phases: null }, { unexpected: true },
  ]) assert.equal(isBoardConfig({ ...valid, ...patch }), false, JSON.stringify(patch))
  for (const patch of [
    { id: 'review' }, { name: '__proto__' }, { name: 'constructor' }, { name: ' ' }, { name: ' 前置' },
    { name: '尾空格 ' }, { name: '分\n行' }, { name: 'a'.repeat(33) }, { color: '#123456' },
    { description: undefined }, { description: ' ' }, { description: 'bad\0data' }, { description: 'a'.repeat(501) },
    { commands: ['npm run build'] }, { tools: [] }, { paths: ['docs/*'] }, { extra: true },
  ]) assert.equal(isBoardConfig({ ...valid, phases: [{ ...valid.phases[0], ...patch }] }), false, JSON.stringify(patch))
  assert.equal(isBoardConfig(defaultBoard), true)
})
