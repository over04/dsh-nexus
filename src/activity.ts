import type { WorkerStatus } from './shared.ts'

export const phases = ['research', 'execute', 'test'] as const
export const testStreakLimit = 3
export const testShareLimit = 0.4
export type Phase = typeof phases[number]
export interface ActivityEvent {
  agentId: string
  phase: Phase
  tool: string
  label: string
  start: number
  end?: number
  outcome?: 'passed' | 'failed' | 'unknown'
  verification?: boolean
}
export interface ActivityFile {
  path: string; kind: 'source' | 'test' | 'other'; created: boolean; agentId: string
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
  /** Unix milliseconds through which durations include active calls. */
  sampledAt?: number
  truncated?: boolean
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
