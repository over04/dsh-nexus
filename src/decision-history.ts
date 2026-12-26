import { createHash } from 'node:crypto'
import { isDecisionSelection } from './decision-types.ts'
import type { DecisionQuestion, DecisionSelection } from './decision-types.ts'
import { controls, record, requiresCheck, requiresNote, validateFields } from './templates.ts'
import type { Template } from './reply.ts'

interface Receipt { key: string; version: string; label: string; selection: DecisionSelection }
export interface QuestionState {
  question: DecisionQuestion
  scope: string | number
  key: string
  version: string
  saved?: DecisionSelection
}

const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const validHash = (value: unknown) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)

function isReceipt(value: unknown): value is Receipt {
  return record(value) && Object.keys(value).length === 4 && validHash(value.key) && validHash(value.version)
    && typeof value.label === 'string' && !!value.label && value.label.length <= 80 && isDecisionSelection(value.selection)
}

export function readHistory(raw: unknown): Receipt[] {
  if (typeof raw !== 'string' || !raw) return []
  try {
    const values: unknown = JSON.parse(raw)
    if (Array.isArray(values) && values.every(isReceipt)
      && new Set(values.map(row => row.key)).size === values.length) return values
  } catch { /* A malformed record cannot supply a user choice. */ }
  return []
}

export function validChoice(template: Template, question: DecisionQuestion, selection: DecisionSelection) {
  const option = question.options[selection.index]
  if (!option || option.excluded || !validateFields(template, selection.fields, question.options)) return false
  if (requiresNote(template) && !selection.note?.trim()) return false
  if (requiresCheck(template) && !selection.checked) return false
  if (selection.checked && !controls(template).some(node => node.bind === 'checked')) return false
  if (selection.note?.trim() && !controls(template).some(node => node.bind === 'note')) return false
  return true
}

// Key the decision to the session and the actual alternatives, not a UI request
// id, progress counter, ordering, recommendation marker or explanatory update.
export function recall(history: Receipt[], sessionId: string, question: DecisionQuestion, scope: string | number,
  template: Template): QuestionState {
  const key = digest([sessionId, question.taskId, question.question])
  const options = question.options.map(o => JSON.stringify([o.label, o.description, [...o.impact].sort(), o.excluded])).sort()
  const form = controls(template).filter(node => node.field || node.bind === 'checked' || node.bind === 'note')
    .map(node => JSON.stringify([node.field, node.bind, node.type, node.title, node.required, node.options])).sort()
  const version = digest([scope, options, form])
  const state: QuestionState = { question, key, version, scope }
  const prior = history.find(item => item.key === key && item.version === version)
  if (prior) {
    // Reordering must not redirect a previous answer to a different label.
    const index = question.options.findIndex(option => option.label === prior.label)
    const saved = { ...prior.selection, index }
    if (validChoice(template, question, saved)) state.saved = saved
  }
  return state
}

// Reassemble the original question order even when only some choices needed
// confirmation. Replace a prior version of the same choice without evicting
// unrelated decisions that the user would otherwise have to repeat.
export function resolved(history: Receipt[], states: QuestionState[], fresh: DecisionSelection[]) {
  let cursor = 0
  const receipts: Receipt[] = []
  const [first, ...related] = states.map(({ question, key, version, saved }) => {
    const selected = saved ?? fresh[cursor++]
    const selection = { ...selected, note: selected.note?.trim() || undefined }
    const label = question.options[selection.index].label
    receipts.push({ key, version, label, selection })
    return { ...selection, label, taskId: question.taskId }
  })
  return {
    result: JSON.stringify({ ...first, ...(related.length ? { related } : {}) }),
    get history() {
      const keys = new Set(receipts.map(row => row.key))
      return JSON.stringify([...receipts, ...history.filter(row => !keys.has(row.key))])
    },
  }
}
