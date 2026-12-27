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
  repeatEnabled: boolean; repeatLimit: number
  streakEnabled: boolean; streakLimit: number
  testShareEnabled: boolean; testShareLimit: number
  /** Zero leaves gaps at their actual length. */
  idleGapMs: number
  stabilityPatterns: string[]
}

export const defaultBoard: BoardConfig = {
  phases: [],
  repeatEnabled: true, repeatLimit: 2,
  streakEnabled: false, streakLimit: 3,
  testShareEnabled: false, testShareLimit: 0.4,
  idleGapMs: 60_000, stabilityPatterns: [],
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

function patterns(value: unknown): boolean {
  return Array.isArray(value) && value.length <= 32 && value.every(item => text(item, 120))
}

function validPhase(value: unknown): value is PhaseDefinition {
  return record(value) && isPhaseName(value.name)
    && Object.keys(value).every(key => key === 'name' || key === 'description')
    && typeof value.description === 'string' && !!value.description.trim() && value.description.length <= phaseDescriptionLimit
    && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value.description)
}

export function isBoardConfig(value: unknown): value is BoardConfig {
  if (!record(value) || !Object.keys(value).every(key => Object.hasOwn(defaultBoard, key))) return false
  const { phases, repeatLimit, streakLimit, testShareLimit, idleGapMs } = value
  const limit = (n: unknown) => typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 100
  return Array.isArray(phases) && phases.length <= 16 && phases.every(validPhase)
    && new Set(phases.map(phase => phase.name)).size === phases.length
    && typeof value.repeatEnabled === 'boolean' && limit(repeatLimit)
    && typeof value.streakEnabled === 'boolean' && limit(streakLimit)
    && typeof value.testShareEnabled === 'boolean' && typeof testShareLimit === 'number' && testShareLimit > 0 && testShareLimit <= 1
    && typeof idleGapMs === 'number' && Number.isInteger(idleGapMs) && idleGapMs >= 0 && idleGapMs <= 86_400_000
    && patterns(value.stabilityPatterns)
}
