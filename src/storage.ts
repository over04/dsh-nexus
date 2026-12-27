import { z } from 'zod'
import { isActivity } from './activity.ts'
import { isBoardMessages } from './dashboard.ts'
import type { Host, StoredActivity } from './host.ts'
import { board, dispatchValue, effort, id, route, routes, setting, storedBoard, storedSettings } from './profiles.ts'
import { stripRetiredBoardSettings } from './phases.ts'
import { primitives } from './reply.ts'
import type { CardNode, Section, Template } from './reply.ts'
import { taskBookSchema } from './task-tool.ts'
import { isTemplate, record } from './templates.ts'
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
const storedChoice = choice.extend({ board: storedBoard.optional() })

function stripRetiredActivity(value: unknown) {
  if (!record(value) || !Array.isArray(value.events)) return value
  const { warning, usage, hints, checks, ...rest } = value
  const events = value.events.map(event => {
    if (!record(event)) return event
    const { attempt, repeatCount, ...observed } = event
    return observed
  })
  return { ...rest, events }
}
const activity = z.preprocess(stripRetiredActivity, z.custom<StoredActivity>(value => {
  if (!record(value)) return false
  const { messages, ...snapshot } = value
  return isActivity(snapshot) && (messages === undefined || (!!snapshot.coordinatorId && isBoardMessages(messages)))
}))

const settings = z.string().refine(raw => {
  if (!raw.startsWith('{')) return raw.length <= 1024 && !/[\s{}[\]"]/.test(raw)
  try { return storedSettings.safeParse(JSON.parse(raw)).success } catch { return false }
}, 'Invalid Nexus settings')
const spec = {
  name: 'dsh_nexus', version: 3, global: { schema: settings, initial: '' },
  tables: {
    sessions: { valueSchema: storedChoice }, boards: { valueSchema: taskBookSchema },
    activities: { valueSchema: activity }, decisions: { valueSchema: z.string() },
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

// Remove retired settings before strict validation. No bindings or matching rules are copied into descriptions.
function clearSettings(value: unknown) {
  if (!record(value)) return value
  const { templateBindings, templateId, templateOverride, ...row } = value
  if (record(row.board) && Array.isArray(row.board.phases)) {
    row.board = stripRetiredBoardSettings({ ...row.board, phases: row.board.phases.map(p => record(p)
      ? { name: p.name, description: p.description ?? p.name } : p) })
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
  const sessions = z.preprocess(clearSettings, z.object({ ...storedChoice.shape, workers: z.array(z.object(workerRecord.shape)).optional() }))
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
