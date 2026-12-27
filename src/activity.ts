import type { WorkerStatus } from './shared.ts'
import { defaultBoard, isPhaseName } from './phases.ts'

export const testStreakLimit = defaultBoard.streakLimit
export const testShareLimit = defaultBoard.testShareLimit
export type Phase = string
export type CheckAttempt = 'first' | 'repeat' | 'changed' | 'retry' | 'stability'
export interface ActivityTurn { turn: number; startedAt: number }
export interface ActivityHint {
  kind: 'repeat' | 'streak' | 'share'; agentId?: string; count: number; limit: number
}
/** Bounded resume state. Hashes identify a worktree and invocation without storing command arguments. */
export interface ActivityCheck {
  key: string; scope: string; agentId: string; startedAt: number
  outcome: 'passed' | 'failed'; repeatCount: number; changed: boolean
}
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
  attempt?: CheckAttempt
  repeatCount?: number
}
export interface ActivityFile {
  path: string; kind: 'source' | 'test' | 'other'; created: boolean; agentId: string; taskId?: string
}
export interface ActivityWorker {
  id: string; name: string; label: string; status: WorkerStatus; startedAt: number; endedAt?: number
}
export interface Telemetry {
  counts: Record<Phase, number>
  durations: Record<Phase, number>
  passed: number; failed: number; pending: number; warning: boolean
}
export interface Activity extends Telemetry {
  events: ActivityEvent[]; files: ActivityFile[]; workers: ActivityWorker[]
  coordinatorId?: string
  startedAt?: number
  turns?: ActivityTurn[]
  hints?: ActivityHint[]
  checks?: ActivityCheck[]
  usage?: { toolMs: number; verificationMs: number }
  /** Unix milliseconds through which durations include active phases and tool usage. */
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
    pending: full ? activity.pending : pending, warning: full && activity.warning }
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

/** Compress only the gaps in the union of all agents' calls, never an active interval. */
export function compressTimeline(events: readonly { start: number; end?: number }[], now: number, idleGapMs: number) {
  const ordered = [...events].sort((a, b) => a.start - b.start)
  const start = ordered[0]?.start ?? now
  let end = start, saved = 0
  const gaps: { start: number; end: number }[] = []
  const savedBefore: number[] = []
  for (const event of ordered) {
    if (idleGapMs > 0 && event.start - end > idleGapMs) {
      gaps.push({ start: end, end: event.start })
      savedBefore.push(saved)
      saved += event.start - end - idleGapMs
    }
    end = Math.max(end, event.start, event.end ?? now)
  }
  const span = end - start - saved
  function offset(time: number) {
    if (time <= start) return 0
    if (time >= end) return span
    let lo = 0, hi = gaps.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (gaps[mid].end <= time) lo = mid + 1
      else hi = mid
    }
    const gap = gaps[lo]
    if (!gap) return time - start - saved
    const elapsed = Math.min(time, gap.start) - start - savedBefore[lo]
    return elapsed + Math.max(0, time - gap.start) * idleGapMs / (gap.end - gap.start)
  }
  return { start, end, span, gaps, offset }
}

export const activityLimits = { events: 384, files: 512, pathChars: 64 * 1024, workers: 64, checks: 128 } as const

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
    && (event.attempt === undefined || ['first', 'repeat', 'retry', 'changed', 'stability'].some(k => k === event.attempt))
    && (event.repeatCount === undefined || natural(event.repeatCount))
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
}
function validCheck(check: unknown): check is ActivityCheck {
  const hash = (value: unknown) => typeof value === 'string' && /^[a-f\d]{64}$/.test(value)
  return record(check) && hash(check.key) && hash(check.scope) && id(check.agentId)
    && natural(check.startedAt) && natural(check.repeatCount) && typeof check.changed === 'boolean'
    && (check.outcome === 'passed' || check.outcome === 'failed')
}
function validHint(hint: unknown): hint is ActivityHint {
  return record(hint) && (hint.agentId === undefined || id(hint.agentId))
    && (hint.kind === 'repeat' || hint.kind === 'streak' || hint.kind === 'share')
    && typeof hint.count === 'number' && Number.isFinite(hint.count) && hint.count >= 0
    && typeof hint.limit === 'number' && Number.isFinite(hint.limit) && hint.limit > 0
}

const activityFields: Record<keyof Activity, true> = {
  counts: true, durations: true, passed: true, failed: true, pending: true, warning: true,
  events: true, files: true, workers: true, coordinatorId: true, startedAt: true, turns: true,
  hints: true, checks: true, usage: true, sampledAt: true, truncated: true,
}

/** Shared admission boundary for persisted snapshots and live responses. */
export function isActivity(value: unknown): value is Activity {
  if (!record(value) || !Object.keys(value).every(key => Object.hasOwn(activityFields, key))) return false
  const { counts, durations, events, workers, files, turns, hints, checks } = value
  return record(counts) && record(durations)
    && Object.keys(counts).length === Object.keys(durations).length
    && Object.keys(counts).every(name => isPhaseName(name) && Object.hasOwn(durations, name)
      && natural(counts[name]) && natural(durations[name]))
    && typeof value.warning === 'boolean' && [value.passed, value.failed, value.pending].every(natural)
    && (value.usage === undefined || (record(value.usage) && natural(value.usage.toolMs) && natural(value.usage.verificationMs)
      && value.usage.verificationMs <= value.usage.toolMs))
    && (value.coordinatorId === undefined || id(value.coordinatorId))
    && (value.startedAt === undefined || natural(value.startedAt)) && (value.sampledAt === undefined || natural(value.sampledAt))
    && (value.truncated === undefined || typeof value.truncated === 'boolean')
    && Array.isArray(events) && events.length <= activityLimits.events
    && events.every(e => validEvent(e) && (e.phase === undefined || Object.hasOwn(counts, e.phase)))
    && Array.isArray(workers) && workers.length <= activityLimits.workers && workers.every(validWorker)
    && Array.isArray(files) && files.length <= activityLimits.files && files.every(validFile)
    && files.reduce((sum, file) => sum + file.path.length, 0) <= activityLimits.pathChars
    && (turns === undefined || (Array.isArray(turns) && turns.length <= activityLimits.events
      && turns.every(row => record(row) && natural(row.turn) && natural(row.startedAt))))
    && (checks === undefined || (Array.isArray(checks) && checks.length <= activityLimits.checks && checks.every(validCheck)))
    && (hints === undefined || (Array.isArray(hints) && hints.length <= 3 && hints.every(validHint)))
}
