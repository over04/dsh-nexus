import { isBoardConfig } from './phases.ts'
import type { BoardConfig } from './phases.ts'
import type { Template } from './reply.ts'
import { builtins, cardMoments, getTemplate, isTemplate, record, supportsMoment } from './templates.ts'
import type { CardMoment } from './templates.ts'

export const path = '/api/nexus/dispatch'
export const presetId = 'nexus'

export type WorkerStatus = 'running' | 'completed' | 'aborted' | 'error' | 'max-tokens' | 'refusal'

export interface Route { provider: string; model: string }
export interface ModelSetting extends Route { reasoningEffort?: string; scenario?: string }
export const maxScenarioLength = 1024
export interface Preset { id: string; name?: string; description?: string }

export interface WorkerRecord {
  id: string
  name: string
  label: string
  route?: Route
  reasoningEffort?: string
  status: WorkerStatus
  superseded?: boolean
  summary?: string
  truncated?: boolean
  startedAt: number
  endedAt?: number
}

export interface ModelPreference {
  models: Route[]
  /** Settings are independent of the ordered list of enabled routes. */
  modelSettings?: ModelSetting[]
  /** Explicit parent inheritance, distinct from an unset Nexus override (DSH default). */
  followParent?: boolean
  reasoningEffort?: string
}

export interface ModelChange {
  models?: Route[]
  followParent?: boolean
  reasoningEffort?: string
  setting?: ModelSetting
}

export type TemplateBindings = Partial<Record<CardMoment, string>>
interface Presentation {
  board?: BoardConfig
  templateBindings?: TemplateBindings
  /** The final binding is also used by the session reply picker. */
  templateId?: string
}
export interface GlobalDefaults extends ModelPreference, Presentation { preset: string; dispatchLimit?: number }
export type ConfigChange = ModelChange & Presentation & { preset?: string; dispatchLimit?: number | null }

export function isDispatchValue(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

// A Nexus profile is a named configuration, not a DSH agent preset (the preset field).
export const initialProfileId = 'initial'
export const maxProfileName = 64
export interface Profile extends GlobalDefaults { id: string; name: string }
export interface ProfileLibrary { revision: number; defaultId: string; profiles: Profile[]; templates?: Template[] }
export type ProfileAction = { kind: 'create' | 'rename'; name: string } | { kind: 'use'; id: string }
  | { kind: 'delete' | 'default' }

export function profileById(library: ProfileLibrary, id = library.defaultId) {
  return library.profiles.find(row => row.id === id)
}

// Stored references must resolve exactly. The display fallback is not a valid write target.
export function validTemplateId(id: unknown, custom?: Template[], moment: CardMoment = 'final') {
  if (id === undefined) return true
  if (typeof id !== 'string') return false
  const template = getTemplate(id, custom)
  return template.id === id && supportsMoment(template, moment)
}

export function isTemplateBindings(value: unknown): value is TemplateBindings {
  return record(value) && Object.entries(value).every(([key, id]) => cardMoments.some(moment => moment === key)
    && typeof id === 'string' && id.length > 0 && id.length <= 1024)
}

export function validTemplateRefs(id: unknown, bindings: unknown, custom?: Template[]) {
  return validTemplateId(id, custom) && (bindings === undefined || (isTemplateBindings(bindings)
    && (id === undefined || bindings.final === id)
    && cardMoments.every(moment => validTemplateId(bindings[moment], custom, moment))))
}

type TemplateRefs = Presentation & { templateOverride?: string }
export function usesTemplate(config: TemplateRefs, id: string) {
  return config.templateId === id || config.templateOverride === id || Object.values(config.templateBindings ?? {}).includes(id)
}

// Deleting or changing the kind of an in-use template must not break an existing session.
export function templateConflict(config: TemplateRefs, change: { deleteTemplate?: string; saveTemplate?: Template }) {
  if (change.deleteTemplate) return usesTemplate(config, change.deleteTemplate)
  const template = change.saveTemplate
  if (!template) return false
  return ((config.templateId === template.id || config.templateOverride === template.id) && !supportsMoment(template, 'final'))
    || cardMoments.some(moment => config.templateBindings?.[moment] === template.id && !supportsMoment(template, moment))
}

export function validTemplates(value: unknown): value is Template[] {
  if (!Array.isArray(value) || !value.every(isTemplate)) return false
  const all = [...builtins, ...value]
  return new Set(all.map(t => t.id)).size === all.length
    && new Set(all.map(t => t.name.trim().toLowerCase())).size === all.length
}

export function upsertTemplate(template: Template, templates: Template[] = []) {
  return templates.some(t => t.id === template.id)
    ? templates.map(t => t.id === template.id ? template : t) : [...templates, template]
}

export interface Choice extends GlobalDefaults {
  profileId?: string
  templateOverride?: string
  revision: number
  /** Lifetime total, independent of the bounded worker ledger and profile revisions. */
  dispatchCount?: number
  workers?: WorkerRecord[]
}

export interface Snapshot extends GlobalDefaults {
  profileId?: string
  templateOverride?: string
  library?: ProfileLibrary
  revision: number
  presets: Preset[]
  defaultModel?: Route
  locked: boolean
  activeWorkers?: number
  dispatchCount?: number
}

const workerNamePattern = /^[a-z][a-z0-9-]{0,31}$/

export function validWorkerName(name: string): boolean {
  return name !== 'lead' && workerNamePattern.test(name)
}

export function sameRoute(a: Route, b: Route): boolean {
  return a.provider === b.provider && a.model === b.model
}

export function contains(routes: readonly Route[], route: Route): boolean {
  return routes.some(item => sameRoute(item, route))
}

export function uniqueRoutes(routes: readonly Route[]): Route[] {
  const result: Route[] = []
  for (const item of routes) {
    if (!contains(result, item)) result.push({ provider: item.provider, model: item.model })
  }
  return result
}

export function availablePresets(rows: (Preset & { broken?: unknown })[]): Preset[] {
  return rows.filter(row => row.id !== presetId && row.broken === undefined)
    .map(({ id, name, description }) => ({
      id, ...(name === undefined ? {} : { name }), ...(description === undefined ? {} : { description }),
    }))
}

export function settingFor(data: ModelPreference, route: Route) {
  return data.modelSettings?.find(row => sameRoute(row, route))
}

// A patch updates just one model. An empty field restores its default without losing its sibling.
function editSettings(rows: ModelSetting[], patch: ModelSetting) {
  const previous = rows.find(row => sameRoute(row, patch))
  const reasoningEffort = patch.reasoningEffort?.trim() ?? previous?.reasoningEffort
  const scenario = patch.scenario?.trim() ?? previous?.scenario
  if (previous?.reasoningEffort === reasoningEffort && previous?.scenario === scenario) return rows
  const next = rows.filter(row => !sameRoute(row, patch))
  if (reasoningEffort || scenario) next.push({ provider: patch.provider, model: patch.model,
    ...(reasoningEffort ? { reasoningEffort } : {}), ...(scenario ? { scenario } : {}) })
  return next
}

// Session storage, defaults and client read-back all use the same route-scoped update.
export function modelPreference(current: ModelPreference, change: ModelChange = {}): ModelPreference {
  const models = change.models ?? current.models
  const followParent = change.models === undefined ? current.followParent : change.followParent
  let rows = current.modelSettings ?? []
  const [single] = current.models
  if (current.models.length === 1 && current.reasoningEffort) {
    rows = editSettings(rows, { ...single, reasoningEffort: current.reasoningEffort })
  }
  if (change.setting) rows = editSettings(rows, change.setting)
  if (models.length === 1 && change.reasoningEffort !== undefined) {
    rows = editSettings(rows, { ...models[0], reasoningEffort: change.reasoningEffort })
  }
  const reasoningEffort = models.length === 1 ? rows.find(row => sameRoute(row, models[0]))?.reasoningEffort : undefined
  return { models, ...(rows.length ? { modelSettings: rows } : {}), ...(reasoningEffort ? { reasoningEffort } : {}),
    ...(!models.length && followParent ? { followParent: true } : {}) }
}

// A missing patch field keeps the cap; null explicitly restores unlimited dispatch.
export function configOf(current: GlobalDefaults, change: ConfigChange = {}): GlobalDefaults {
  const limit = change.dispatchLimit === undefined ? current.dispatchLimit : change.dispatchLimit
  const board = change.board ?? current.board
  // A bindings edit replaces the whole map, so removal of a moment survives a round trip.
  const bindings = change.templateBindings ?? current.templateBindings
  const templateId = change.templateId ?? bindings?.final ?? (change.templateBindings ? undefined : current.templateId)
  const templateBindings = templateId ? { ...bindings, final: templateId } : bindings
  return { preset: change.preset ?? current.preset, ...modelPreference(current, change),
    ...(limit == null ? {} : { dispatchLimit: limit }), ...(board ? { board } : {}),
    ...(templateId ? { templateId } : {}),
    ...(templateBindings && Object.keys(templateBindings).length ? { templateBindings } : {}) }
}

// Persisted JSON objects are unordered; the order of phases and nested card elements is significant.
export function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((item, i) => sameJson(item, b[i]))
  if (!record(a) || !record(b)) return false
  const keys = Object.keys(a).filter(key => a[key] !== undefined)
  return keys.length === Object.keys(b).filter(key => b[key] !== undefined).length
    && keys.every(key => Object.hasOwn(b, key) && sameJson(a[key], b[key]))
}

export function matchesConfig(expected: GlobalDefaults, after: GlobalDefaults) {
  if (expected.dispatchLimit !== after.dispatchLimit || !sameJson(expected.board, after.board)) return false
  for (const moment of cardMoments) {
    const a = expected.templateBindings?.[moment] ?? (moment === 'final' ? expected.templateId : undefined)
    const b = after.templateBindings?.[moment] ?? (moment === 'final' ? after.templateId : undefined)
    if (a !== b) return false
  }
  const actual = modelPreference(after)
  const { models, modelSettings = [] } = modelPreference(expected)
  return after.preset === expected.preset && after.models.length === models.length && models.every((route, i) => sameRoute(route, after.models[i]))
    && !!after.followParent === !!expected.followParent && after.reasoningEffort === expected.reasoningEffort
    && modelSettings.length === (actual.modelSettings?.length ?? 0) && modelSettings.every(row => {
      const found = settingFor(actual, row)
      return found && found.reasoningEffort === row.reasoningEffort && found.scenario === row.scenario
    })
}

export function isModelSetting(value: unknown): value is ModelSetting {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const row = value as Record<string, unknown>
  return typeof row.provider === 'string' && !!row.provider && row.provider.length <= 1024
    && typeof row.model === 'string' && !!row.model && row.model.length <= 1024
    && (row.reasoningEffort === undefined || (typeof row.reasoningEffort === 'string' && !!row.reasoningEffort.trim() && row.reasoningEffort.length <= 64))
    && (row.scenario === undefined || (typeof row.scenario === 'string' && !!row.scenario.trim() && row.scenario.length <= maxScenarioLength))
    && (row.reasoningEffort !== undefined || row.scenario !== undefined)
}

export function parseGlobalDefaults(raw: string | null | undefined): GlobalDefaults {
  if (!raw) return { preset: '', models: [] }
  if (!raw.startsWith('{')) return { preset: raw, models: [] }
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { preset: '', models: [] }
    const stored = parsed as Record<string, unknown>
    const selected: unknown = Array.isArray(stored.profiles)
      ? stored.profiles.find(item => item?.id === stored.defaultId) : stored
    if (!selected || typeof selected !== 'object') return { preset: '', models: [] }
    const obj = selected as Record<string, unknown>
    const preset = typeof obj.preset === 'string' ? obj.preset : ''
    const models = Array.isArray(obj.models)
      ? uniqueRoutes(obj.models.filter((item): item is Route =>
        Boolean(item && typeof item === 'object' && !Array.isArray(item)
          && typeof (item as Route).provider === 'string' && (item as Route).provider.length > 0
          && typeof (item as Route).model === 'string' && (item as Route).model.length > 0)))
      : []
    const effort = typeof obj.reasoningEffort === 'string' ? obj.reasoningEffort : undefined
    const modelSettings = Array.isArray(obj.modelSettings) ? obj.modelSettings.filter(isModelSetting)
      .filter((row, i, all) => all.findIndex(other => sameRoute(row, other)) === i) : []
    return configOf({ preset, models, modelSettings, reasoningEffort: effort, followParent: obj.followParent === true,
      ...(isBoardConfig(obj.board) ? { board: obj.board } : {}),
      ...(isTemplateBindings(obj.templateBindings) ? { templateBindings: obj.templateBindings } : {}),
      ...(typeof obj.templateId === 'string' && obj.templateId ? { templateId: obj.templateId } : {}),
      ...(isDispatchValue(obj.dispatchLimit) ? { dispatchLimit: obj.dispatchLimit } : {}) })
  } catch {
    return { preset: '', models: [] }
  }
}

export function serializeGlobalDefaults(defaults: GlobalDefaults): string {
  return JSON.stringify(configOf({ ...defaults, models: uniqueRoutes(defaults.models) }))
}

export function initialChoice(
  last: string | GlobalDefaults | null,
  presets: Preset[],
  available: readonly Route[] = [],
): Choice {
  const defaults = typeof last === 'string' || last === null ? parseGlobalDefaults(last) : last
  const has = (id: string) => presets.some(p => p.id === id)
  const preset = defaults.preset && has(defaults.preset) ? defaults.preset : has('standard') ? 'standard' : presets[0]?.id ?? ''
  const models = defaults.models.filter(r => contains(available, r))
  return {
    ...configOf(defaults, { preset, models, followParent: defaults.followParent }),
    revision: 0,
  }
}

export function resolveRoute(models: readonly Route[], request?: Route, defaultModel?: Route): Route | undefined {
  // A tool can narrow the user's selection, but cannot opt into another catalog entry.
  if (request && !contains(models, request)) throw new Error('model-unavailable')
  return request ?? models[0] ?? defaultModel
}

export function sanitizeSummary(text: string | undefined, maxChars = 160): string | undefined {
  if (!text) return undefined
  const compact = text.replace(/\s+/g, ' ').trim()
  if (!compact) return undefined
  return compact.length <= maxChars ? compact : compact.slice(0, maxChars - 1) + '…'
}
