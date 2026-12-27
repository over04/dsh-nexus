import { z } from 'zod'
import type { Agent, PresetContext } from './host.ts'
import { isTaskBook, taskStatuses, taskWrites } from './tasks.ts'
import type { TaskBook } from './tasks.ts'

export const taskBookSchema = z.custom<TaskBook>(isTaskBook)
type Execute = (agent: Agent, input: unknown, signal: AbortSignal) => Promise<unknown>
type Tool = Parameters<PresetContext['tools']['register']>[0]

const text = { type: 'string' }
const strings = { type: 'array', items: text }
const integer = { type: 'integer', minimum: 0 }
const properties = {
  // A string lets already-recorded snapshot/diff calls still reach the strict runtime parser.
  action: { ...text, description: `list, history, ${taskWrites.join(', ')}.` },
  id: { ...text, description: 'Target task, retained by merge. Optional list/history filter.' },
  revision: { ...integer, description: 'Current revision for writes; history snapshot at this revision.' },
  version: { ...integer, description: 'Alternative to revision for update/reopen.' },
  kind: { ...text, enum: ['goal', 'task', 'subtask'], description: 'Specify goal explicitly; otherwise inferred from parentId.' },
  parentId: { ...text, description: 'Parent when creating a task.' },
  title: text, note: { ...text, description: 'Record a decision and its rationale.' },
  progress: { ...integer, maximum: 100 },
  phase: { ...text, description: 'Exact catalog phase. Bound workers may send only action: update and phase.' },
  status: { ...text, enum: taskStatuses },
  owners: { ...strings, description: 'Replacement owner names or IDs for create/assign.' },
  dependsOn: { ...strings, description: 'Prerequisite IDs.' },
  parts: { ...strings, description: 'Split: 2–16 child titles.' },
  ids: { ...strings, description: 'Merge: other sibling IDs.' },
  turn: { ...integer, description: 'History snapshot at end of this turn, instead of revision.' },
  from: { ...integer, description: 'History diff from this revision.' },
  to: { ...integer, description: 'History diff end; defaults to latest.' },
  offset: integer, limit: { ...integer, minimum: 1, maximum: 20 },
}

export function taskTool(execute: Execute): Tool {
  return {
    name: 'nexus_tasks', host: 'independent',
    description: 'Track goals and tasks. List before versioned edits; reread on conflict. Coordinators manage goals and owners; workers edit assigned branches.',
    parameters: { type: 'object', properties, required: ['action'], additionalProperties: false },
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
