import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cardTypes } from '../src/reply.ts'
import { configOf } from '../src/shared.ts'
import { bindingsFor, builtins, cardMoments, isTemplate, maxDepth, maxNodes, supportsMoment, templateFor, validateFields } from '../src/templates.ts'
import { en as cardEn, zh as cardZh } from '../src/client/cards.ts'
import { en, zh } from '../src/client/editor.ts'
import { assignment, bindingName, bindingsOf, canInsert, components, duplicateNode, editBindings, newNode, newSection,
  newTemplate, previewCard, setRole, templateIssue } from '../src/client/editor-data.ts'
import { dropSlot, insertSlot, outline, parents, parseSource, placeNode, recordEdit, replaceNode, startHistory, stepHistory } from '../src/client/studio-model.ts'

const t = key => zh[key] ?? cardZh[key] ?? key
const text = id => ({ id, type: 'text', text: id })
const stack = (id, ...children) => ({ id, type: 'stack', children })
const ids = nodes => nodes.map(n => n.id)

test('六个时机可独立指定、切换和恢复默认，顶栏只接收最终回复', () => {
  let bindings = editBindings({ templateId: 'brief' }, 'round', 'alert')
  assert.deepEqual(bindings, { final: 'brief', round: 'alert' })
  const custom = cardMoments.map(moment => newTemplate(t, undefined, moment))
  for (const [index, moment] of cardMoments.entries()) {
    const template = custom[index]
    assert(isTemplate(template), moment)
    assert(supportsMoment(template, moment))
    assert.equal(supportsMoment(template, 'final'), moment === 'final')
    bindings = editBindings({ templateBindings: bindings }, moment, template.id)
  }
  const removed = editBindings({ templateBindings: bindings }, 'change')
  for (const [index, moment] of cardMoments.entries()) {
    assert.equal(templateFor(moment, bindings, custom), custom[index])
    assert.equal(templateFor(moment, removed, custom), moment === 'change' ? templateFor(moment) : custom[index])
  }
})

test('恢复内置模板清除当前绑定并回读默认选项，最终回复同步清除顶栏默认值', () => {
  assert.equal(zh.tplRestoreBuiltin, '恢复内置模板')
  assert.equal(en.tplRestoreBuiltin, 'Restore built-in template')
  const custom = cardMoments.map(moment => newTemplate(t, undefined, moment))
  const original = Object.fromEntries(cardMoments.map((id, i) => [id, custom[i].id]))
  const profile = configOf({ preset: 'standard', models: [] }, { templateBindings: original })
  for (const moment of cardMoments) {
    const restored = configOf(profile, { templateBindings: editBindings(profile, moment) })
    const bindings = bindingsOf(restored)
    assert.equal(bindings[moment], undefined)
    assert.equal(templateFor(moment, bindings, custom).id, moment === 'final' ? 'development' : moment)
    assert.equal(restored.templateId, moment === 'final' ? undefined : original.final)
    for (const other of cardMoments.filter(key => key !== moment)) assert.equal(bindings[other], original[other])
  }
  assert.deepEqual(profile.templateBindings, original)
})

test('编辑内置副本仅预览指定时机，保存到模板库后须显式应用才会替换当前选择', () => {
  assert.equal(zh.tplUnused, '尚未使用')
  const current = { final: 'brief', round: 'progress' }
  for (const moment of cardMoments) {
    const copy = newTemplate(t, templateFor(moment, current))
    const draft = assignment(copy, current, moment)
    assert.equal(draft.preview, moment)
    assert.deepEqual(draft.usage, [])
    assert(draft.targets.includes(moment))
    assert.notEqual(templateFor(moment, current, [copy]).id, copy.id)
    const applied = editBindings({ templateBindings: current }, moment, copy.id)
    assert.equal(templateFor(moment, applied, [copy]), copy)
    const active = assignment(copy, applied, moment)
    assert.deepEqual(active.usage, [moment])
    assert(!active.targets.includes(moment))
  }
  assert.deepEqual(current, { final: 'brief', round: 'progress' })
})

test('未绑定工作模板只提供兼容时机，多个实际绑定与预览时机独立显示', () => {
  const template = newTemplate(t, undefined, 'alert')
  const unused = assignment(template, {}, 'decision')
  assert.equal(unused.preview, undefined)
  assert.deepEqual(unused.usage, [])
  assert.deepEqual(unused.targets, ['progress', 'round', 'change', 'alert'])
  const active = assignment(template, { change: template.id, alert: template.id }, 'progress')
  assert.equal(active.preview, 'progress')
  assert.deepEqual(active.usage, ['change', 'alert'])
  assert.deepEqual(active.targets, ['progress', 'round'])
  assert.equal(assignment(newTemplate(t), {}, 'alert').preview, 'final')
  assert.equal(assignment(newTemplate(t, undefined, 'decision'), {}).preview, 'decision')
})

test('展示及交互模板复制时重建嵌套标识、交付字段和条件绑定，示例数据不随模板保存', () => {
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
  const original = newTemplate(t)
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
  for (const moment of ['decision', 'progress', 'final']) {
    const template = newTemplate(t, undefined, moment)
    for (const type of cardTypes) {
      assert(zh[components[type]] && en[components[type]])
      if (!canInsert(template, type)) continue
      const item = newNode(t, template, type)
      if (item.bind) assert(bindingsFor(template, type).includes(item.bind), type)
      assert(isTemplate({ ...template, ui: [...template.ui, item] }), type + '/' + moment)
      covered.add(type)
    }
    for (const path of bindingsFor(template)) assert(bindingName(t, template, path))
  }
  const interactive = templateFor('decision')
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
  const template = newTemplate(t, undefined, 'decision')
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

test('可视化修改、JSON 回写、撤销和重做共享完整模板与选中状态', () => {
  const initial = newTemplate(t)
  let history = startHistory(initial)
  const current = { template: { ...initial, name: '修改' }, selected: '' }
  history = recordEdit(history, current, 'name')
  history = recordEdit(history, { ...current, template: { ...initial, name: '修改名称' } }, 'name')
  assert.equal(history.past.length, 1)
  const next = structuredClone(history.current.template)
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
  assert.equal(stepHistory(undo, true).current.template, next)
  assert.equal(recordEdit(undo, current).future.length, 0)
  assert.equal(stepHistory(undo, false).current.template, initial)
})
