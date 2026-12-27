import { createHash } from 'node:crypto'
import { fileKind } from './activity.ts'
import type { Activity, Telemetry } from './activity.ts'
import { isContent, workSnapshot } from './card-data.ts'
import { questionsSchema } from './decision.ts'
import { controls, isTemplate, record } from './templates.ts'
import type { CardNode, ReplyCard, Section, Template } from './reply.ts'

const text = (maxLength: number) => ({ type: 'string', minLength: 1, maxLength })
const line = { type: 'integer', minimum: 1 }
const fields = (properties: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties,
  additionalProperties: false, ...(required.length ? { required } : {}) })
const rows = (items: ReturnType<typeof fields>, minItems: number, maxItems: number) => ({ type: 'array', items, minItems, maxItems })
const writable = ['title', 'summary', 'reason'] as const
type WorkText = Partial<Record<typeof writable[number], string>>
type Submission = WorkText & { sections?: unknown[]; data?: WorkText & { sections?: Record<string, unknown> } }

function bindings(template: Template) {
  const keys = new Set<string>()
  function collect(nodes: CardNode[]) {
    for (const node of nodes) {
      if (node.bind) keys.add(node.bind)
      if (node.when) keys.add(node.when.bind)
      if (node.children) collect(node.children)
    }
  }
  collect(template.ui)
  return keys
}

function displayForm(template: Template) {
  const bound = bindings(template)
  return {
    optional: writable.filter(key => bound.has(key)),
    measured: [...bound].filter(key => !key.startsWith('blocks.') && !writable.some(field => field === key)),
    sections: template.sections.filter(section => section.kind !== 'telemetry'),
  }
}

function answerFields(template: Template) {
  return controls(template).flatMap(node => {
    const name = node.field ?? (node.bind === 'note' || node.bind === 'checked' ? node.bind : undefined)
    if (!name) return []
    const kind = node.type === 'choices' ? 'select' : node.type
    return [{ name, kind, required: node.required === true,
      ...(node.options ? { options: [...node.options].sort() } : node.bind === 'options' ? { source: 'questions.options' } : {}) }]
  }).sort((a, b) => a.name < b.name ? -1 : a.name === b.name ? 0 : 1)
}

export function schemaVersion(template: Template): string {
  const { mode } = template
  const { sections, optional } = displayForm(template)
  // Delivery order, labels, styling and read-only presentation do not affect validation.
  const contract = mode === 'interactive' ? [mode, answerFields(template)]
    : [mode, optional, sections.map(s => [s.id, s.kind, s.required, s.limit]).sort()]
  return 'v1-' + createHash('sha256').update(JSON.stringify(contract)).digest('hex').slice(0, 16)
}

function sectionFields(section: Section) {
  const { limit, kind, title } = section
  const named = { title: text(96), text: text(limit) }
  const schema = {
    summary: () => fields({ text: text(limit), status: text(24) }, ['text']),
    items: () => fields({ items: rows(fields({ ...named, file: text(1024), line, chosen: text(800),
      alternatives: text(800), reason: text(800), code: text(4000) }, ['title', 'text']), 1, 16) }, ['items']),
    files: () => fields({ files: rows(fields({ path: text(1024), line }, ['path']), 0, 100) }, ['files']),
    comparison: () => fields({ rows: rows(fields({ ...named, status: { type: 'string', enum: ['recommended', 'alternative', 'excluded'] } },
      ['title', 'text', 'status']), 1, 12) }, ['rows']),
    metrics: () => fields({ metrics: rows(fields({ label: text(64), value: { type: 'number' }, unit: text(24) }, ['label', 'value']), 1, 16) }, ['metrics']),
    telemetry: () => { throw new Error('Telemetry is measured by the host') },
  }[kind]()
  const budget = { items: 'title + text', files: 'path', comparison: 'title + text', metrics: 'label + unit' }
  const aggregate = kind === 'summary' || kind === 'telemetry' ? '' : `; ${budget[kind]} together at most ${limit} characters`
  return { ...schema, description: title + aggregate + (kind === 'items' ? '; line requires file' : '') }
}

export function cardFields(template: Template) {
  if (template.mode === 'interactive') return { questions: questionsSchema, answerFields: answerFields(template) }
  const { optional, measured, sections } = displayForm(template)
  const required = sections.filter(s => s.required).map(s => s.id)
  const props = Object.fromEntries(optional.map(key => [key, text(4000)]))
  const items = fields(Object.fromEntries(sections.map(s => [s.id, sectionFields(s)])), required)
  return { data: fields({ ...props, ...(sections.length ? { sections: items } : {}) }, required.length ? ['sections'] : []), measured }
}

function classify(value: unknown) {
  if (!record(value) || typeof value.path !== 'string' || Object.keys(value).some(k => k !== 'path' && k !== 'line')) {
    throw new Error('Expected a file path and optional line')
  }
  const kind = fileKind(value.path)
  return { ...value, kind: kind === 'other' ? 'config' : kind }
}

function block(section: Section, data: Record<string, unknown>) {
  const { id, ...fields } = data
  const kind = section.kind
  const allowed = kind === 'summary' ? ['text', 'status'] : [kind === 'comparison' ? 'rows' : kind]
  if (Object.keys(fields).some(k => !allowed.includes(k))) throw new Error(`Unexpected field in ${id}; use ${allowed.join(", ")}`)
  if (kind === 'files' && Array.isArray(fields.files)) fields.files = fields.files.map(classify)
  const content = { kind, ...fields }
  if (!isContent(content, section)) throw new Error(`Invalid ${kind} section ${id}; check fields and character limit (${section.limit})`)
  return content
}

export function submitCard(template: Template, input: Submission, activity: Activity, work: Record<string, unknown>): ReplyCard {
  const { title, summary, reason } = input.data ?? input
  let sections = input.sections ?? []
  if (input.data) {
    const { sections: byId = {}, ...overrides } = input.data
    const { optional } = displayForm(template)
    for (const key of Object.keys(overrides)) {
      if (!optional.some(field => field === key)) throw new Error(`Unexpected card data field: ${key}`)
    }
    sections = Object.entries(byId).map(([id, value]) => {
      if (!record(value) || Object.hasOwn(value, 'id')) throw new Error(`Expected fields for section ${id}, with no embedded id`)
      return { ...value, id }
    })
  }
  return assembleCard(template, { sections }, activity, { ...work, ...(title && { title }),
    ...(summary && { summary }), ...(reason && { reason }) })
}

export function assembleCard(template: Template, input: unknown, activity: Activity, work: Record<string, unknown> = {}): ReplyCard {
  if (!isTemplate(template) || template.mode !== 'display') throw new Error('Expected a display card')
  if (!record(input) || !Array.isArray(input.sections) || input.sections.length > template.sections.length
    || Object.keys(input).length !== 1 || JSON.stringify(input).length > 64_000) throw new Error('Expected sections for the selected card')
  const blocks: ReplyCard['blocks'] = {}
  for (const row of input.sections) {
    const s = record(row) && template.sections.find(s => s.id === row.id)
    if (!s || s.kind === 'telemetry' || Object.hasOwn(blocks, s.id)) throw new Error('Unknown, duplicate or host-only section')
    blocks[s.id] = block(s, row)
  }
  const { counts, durations, passed, failed, pending } = activity
  const data: Telemetry = { counts, durations, passed, failed, pending, warning: false }
  for (const s of template.sections) {
    if (s.kind === 'telemetry') blocks[s.id] = { kind: 'telemetry', data }
    if (s.required && !Object.hasOwn(blocks, s.id)) throw new Error(`Missing required section: ${s.id}`)
  }
  const snapshot = workSnapshot({ agents: activity.workers, ...work, phases: data, files: activity.files }, bindings(template))
  return structuredClone({ template, blocks, ...(Object.keys(snapshot).length ? { work: snapshot } : {}) })
}
