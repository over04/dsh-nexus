import assert from 'node:assert/strict'
import { test } from 'node:test'
import { phaseColor } from '../src/phases.ts'
import { bindingsFor, isTemplate, getTemplate, validateFields } from '../src/templates.ts'
import { valueAt, visible } from '../src/card-schema.ts'
import { createCardView } from '../src/client/card-view.ts'
import { createCard, createWorkCard, zh } from '../src/client/cards.ts'
import { collectAnswer, zh as decisionZh } from '../src/client/decision.ts'

const work = (...ui) => ({ id: 'overview', mode: 'display', name: '进度', description: '说明进度', sections: [], ui })
const label = { id: 'title', type: 'heading', bind: 'title' }
const base = { id: 'scope-confirmation', mode: 'interactive', name: '确认范围', description: '确认检查范围', sections: [], ui: [
  { id: 'pick', type: 'choices', bind: 'options', event: 'select', required: true },
  { id: 'note', type: 'input', bind: 'note', event: 'note' },
  { id: 'send', type: 'submit', event: 'confirm' },
] }
const extra = (...controls) => ({ ...base, ui: [...base.ui, ...controls] })
const options = [{ label: 'A', description: '方案一', impact: [], recommended: true },
  { label: 'B', description: '方案二', impact: [] }, { label: 'C', description: '方案三', impact: [], excluded: '未启用' }]

test('按卡片 ID 精确读取定义，介绍必填且没有默认卡片', () => {
  const view = { ...work(label), id: 'development' }
  for (const card of [view, base]) {
    assert(isTemplate(card))
    assert.throws(() => getTemplate(card.id, []), /Unknown card/)
    assert.equal(getTemplate(card.id, [base, view]), card)
  }
  for (const id of ['Development', 'missing']) assert.throws(() => getTemplate(id, [view]), /Unknown card/)
  for (const description of [undefined, '', '  ', 'a'.repeat(1001)]) assert(!isTemplate({ ...view, description }))
  for (const extra of [{ moment: 'progress' }, { source: 'user' }, { builtin: false }]) {
    assert(!isTemplate({ ...view, ...extra }))
  }
  const sections = [{ id: 'summary', kind: 'summary', title: '说明', limit: 80, required: true },
    { id: 'files', kind: 'files', title: '文件', limit: 120, required: false }]
  assert(bindingsFor({ ...view, sections }, 'files').includes('blocks.files'))
  assert(!bindingsFor(view, 'heading').includes('blocks.summary.text'))
})

test('禁用任意组件、属性、事件、跨源访问以及过深过长的节点树', () => {
  for (const patch of [{ type: 'html' }, { action: 'send' }, { event: 'confirm' }, { bind: 'files' }, { bind: 'constructor' },
    { bind: '__proto__.title' }, { style: { background: 'url(https://example.org)' } }, { style: { columns: 12 } },
    { when: { bind: 'secret', op: 'present' } }, { when: { bind: 'summary', op: 'eq' } }, { children: [] }]) {
    assert(!isTemplate(work({ ...label, ...patch })), JSON.stringify(patch))
  }
  assert(!isTemplate(work({ id: 'row', type: 'row', children: [label, label] })))
  assert(!isTemplate(work({ id: 'input', type: 'input', bind: 'note', event: 'note' })))
  let node = label
  for (let i = 0; i < 8; i++) node = { id: 'wrap-' + i, type: 'group', children: [node] }
  assert(!isTemplate(work(node)))
  assert(!isTemplate(work(...Array.from({ length: 101 }, (_, i) => ({ ...label, id: 'n' + i })))))
  assert.equal(valueAt(Object.create({ title: 'inherited' }), 'title'), undefined)
  assert(visible({ bind: 'count', op: 'present' }, { count: 0 }))
  assert(visible({ bind: 'tasks', op: 'empty' }, { tasks: [] }))
})

test('主选择和提交不可被隐藏、复制、预选、换成固定选项或改写事件', () => {
  for (const ui of [base.ui.slice(0, -1), [...base.ui, { ...base.ui.at(-1), id: 'again' }],
    [{ id: 'x', type: 'stack', when: { bind: 'checked', op: 'present' }, children: base.ui }],
    ...[{ required: false }, { event: 'confirm' }, { selected: 0 }, { options: ['X'] }, { field: 'index' }].map(patch =>
      base.ui.map(n => n.type === 'choices' ? { ...n, ...patch } : n))]) assert(!isTemplate({ ...base, ui }))
  assert(validateFields(base, undefined))
  assert(validateFields(base, {}))
  assert(!validateFields(base, { data: true }))
})

const form = extra(
  { id: 'ack', type: 'checkbox', bind: 'checked', event: 'check', required: true },
  { id: 'details', type: 'textarea', field: 'memo', event: 'note', required: true },
  { id: 'scope', type: 'multi', field: 'scope', bind: 'options', event: 'select', required: true },
  { id: 'zone', type: 'select', field: 'zone', options: ['本地', '远程'], event: 'select' },
)
const fields = { memo: '一行\n二行', scope: ['B', 'A'], zone: '本地' }
test('附加字段逐项匹配来源和限制，关联问题全部有效才能一次提交', () => {
  assert(isTemplate(form))
  assert(validateFields(form, fields, options))
  for (const patch of [{ scope: [] }, { scope: ['C'] }, { scope: ['A', 'A'] }, { scope: ['X'] }, { memo: '' },
    { memo: 'a'.repeat(2049) }, { zone: '未定义' }, { memo: {} }, { secret: true }]) {
    assert(!validateFields(form, { ...fields, ...patch }, options))
  }
  const request = { id: 'q', options, related: [{ options }] }
  const answer = { index: 0, fields, checked: true, note: '说明' }
  for (const draft of [{}, { ...answer, checked: false }, { ...answer, index: 2 }, { ...answer, fields: {} }]) {
    assert.equal(collectAnswer(request, form, [answer, draft]), undefined)
  }
  assert.equal(collectAnswer(request, form, [answer]), undefined)
  const other = { ...answer, index: 1 }
  assert.deepEqual(collectAnswer(request, form, [answer, other]), { id: 'q', ...answer, related: [other] })
})

// Inspect the element tree produced by the actual renderer; no DOM or host is installed by this test.
const React = {
  Fragment: 'fragment', useId: () => 'group', useState: init => [init, () => {}],
  createElement: (type, props, ...children) => typeof type === 'function' ? type(props) : { type, props: props ?? {}, children },
}
const t = key => zh[key] ?? decisionZh[key] ?? key
function flat(element) {
  if (Array.isArray(element)) return element.flatMap(flat)
  if (!element || typeof element !== 'object') return [element]
  return [element, ...flat(element.children)]
}
const render = createWorkCard(React)

const finalCard = createCard({ ...React, useEffect() {} })
const verdict = { kind: 'summary', text: '交付结论已确认。', status: '已交付' }
const answer = { id: 'answer', type: 'text', bind: 'blocks.verdict.text', style: { tone: 'success', padding: 7 } }
function finalNodes(ui, data = {}) {
  const template = { ...work(...ui), sections: [{ id: 'verdict', title: '结论', kind: 'summary', limit: 180, required: true }] }
  assert(isTemplate(template))
  const before = structuredClone(template)
  const card = { template, blocks: { verdict }, work: data }
  const nodes = flat(finalCard({ t, card, openFile() {} }))
  assert.deepEqual(template, before)
  assert.equal(nodes.filter(n => n === verdict.text).length, 1)
  return nodes
}

test('终局结论在模板仅绑定可空字段、状态或任务摘要时仍然可见', () => {
  const nodes = finalNodes([{ ...label, bind: 'reason' }])
  assert(nodes.includes(zh.cardCopy))
  const other = finalNodes([{ ...label, bind: 'summary' }, { id: 'state', type: 'badge', bind: 'blocks.verdict.status' }],
    { summary: '任务说明' })
  assert(other.includes('任务说明') && other.includes(verdict.status))
  const ordinary = flat(render({ t, template: work(label), data: { title: '任务', blocks: { verdict } } }))
  assert(ordinary.includes('任务') && !ordinary.includes(verdict.text))
})

test('终局结论遵守祖先与自身条件，可见时沿用原样式且不重复', () => {
  const group = { id: 'group', type: 'grid', when: { bind: 'progress', op: 'eq', value: 100 },
    children: [{ ...answer, when: { bind: 'reason', op: 'present' } }] }
  finalNodes([group], { progress: 80, reason: '验收' })
  finalNodes([group], { progress: 100 })
  const visible = finalNodes([group, { ...label, bind: 'blocks.verdict' }], { progress: 100, reason: '验收' })
  const text = visible.find(n => n?.props?.['data-component'] === 'text')
  assert.equal(text.props['data-tone'], 'success')
  assert.equal(text.props.style.padding, 7)
})

test('终局结论不随折叠区隐藏，展开后也不重复', () => {
  const fold = { id: 'fold', type: 'fold', children: [answer, { id: 'other', type: 'text', text: '补充' }] }
  const nodes = finalNodes([fold])
  const details = nodes.find(n => n?.type === 'details')
  assert(flat(details).includes('补充') && !flat(details).includes(verdict.text))
  assert(nodes.some(n => n?.props?.['data-tone'] === 'success'))
  const primary = finalNodes([fold, { ...label, bind: 'blocks.verdict' }])
  assert(primary.some(n => n?.props?.['data-component'] === 'heading'))
})

test('真实阶段、进度、轮次和任务按条件绘制；编辑态保留隐藏组件且不能提交', () => {
  const template = work({ id: 'stack', type: 'stack', children: [label,
    { id: 'percent', type: 'progress', bind: 'progress' }, { id: 'clock', type: 'phases', bind: 'phases' },
    { id: 'chart', type: 'chart', bind: 'metrics' }, { id: 'table', type: 'table', bind: 'rounds' },
    { id: 'items', type: 'tasks', bind: 'tasks' }, { id: 'people', type: 'agents', bind: 'agents' },
    { id: 'flag', type: 'text', text: 'hidden', when: { bind: 'progress', op: 'neq', value: 50 } },
  ] })
  const data = { title: '测试看板', progress: 50, metrics: [{ label: '数量', value: 12 }], tasks: [{ title: '构建' }],
    rounds: [{ title: '复核' }], agents: [{ name: '执行者' }], phases: { counts: { 测试: 1, 自定义阶段: 1 },
      durations: { 测试: 2000, 自定义阶段: 6000 }, warning: false, passed: 1, pending: 0, failed: 0 } }
  const nodes = flat(render({ template, data, t }))
  for (const name of ['测试看板', '50%', '数量', '复核', '构建', '执行者', '自定义阶段', '75%', '00:08']) assert(nodes.includes(name), name)
  assert(!nodes.includes('hidden'))
  assert(nodes.some(n => n?.type === 'circle' && n.props.stroke === phaseColor('自定义阶段')))
  assert(nodes.some(n => n?.type === 'table'))
  assert(!nodes.some(n => n?.type === 'button'))
  const ids = []
  render({ template, data, t, wrapNode(node, content) { ids.push(node.id); return content } })
  assert(ids.includes('flag') && ids.includes('stack'))
  const preview = flat(render({ template: form, data: { options }, t, wrapNode: (_, body) => body }))
  assert(preview.some(n => n?.type === 'button'))
  for (const n of preview.filter(n => ['input', 'textarea', 'select', 'button'].includes(n?.type))) assert(n.props.disabled)
})

test('输入仅修改本地草稿；显式点击才提交，工作卡预览无提交入口', () => {
  const { View } = createCardView(React)
  const state = { options, draft: {}, ready: true, update(draft) { state.draft = draft } }
  let submissions = 0
  state.submit = () => submissions++
  const renderForm = () => flat(View({ t, template: form, data: { options }, form: state }))
  const radio = renderForm().filter(n => n?.props?.type === 'radio')
  assert(!radio[0].props.checked && radio[2].props.disabled)
  radio[2].props.onChange()
  assert.equal(state.draft.index, undefined)
  radio[0].props.onChange()
  renderForm().find(n => n?.type === 'select').props.onChange({ target: { value: '1' } })
  renderForm().find(n => n?.type === 'textarea').props.onChange({ target: { value: '内容' } })
  renderForm().filter(n => n?.props?.type === 'checkbox')[1].props.onChange()
  assert.deepEqual(state.draft, { index: 0, fields: { zone: '远程', memo: '内容', scope: ['A'] } })
  assert.equal(submissions, 0)
  renderForm().find(n => n?.props?.className === 'nexus-action nexus-save').props.onClick()
  assert.equal(submissions, 1)
  const preview = flat(render({ template: form, data: { options }, t })).filter(n => n?.type === 'button')
  assert(preview.every(n => n.props.disabled && !n.props.onClick))
})

test('表单草稿与服务端一致拒绝非法单行值、稀疏数组和继承属性', () => {
  assert.equal(collectAnswer({ id: 'x', options }, base, [{ index: 0, note: 'a\nb' }]), undefined)
  assert(!isTemplate({ ...work(label), sections: Array(1) }))
  assert(!isTemplate(Object.create(work(label))))
  assert(!validateFields(base, Object.create({ forged: true })))
  assert(!validateFields(form, { ...fields, scope: Array(1) }, options))
  assert.deepEqual(collectAnswer({ id: 'x', options }, base, [{ index: 1, note: ' 可以 ' }]), { id: 'x', index: 1, note: '可以' })
})

test('阶段条形图按用户配置控制总计、比例、零耗时及名称颜色', () => {
  const phases = { counts: { 调研: 2, 执行: 2, 测试: 0 }, durations: { 调研: 2000, 执行: 8000, 测试: 0 },
    warning: false, passed: 0, failed: 0, pending: 0 }
  const node = { id: 'time', type: 'phases', bind: 'phases', chart: 'bars', showRatio: true, showTotal: false, hideEmpty: true }
  const view = flat(render({ template: work(node), data: { phases }, t }))
  assert(view.includes('20%') && view.includes('80%'))
  assert(!view.includes('测试') && !view.includes('00:10'))
  assert(view.some(n => n?.props?.style?.backgroundColor === phaseColor('调研')))
  const list = flat(render({ template: work({ ...node, chart: 'list', showRatio: false, showTotal: true }), data: { phases }, t }))
  assert(!list.includes('20%') && list.includes('00:10'))
})
