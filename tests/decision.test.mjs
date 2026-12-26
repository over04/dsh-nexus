import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import { test } from 'node:test'
import { createDecisions, registerDecision } from '../src/decision.ts'
import { isDecision, maxDecisionNote } from '../src/decision-types.ts'

const main = id => ({ id, session: { id }, status: 'running' })
const question = () => ({
  question: '如何处理旧数据？', context: '新版本更改了存储格式。',
  options: [
    { label: '迁移', description: '转换已有数据。', impact: ['数据文件', '保留记录'], recommended: true },
    { label: '保留双读', description: '维护两种读取方式。', impact: ['兼容层'] },
    { label: '清空', description: '仅支持新格式。', impact: ['丢失记录'], excluded: '已有数据必须保留。' },
  ],
})

test('工具只发起决策，不接受预填答案，也不会替用户选择推荐项', async () => {
  const decisions = createDecisions()
  const tools = []
  registerDecision({ tools: { register: tool => tools.push(tool) }, nexusDispatch: { ask: decisions.ask } })
  assert.deepEqual(tools.map(tool => tool.name), ['nexus_decide'])
  const [tool] = tools
  assert.equal(tool.isConcurrencySafe(), false)
  assert.equal(tool.parameters.additionalProperties, false)
  assert.deepEqual(tool.parameters.required, ['question', 'context', 'options'])
  const { signal } = new AbortController()
  const run = { signal, agent: main('a') }
  await assert.rejects(tool.execute(question(), { signal }), /live main session/)
  await assert.rejects(tool.execute(question(), { signal, agent: { id: 'worker', session: { header: { parentSession: 'a' } } } }), /main session/)
  await assert.rejects(tool.execute({ ...question(), id: 'preset' }, run), /Unexpected decision field/)
  await assert.rejects(tool.execute({ ...question(), index: 0 }, run), /Unexpected decision field/)
  const input = question()
  const pending = tool.execute(input, run)
  const shown = decisions.pending('a')
  assert.ok(isDecision(shown))
  assert.equal(getEventListeners(signal, 'abort').length, 1)
  input.options[1].label = '已改写'
  shown.options[2].excluded = undefined
  assert.equal(decisions.answer('a', { id: shown.id, index: 2 }), false)
  assert.equal(decisions.answer('a', { id: shown.id, index: 1, note: '  下个版本移除  ' }), true)
  assert.equal(decisions.answer('a', { id: shown.id, index: 0 }), false)
  assert.equal(decisions.pending('a'), undefined)
  assert.equal(getEventListeners(signal, 'abort').length, 0)
  const result = await pending
  assert.deepEqual(JSON.parse(result), { index: 1, label: '保留双读', note: '下个版本移除' })
  assert.deepEqual(tool.output.render(input, result), [{ type: 'text', text: result }])
})

test('主机和客户端共同拒绝空内容、无效选项、冲突标记和不可确认的问题', async () => {
  const decisions = createDecisions()
  const { signal } = new AbortController()
  const valid = question()
  const [a, b, c] = valid.options
  assert.equal(isDecision(valid), false)
  assert.equal(isDecision({ ...valid, id: '' }), false)
  const cases = [
    [{ question: ' ' }, /question/], [{ context: '多行\n背景' }, /context/],
    [{ options: [a] }, /2–5/], [{ options: [a, b, c, a, b, c] }, /2–5/],
    [{ options: [a, null] }, /options/], [{ options: [a, { ...b, label: ' 迁移 ' }] }, /distinct/],
    [{ options: [a, { ...b, impact: [] }] }, /impact/], [{ options: [a, { ...b, impact: [4] }] }, /impact/],
    [{ options: [a, { ...b, recommended: true }] }, /at most one/],
    [{ options: [b, { ...c, recommended: true }] }, /cannot be recommended/],
    [{ options: [a, { ...c, excluded: '' }] }, /excluded/],
    [{ options: [{ ...b, excluded: '不保留兼容层' }, c] }, /selectable/],
    [{ options: [a, { ...b, selected: true }] }, /Unexpected/],
  ]
  for (const [patch, reason] of cases) {
    const invalid = { ...valid, ...patch }
    assert.equal(isDecision({ id: 'decision', ...invalid }), false)
    await assert.rejects(decisions.ask(main('a'), invalid, signal), reason)
  }
  assert.equal(decisions.pending('a'), undefined)
  assert.equal(getEventListeners(signal, 'abort').length, 0)
})

test('同会话只等待一次，跨端重复、跨会话、过期及无效答复均不消费当前请求', async () => {
  const decisions = createDecisions()
  const { signal } = new AbortController()
  const first = decisions.ask(main('a'), question(), signal)
  const other = decisions.ask(main('b'), question(), signal)
  await assert.rejects(decisions.ask(main('a'), question(), signal), /already pending/)
  const { id } = decisions.pending('a')
  const prior = { id, index: 0 }
  assert.equal(decisions.answer('b', prior), false)
  for (const bad of [null, {}, { index: 1 }, { id }, { id, index: '1' }, { id, index: -1 }, { id, index: 0.5 },
    { id, index: 3 }, { ...prior, label: '伪造结果' }, { ...prior, note: 123 }, { ...prior, note: '多行\n备注' },
    { ...prior, note: 'a'.repeat(maxDecisionNote + 1) }]) {
    assert.equal(decisions.answer('a', bad), false)
  }
  assert.equal(decisions.answer('a', prior), true)
  assert.deepEqual(JSON.parse(await first), { index: 0, label: '迁移' })
  const next = decisions.ask(main('a'), question(), signal)
  const fresh = decisions.pending('a').id
  assert.notEqual(fresh, id)
  assert.equal(decisions.answer('a', prior), false)
  assert.equal(decisions.answer('a', { id: fresh, index: 1 }), true)
  assert.equal(decisions.answer('b', { id: decisions.pending('b').id, index: 0 }), true)
  assert.deepEqual((await Promise.all([next, other])).map(text => JSON.parse(text).index), [1, 0])
  assert.equal(getEventListeners(signal, 'abort').length, 0)
})

test('中止、会话关闭和卸载立即释放监听器，旧信号不影响新问题', async () => {
  const decisions = createDecisions()
  const first = new AbortController()
  const reason = new Error('turn stopped')
  const aborted = decisions.ask(main('a'), question(), first.signal)
  const id = decisions.pending('a').id
  first.abort(reason)
  assert.equal(decisions.answer('a', { id, index: 1 }), false)
  await assert.rejects(aborted, error => error === reason)
  await assert.rejects(decisions.ask(main('a'), question(), first.signal), error => error === reason)
  assert.equal(getEventListeners(first.signal, 'abort').length, 0)
  const old = new AbortController()
  const cancelled = decisions.ask(main('a'), question(), old.signal)
  decisions.cancel('a')
  await assert.rejects(cancelled, { name: 'AbortError' })
  assert.equal(getEventListeners(old.signal, 'abort').length, 0)
  const { signal } = new AbortController()
  const a = decisions.ask(main('a'), question(), signal)
  const b = decisions.ask(main('b'), question(), signal)
  old.abort()
  assert.ok(decisions.pending('a'))
  decisions.dispose()
  await Promise.all([a, b].map(promise => assert.rejects(promise, { name: 'AbortError' })))
  assert.equal(decisions.pending('a'), undefined)
  assert.equal(decisions.pending('b'), undefined)
  assert.equal(getEventListeners(signal, 'abort').length, 0)
  await assert.rejects(decisions.ask(main('a'), question(), signal), /unavailable/)
})
