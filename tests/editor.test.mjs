import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cardTypes } from '../src/reply.ts'
import { bindingsFor, builtins, getTemplate, isTemplate, maxDepth, maxNodes, validateFields } from '../src/templates.ts'
import { displayTemplate, en as cardEn, zh as cardZh } from '../src/client/cards.ts'
import { en, zh } from '../src/client/editor.ts'
import { bindingName, canInsert, components, duplicateNode, newNode, newSection,
  newTemplate, previewCard, previewData, setRole, templateIssue } from '../src/client/editor-data.ts'
import { dropSlot, insertSlot, outline, parents, parseSource, placeNode, recordEdit, replaceNode, startHistory, stepHistory } from '../src/client/studio-model.ts'

const t = key => zh[key] ?? cardZh[key] ?? key
const text = id => ({ id, type: 'text', text: id })
const stack = (id, ...children) => ({ id, type: 'stack', children })
const ids = nodes => nodes.map(n => n.id)

const draft = (mode = 'display') => ({ ...newTemplate(t, undefined, mode), description: '工作内容及适用场景' })

test('新建卡片只选展示或交互，名称和介绍为必填字段，介绍支持多行', () => {
  assert.equal(zh.tplNew, '新建卡片')
  assert.equal(zh.tplCopy, '复制卡片')
  assert.equal(zh.tplEdit, '编辑卡片')
  assert.equal(zh.tplDescription, '介绍')
  assert(!Object.values(zh).some(label => /模板|时机/.test(label)))
  for (const mode of ['display', 'interactive']) {
    const card = newTemplate(t, undefined, mode)
    assert.equal(card.mode, mode)
    assert.equal(card.description, '')
    assert.equal(templateIssue(card), 'tplMissingDescription')
    assert.equal(templateIssue({ ...card, name: '  ' }), 'tplMissingName')
    assert.equal(templateIssue({ ...card, description: '  \n' }), 'tplMissingDescription')
    assert.equal(parseSource(JSON.stringify(card), card.id), 'tplInvalid')
    card.description = '进展汇报。\n用于交代当前成果。'
    assert.equal(templateIssue(card), undefined)
    assert.deepEqual(parseSource(JSON.stringify(card), card.id), card)
    assert(isTemplate({ ...card, description: '文'.repeat(1000) }))
    assert(!isTemplate({ ...card, description: '文'.repeat(1001) }))
  }
})

test('内置卡片名称与介绍本地化，副本保持用户填写的介绍', () => {
  const english = key => en[key] ?? cardEn[key] ?? key
  for (const card of builtins) {
    const localized = displayTemplate(card, english)
    assert.equal(displayTemplate(card, t).description, card.description)
    assert(localized.description && localized.description !== card.description)
    const copy = newTemplate(english, localized)
    assert.equal(copy.description, localized.description)
    copy.description = card.description
    assert.equal(displayTemplate(copy, english).description, card.description)
  }
})

test('阶段预览使用用户配置的名称，不预置隐藏阶段或改写卡片', () => {
  const card = getTemplate('development')
  assert.deepEqual(previewData(t, card).phases.counts, {})
  const phases = [{ name: '撰写初稿', description: '完成初稿' }, { name: '校对·终稿', description: '核对最终内容' }]
  const data = previewData(t, card, phases)
  assert.deepEqual(data.phases.counts, { 撰写初稿: 1, '校对·终稿': 1 })
  assert.deepEqual(data.blocks.telemetry.data, data.phases)
  assert(!JSON.stringify(card).includes('撰写初稿'))
})

test('展示及交互卡片复制时重建嵌套标识、内容字段和条件绑定，示例数据不随卡片保存', () => {
  for (const template of builtins) {
    const copy = newTemplate(t, template)
    assert(isTemplate(copy), template.name)
    assert.notEqual(copy.id, template.id)
    assert.notEqual(copy.ui, template.ui)
    const old = outline(template.ui).map(e => e.node.id)
    assert(outline(copy.ui).every(e => !old.includes(e.node.id)))
    assert(copy.sections.every(s => !template.sections.some(row => row.id === s.id)))
    const before = structuredClone(copy)
    const { blocks } = previewCard(t, copy)
    assert.deepEqual(Object.keys(blocks), ids(copy.sections))
    assert.deepEqual(copy, before)
  }
  const original = draft()
  original.sections.push(newSection(t, 'telemetry'))
  original.ui[0].when = { bind: 'blocks.' + original.sections[1].id + '.data.passed', op: 'eq', value: 4 }
  const copy = newTemplate(t, original)
  assert.equal(copy.ui[0].bind, 'blocks.' + copy.sections[0].id + '.text')
  assert.equal(copy.ui[0].when.bind, 'blocks.' + copy.sections[1].id + '.data.passed')
  assert(isTemplate(copy))
})

test('组件库遵守绑定来源和交互约束，内置文案不重复覆盖', () => {
  assert.deepEqual(Object.keys(zh), Object.keys(en))
  assert.deepEqual(Object.keys(zh).filter(key => key in cardZh), [])
  assert.deepEqual(Object.keys(en).filter(key => key in cardEn), [])
  const covered = new Set()
  for (const template of [draft('interactive'), draft(), newTemplate(t, getTemplate('progress'))]) {
    for (const type of cardTypes) {
      assert(zh[components[type]] && en[components[type]])
      if (!canInsert(template, type)) continue
      const item = newNode(t, template, type)
      if (item.bind) assert(bindingsFor(template, type).includes(item.bind), type)
      assert(isTemplate({ ...template, ui: [...template.ui, item] }), type + '/' + template.mode)
      covered.add(type)
    }
    for (const path of bindingsFor(template)) assert(bindingName(t, template, path))
  }
  const interactive = getTemplate('decision')
  assert(!canInsert(interactive, 'submit'))
  assert(!canInsert(interactive, 'phases'))
  const ui = interactive.ui.filter(n => n.type !== 'submit')
  assert(canInsert({ ...interactive, ui }, 'submit'))
  assert(isTemplate({ ...interactive, ui: [...ui, newNode(t, interactive, 'submit')] }))
  assert.deepEqual(cardTypes.filter(type => !covered.has(type)), ['submit'])
})

test('拖入容器、相邻排序、跨容器移动和非拖拽插入共享原始间隙坐标', () => {
  const source = [stack('a', text('b'), text('c')), stack('d'), text('e')]
  const original = structuredClone(source)
  const target = outline(source).find(e => e.node.id === 'd')
  assert.deepEqual(dropSlot(target, 0.15), { parent: '', index: 1 })
  assert.deepEqual(dropSlot(target, 0.92), { parent: '', index: 2 })
  assert.deepEqual(dropSlot(target, 0.5), insertSlot(source, target))
  const inserted = placeNode(source, text('f'), insertSlot(source, target))
  assert.deepEqual(ids(inserted[1].children), ['f'])
  const nested = placeNode(inserted, 'b', { parent: 'd', index: 0 })
  assert.deepEqual(ids(nested[0].children), ['c'])
  assert.deepEqual(ids(nested[1].children), ['b', 'f'])
  const down = placeNode(nested, 'b', { parent: 'd', index: 2 })
  assert.deepEqual(ids(down[1].children), ['f', 'b'])
  assert.deepEqual(placeNode(down, 'b', { parent: 'd', index: 0 }), nested)
  const out = placeNode(down, 'f', insertSlot(down))
  assert.deepEqual(ids(out), ['a', 'd', 'e', 'f'])
  assert.deepEqual(ids(replaceNode(out, 'b')[1].children), [])
  assert.deepEqual(source, original)
})

test('无效目标、循环、超限和原位放置不丢失节点', () => {
  const rows = [stack('a', stack('b', text('leaf'))), stack('d')]
  assert.deepEqual(parents(rows, rows[0]).map(e => e.node.id), ['d'])
  for (const parent of ['a', 'b', 'leaf', 'missing']) assert.equal(placeNode(rows, 'a', { parent, index: 0 }), rows)
  for (const index of [-1, 0, 1, 9, NaN]) assert.equal(placeNode(rows, 'a', { parent: '', index }), rows)
  assert.equal(placeNode(rows, text('leaf'), insertSlot(rows)), rows)
  let deep = [stack('bottom')]
  for (let i = 1; i < maxDepth; i++) deep = [stack('n' + i, ...deep)]
  assert.equal(placeNode(deep, text('x'), { parent: 'bottom', index: 0 }), deep)
  const full = Array.from({ length: maxNodes }, (_, i) => text('n' + i))
  assert.equal(placeNode(full, text('extra'), insertSlot(full)), full)
  assert.equal(placeNode(full, 'n0', insertSlot(full)).at(-1).id, 'n0')
})

test('复制表单组件自动生成独立字段，主问题、固定选项、多选和多行输入按真实契约校验', () => {
  const template = draft('interactive')
  const main = template.ui.find(n => n.type === 'choices')
  const extra = setRole(template, main, true)
  assert.deepEqual(setRole(template, extra, false), main)
  const multi = newNode(t, template, 'multi')
  delete multi.bind
  multi.options = ['分析', '验证']
  multi.required = true
  const notes = newNode(t, template, 'textarea')
  const form = stack('form', multi, notes)
  template.ui.push(form)
  const duplicate = duplicateNode(template, form)
  template.ui.push(duplicate)
  assert(isTemplate(template))
  assert(duplicate.children.every((row, i) => row.field !== form.children[i].field))
  const values = { [multi.field]: ['分析', '验证'], [notes.field]: '甲\n乙', [duplicate.children[0].field]: ['验证'] }
  assert(validateFields(template, values))
  assert(!validateFields(template, { ...values, [multi.field]: ['未授权选项'] }))
  assert.equal(templateIssue(template), undefined)
  duplicate.when = { bind: 'question', op: 'present' }
  assert.equal(templateIssue(template), 'tplTriggerHidden')
  delete duplicate.when
  duplicate.children[0].field = multi.field
  assert.equal(templateIssue(template), 'tplBadField')
})

test('可视化修改、JSON 回写、撤销和重做共享完整卡片与选中状态', () => {
  const initial = draft()
  let history = startHistory(initial)
  const current = { template: { ...initial, name: '修改' }, selected: '' }
  history = recordEdit(history, current, 'name')
  history = recordEdit(history, { ...current, template: { ...initial, name: '修改名称' } }, 'name')
  assert.equal(history.past.length, 1)
  const next = structuredClone(history.current.template)
  next.description = '更新后的卡片介绍'
  next.ui[0].style = { tone: 'accent', padding: 12 }
  const json = JSON.stringify(next, null, 2)
  assert.deepEqual(parseSource(json, initial.id), next)
  assert.equal(parseSource(json, 'different-id'), 'tplChangedId')
  assert.equal(parseSource('{', initial.id), 'tplSyntax')
  assert.equal(parseSource(json.replace('accent', 'unknown'), initial.id), 'tplInvalid')
  history = recordEdit(history, { template: next, selected: next.ui[0].id }, 'json')
  const undo = stepHistory(history, false)
  assert.equal(undo.current.selected, '')
  assert.equal(undo.current.template.name, '修改名称')
  assert.equal(undo.current.template.description, initial.description)
  assert.equal(stepHistory(undo, true).current.template, next)
  assert.equal(recordEdit(undo, current).future.length, 0)
  assert.equal(stepHistory(undo, false).current.template, initial)
})
