import { cardTypes, primitives } from './reply.ts'
import type { DecisionFields } from './decision-types.ts'
import type { CardNode, CardType, Primitive, Section, Template } from './reply.ts'

export const maxDepth = 8, maxNodes = 100
export function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
const id = (v: unknown): v is string => typeof v === 'string' && /^[a-z][a-z0-9-]{0,47}$/.test(v) && !(v in Object.prototype) && v !== 'prototype'
const title = (v: unknown) => typeof v === 'string' && v === v.trim() && v.length > 0 && v.length <= 64
  && !/[\u0000-\u001f\u007f]/.test(v)
const plain = (v: object) => Object.getPrototypeOf(v) === null || Object.getPrototypeOf(v) === Object.prototype
const only = (v: Record<string, unknown>, keys: string[]) => plain(v) && Object.keys(v).every(k => keys.includes(k))
const optionalBool = (v: unknown) => v === undefined || typeof v === 'boolean'
const integer = (v: unknown, min: number, max: number) => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max

export function sectionLimits(kind: Primitive) {
  return { min: kind === 'items' || kind === 'comparison' ? 2 : 1, max: kind === 'summary' ? 240 : 2000 }
}

function isSection(value: unknown): value is Section {
  if (!record(value) || !id(value.id) || !title(value.title)) return false
  const kind = primitives.find(p => value.kind === p)
  if (!kind) return false
  const { min, max } = sectionLimits(kind)
  return typeof value.required === 'boolean' && integer(value.limit, min, max) && optionalBool(value.highlight)
    && only(value, ['id', 'title', 'kind', 'required', 'limit', 'highlight'])
}

const containers = ['stack', 'row', 'grid', 'group', 'fold']
export function isContainer(type: CardType) { return containers.includes(type) }
export function eventFor(type: CardType): CardNode['event'] {
  switch (type) {
    case 'choices': case 'select': case 'multi': return 'select'
    case 'input': case 'textarea': return 'note'
    case 'checkbox': return 'check'
    case 'submit': return 'confirm'
  }
}
export function isControl(type: CardType) { return eventFor(type) !== undefined }

type Source = Pick<Template, 'mode' | 'sections'>
type Bindings = Record<string, readonly CardType[]>
const scalar = ['text', 'heading', 'stat', 'badge'] as const
const metricViews = ['metrics', 'table', 'chart', 'ring', 'list'] as const
const phaseViews = ['phases', 'ring', 'chart', 'checks'] as const
const percent = ['progress', ...scalar] as const
const work: Bindings = {
  title: scalar, summary: scalar, status: scalar, count: scalar, reason: scalar, progress: percent, metrics: metricViews,
  files: ['files', 'list', 'table'], phases: phaseViews, rounds: ['rounds', 'list', 'table'],
  tasks: ['tasks', 'list', 'table'], agents: ['agents', 'list', 'table'],
}
const question: Bindings = {
  question: scalar, context: scalar, taskId: scalar, options: ['choices', 'select', 'multi', 'list', 'table'],
  note: ['input', ...scalar], checked: ['checkbox', ...scalar], index: scalar,
}
const blocks: Record<Primitive, readonly CardType[]> = {
  summary: scalar, items: ['list', 'table'], comparison: ['table', 'list'], files: work.files, metrics: metricViews, telemetry: phaseViews,
}

// The same type-to-binding map drives the property picker and validation of untrusted JSON.
function sources({ mode, sections }: Source): Bindings {
  if (mode === 'interactive') return question
  const result = { ...work }
  for (const { id, kind } of sections) {
    const root = 'blocks.' + id
    result[root] = blocks[kind]
    if (kind === 'summary') { result[root + '.text'] = scalar; result[root + '.status'] = scalar }
    if (kind === 'telemetry') {
      for (const key of ['passed', 'failed', 'pending', 'warning']) result[root + '.data.' + key] = scalar
    }
  }
  return result
}
export function bindingsFor(template: Source, type?: CardType): string[] {
  return Object.entries(sources(template)).filter(([, types]) => !type || types.includes(type)).map(([key]) => key)
}

export function valueAt(data: Record<string, unknown>, bind: string): unknown {
  let value: unknown = data
  for (const key of bind.split('.')) {
    if (!record(value) || !Object.hasOwn(value, key) || ['__proto__', 'prototype', 'constructor'].includes(key)) return
    value = value[key]
  }
  // A condition and its component see the same payload, including an empty files array.
  if (!bind.startsWith('blocks.') || !record(value)) return value
  switch (value.kind) {
    case 'items': return value.items
    case 'files': return value.files
    case 'comparison': return value.rows
    case 'metrics': return value.metrics
    case 'summary': return value.text
    case 'telemetry': return value.data
    default: return value
  }
}
export function visible(when: CardNode['when'], data: Record<string, unknown>) {
  if (!when) return true
  const value = valueAt(data, when.bind)
  if (when.op === 'eq' || when.op === 'neq') return (value === when.value) === (when.op === 'eq')
  const empty = value == null || value === '' || (Array.isArray(value) && !value.length)
  return when.op === 'empty' ? empty : !empty
}

function condition(v: unknown, allowed: Bindings) {
  if (!record(v) || typeof v.bind !== 'string' || !Object.hasOwn(allowed, v.bind) || !only(v, ['bind', 'op', 'value'])) return false
  if (v.op === 'present' || v.op === 'empty') return v.value === undefined
  return (v.op === 'eq' || v.op === 'neq') && (typeof v.value === 'boolean' || Number.isFinite(v.value)
    || (typeof v.value === 'string' && v.value.length <= 256))
}

function style(v: unknown, type: CardType) {
  if (!record(v) || !only(v, ['tone', 'gap', 'padding', 'columns', 'align'])) return false
  return (v.tone === undefined || (typeof v.tone === 'string' && ['neutral', 'accent', 'success', 'warning', 'danger'].includes(v.tone)))
    && (v.align === undefined || v.align === 'start' || v.align === 'center' || v.align === 'end')
    && (v.gap === undefined || (isContainer(type) && integer(v.gap, 0, 32))) && (v.padding === undefined || integer(v.padding, 0, 32))
    && (v.columns === undefined || ((type === 'grid' || type === 'metrics') && integer(v.columns, 1, 4)))
}

const reserved = ['id', 'index', 'checked', 'note', 'related', 'fields']
function fixedOptions(v: unknown) {
  return Array.isArray(v) && v.length >= 1 && v.length <= 12 && new Set(v).size === v.length
    && Array.from(v).every(s => typeof s === 'string' && !!s && s.length <= 80 && s === s.trim() && !/[\u0000-\u001f\u007f\u2028\u2029]/.test(s))
}

export function isTemplate(value: unknown): value is Template {
  if (!record(value) || !only(value, ['id', 'name', 'description', 'mode', 'sections', 'ui']) || !id(value.id) || !title(value.name)
    || typeof value.description !== 'string' || !value.description.trim() || value.description.length > 1000
    || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value.description)) return false
  const { mode, ui } = value
  if ((mode !== 'display' && mode !== 'interactive') || !Array.isArray(value.sections) || value.sections.length > 12) return false
  const sections: unknown[] = Array.from(value.sections)
  if (!sections.every(isSection) || new Set(sections.map(s => s.id)).size !== sections.length) return false
  if (sections.length && (mode !== 'display' || sections.filter(s => s.kind === 'summary').length !== 1
    || !sections.some(s => s.kind === 'summary' && s.required) || sections.filter(s => s.kind === 'telemetry').length > 1)) return false
  const allowed = sources({ mode, sections })
  const ids = new Set<string>(), fields = new Set<string>(), main = new Set<string>()
  let content = false

  function node(v: unknown, depth: number, conditional: boolean): boolean {
    if (depth > maxDepth || ids.size >= maxNodes || !record(v) || !id(v.id) || ids.has(v.id)) return false
    ids.add(v.id)
    const type = cardTypes.find(key => key === v.type)
    if (!type || (v.title !== undefined && !title(v.title)) || (v.style !== undefined && !style(v.style, type))
      || (v.when !== undefined && !condition(v.when, allowed))) return false
    const keys = ['id', 'type', 'title', 'style', 'when']
    const hidden = conditional || v.when !== undefined
    if (isContainer(type)) {
      return only(v, [...keys, 'children']) && Array.isArray(v.children) && v.children.length <= maxNodes
        && Array.from(v.children).every(child => node(child, depth + 1, hidden))
    }
    if (type === 'divider') return only(v, keys)
    if (v.bind !== undefined && (typeof v.bind !== 'string' || !Object.hasOwn(allowed, v.bind) || !allowed[v.bind].includes(type))) return false
    if (type === 'phases') {
      keys.push('chart', 'format', 'showTotal', 'showRatio', 'hideEmpty')
      if (!(v.chart === undefined || v.chart === 'ring' || v.chart === 'bars' || v.chart === 'list')
        || !(v.format === undefined || v.format === 'short' || v.format === 'clock')
        || ![v.showTotal, v.showRatio, v.hideEmpty].every(optionalBool)) return false
    }
    if (isControl(type)) {
      // Conditional control subtrees could hide mandatory fields or the only submit action.
      if (mode !== 'interactive' || hidden || v.event !== eventFor(type)) return false
      keys.push('event')
      if (type === 'submit') {
        if (main.has('confirm')) return false
        main.add('confirm')
        return only(v, keys)
      }
      keys.push('field', 'bind', 'required')
      if (!optionalBool(v.required)) return false
      if (v.event === 'select') {
        keys.push('options', 'showDescription', 'showRecommendation')
        if (!optionalBool(v.showDescription) || !optionalBool(v.showRecommendation)) return false
        if (v.bind === 'options' ? v.options !== undefined : !fixedOptions(v.options)) return false
      }
      if (v.field !== undefined) {
        if (!id(v.field) || reserved.includes(v.field) || fields.has(v.field) || fields.size >= 16
          || (v.event !== 'select' && v.bind !== undefined)) return false
        fields.add(v.field)
      } else {
        if (type === 'multi' || type === 'textarea' || typeof v.bind !== 'string' || main.has(v.bind)
          || (v.bind === 'options' && v.required === false)) return false
        main.add(v.bind)
      }
      return only(v, keys)
    }
    keys.push('bind')
    if (type === 'heading' || type === 'text' || type === 'badge' || type === 'stat') {
      keys.push('text')
      if (v.text !== undefined && (typeof v.text !== 'string' || !v.text.trim() || v.text.length > 2000 || v.bind !== undefined)) return false
    }
    if (v.bind === undefined && v.text === undefined) return false
    content = true
    return only(v, keys)
  }
  return Array.isArray(ui) && ui.length > 0 && ui.length <= maxNodes && Array.from(ui).every(item => node(item, 1, false))
    && (mode === 'interactive' ? main.has('confirm') && main.has('options') : content)
}

export function controls(template: Template) {
  const result: CardNode[] = []
  function visit(items: CardNode[]) {
    for (const item of items) {
      if (isControl(item.type)) result.push(item)
      if (item.children) visit(item.children)
    }
  }
  visit(template.ui)
  return result
}
export const requiresCheck = (t: Template) => controls(t).some(n => n.bind === 'checked' && n.required)
export const requiresNote = (t: Template) => controls(t).some(n => n.bind === 'note' && n.required)

// Shared by the form and the user-only answer endpoint. Never let a template replace the primary question.
export function validateFields(template: Template, fields: unknown,
  options: readonly { label: string; excluded?: string }[] = []): fields is DecisionFields | undefined {
  if (template.mode !== 'interactive' || (fields !== undefined && (!record(fields) || !plain(fields)))) return false
  const data: Record<string, unknown> = fields ?? {}
  const nodes = controls(template).filter((n): n is CardNode & { field: string } => n.field !== undefined)
  if (Object.keys(data).some(key => !nodes.some(n => n.field === key))) return false
  return nodes.every(node => {
    if (!Object.hasOwn(data, node.field)) return !node.required
    const value = data[node.field]
    if (node.type === 'checkbox') return typeof value === 'boolean' && (!node.required || value)
    if (node.type === 'input' || node.type === 'textarea') {
      return typeof value === 'string' && (!node.required || !!value.trim()) && !value.includes('\0')
        && (node.type === 'textarea' ? value.length <= 2048 : value.length <= 512 && !/[\r\n\u2028\u2029]/.test(value))
    }
    const labels = node.options ?? options.filter(o => !o.excluded).map(o => o.label)
    if (node.type === 'multi') return Array.isArray(value) && value.length <= labels.length
      && (!node.required || !!value.length) && value.length === new Set(value).size && Array.from(value).every(label => labels.includes(label))
    return typeof value === 'string' && labels.includes(value)
  })
}
