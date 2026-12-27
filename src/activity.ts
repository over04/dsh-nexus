import type { WorkerStatus } from './shared.ts'
import { isPhaseName } from './phases.ts'

export type Phase = string
export interface ActivityTurn { turn: number; startedAt: number }
export interface ActivityEvent {
  agentId: string
  turn?: number
  taskId?: string
  /** Only explicit nexus_tasks reports carry a phase. Tool observations never do. */
  phase?: Phase
  tool: string
  label: string
  start: number
  end?: number
  outcome?: 'passed' | 'failed' | 'unknown'
  verification?: boolean
}
export interface ActivityFile {
  path: string; kind: 'source' | 'test' | 'other'; created: boolean; agentId: string; taskId?: string
  changes?: ActivityFileChange[]
}
export type FileStatus = 'A' | 'M' | 'D'
export interface ActivityFileChange { at: number; status?: FileStatus; agentId: string; taskId?: string }
export interface ActivityWorker {
  id: string; name: string; label: string; status: WorkerStatus; startedAt: number; endedAt?: number
}
export interface Telemetry {
  counts: Record<Phase, number>
  durations: Record<Phase, number>
  passed: number; failed: number; pending: number; warning: boolean
}
export interface Activity extends Omit<Telemetry, 'warning'> {
  /** One chronological projection: all phase intervals and the retained tool observations. */
  events: ActivityEvent[]
  files: ActivityFile[]; workers: ActivityWorker[]
  coordinatorId?: string
  startedAt?: number
  turns?: ActivityTurn[]
  /** Unix milliseconds through which durations include active phases. */
  sampledAt?: number
  truncated?: boolean
}

// Lifetime totals include previously discarded events and the sampled portion of ongoing work.
export function telemetryAt(activity: Activity, events: ActivityEvent[], now: number): Telemetry {
  const full = events === activity.events
  const counts = full ? activity.counts : Object.fromEntries(Object.keys(activity.counts).map(name => [name, 0]))
  const durations = full ? { ...activity.durations } : { ...counts }
  let passed = 0, failed = 0, pending = 0
  for (const event of events) {
    const { phase, start, end } = event
    if (isPhaseName(phase)) {
      if (full && (end !== undefined || activity.sampledAt === undefined)) continue
      const from = full ? Math.max(start, activity.sampledAt ?? start) : start
      durations[phase] = (durations[phase] ?? 0) + Math.max(0, (end ?? now) - from)
      if (!full) counts[phase] = (counts[phase] ?? 0) + 1
    }
    if (!full && event.verification) {
      if (event.outcome === 'passed') passed++
      else if (event.outcome === 'failed') failed++
      else pending++
    }
  }
  return { counts, durations,
    passed: full ? activity.passed : passed, failed: full ? activity.failed : failed,
    pending: full ? activity.pending : pending, warning: false }
}

const sourceExtension = /\.(?:[cm]?[jt]sx?|vue|svelte|astro|html?|css|s[ac]ss|less|pyi?|pyx|ipynb|rs|go|c|cc|cpp|cxx|h|hpp|cs|fs|java|kts?|scala|swift|mm?|rb|php|dart|lua|r|sql|sh|bash|zsh|ps1|pl|exs?|erl|hs|zig|sol|proto|graphql|wasm)$/i

export function fileKind(path: string): ActivityFile['kind'] {
  const normalized = path.replaceAll('\\', '/')
  const name = normalized.slice(normalized.lastIndexOf('/') + 1)
  if (/(?:^|\/)(?:__tests?__|__snapshots__|__mocks__|tests?|specs?|e2e|testing|verification|cypress)\//i.test(normalized)) return 'test'
  if (/\.config\./i.test(name) || !sourceExtension.test(name)) return 'other'
  if (/(?:^|[._-])(?:tests?|spec|e2e|smoke|verify|verification)(?:[._-]|$)/i.test(name)
    || /(?:[a-zA-Z0-9](?:Tests?|Spec)|^Test[A-Z]\w*)\./.test(name)
    || /(?:^|\/)scripts?\/(?:validate|checks?)[._-]/i.test(normalized)) return 'test'
  return 'source'
}

export const activityLimits = { events: 384, files: 512, fileChanges: 1024, changesPerFile: 32, pathChars: 64 * 1024, workers: 64 } as const

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}
function natural(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}
function id(value: unknown): value is string {
  return typeof value === 'string' && !!value && value.length <= 256
}
function plain(value: unknown, max = 160): value is string {
  return typeof value === 'string' && value.length <= max && !/[\x00-\x1f\x7f]/.test(value)
}
function validEvent(event: unknown): event is ActivityEvent {
  return record(event) && id(event.agentId) && id(event.tool) && plain(event.label)
    && (event.tool === 'nexus_tasks' ? isPhaseName(event.phase) && id(event.taskId) && !event.verification : event.phase === undefined)
    && (event.taskId === undefined || id(event.taskId)) && (event.turn === undefined || natural(event.turn))
    && natural(event.start) && (event.end === undefined || (natural(event.end) && event.end >= event.start))
    && (event.outcome === undefined || ['passed', 'failed', 'unknown'].some(k => k === event.outcome))
    && (event.verification === undefined || typeof event.verification === 'boolean')
}
function validEvents(events: unknown, counts: Record<string, unknown>): boolean {
  if (!Array.isArray(events)) return false
  let tools = 0
  const intervals = new Map<string, number>()
  for (const event of events) {
    if (!validEvent(event)) return false
    if (event.phase === undefined) {
      if (++tools > activityLimits.events) return false
      continue
    }
    // Lifetime counts can include previously discarded intervals, never fewer than persisted.
    const count = counts[event.phase]
    const seen = (intervals.get(event.phase) ?? 0) + 1
    if (!Object.hasOwn(counts, event.phase) || !natural(count) || seen > count) return false
    intervals.set(event.phase, seen)
  }
  return true
}
function validWorker(worker: unknown): worker is ActivityWorker {
  return record(worker) && id(worker.id) && plain(worker.name) && plain(worker.label)
    && natural(worker.startedAt) && (worker.endedAt === undefined || natural(worker.endedAt))
    && ['running', 'completed', 'aborted', 'error', 'max-tokens', 'refusal'].some(k => k === worker.status)
}
function validFile(file: unknown): file is ActivityFile {
  return record(file) && id(file.agentId) && (file.taskId === undefined || id(file.taskId))
    && plain(file.path, 4096) && !!file.path && typeof file.created === 'boolean'
    && (file.kind === 'source' || file.kind === 'test' || file.kind === 'other')
    && (file.changes === undefined || (Array.isArray(file.changes) && file.changes.length > 0 && file.changes.length <= activityLimits.changesPerFile
      && file.changes.every(change => record(change) && natural(change.at) && Number(change.at) <= 8.64e15 && id(change.agentId)
        && (change.taskId === undefined || id(change.taskId)) && (change.status === undefined || change.status === 'A' || change.status === 'M' || change.status === 'D'))))
}
const activityFields: Record<keyof Activity, true> = {
  counts: true, durations: true, passed: true, failed: true, pending: true,
  events: true, files: true, workers: true, coordinatorId: true, startedAt: true, turns: true,
  sampledAt: true, truncated: true,
}

/** Shared admission boundary for persisted snapshots and live responses. */
export function isActivity(value: unknown): value is Activity {
  if (!record(value) || !Object.keys(value).every(key => Object.hasOwn(activityFields, key))) return false
  const { counts, durations, events, workers, files, turns } = value
  return record(counts) && record(durations)
    && Object.keys(counts).length === Object.keys(durations).length
    && Object.keys(counts).every(name => isPhaseName(name) && Object.hasOwn(durations, name)
      && natural(counts[name]) && natural(durations[name]))
    && [value.passed, value.failed, value.pending].every(natural)
    && (value.coordinatorId === undefined || id(value.coordinatorId))
    && (value.startedAt === undefined || natural(value.startedAt)) && (value.sampledAt === undefined || natural(value.sampledAt))
    && (value.truncated === undefined || typeof value.truncated === 'boolean')
    && validEvents(events, counts)
    && Array.isArray(workers) && workers.length <= activityLimits.workers && workers.every(validWorker)
    && Array.isArray(files) && files.length <= activityLimits.files && files.every(validFile)
    && files.reduce((sum, file) => sum + file.path.length, 0) <= activityLimits.pathChars
    && files.reduce((sum, file) => sum + (file.changes?.length ?? 0), 0) <= activityLimits.fileChanges
    && (turns === undefined || (Array.isArray(turns) && turns.length <= activityLimits.events
      && turns.every(row => record(row) && natural(row.turn) && natural(row.startedAt))))
}
