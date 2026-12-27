import { z } from 'zod'
import type { Agent, PresetContext } from './host.ts'
import { isTaskBook, taskActions, taskStatuses } from './tasks.ts'
import type { TaskBook } from './tasks.ts'

export const taskBookSchema = z.custom<TaskBook>(isTaskBook)
type Execute = (agent: Agent, input: unknown, signal: AbortSignal) => Promise<unknown>
type Tool = Parameters<PresetContext['tools']['register']>[0]

const text = { type: 'string' }
const strings = { type: 'array', items: text }
const integer = { type: 'integer', minimum: 0 }
const properties = {
  action: { type: 'string', enum: taskActions },
  id: { ...text, description: 'Target task. Optional filter for list/history. Merge keeps this ID.' },
  revision: { ...integer, description: 'Current book revision for writes; historical revision for snapshot.' },
  version: { ...integer, description: 'Task version instead of revision for update/reopen.' },
  kind: { ...text, enum: ['goal', 'task', 'subtask'], description: 'Create a goal explicitly. Otherwise inferred from parentId.' },
  parentId: { ...text, description: 'Create under this goal or task.' },
  title: text, note: { ...text, description: 'Update: record a decision and why it was made on the relevant goal or task. Each changed note is retained with its author and time.' },
  progress: { ...integer, maximum: 100 },
  phase: { ...text, description: 'Update: exact phase name from the catalog. A dispatched worker can send just action and phase for its bound task.' },
  status: { ...text, enum: taskStatuses },
  owners: { ...strings, description: 'Create/assign: worker names or IDs. Replace the list to transfer or share.' },
  dependsOn: { ...strings, description: 'Create/update: prerequisite IDs.' },
  parts: { ...strings, description: 'Split: 2–16 child titles.' },
  ids: { ...strings, description: 'Merge: other sibling IDs.' },
  turn: { ...integer, description: 'Snapshot at end of this root turn, instead of revision.' },
  from: { ...integer, description: 'Diff: starting revision.' },
  to: { ...integer, description: 'Diff: ending revision, default latest.' },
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
      return JSON.stringify(await execute(run.agent, input, run.signal))
    },
  }
}
