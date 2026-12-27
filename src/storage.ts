import { z } from 'zod'
import { isActivity } from './activity.ts'
import type { Activity } from './activity.ts'
import type { Host } from './host.ts'
import { board, dispatchValue, effort, id, route, routes, setting, storedSettings } from './profiles.ts'
import { primitives } from './reply.ts'
import type { CardNode, Section, Template } from './reply.ts'
import { taskBookSchema } from './task-tool.ts'
import { builtins, isTemplate, record } from './templates.ts'
import { isPublishedCards } from './card-data.ts'
import type { PublishedCard } from './dashboard.ts'

export const maxResultLength = 8192
const workerStatus = z.enum(['running', 'completed', 'aborted', 'error', 'max-tokens', 'refusal'])
const workerRecord = z.strictObject({
  id,
  name: id,
  label: z.string().max(1024),
  route: route.optional(),
  reasoningEffort: effort.optional(),
  status: workerStatus,
  superseded: z.boolean().optional(),
  summary: z.string().max(maxResultLength).optional(),
  truncated: z.boolean().optional(),
  startedAt: z.number(),
  endedAt: z.number().optional(),
})
export const choice = z.strictObject({
  profileId: id.optional(),
  board: board.optional(),
  dispatchLimit: dispatchValue.optional(),
  dispatchCount: dispatchValue.optional(),
  preset: id,
  models: routes,
  modelSettings: z.array(setting).optional(),
  followParent: z.boolean().optional(),
  revision: z.int().nonnegative(),
  reasoningEffort: id.max(64).optional(),
  workers: z.array(workerRecord).optional(),
})

const settings = z.string().refine(raw => {
  if (!raw.startsWith('{')) return raw.length <= 1024 && !/[\s{}[\]"]/.test(raw)
  try { return storedSettings.safeParse(JSON.parse(raw)).success } catch { return false }
}, 'Invalid Nexus settings')
const spec = {
  name: 'dsh_nexus', version: 3, global: { schema: settings, initial: '' },
  tables: {
    sessions: { valueSchema: choice }, boards: { valueSchema: taskBookSchema },
    activities: { valueSchema: z.custom<Activity>(isActivity) }, decisions: { valueSchema: z.string() },
    cards: { valueSchema: z.custom<PublishedCard[]>(isPublishedCards) },
  },
}
type Storage = Host['storageDomain']

function sectionNode(section: Section, index: number): CardNode {
  const bind = 'blocks.' + section.id
  const base = { id: 'part-' + index, title: section.title,
    ...(section.highlight ? { style: { tone: 'warning' as const } } : {}),
    ...(!section.required ? { when: { bind, op: 'present' as const } } : {}) }
  switch (section.kind) {
    case 'summary': return { ...base, type: 'row', children: [
      { id: 'answer', type: 'heading', bind: bind + '.text' }, { id: 'state', type: 'badge', bind: bind + '.status' },
    ] }
    case 'telemetry': return { ...base, type: 'group', children: [
      { id: 'time', type: 'phases', bind, showTotal: true }, { id: 'checks', type: 'checks', bind },
    ] }
    case 'items': return { ...base, type: 'list', bind }
    case 'comparison': return { ...base, type: 'table', bind }
    default: return { ...base, type: section.kind, bind }
  }
}

function reserve(used: Set<string>, candidate: (n: number) => string) {
  let n = 1, value = candidate(n)
  while (used.has(value.toLowerCase())) value = candidate(++n)
  used.add(value.toLowerCase())
  return value
}

// Existing section-only cards can share IDs with newer built-in views.
function resolveConflicts(templates: Template[]) {
  const ids = new Set(templates.map(t => t.id))
  const names = new Set(templates.map(t => t.name.toLowerCase()))
  if (ids.size !== templates.length || names.size !== templates.length) throw new Error('Duplicate Nexus templates')
  for (const t of builtins) { ids.add(t.id); names.add(t.name.toLowerCase()) }
  const added = builtins.filter(t => !t.sections.length)
  for (const t of templates) {
    if (!t.sections.length) continue
    const { id, name } = t
    if (added.some(item => item.id === id)) {
      t.id = reserve(ids, n => 'custom-' + id + (n === 1 ? '' : '-' + n))
    }
    if (added.some(item => item.name.toLowerCase() === name.toLowerCase())) {
      t.name = reserve(names, n => name + (n === 1 ? '（自定义）' : `（自定义 ${n}）`))
    }
  }
}

// Remove retired settings before strict validation. No bindings or matching rules are copied into descriptions.
function clearSettings(value: unknown) {
  if (!record(value)) return value
  const { templateBindings, templateId, templateOverride, ...row } = value
  if (record(row.board) && Array.isArray(row.board.phases)) {
    row.board = { ...row.board, phases: row.board.phases.map(p => record(p)
      ? { name: p.name, description: p.description ?? p.name } : p) }
  }
  return row
}

function convertSettings(raw: string) {
  if (!raw.startsWith('{')) return settings.parse(raw)
  const value = clearSettings(JSON.parse(raw))
  if (record(value) && Array.isArray(value.profiles)) value.profiles = value.profiles.map(clearSettings)
  if (record(value) && Array.isArray(value.templates)) {
    const template = z.strictObject({ id, name: id, sections: z.array(z.strictObject({
      id, title: id, kind: z.enum(primitives), required: z.boolean(), limit: z.int(), highlight: z.boolean().optional(),
    })).min(1).max(12) })
    const templates = value.templates.map((item: unknown): Template => {
      const described = record(item) && item.description === undefined ? { ...item, description: item.name } : item
      if (isTemplate(described)) return described
      const row = template.parse(item)
      return { ...row, description: row.name, mode: 'display', ui: row.sections.map(sectionNode) }
    })
    resolveConflicts(templates)
    value.templates = templates
  }
  storedSettings.parse(value)
  return JSON.stringify(value)
}

function clearReportedState(value: unknown) {
  if (!record(value) || !Array.isArray(value.tasks) || !Array.isArray(value.history)) return value
  const strip = (task: unknown) => {
    if (!record(task)) return task
    const { phase, ...node } = task
    return node
  }
  return { ...value, tasks: value.tasks.map(strip), history: value.history.map(row => record(row) && Array.isArray(row.changes)
    ? { ...row, changes: row.changes.map(strip) } : row) }
}

function clearInferredActivity(value: unknown) {
  if (!record(value) || !Array.isArray(value.events)) return value
  const { phaseNames, phaseColors, ...rest } = value
  // A wildcard could previously capture task calls. They were never explicit phase reports.
  const events = value.events.filter(event => !record(event) || event.tool !== 'nexus_tasks').map(event => {
    if (!record(event)) return event
    const { phase, ...observed } = event
    return observed
  })
  return { ...rest, events, counts: {}, durations: {} }
}

async function cleanStorage(storage: Storage) {
  const sessions = z.preprocess(clearSettings, z.object({ ...choice.shape, workers: z.array(z.object(workerRecord.shape)).optional() }))
  const source = await storage.open({ ...spec, version: 2, compatibleVersions: [1], global: { schema: z.string(), initial: '' },
    tables: { ...spec.tables, sessions: { valueSchema: sessions },
      boards: { valueSchema: z.preprocess(clearReportedState, taskBookSchema) },
      activities: { valueSchema: z.preprocess(clearInferredActivity, spec.tables.activities.valueSchema) } } })
  try {
    const raw = source.global.get() ?? ''
    const converted = convertSettings(raw)
    // Validate everything first and keep the source stamp until all obsolete fields are gone.
    async function rewrite<K extends 'sessions' | 'boards' | 'activities'>(name: K) {
      const table = source.table(name)
      if (!table.entries) throw new Error('Cannot enumerate stored Nexus data')
      for (const [key, row] of table.entries()) await table.put(key, row)
    }
    await rewrite('sessions')
    await rewrite('boards')
    await rewrite('activities')
    if (converted !== raw) await source.global.set(converted)
    return converted
  } finally { await source.close() }
}

export async function openStorage(storage: Storage) {
  try { return await storage.open(spec) } catch (error) {
    if (!record(error) || error.code !== 'version-mismatch') throw error
  }
  const converted = await cleanStorage(storage)
  // Reopen with strict schemas, then publish the new version in a single host write.
  const upgrade = { ...spec, compatibleVersions: [2, 1] }
  const data = await storage.open(upgrade)
  try {
    if ((data.global.get() ?? '') !== converted) throw new Error('Nexus settings changed during conversion')
    await data.global.set(converted)
    return data
  } catch (error) {
    await data.close()
    throw error
  }
}
