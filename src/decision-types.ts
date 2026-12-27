import type { Template } from './reply.ts'
import { isTemplate } from './templates.ts'

export interface DecisionOption {
  label: string
  description: string
  impact: string[]
  recommended?: boolean
  excluded?: string
}

export interface DecisionQuestion {
  taskId?: string
  question: string
  context: string
  options: DecisionOption[]
}

export interface DecisionInput extends DecisionQuestion { related?: DecisionQuestion[] }
export interface Decision extends DecisionInput { id: string; template: Template }
export type DecisionFields = Record<string, string | string[] | boolean>
export interface DecisionSelection { index: number; note?: string; checked?: boolean; fields?: DecisionFields }
export interface DecisionAnswer extends DecisionSelection { id: string; related?: DecisionSelection[] }
export const maxDecisionNote = 512
export const maxRelated = 7

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
    && (Object.getPrototypeOf(value) === null || Object.getPrototypeOf(value) === Object.prototype)
}

function fields(value: unknown, keys: string[], name: string) {
  if (!record(value)) throw new Error(`${name} must be an object`)
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) throw new Error(`Unexpected ${name} field: ${key}`)
  }
  return value
}

const lineBreak = /[\u0000-\u001f\u007f\u2028\u2029]/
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

const questionKeys = ['question', 'context', 'options', 'taskId']
function question(input: Record<string, unknown>): DecisionQuestion {
  if (!Array.isArray(input.options) || input.options.length < 2 || input.options.length > 5) {
    throw new Error('Provide 2–5 options')
  }
  const options = Array.from(input.options, option)
  if (new Set(options.map(row => row.label)).size !== options.length) throw new Error('Option labels must be distinct')
  const effects = options.filter(row => !row.excluded).map(row => JSON.stringify([row.description, [...row.impact].sort()]))
  if (new Set(effects).size < 2) throw new Error('Provide at least two selectable options with distinct effects')
  if (options.filter(row => row.recommended).length > 1) throw new Error('Recommend at most one option')
  return { question: line(input.question, 'question', 96), context: line(input.context, 'context', 240), options,
    ...(input.taskId === undefined ? {} : { taskId: line(input.taskId, 'taskId', 2048) }) }
}

// Only the host can supply a request id or form. Related questions cannot nest.
export function decisionInput(value: unknown): DecisionInput {
  if (Array.isArray(value)) {
    if (!value.length || value.length > maxRelated + 1) throw new Error(`Provide 1–${maxRelated + 1} questions`)
    const [first, ...related] = value
    return decisionInput({ ...fields(first, questionKeys, 'question'), ...(related.length ? { related } : {}) })
  }
  const input = fields(value, [...questionKeys, 'related'], 'decision')
  const first = question(input)
  if (input.related === undefined) return first
  if (!Array.isArray(input.related) || !input.related.length || input.related.length > maxRelated) {
    throw new Error(`Provide 1–${maxRelated} related questions`)
  }
  const related = Array.from(input.related, row => question(fields(row, questionKeys, 'related question')))
  const keys = [first, ...related].map(row => JSON.stringify([row.taskId, row.question]))
  if (new Set(keys).size !== keys.length) throw new Error('Merge duplicate questions about the same task')
  return { ...first, related }
}

export function isDecision(value: unknown): value is Decision {
  if (!record(value) || typeof value.id !== 'string' || !value.id.trim()) return false
  const { id, template, ...input } = value
  if (!isTemplate(template) || template.mode !== 'interactive') return false
  try { decisionInput(input); return true } catch { return false }
}

function fieldData(value: unknown): value is DecisionFields {
  if (!record(value) || Object.keys(value).length > 16) return false
  return Object.entries(value).every(([key, item]) => /^[a-z][a-z0-9-]{0,47}$/.test(key)
    && key !== 'constructor' && key !== 'prototype' && (typeof item === 'boolean'
      || (typeof item === 'string' && item.length <= 2048)
      || (Array.isArray(item) && item.length <= 12 && Array.from(item).every(v => typeof v === 'string' && v.length <= 80))))
}

export function isDecisionSelection(value: unknown): value is DecisionSelection {
  return record(value) && Object.keys(value).every(key => ['index', 'note', 'checked', 'fields'].includes(key))
    && typeof value.index === 'number' && Number.isSafeInteger(value.index) && value.index >= 0
    && (value.note === undefined || (typeof value.note === 'string' && value.note.length <= maxDecisionNote && !lineBreak.test(value.note)))
    && (value.checked === undefined || typeof value.checked === 'boolean')
    && (value.fields === undefined || fieldData(value.fields))
}

export function isDecisionAnswer(value: unknown): value is DecisionAnswer {
  if (!record(value) || typeof value.id !== 'string' || !value.id.trim()) return false
  const { id, related, ...answer } = value
  return isDecisionSelection(answer) && (related === undefined || (Array.isArray(related)
    && related.length <= maxRelated && Array.from(related).every(isDecisionSelection)))
}
