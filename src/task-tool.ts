import { z } from 'zod'
import type { Agent, PresetContext } from './host.ts'
import { isTaskBook, taskStatuses, taskWrites } from './tasks.ts'
import type { TaskBook } from './tasks.ts'

export const taskBookSchema = z.custom<TaskBook>(isTaskBook)
type Execute = (agent: Agent, input: unknown, signal: AbortSignal) => Promise<unknown>
type Tool = Parameters<PresetContext['tools']['register']>[0]

const text = { type: 'string' }
const strings = { type: 'array', items: text }
const integer = { type: 'integer' }
const page = { offset: integer, limit: { ...integer, description: '1–20' } }
const owners = { ...strings, description: 'Owner names or IDs.' }
const progress = { ...integer, description: '0–99; completion sets 100.' }
const phase = { ...text, description: 'Exact phase name from the catalog.' }
const note = { ...text, description: 'Progress, decision, blocker or result.' }
type Action = 'list' | 'history' | typeof taskWrites[number]

// DSH's SDK accepts oneOf and const but rejects numerical bounds. Validate ranges in the command parser.
function command(action: Action, fields: Record<string, unknown>, ...required: string[]) {
  return { type: 'object', additionalProperties: false, required: ['action', ...required],
    properties: { action: { ...text, const: action }, ...fields } }
}

function updates(bound: boolean) {
  const target = bound ? {} : { id: text, version: integer, title: text, dependsOn: strings }
  const required = bound ? [] : ['id', 'version']
  const fields = { ...target, progress, note }
  return [
    command('update', { ...fields, status: { ...text, enum: bound ? ['running', 'blocked', 'completed'] : taskStatuses } }, ...required),
    command('update', { ...fields, phase, status: { ...text, const: 'running' } }, ...required, 'phase'),
  ]
}

function taskParameters(worker: boolean) {
  const structure = { id: text, revision: integer }
  const create = { revision: integer, title: text, parentId: text, dependsOn: strings }
  return { oneOf: [
    ...(worker ? updates(true) : []),
    command('list', { id: text, ...page }),
    command('history', { id: text, ...page }),
    command('history', { revision: integer, ...page }, 'revision'),
    command('history', { turn: integer, ...page }, 'turn'),
    command('history', { from: integer, to: integer, ...page }, 'from'),
    ...(worker ? [command('create', create, 'parentId', 'revision', 'title')] : [
      command('create', { ...create, kind: { ...text, enum: ['task', 'subtask'] }, owners }, 'revision', 'title'),
      command('create', { kind: { ...text, const: 'goal' }, revision: integer, title: text, dependsOn: strings }, 'kind', 'revision', 'title'),
      command('assign', { ...structure, owners }, 'id', 'revision', 'owners'),
    ]),
    ...updates(false),
    command('reopen', { id: text, version: integer, note: text }, 'id', 'version'),
    command('split', { ...structure, parts: { ...strings, description: '2–16 child titles.' } }, 'id', 'revision', 'parts'),
    command('merge', { ...structure, ids: { ...strings, description: 'Siblings to merge into id.' } }, 'id', 'revision', 'ids'),
  ] }
}

export function taskTool(execute: Execute, worker = false): Tool {
  return {
    name: 'nexus_tasks', host: 'independent',
    description: (worker
      ? 'Update the current assignment without id or version. Manage subtasks in your branch.'
      : 'Manage goals, assignments and dependencies. Report phases only on your own tasks.') +
      ' List for task versions and board revision. Omit phase on completion or blocking.',
    parameters: taskParameters(worker),
    isConcurrencySafe: () => false,
    output: { schema: { type: 'string' }, render: (_, value) => [{ type: 'text', text: String(value) }] },
    async execute(input, run) {
      run.signal.throwIfAborted()
      if (!run.agent) throw new Error('A live Nexus agent is required')
      const result = await execute(run.agent, input, run.signal)
      const action = (input as { action?: unknown } | null)?.action
      if (!taskWrites.some(write => write === action)) return JSON.stringify(result)
      const { revision, changes } = result as { revision: number; changes: { id: string; version: number }[] }
      return JSON.stringify({ revision, changes: changes.map(({ id, version }) => ({ id, version })) })
    },
  }
}
