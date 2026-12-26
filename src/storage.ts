import { z } from 'zod'
import { isActivity } from './activity.ts'
import type { Activity } from './activity.ts'
import type { Host } from './host.ts'
import { board, dispatchValue, effort, id, route, routes, setting, storedSettings, templateBindings } from './profiles.ts'
import { primitives } from './reply.ts'
import type { CardNode, Section, Template } from './reply.ts'
import { taskBookSchema } from './task-tool.ts'
import { builtins, isTemplate, record, supportsMoment } from './templates.ts'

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
  templateId: id.optional(),
  templateBindings: templateBindings.optional(),
  board: board.optional(),
  templateOverride: id.optional(),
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
  name: 'dsh_nexus', version: 2, global: { schema: settings, initial: '' },
  tables: {
    sessions: { valueSchema: choice }, boards: { valueSchema: taskBookSchema },
    activities: { valueSchema: z.custom<Activity>(isActivity) }, decisions: { valueSchema: z.string() },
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

// V1 had only delivery templates. Only the non-delivery built-ins can legitimately collide.
function resolveConflicts(templates: Template[], renamed: Map<string, string>) {
  const ids = new Set(templates.map(t => t.id))
  const names = new Set(templates.map(t => t.name.toLowerCase()))
  if (ids.size !== templates.length || names.size !== templates.length) throw new Error('Duplicate Nexus templates')
  for (const t of builtins) { ids.add(t.id); names.add(t.name.toLowerCase()) }
  const added = builtins.filter(t => !supportsMoment(t, 'final'))
  for (const t of templates) {
    if (!supportsMoment(t, 'final')) continue
    const { id, name } = t
    if (added.some(item => item.id === id)) {
      t.id = reserve(ids, n => 'custom-' + id + (n === 1 ? '' : '-' + n))
      renamed.set(id, t.id)
    }
    if (added.some(item => item.name.toLowerCase() === name.toLowerCase())) {
      t.name = reserve(names, n => name + (n === 1 ? '（自定义）' : `（自定义 ${n}）`))
    }
  }
}

function rebind(row: unknown, renamed: ReadonlyMap<string, string>) {
  if (!renamed.size || !record(row)) return row
  const replacement = (value: unknown) => typeof value === 'string' ? renamed.get(value) : undefined
  const templateId = replacement(row.templateId), templateOverride = replacement(row.templateOverride)
  const next = { ...row }
  if (templateId) next.templateId = templateId
  if (templateOverride) next.templateOverride = templateOverride
  // A progress/decision binding can refer to the new built-in with exactly the same ID.
  if (record(row.templateBindings)) {
    const final = row.templateBindings.final === undefined ? templateId : replacement(row.templateBindings.final)
    if (final) next.templateBindings = { ...row.templateBindings, final }
  }
  return next
}

function convertSettings(raw: string, renamed: Map<string, string>) {
  if (!raw.startsWith('{')) return settings.parse(raw)
  const value: unknown = JSON.parse(raw)
  if (record(value) && Array.isArray(value.templates)) {
    const template = z.strictObject({ id, name: id, sections: z.array(z.strictObject({
      id, title: id, kind: z.enum(primitives), required: z.boolean(), limit: z.int(), highlight: z.boolean().optional(),
    })).min(1).max(12) })
    const templates = value.templates.map((item: unknown): Template => {
      if (isTemplate(item)) return item
      const row = template.parse(item)
      return { ...row, mode: 'display', ui: row.sections.map(sectionNode) }
    })
    resolveConflicts(templates, renamed)
    value.templates = templates
    if (Array.isArray(value.profiles)) value.profiles = value.profiles.map(row => rebind(row, renamed))
  }
  storedSettings.parse(value)
  return JSON.stringify(value)
}

async function convertV1(storage: Storage) {
  // Project both levels onto the current fields before the host validates each stored row.
  const valueSchema = z.object({ ...choice.shape, workers: z.array(z.object(workerRecord.shape)).optional() })
  const source = await storage.open({ ...spec, version: 1, global: { schema: z.string(), initial: '' },
    tables: { ...spec.tables, sessions: { valueSchema } } })
  try {
    const raw = source.global.get() ?? ''
    const renamed = new Map<string, string>()
    const converted = convertSettings(raw, renamed)
    const rows = source.table('sessions')
    if (!rows.entries) throw new Error('Cannot enumerate stored Nexus sessions')
    // Parsing changes only the in-memory view. Persist every projected row while still stamped v1;
    // an interrupted write can then be retried without ever opening a mixed v2 snapshot.
    // Publish the library last so retries always derive the same IDs until every reference is updated.
    for (const [key, row] of rows.entries()) await rows.put(key, choice.parse(rebind(row, renamed)))
    if (converted !== raw) await source.global.set(converted)
    return converted
  } finally { await source.close() }
}

export async function openStorage(storage: Storage) {
  try { return await storage.open(spec) } catch (error) {
    if (!record(error) || error.code !== 'version-mismatch') throw error
  }
  const converted = await convertV1(storage)
  // Reopen with strict schemas, then publish the new version in a single host write.
  const upgrade = { ...spec, compatibleVersions: [1] }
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
