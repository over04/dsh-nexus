/** Browser-safe matching and validation shared by settings and the Host. */
export interface PhaseRule {
  id: string; name: string; color: string
  tools: string[]; commands: string[]; paths: string[]
}

export interface BoardConfig {
  phases: PhaseRule[]
  repeatEnabled: boolean; repeatLimit: number
  streakEnabled: boolean; streakLimit: number
  testShareEnabled: boolean; testShareLimit: number
  /** Zero leaves gaps at their actual length. */
  idleGapMs: number
  stabilityPatterns: string[]
}

export const defaultBoard: BoardConfig = {
  phases: [
    { id: 'research', name: '探索', color: '#5180E8', tools: [], commands: [], paths: [] },
    { id: 'execute', name: '执行', color: '#38AC7C', tools: [], commands: [], paths: [] },
    { id: 'test', name: '测试', color: '#EEA23D', tools: [], commands: [], paths: [] },
  ],
  repeatEnabled: true, repeatLimit: 2,
  streakEnabled: false, streakLimit: 3,
  testShareEnabled: false, testShareLimit: 0.4,
  idleGapMs: 60_000, stabilityPatterns: [],
}

export function isPhaseId(id: unknown): id is string {
  return typeof id === 'string' && /^[a-zA-Z][a-zA-Z0-9_-]{0,47}$/.test(id) && !(id in Object.prototype)
}

export function isPhaseColor(color: unknown): color is string {
  return typeof color === 'string' && /^#[a-f\d]{6}$/i.test(color)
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

function validRule(value: unknown): value is PhaseRule {
  return record(value) && isPhaseId(value.id) && text(value.name, 32) && isPhaseColor(value.color)
    && Object.keys(value).every(key => Object.hasOwn(defaultBoard.phases[0], key))
    && patterns(value.tools) && patterns(value.commands) && patterns(value.paths)
}

export function isBoardConfig(value: unknown): value is BoardConfig {
  if (!record(value) || !Object.keys(value).every(key => Object.hasOwn(defaultBoard, key))) return false
  const { phases, repeatLimit, streakLimit, testShareLimit, idleGapMs } = value
  const limit = (n: unknown) => typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 100
  return Array.isArray(phases) && phases.length > 0 && phases.length <= 16 && phases.every(validRule)
    && new Set(phases.map(rule => rule.id)).size === phases.length
    && typeof value.repeatEnabled === 'boolean' && limit(repeatLimit)
    && typeof value.streakEnabled === 'boolean' && limit(streakLimit)
    && typeof value.testShareEnabled === 'boolean' && typeof testShareLimit === 'number' && testShareLimit > 0 && testShareLimit <= 1
    && typeof idleGapMs === 'number' && Number.isInteger(idleGapMs) && idleGapMs >= 0 && idleGapMs <= 86_400_000
    && patterns(value.stabilityPatterns)
}

// The only wildcard is '*'. Never evaluate user patterns as regular expressions.
function matches(value: string, pattern: string): boolean {
  const parts = pattern.split('*')
  if (parts.length === 1) return value === pattern
  const last = parts[parts.length - 1]
  if (!value.startsWith(parts[0]) || !value.endsWith(last)) return false
  let offset = parts[0].length
  for (let index = 1; index < parts.length - 1; index++) {
    const found = value.indexOf(parts[index], offset)
    if (found < 0) return false
    offset = found + parts[index].length
  }
  return offset <= value.length - last.length
}

export function commandMatches(value: string, pattern: string): boolean {
  const prefix = pattern.trim()
  return matches(value, prefix) || matches(value, prefix + ' *')
}

/** Explicit rules override inferred tool semantics in the configured order. */
export function matchPhase(board: BoardConfig, tool: string, command: string | undefined, paths: string[], inferred?: string) {
  for (const phase of board.phases) {
    if (phase.tools.some(pattern => matches(tool, pattern.trim()))
      || (command && phase.commands.some(pattern => commandMatches(command, pattern)))
      || phase.paths.some(pattern => paths.some(path => matches(path.replaceAll('\\', '/'), pattern.trim().replaceAll('\\', '/'))))) return phase.id
  }
  if (!inferred) return
  if (board.phases.some(phase => phase.id === inferred)) return inferred
  return board.phases.find(phase => phase.id === 'execute')?.id ?? board.phases[0].id
}
