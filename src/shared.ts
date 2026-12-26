export const path = '/api/nexus/dispatch'
export const presetId = 'nexus'

export type WorkerMode = 'readonly' | 'write'
export type WorkerIsolation = 'shared' | 'worktree'
export type WorkerStatus = 'running' | 'completed' | 'aborted' | 'error' | 'max-tokens' | 'refusal'

export interface Route { provider: string; model: string }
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
  /** Explicit parent inheritance, distinct from an unset Nexus override (DSH default). */
  followParent?: boolean
  reasoningEffort?: string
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

/** An effort belongs to exactly one provider/model pair, never to a list or an inheritance mode. */
export function modelPreference(models: Route[], effort?: string, followParent?: boolean): ModelPreference {
  const value = models.length === 1 ? effort?.trim() : undefined
  return { models, ...(value ? { reasoningEffort: value } : {}), ...(models.length === 0 && followParent ? { followParent: true } : {}) }
}

export function sameSingle(a: readonly Route[], b: readonly Route[]): boolean {
  return a.length === 1 && b.length === 1 && sameRoute(a[0], b[0])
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
    return { preset, ...modelPreference(models, effort, obj.followParent === true) }
  } catch {
    return { preset: '', models: [] }
  }
}

export function serializeGlobalDefaults(defaults: GlobalDefaults): string {
  const payload: GlobalDefaults = {
    preset: defaults.preset,
    ...modelPreference(uniqueRoutes(defaults.models), defaults.reasoningEffort, defaults.followParent),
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
    ...modelPreference(models, sameSingle(models, defaults.models) ? defaults.reasoningEffort : undefined, defaults.followParent),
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
