import type { TaskNode } from './tasks.ts'

/** A phase is identified by its exact configured name everywhere, including historical reports. */
export interface PhaseDefinition {
  name: string; description: string
}

export const phaseDescriptionLimit = 500
export function phaseColor(name: string): string {
  let hash = 0
  for (const char of name) hash = (hash * 31 + char.codePointAt(0)!) >>> 0
  const colors = ['#9970DB', '#1C9BA9', '#D16498', '#658C36', '#C87046', '#5C63BE', '#2E8A7C', '#BF646D']
  return colors[hash % colors.length]
}

export interface BoardConfig {
  phases: PhaseDefinition[]
}

export const defaultBoard: BoardConfig = { phases: [] }

// A team can be blocked while one of its other owners is still working.
export function canReportPhase(task: TaskNode, agentId: string, rootId: string) {
  if (task.doneBy?.includes(agentId)) return false
  if (task.status === 'running') return true
  return task.status === 'blocked' && !!task.blockedBy?.length
    && !task.blockedBy.includes(agentId) && !task.blockedBy.includes(rootId)
}

// Phase names are also the keys of the public counts and durations records.
export function isPhaseName(name: unknown): name is string {
  return typeof name === 'string' && text(name, 32) && name === name.trim() && !(name in Object.prototype)
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function text(value: unknown, max: number): boolean {
  return typeof value === 'string' && !!value.trim() && value.length <= max && !/[\x00-\x1f\x7f]/.test(value)
}

function validPhase(value: unknown): value is PhaseDefinition {
  return record(value) && isPhaseName(value.name)
    && Object.keys(value).every(key => key === 'name' || key === 'description')
    && typeof value.description === 'string' && !!value.description.trim() && value.description.length <= phaseDescriptionLimit
    && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value.description)
}

export function isBoardConfig(value: unknown): value is BoardConfig {
  if (!record(value) || !Object.keys(value).every(key => key === 'phases')) return false
  const { phases } = value
  return Array.isArray(phases) && phases.length <= 16 && Array.from(phases).every(validPhase)
    && new Set(phases.map(phase => phase.name)).size === phases.length
}

// Only the storage read path accepts retired fields. An unrelated unknown key still fails validation.
const retiredBoardKeys = new Set([
  'repeatEnabled', 'repeatLimit', 'streakEnabled', 'streakLimit', 'testShareEnabled', 'testShareLimit', 'idleGapMs', 'stabilityPatterns',
])
export function stripRetiredBoardSettings(value: unknown): unknown {
  return record(value) && Object.keys(value).some(key => retiredBoardKeys.has(key))
    ? Object.fromEntries(Object.entries(value).filter(([key]) => !retiredBoardKeys.has(key))) : value
}
