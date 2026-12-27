import { fileKind } from './activity.ts'
import type { Activity, Telemetry } from './activity.ts'
import { isContent, workSnapshot } from './card-data.ts'
import { isTemplate, record } from './templates.ts'
import type { CardNode, ReplyCard, Section, Template } from './reply.ts'

const text = { type: 'string' }, line = { type: 'integer' }
const rows = (properties: Record<string, unknown>, required: string[]) => ({ type: 'array',
  items: { type: 'object', properties, required, additionalProperties: false } })
const properties = {
  id: text, text, status: text,
  items: rows({ title: text, text, file: text, line, chosen: text, alternatives: text, reason: text, code: text }, ['title', 'text']),
  files: rows({ path: text, line }, ['path']),
  rows: rows({ title: text, text, status: { type: 'string', enum: ['recommended', 'alternative', 'excluded'] } }, ['title', 'text', 'status']),
  metrics: rows({ label: text, value: { type: 'number' }, unit: text }, ['label', 'value']),
}
export const sectionSchema = rows(properties, ['id'])

const sectionFields = { summary: 'text, optional status', items: 'items', files: 'files', comparison: 'rows', metrics: 'metrics' }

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

export function cardFields(template: Template) {
  if (template.mode === 'interactive') return { decision: ['question', 'context', 'options', 'taskId?', 'related?'] }
  const fields = [...bindings(template)].filter(key => !key.startsWith('blocks.'))
  const writable = ['title', 'summary', 'reason']
  return {
    optional: fields.filter(key => writable.includes(key)),
    measured: fields.filter(key => !writable.includes(key)),
    sections: template.sections.flatMap(s => s.kind === 'telemetry' ? [] : [{
      id: s.id, label: s.title, fields: sectionFields[s.kind], required: s.required, maxChars: s.limit,
    }]),
  }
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
  const { counts, durations, passed, failed, pending, warning } = activity
  const data: Telemetry = { counts, durations, passed, failed, pending, warning }
  for (const s of template.sections) {
    if (s.kind === 'telemetry') blocks[s.id] = { kind: 'telemetry', data }
    if (s.required && !Object.hasOwn(blocks, s.id)) throw new Error(`Missing required section: ${s.id}`)
  }
  const snapshot = workSnapshot({ agents: activity.workers, ...work, phases: data, files: activity.files }, bindings(template))
  return structuredClone({ template, blocks, ...(Object.keys(snapshot).length ? { work: snapshot } : {}) })
}
