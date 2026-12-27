import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import { test } from 'node:test'
import { createDecisions } from '../src/decision.ts'
import { cardCommand, cardTool } from '../src/card-tool.ts'
import { templateCommand, templateTool } from '../src/template-tool.ts'
import { isDecision, isDecisionAnswer, maxDecisionNote, maxRelated } from '../src/decision-types.ts'
import { getTemplate } from '../src/templates.ts'
import { emptyTaskBook, runTaskCommand, taskScopeVersion } from '../src/tasks.ts'

const scopeForm = { id: 'scope-choice', mode: 'interactive', name: '范围确认', description: '确认旧数据处理方式', sections: [], ui: [
  { id: 'pick', type: 'choices', bind: 'options', event: 'select', required: true },
  { id: 'note', type: 'input', bind: 'note', event: 'note' },
  { id: 'send', type: 'submit', event: 'confirm' },
] }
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
  const tool = cardTool({ card: async (agent, cmd, signal) => JSON.parse(await decisions.ask(agent, cmd.questions, signal, getTemplate(cmd.cardId, [scopeForm]))) })
  const ask = (question, run) => tool.execute({ action: 'ask', cardId: scopeForm.id, questions: [question] }, run)
  assert.equal(tool.name, 'nexus_card')
  assert.equal(tool.isConcurrencySafe(), false)
  assert.equal(tool.parameters.additionalProperties, false)
  const schema = tool.parameters.properties.questions
  assert.deepEqual(Object.keys(schema).sort(), ['description', 'items', 'type'])
  assert(schema.description.includes(`1–${maxRelated + 1}`))
  assert.deepEqual(schema.items, { type: 'object' })
  assert(!('decision' in tool.parameters.properties))
  assert(!('related' in tool.parameters.properties))
  assert.match(tool.description, /Never .*request system permissions/i)
  const { signal } = new AbortController()
  const run = { signal, agent: main('a') }
  await assert.rejects(ask(question(), { signal }), /live Nexus agent/)
  await assert.rejects(ask(question(), { signal, agent: { id: 'worker', session: { header: { parentSession: 'a' } } } }), /main session/)
  for (const patch of [{ id: 'preset' }, { index: 0 }, { template: scopeForm }, { authorization: true }]) {
    await assert.rejects(ask({ ...question(), ...patch }, run), /Unexpected question field/)
  }
  const input = question()
  const pending = ask(input, run)
  const shown = decisions.pending('a')
  assert.ok(isDecision(shown))
  assert.equal(getEventListeners(signal, 'abort').length, 1)
  input.options[1].label = '已改写'
  shown.options[2].excluded = undefined
  assert.equal(await decisions.answer('a', { id: shown.id, index: 2 }), false)
  assert.equal(await decisions.answer('a', { id: shown.id, index: 1, note: '  下个版本移除  ' }), true)
  assert.equal(await decisions.answer('a', { id: shown.id, index: 0 }), false)
  assert.equal(decisions.pending('a'), undefined)
  assert.equal(getEventListeners(signal, 'abort').length, 0)
  const result = await pending
  assert.deepEqual(JSON.parse(result), { index: 1, label: '保留双读', note: '下个版本移除' })
  assert.deepEqual(tool.output.render(input, result), [{ type: 'text', text: result }])
})

test('工具声明不使用宿主不支持的范围关键字，运行时保留约束并提示修正方式', () => {
  const ask = { action: 'ask', cardId: scopeForm.id }
  assert.equal(cardCommand.parse({ ...ask, questions: Array(maxRelated + 1).fill(question()) }).questions.length, maxRelated + 1)
  for (const questions of [[], Array(maxRelated + 2).fill(question())]) {
    assert.throws(() => cardCommand.parse({ ...ask, questions }), /^Error: questions: .*nexus_card read/)
  }
  assert.throws(() => cardCommand.parse({ action: 'list', note: 'unexpected' }), /Unexpected field: note/)
  assert.deepEqual(Object.keys(templateTool().parameters.properties.revision).sort(), ['description', 'type'])
  assert.throws(() => templateCommand.parse({ action: 'remove', id: 'a', revision: -1 }), /^Error: revision: .*nexus_template list/)
  assert.throws(() => templateCommand.parse({ action: 'save', revision: 0, template: {} }), /Invalid card template/)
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
    [{ options: [a, c] }, /selectable/], [{ options: [a, { ...a, label: '同一效果', recommended: false }] }, /distinct effects/],
    [{ taskId: ' ' }, /taskId/], [{ related: [valid] }, /duplicate/], [{ related: [] }, /related/],
    [{ related: Array(maxRelated + 1).fill(valid) }, /related/], [{ related: [{ ...valid, index: 0 }] }, /Unexpected/],
    [{ related: [{ ...valid, related: [valid] }] }, /Unexpected/],
    [{ options: [a, { ...b, selected: true }] }, /Unexpected/],
  ]
  for (const [patch, reason] of cases) {
    const invalid = { ...valid, ...patch }
    assert.equal(isDecision({ id: 'decision', template: scopeForm, ...invalid }), false)
    await assert.rejects(decisions.ask(main('a'), invalid, signal, scopeForm), reason)
  }
  for (const [invalid, reason] of [[[], /questions/], [Array(maxRelated + 2).fill(valid), /questions/],
    [[valid, valid], /duplicate/], [[{ ...valid, related: [valid] }], /Unexpected/], [[valid, null], /object/]]) {
    await assert.rejects(decisions.ask(main('a'), invalid, signal, scopeForm), reason)
  }
  assert.equal(decisions.pending('a'), undefined)
  assert.equal(getEventListeners(signal, 'abort').length, 0)
})

test('同会话只等待一次，跨端重复、跨会话、过期及无效答复均不消费当前请求', async () => {
  const decisions = createDecisions()
  const { signal } = new AbortController()
  const first = decisions.ask(main('a'), question(), signal, scopeForm)
  const other = decisions.ask(main('b'), question(), signal, scopeForm)
  await assert.rejects(decisions.ask(main('a'), question(), signal, scopeForm), /already pending/)
  const { id } = decisions.pending('a')
  const prior = { id, index: 0 }
  assert.equal(await decisions.answer('b', prior), false)
  for (const bad of [null, {}, { index: 1 }, { id }, { id, index: '1' }, { id, index: -1 }, { id, index: 0.5 },
    { id, index: 3 }, { ...prior, label: '伪造结果' }, { ...prior, note: 123 }, { ...prior, note: '多行\n备注' },
    { ...prior, note: 'a'.repeat(maxDecisionNote + 1) }]) {
    assert.equal(await decisions.answer('a', bad), false)
  }
  assert.equal(await decisions.answer('a', prior), true)
  assert.deepEqual(JSON.parse(await first), { index: 0, label: '迁移' })
  const again = decisions.ask(main('a'), question(), signal, scopeForm)
  assert.equal(decisions.pending('a'), undefined)
  assert.deepEqual(JSON.parse(await again), { index: 0, label: '迁移' })
  const next = decisions.ask(main('a'), { ...question(), question: '历史备份使用哪一种方式？' }, signal, scopeForm)
  const fresh = decisions.pending('a').id
  assert.notEqual(fresh, id)
  assert.equal(await decisions.answer('a', prior), false)
  assert.equal(await decisions.answer('a', { id: fresh, index: 1 }), true)
  assert.equal(await decisions.answer('b', { id: decisions.pending('b').id, index: 0 }), true)
  assert.deepEqual((await Promise.all([next, other])).map(text => JSON.parse(text).index), [1, 0])
  assert.equal(getEventListeners(signal, 'abort').length, 0)
})

test('中止、会话关闭和卸载立即释放监听器，旧信号不影响新问题', async () => {
  const decisions = createDecisions()
  const first = new AbortController()
  const reason = new Error('turn stopped')
  const aborted = decisions.ask(main('a'), question(), first.signal, scopeForm)
  const id = decisions.pending('a').id
  first.abort(reason)
  assert.equal(await decisions.answer('a', { id, index: 1 }), false)
  await assert.rejects(aborted, error => error === reason)
  await assert.rejects(decisions.ask(main('a'), question(), first.signal, scopeForm), error => error === reason)
  assert.equal(getEventListeners(first.signal, 'abort').length, 0)
  const old = new AbortController()
  const cancelled = decisions.ask(main('a'), question(), old.signal, scopeForm)
  decisions.cancel('a')
  await assert.rejects(cancelled, { name: 'AbortError' })
  assert.equal(getEventListeners(old.signal, 'abort').length, 0)
  const { signal } = new AbortController()
  const a = decisions.ask(main('a'), question(), signal, scopeForm)
  const b = decisions.ask(main('b'), question(), signal, scopeForm)
  old.abort()
  assert.ok(decisions.pending('a'))
  decisions.dispose()
  await Promise.all([a, b].map(promise => assert.rejects(promise, { name: 'AbortError' })))
  assert.equal(decisions.pending('a'), undefined)
  assert.equal(decisions.pending('b'), undefined)
  assert.equal(getEventListeners(signal, 'abort').length, 0)
  await assert.rejects(decisions.ask(main('a'), question(), signal, scopeForm), /unavailable/)
})

const another = () => ({ ...question(), question: '备份数据采用哪种处理方式？' })

test('组内每道题均按发问时的表单校验，一次提交，不接受越权选项或额外字段', async () => {
  const form = structuredClone(scopeForm)
  form.ui.find(node => node.bind === 'note').required = true
  form.ui.splice(-1, 0,
    { id: 'check', type: 'checkbox', bind: 'checked', event: 'check', required: true },
    { id: 'choose', type: 'multi', field: 'affected', bind: 'options', event: 'select', required: true },
    { id: 'details', type: 'textarea', field: 'details', event: 'note' },
    { id: 'copy', type: 'checkbox', field: 'copy', event: 'check' })
  const decisions = createDecisions()
  const { signal } = new AbortController()
  const second = another()
  second.options[0].label = '单独迁移'
  const pending = decisions.ask(main('a'), [question(), second], signal, form)
  const shown = decisions.pending('a')
  assert.ok(isDecision(shown))
  assert.equal(shown.related[0].options[0].label, '单独迁移')
  assert.deepEqual(shown.template, form)
  const { id } = shown
  form.ui.length = shown.template.ui.length = 0
  const first = { index: 0, note: '  保留  ', checked: true, fields: { affected: ['迁移'], copy: false, details: 'A\nB' } }
  const extra = { index: 1, note: '等一个版本。', checked: true, fields: { affected: ['单独迁移'] } }
  const good = { id, ...first, related: [extra] }
  assert.ok(isDecisionAnswer(good))
  for (const invalid of [
    { id, ...first }, { ...good, related: [extra, extra] }, { ...good, checked: false }, { ...good, note: '  ' },
    { ...good, fields: { affected: ['清空'] } }, { ...good, fields: { affected: ['迁移'], permission: true } },
    ...[{ checked: 'yes' }, { checked: false }, { note: ' ' }, { index: 2 }, { id }, { label: '迁移' },
      { fields: { affected: ['迁移'] } }, { fields: { affected: ['清空'] } }, { fields: { affected: ['单独迁移', '单独迁移'] } },
      { fields: { affected: ['单独迁移'], details: 'x'.repeat(2049) } }, { fields: { affected: ['单独迁移'], copy: 'yes' } },
    ].map(patch => ({ ...good, related: [{ ...extra, ...patch }] })),
  ]) assert.equal(await decisions.answer('a', invalid), false)
  assert.equal(decisions.pending('a').id, id)
  assert.equal(await decisions.answer('a', good), true)
  assert.deepEqual(JSON.parse(await pending), { ...first, note: '保留', label: '迁移', related: [{ ...extra, label: '保留双读' }] })
  assert.equal(await decisions.answer('a', good), false)
  await assert.rejects(decisions.ask(main('a'), question(), signal, form), /interactive card/)
})

test('重启后按会话、任务实质范围和选项复用，组内只重问变化的题目并按原顺序返回', async () => {
  const session = main('a')
  const { signal } = new AbortController()
  const data = new Map()
  let book = emptyTaskBook('a')
  const edit = command => {
    book = runTaskCommand(book, { sessionId: 'a', agentId: 'a', turn: 1 }, { revision: book.revision, ...command }).book
  }
  edit({ action: 'create', title: '数据' }); edit({ action: 'create', title: '备份' })
  const [one, two] = book.tasks.map(task => task.id)
  const host = {
    read: id => data.get(id), write: (id, value) => data.set(id, value),
    scope: (_, taskId) => taskScopeVersion(book, taskId),
  }
  let decisions = createDecisions(host)
  const group = { ...question(), taskId: one, related: [{ ...another(), taskId: two }] }
  const first = decisions.ask(session, group, signal, scopeForm)
  const { id } = decisions.pending('a')
  assert.equal(await decisions.answer('a', { id, index: 0, related: [{ index: 1, note: '跨版本' }] }), true)
  const initial = JSON.parse(await first)
  assert.deepEqual(initial, { index: 0, label: '迁移', taskId: one, related: [{ index: 1, label: '保留双读', taskId: two, note: '跨版本' }] })
  decisions.dispose()
  decisions = createDecisions(host)
  edit({ action: 'update', id: one, progress: 60, note: '进行中' })
  edit({ action: 'create', title: '另一个独立任务' })
  const again = decisions.ask(session, group, signal, scopeForm)
  assert.equal(decisions.pending('a'), undefined)
  assert.deepEqual(JSON.parse(await again), initial)
  group.options.reverse()
  group.context = '已完成初步评估。'
  assert.deepEqual(JSON.parse(await decisions.ask(session, group, signal, scopeForm)), { ...initial, index: 2 })
  edit({ action: 'update', id: two, title: '归档备份' })
  const next = decisions.ask(session, group, signal, scopeForm)
  const updated = decisions.pending('a')
  assert.equal(updated.taskId, two)
  assert.equal(updated.related, undefined)
  assert.equal(await decisions.answer('a', { id, index: 1 }), false)
  assert.equal(await decisions.answer('a', { id: updated.id, index: 0 }), true)
  assert.deepEqual(JSON.parse(await next), { ...initial, index: 2, related: [{ index: 0, label: '迁移', taskId: two }] })
  group.options[2].description = '转换前创建副本。'
  const changed = decisions.ask(session, group, signal, scopeForm)
  assert.equal(decisions.pending('a').taskId, one)
  decisions.cancel('a')
  await assert.rejects(changed, { name: 'AbortError' })
  data.set('b', data.get('a'))
  const copied = decisions.ask(main('b'), { ...another(), taskId: two }, signal, scopeForm)
  assert.ok(decisions.pending('b'))
  decisions.cancel('b')
  await assert.rejects(copied, { name: 'AbortError' })
  await assert.rejects(decisions.ask(session, { ...question(), taskId: 'foreign' }, signal, scopeForm), /Unknown task/)
})

test('派生会话、同名替换实例、断开和过时任务范围不能复核旧请求', async () => {
  const agent = main('a')
  const { signal } = new AbortController()
  let current = agent, scope = 0
  const decisions = createDecisions({ current: () => current, scope: (_, taskId) => taskId === 'child' ? scope : 0 })
  await assert.rejects(decisions.ask(main('a'), question(), signal, scopeForm), /main session/)
  const child = { ...main('a'), session: { id: 'a', header: { origin: 'subagent' } } }
  current = child
  await assert.rejects(decisions.ask(child, question(), signal, scopeForm), /main session/)
  for (const change of [() => { scope++ }, () => { current = main('a') }, () => { current = undefined }]) {
    current = agent
    const request = decisions.ask(agent, { ...question(), related: [{ ...another(), taskId: 'child' }] }, signal, scopeForm)
    const { id } = decisions.pending('a')
    change()
    decisions.refresh('a')
    await assert.rejects(request, { name: 'AbortError' })
    assert.equal(decisions.pending('a'), undefined)
    assert.equal(await decisions.answer('a', { id, index: 1, related: [{ index: 0 }] }), false)
    assert.equal(getEventListeners(signal, 'abort').length, 0)
  }
})

test('保存期间排斥重复答复，失败后保留原问题；写入途中中止不复用未生效的选择', async () => {
  const gate = Promise.withResolvers()
  let data = 'not json', attempts = 0
  const host = {
    read: () => data,
    async write(_, value) {
      attempts++
      if (attempts === 1) throw new Error('write failed')
      if (attempts === 2) await gate.promise
      data = value
    },
  }
  const decisions = createDecisions(host)
  const controller = new AbortController()
  const request = decisions.ask(main('a'), question(), controller.signal, scopeForm)
  const answer = { id: decisions.pending('a').id, index: 1 }
  await assert.rejects(decisions.answer('a', answer), /write failed/)
  assert.equal(decisions.pending('a').id, answer.id)
  const claim = decisions.answer('a', answer)
  assert.equal(await decisions.answer('a', answer), false)
  controller.abort()
  await assert.rejects(request, { name: 'AbortError' })
  gate.resolve()
  assert.equal(await claim, false)
  const retry = decisions.ask(main('a'), question(), new AbortController().signal, scopeForm)
  const id = decisions.pending('a').id
  assert.notEqual(id, answer.id)
  assert.equal(await decisions.answer('a', { id, index: 0 }), true)
  assert.deepEqual(JSON.parse(await retry), { index: 0, label: '迁移' })
})

test('后续无关确认不会淘汰先前已确认且边界未变的选项', async () => {
  const decisions = createDecisions()
  const session = main('many'), { signal } = new AbortController()
  const issue = i => ({ ...question(), question: `数据集 ${i} 如何处理？` })
  for (let i = 0; i < 65; i++) {
    const answer = decisions.ask(session, issue(i), signal, scopeForm)
    const { id } = decisions.pending(session.id)
    assert.equal(await decisions.answer(session.id, { id, index: i % 2 }), true)
    await answer
  }
  const old = decisions.ask(session, issue(0), signal, scopeForm)
  assert.equal(decisions.pending(session.id), undefined)
  assert.deepEqual(JSON.parse(await old), { index: 0, label: '迁移' })
})
