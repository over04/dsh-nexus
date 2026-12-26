export const path = '/api/nexus/dispatch'
export const presetId = 'nexus'

export type WorkerMode = 'readonly' | 'write'
export type WorkerIsolation = 'shared' | 'worktree'
export type WorkerStatus = 'running' | 'completed' | 'aborted' | 'error' | 'max-tokens' | 'refusal'

export interface Route { provider: string; model: string }
export interface ModelSetting extends Route { reasoningEffort?: string; scenario?: string }
export const maxScenarioLength = 1024
export interface Preset { id: string; name?: string; description?: string }

export interface WorkerRecord {
  id: string
  name: string
  label: string
  mode: WorkerMode
  isolation: WorkerIsolation
  cwd?: string
  worktreeRoot?: string
  branch?: string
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

export interface GlobalDefaults extends ModelPreference { preset: string }

export interface Choice extends GlobalDefaults {
  revision: number
  workers?: WorkerRecord[]
  workerModes?: Record<string, WorkerMode>
}

export interface Snapshot extends GlobalDefaults {
  revision: number
  presets: Preset[]
  defaultModel?: Route
  locked: boolean
  activeWorkers?: number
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
    const obj = parsed as Record<string, unknown>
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
    return { preset, ...modelPreference({ models, modelSettings, reasoningEffort: effort, followParent: obj.followParent === true }) }
  } catch {
    return { preset: '', models: [] }
  }
}

export function serializeGlobalDefaults(defaults: GlobalDefaults): string {
  const payload: GlobalDefaults = {
    preset: defaults.preset,
    ...modelPreference({ ...defaults, models: uniqueRoutes(defaults.models) }),
  }
  return JSON.stringify(payload)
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
    preset,
    ...modelPreference(defaults, { models, followParent: defaults.followParent }),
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
