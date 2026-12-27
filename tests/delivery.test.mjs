import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isCard, plainReply } from '../src/card-data.ts'
import { assembleCard, cardFields, schemaVersion, submitCard } from '../src/delivery.ts'
import { cardTool } from '../src/card-tool.ts'
import { getTemplate, isTemplate } from '../src/templates.ts'
import { cardDefinition, createSurfaces, fileAddress } from '../src/client/surfaces.ts'
import { newSection, newTemplate } from '../src/client/editor-data.ts'
import { createCardView } from '../src/client/card-view.ts'
import { zh } from '../src/client/locale.ts'
import { contextWindows } from '../src/runtime-context.ts'

const display = { id: 'release-summary', mode: 'display', name: '说明检查结果', description: '交付复核结果', sections: [
  { id: 'summary', kind: 'summary', title: '结论', limit: 180, required: true },
  { id: 'changes', kind: 'items', title: '改动', limit: 180, required: false },
  { id: 'files', kind: 'files', title: '文件', limit: 180, required: false },
  { id: 'boundary', kind: 'items', title: '检查范围', limit: 180, required: true },
  { id: 'telemetry', kind: 'telemetry', title: '验证', limit: 180, required: false },
], ui: [
  { id: 'title', type: 'heading', bind: 'blocks.summary.text' },
  ...['progress', 'tasks', 'agents'].map(bind => ({ id: bind, type: bind, bind })),
] }

const activity = () => ({
  counts: { 分析: 3, 编写: 2, 复查: 1 }, durations: { 分析: 500, 编写: 400, 复查: 200 },
  passed: 0, failed: 1, pending: 0, events: [], files: [], workers: [],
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
    return () => assembleCard(display, body, activity())
  }
  assert.throws(attempt(rows => rows.pop()), /boundary/)
  assert.throws(attempt(rows => rows.push(rows[0])), /duplicate/)
  assert.throws(attempt(rows => { rows[0].text = '字'.repeat(181) }), /limit/)
  assert.throws(attempt(rows => rows.push({ id: 'telemetry', data: { passed: 99 } })), /host-only/)
  assert.throws(attempt(rows => { rows[2].files[0].line = -1 }), /files/)
  assert.throws(attempt(rows => { rows[2].files[0].kind = 'test' }), /file path/)
  assert.throws(attempt(rows => { rows[1].items[0].event = 'confirm' }), /items/)
})

test('结算使用独立计数，只在有效终态附加卡片，保留正文中的位置和分组', () => {
  const sample = activity()
  const card = assembleCard(display, input(), sample)
  sample.counts.复查++
  assert.equal(card.blocks.telemetry.data.counts.复查, 1)
  assert.equal(card.blocks.telemetry.data.warning, false)
  assert.deepEqual(card.blocks.files.files.map(f => f.kind), ['source', 'test', 'config'])
  const message = { isError: false, content: [{ type: 'text', text: '{"status":"delivered"}' }] }
  const event = { type: 'tool/result', surfaceOp: 'append', data: { turn: 7, message, meta: { nexusDelivery: 1, terminal: true, card } } }
  const replay = JSON.parse(JSON.stringify(event))
  assert.equal(cardDefinition.match(replay).id, '7')
  const state = cardDefinition.start({}, { event: replay })
  assert.equal(cardDefinition.buildLocationData({ state }, 'step'), null)
  const text = plainReply(cardDefinition.buildLocationData({ state }, 'turn').value)
  for (const s of ['待修复', 'src/run.ts:8', 'test/run.ts', '失败 1']) assert(text.includes(s))
  for (const data of [
    { message: { ...message, content: [{ type: 'text', text: '{"status":"waiting"}' }] }, meta: undefined },
    { message, meta: {} },
    { message: undefined },
    { message: { ...message, isError: true } },
    { error: { code: 'interrupted' } },
    { meta: { ...event.data.meta, stopped: true } },
    { meta: { ...event.data.meta, terminal: false } },
    { meta: { ...event.data.meta, terminal: 'true' } },
    { meta: { ...event.data.meta, card: {} } },
  ]) assert.equal(cardDefinition.match({ ...event, data: { ...event.data, ...data } }), null)
  assert.equal(cardDefinition.match({ ...event, surfaceOp: { op: 'replace' } }), null)
  assert.equal(cardDefinition.match({ ...event, type: 'tool/ptc-dispatch' }), null)
  card.blocks.telemetry.data.failed = -1
  assert.equal(isCard(card), false)
  assert.equal(cardDefinition.match(event), null)
})

test('交付冻结独立界面与已绑定真实字段，不开放界面和阶段统计给模型', () => {
  const template = structuredClone(display)
  template.ui.push({ id: 'extra', type: 'text', text: '仅界面中的说明' })
  const model = JSON.stringify(cardFields(template))
  assert(!model.includes('仅界面中的说明'))
  const { data } = cardFields(template)
  assert.deepEqual(data.properties.sections.required, ['summary', 'boundary'])
  assert.deepEqual(Object.keys(data.properties.sections.properties), ['summary', 'changes', 'files', 'boundary'])
  assert.equal(schemaVersion(template), schemaVersion(display))
  const reordered = { ...template, sections: [...template.sections].reverse().map(s => ({ ...s, title: '仅显示' })) }
  assert.equal(schemaVersion(reordered), schemaVersion(display))
  const bound = { ...template, ui: [...template.ui, { id: 'note', type: 'text', bind: 'summary' }] }
  assert.notEqual(schemaVersion(bound), schemaVersion(display))
  const sample = activity()
  sample.durations.评审 = 1250
  sample.counts.评审 = 1
  const work = { progress: 50, tasks: [{ title: '工作', status: 'running', internal: 'omit' }],
    agents: [{ name: 'worker', status: 'completed' }], rounds: [{ turn: 3 }], secret: 'omit' }
  const card = assembleCard(template, input(), sample, work)
  const sections = Object.fromEntries(input().sections.map(({ id, ...fields }) => [id, fields]))
  assert.deepEqual(submitCard(template, { data: { sections } }, sample, work), card)
  assert.throws(() => submitCard(template, { data: { sections: { ...sections, telemetry: {} } } }, sample, work), /host-only/)
  assert.throws(() => submitCard(template, { data: { sections: { ...sections, summary: { id: 'summary', text: '已定位' } } } }, sample, work), /embedded id/)
  template.ui.pop()
  sample.durations.评审 = 10
  work.tasks[0].title = '已更新'
  assert.equal(card.template.ui.at(-1).text, '仅界面中的说明')
  assert.equal(card.blocks.telemetry.data.durations.评审, 1250)
  assert(!('phaseNames' in card.blocks.telemetry.data))
  assert.deepEqual(card.work, { progress: 50, tasks: [{ title: '工作', status: 'running' }], agents: work.agents })
  assert(isCard(JSON.parse(JSON.stringify(card))))
  const form = { ...newTemplate(key => zh[key], undefined, 'interactive'), description: '确认检查范围' }
  assert(isTemplate(form))
  const withNote = { ...form, ui: [...form.ui, { id: 'extra-input', type: 'input', field: 'details', event: 'note' }] }
  const required = { ...withNote, ui: withNote.ui.map(node => node.id === 'extra-input' ? { ...node, required: true } : node) }
  assert.notEqual(schemaVersion(withNote), schemaVersion(form))
  assert.notEqual(schemaVersion(withNote), schemaVersion(required))
  assert.equal(schemaVersion(withNote), schemaVersion({ ...withNote, ui: withNote.ui.map(node => ({ ...node, label: '显示文案' })) }))
  assert.throws(() => assembleCard(form, input(), sample), /display card/)
  assert.throws(() => assembleCard(template, { ...input(), ui: [] }, sample), /Expected sections/)
  card.blocks.telemetry.data.phaseColors = { 评审: '#123456' }
  assert(!isCard(card))
})

test('历史交付按界面树重排，空文件条件隐藏且文件跳转保留行号', () => {
  const template = structuredClone(display)
  template.ui = [{ id: 'container', type: 'group', children: [
    { id: 'file', type: 'files', bind: 'blocks.files', when: { bind: 'blocks.files', op: 'present' } },
    { id: 'answer', type: 'heading', bind: 'blocks.summary' },
  ] }]
  const react = { Fragment: 'fragment', useId: () => 'card', createElement(type, props, ...children) {
    return { type, props, children }
  } }
  const { View } = createCardView(react)
  const opened = []
  function render(files) {
    const body = input()
    body.sections[2].files = files
    const { template: saved, blocks } = assembleCard(template, body, activity())
    return View({ template: saved, data: { blocks }, t: key => zh[key], openFile: (...args) => opened.push(args) })
  }
  const [group] = render([{ path: 'src/live.ts', line: 31 }]).children[0]
  const [file, heading] = group.children[0].children[1]
  assert.equal(file.children[0].props['data-component'], 'files')
  assert.equal(heading.children[0].props['data-component'], 'heading')
  const groupList = file.children[0].children[1].children[0]
  groupList[0].children[1].children[0][0].props.onClick()
  assert.deepEqual(opened, [['src/live.ts', 31]])
  const empty = JSON.stringify(render([]))
  assert(empty.includes('已定位。'))
  assert(!empty.includes('无涉及文件') && !empty.includes('按调用计数'))
})

test('无卡片渲染能力时继续交给模型返回分区文本，不终止回合', async () => {
  const tool = cardTool({ card: (_, { cardId, sections }) => assembleCard(getTemplate(cardId, [display]), { sections }, activity()), canRender: () => false })
  assert.deepEqual(tool.output.presentationMeta({ action: 'list' }, '{}'), {})
  const args = { action: 'deliver', cardId: display.id, ...input() }
  const result = await tool.execute(args, { agent: { id: 'main' }, signal: new AbortController().signal,
    concludeTurn() { assert.fail('plaintext delivery ended the turn') } })
  assert.equal(tool.output.presentationMeta(args, result).terminal, false)
  const [{ text }] = tool.output.render(args, result)
  assert.match(text, /plain Markdown/)
  assert(text.includes('**检查范围**'))
})

test('卡片投影不覆盖宿主工具或正文，只附加纯展示卡', () => {
  const entries = new Map(), definitions = []
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {} })
  try {
    const ctx = {
      inject(keys, callback) { if (keys.includes('uiConversation')) callback(ctx) },
      effect() {}, on() {},
      slots: { inject: (_name, callback) => callback(), register: (options, view) => entries.set(options.name, { options, view }) },
      uiConversation: { events: { register: def => definitions.push(def) } },
    }
    createSurfaces({ createElement: (type, props, ...children) => ({ type, props, children }) }, ctx, 'dsh.nexus', () => null)
  } finally {
    if (previous) Object.defineProperty(globalThis, 'window', previous)
    else delete globalThis.window
  }
  assert(!entries.has('tool.call.toolview'))
  assert.deepEqual(definitions, [cardDefinition])
  assert.equal(cardDefinition.target, undefined)
  const text = { type: 'text', text: '**原生正文**' }, call = { type: 'tool-call', name: 'nexus_card', arguments: { action: 'deliver' } }
  assert.equal(cardDefinition.match({ type: 'assistant/message', surfaceOp: 'append', data: { turn: 7, message: { content: [text, call] } } }), null)
  const { options, view } = entries.get('conversation.chat.turnTail')
  assert.equal(options.locale, 'dsh.nexus')
  const opened = []
  const args = { t: key => zh[key], openFile: (...values) => opened.push(values), turn: { data: new Map() } }
  args.turn.data.set('nexus-delivery-note', text.text)
  assert.equal(view(args), null)
  const card = assembleCard(display, input(), activity())
  args.turn.data.set(options.id, card)
  const result = view(args)
  assert.equal(result.props.card, card)
  assert(!Object.hasOwn(result.props, 'extra'))
  result.props.openFile('src/run.ts', 8)
  assert.deepEqual(opened, [['src/run.ts', { line: 8 }]])
})

test('普通长回复和卡片目录变化均不重新开放上下文注入', () => {
  const state = contextWindows.init({}, 0)
  const message = { content: [{ type: 'text', text: '说明。'.repeat(100) }] }
  assert.equal(contextWindows.apply(state, { type: 'assistant/message', seq: 1, data: { message } }), state)
  const snapshot = text => ({ type: 'user/message', seq: 2, data: { source: { kind: 'runtime-context', sections: [{ name: 'nexus:catalog', text }] } } })
  const first = contextWindows.apply(state, snapshot('a'))
  assert.equal(contextWindows.apply(first, snapshot('a')), first)
  assert.equal(contextWindows.apply(first, snapshot('b')), first)
})

test('模板复制保留字段但不共享板块标识；文件地址区分远程主机', () => {
  const t = key => zh[key]
  const original = newTemplate(t)
  original.description = '汇报工作结果'
  original.sections.push(newSection(t))
  const copy = newTemplate(t, original)
  assert(isTemplate(copy))
  assert.notEqual(copy.id, original.id)
  assert(copy.sections.every((s, i) => s.id !== original.sections[i].id))
  const local = 'dsh-resource://file/session/s%2Fx/src/a%20%23.ts'
  assert.equal(fileAddress('s/x', './src/a #.ts'), local)
  assert.equal(fileAddress('s/x', './src/a #.ts', 'ssh:a/b'), local + '?host=ssh%3Aa%2Fb')
})
