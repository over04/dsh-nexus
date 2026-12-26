import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isCard, plainReply } from '../src/card-data.ts'
import { assembleCard, registerDelivery } from '../src/delivery.ts'
import { getTemplate, isTemplate } from '../src/templates.ts'
import { cardDefinition, fileAddress, noteDefinition } from '../src/client/surfaces.ts'
import { newSection, newTemplate } from '../src/client/editor-data.ts'
import { zh } from '../src/client/locale.ts'
import { contextWindows } from '../src/runtime-context.ts'

const activity = () => ({
  counts: { research: 3, execute: 2, test: 1 }, durations: { research: 500, execute: 400, test: 200 },
  passed: 0, failed: 1, pending: 0, warning: false,
})
const input = () => ({ sections: [
  { id: 'summary', text: '已定位。', status: '待修复' },
  { id: 'changes', items: [{ title: '统计', text: '按调用计数', file: 'src/run.ts', line: 8 }] },
  { id: 'files', files: [{ path: 'src/run.ts' }, { path: 'test/run.ts' }, { path: 'env.json' }] },
  { id: 'boundary', items: [{ title: '工作区', text: '仅当前会话', reason: '保留全局设置' }] },
] })

test('交付拒绝漏填、重复、超长、伪造遥测和无效文件行号', () => {
  const attempt = mutate => {
    const body = input()
    mutate(body.sections)
    return () => assembleCard(getTemplate(), body, activity())
  }
  assert.throws(attempt(rows => rows.pop()), /boundary/)
  assert.throws(attempt(rows => rows.push(rows[0])), /duplicate/)
  assert.throws(attempt(rows => { rows[0].text = '字'.repeat(181) }), /limit/)
  assert.throws(attempt(rows => rows.push({ id: 'telemetry', data: { passed: 99 } })), /host-only/)
  assert.throws(attempt(rows => { rows[2].files[0].line = -1 }), /files/)
})

test('结算使用独立计数，只在有效终态附加卡片，保留正文中的位置和分组', () => {
  const sample = activity()
  const card = assembleCard(getTemplate(), input(), sample)
  sample.counts.test++
  assert.equal(card.blocks.telemetry.data.counts.test, 1)
  assert.deepEqual(card.blocks.files.files.map(f => f.kind), ['source', 'test', 'config'])
  const event = { type: 'tool/result', data: { turn: 7, meta: { nexusDelivery: 1, terminal: true, card } } }
  assert.equal(cardDefinition.match(event).id, '7')
  const state = cardDefinition.start({}, { event })
  assert.equal(cardDefinition.buildLocationData({ state }, 'step'), null)
  const text = plainReply(cardDefinition.buildLocationData({ state }, 'turn').value)
  for (const s of ['待修复', 'src/run.ts:8', 'test/run.ts', '失败 1']) assert(text.includes(s))
  event.data.meta.terminal = false
  assert.equal(cardDefinition.match(event), null)
  card.blocks.telemetry.data.failed = -1
  assert.equal(isCard(card), false)
})

test('无卡片渲染能力时继续交给模型返回分区文本，不终止回合', async () => {
  let tool
  registerDelivery({ tools: { register: def => { tool = def } }, systemPrompt: { context() {} },
    nexusDispatch: { deliver: (_, body) => assembleCard(getTemplate(), body, activity()), canRender: () => false } })
  const result = await tool.execute(input(), { agent: { id: 'main' }, signal: new AbortController().signal,
    concludeTurn() { assert.fail('plaintext delivery ended the turn') } })
  assert.equal(tool.output.presentationMeta(null, result).terminal, false)
  const [{ text }] = tool.output.render(null, result)
  assert.match(text, /plain Markdown/)
  assert(text.includes('**边界设计与自主判断**'))
})

test('普通对话、中断、多工具与附件不归入交付附言', () => {
  const text = { type: 'text', text: '另附文字' }, call = { type: 'tool-call', name: 'nexus_deliver' }
  const check = (content, interrupted = false) => noteDefinition.match({ type: 'assistant/message', surfaceOp: 'append',
    data: { turn: 2, message: { content }, interrupted } })
  assert.equal(check([text]), null)
  assert.equal(check([text, call], true), null)
  assert.equal(check([text, call, call]), null)
  assert.equal(check([text, { type: 'tool-call', name: 'read' }]), null)
  assert.equal(check([text, call, { type: 'image' }]), null)
})

test('同一回合的提醒不会循环，下一回合按新输出重新判断', () => {
  let state = contextWindows.init({}, 0)
  let seq = 0
  const apply = (type, data) => { state = contextWindows.apply(state, { type, seq: ++seq, data }) }
  const answer = () => apply('assistant/message', { message: { content: [{ type: 'text', text: '说明一。说明二。' }] } })
  answer()
  assert.equal(state.correction, 'needed')
  apply('user/message', { source: { kind: 'nexus-format' } })
  answer()
  assert.equal(state.correction, 'sent')
  apply('turn/start', {})
  assert.equal(state.correction, 'none')
  answer()
  assert.equal(state.correction, 'needed')
})

test('模板复制保留字段但不共享板块标识；文件地址区分远程主机', () => {
  const t = key => zh[key]
  const original = newTemplate(t)
  original.sections.push(newSection(t))
  const copy = newTemplate(t, original)
  assert(isTemplate(copy))
  assert.notEqual(copy.id, original.id)
  assert(copy.sections.every((s, i) => s.id !== original.sections[i].id))
  const local = 'dsh-resource://file/session/s%2Fx/src/a%20%23.ts'
  assert.equal(fileAddress('s/x', './src/a #.ts'), local)
  assert.equal(fileAddress('s/x', './src/a #.ts', 'ssh:a/b'), local + '?host=ssh%3Aa%2Fb')
})
