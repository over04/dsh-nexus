export interface DecisionOption {
  label: string
  description: string
  impact: string[]
  recommended?: boolean
  excluded?: string
}

export interface Decision {
  id: string
  question: string
  context: string
  options: DecisionOption[]
}

export interface DecisionAnswer { id: string; index: number; note?: string }
export const maxDecisionNote = 512

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function fields(value: unknown, keys: string[], name: string) {
  if (!record(value)) throw new Error(`${name} must be an object`)
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) throw new Error(`Unexpected ${name} field: ${key}`)
  }
  return value
}

const lineBreak = /[\r\n\u2028\u2029]/
function line(value: unknown, name: string, limit: number) {
  if (typeof value !== 'string' || !value.trim() || value.length > limit || lineBreak.test(value)) {
    throw new Error(`${name} must be a single non-empty line of at most ${limit} characters`)
  }
  return value.trim()
}

function option(value: unknown, index: number): DecisionOption {
  const name = `options[${index}]`
  const row = fields(value, ['label', 'description', 'impact', 'recommended', 'excluded'], name)
  if (!Array.isArray(row.impact) || row.impact.length < 1 || row.impact.length > 4) {
    throw new Error(`${name}.impact must list 1–4 short impact labels`)
  }
  if (row.recommended !== undefined && typeof row.recommended !== 'boolean') {
    throw new Error(`${name}.recommended must be a boolean`)
  }
  if (row.recommended && row.excluded !== undefined) throw new Error('An excluded option cannot be recommended')
  return {
    label: line(row.label, `${name}.label`, 80),
    description: line(row.description, `${name}.description`, 240),
    impact: Array.from(row.impact, item => line(item, `${name}.impact`, 48)),
    ...(row.recommended ? { recommended: true } : {}),
    ...(row.excluded !== undefined ? { excluded: line(row.excluded, `${name}.excluded`, 180) } : {}),
  }
}

// The ID is issued only by the host. The tool may describe a choice but never pre-fill an answer.
export function decisionInput(value: unknown): Omit<Decision, 'id'> {
  const input = fields(value, ['question', 'context', 'options'], 'decision')
  if (!Array.isArray(input.options) || input.options.length < 2 || input.options.length > 5) {
    throw new Error('Provide 2–5 options')
  }
  const options = Array.from(input.options, option)
  if (new Set(options.map(row => row.label)).size !== options.length) throw new Error('Option labels must be distinct')
  if (options.every(row => row.excluded)) throw new Error('At least one option must be selectable')
  if (options.filter(row => row.recommended).length > 1) throw new Error('Recommend at most one option')
  return { question: line(input.question, 'question', 96), context: line(input.context, 'context', 240), options }
}

export function isDecision(value: unknown): value is Decision {
  if (!record(value) || typeof value.id !== 'string' || !value.id.trim()) return false
  const { id, ...input } = value
  try { decisionInput(input); return true } catch { return false }
}

export function isDecisionAnswer(value: unknown): value is DecisionAnswer {
  return record(value) && Object.keys(value).every(key => key === 'id' || key === 'index' || key === 'note')
    && typeof value.id === 'string' && !!value.id
    && typeof value.index === 'number' && Number.isSafeInteger(value.index) && value.index >= 0
    && (value.note === undefined || (typeof value.note === 'string' && value.note.length <= maxDecisionNote && !lineBreak.test(value.note)))
}
