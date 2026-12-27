import type { BoardMessage, BoardSession } from '../dashboard.ts'
import { canReportPhase } from '../phases.ts'
import type { SessionView, TaskRow } from './board-data.ts'
import { findTask } from './board-tree.ts'

export type BoardTarget = { kind: 'task' | 'agent'; id: string }

interface DecisionNote {
  revision: number; at: number; author: string; taskId: string; text: string
}

// Revisions are snapshots. A handoff, phase change or settlement can carry a prior note
// forward; neither that copy nor an automatic worker summary is a new agent decision.
export function decisionNotes(session: BoardSession, target: BoardTarget) {
  const log: DecisionNote[] = []
  const book = session.tasks
  if (!book) return log
  const included = new Set([target.id])
  if (target.kind === 'task') {
    const children = new Map<string, string[]>()
    for (const task of book.tasks) if (task.parentId) {
      const ids = children.get(task.parentId) ?? []
      ids.push(task.id)
      children.set(task.parentId, ids)
    }
    for (const id of included) for (const child of children.get(id) ?? []) included.add(child)
  }
  const previous = new Map<string, string>()
  for (const entry of book.history) for (const task of entry.changes) {
    if (target.kind === 'task' && !included.has(task.id)) continue
    const text = task.note?.trim() ?? ''
    if (previous.get(task.id) === text) continue
    previous.set(task.id, text)
    if (!text || (entry.action !== 'update' && entry.action !== 'reopen') || (target.kind === 'agent' && entry.actorId !== target.id)) continue
    log.push({ revision: entry.revision, at: entry.at, author: entry.actorId, taskId: task.id, text })
  }
  return log.reverse()
}

export function agentMessages(session: BoardSession, id: string) {
  const messages = new Map<string, BoardMessage>()
  for (const message of session.messages ?? []) {
    if (message.from === id || message.to === id) messages.set(message.id, message)
  }
  return [...messages.values()].sort((a, b) => a.at - b.at)
}

// Direct assignments may sit under a goal owned by the coordinator. Only suppress
// a descendant if this agent already has its parent in the same list.
export function assignedTasks(rows: TaskRow[], agentId: string) {
  const result: TaskRow[] = []
  function visit(row: TaskRow) {
    if (row.task.kind !== 'goal' && row.task.owners.includes(agentId)) result.push(row)
    else row.children.forEach(visit)
  }
  rows.forEach(visit)
  return result
}

// A reusable agent can still own many earlier branches. Only a live dispatch can
// identify its current task; a label, ownership or an old phase is not a binding.
export function currentAssignment(view: SessionView, agentId: string) {
  const worker = view.workers.find(w => w.id === agentId)
  if (worker?.status !== 'running') return
  const active = view.runs.get(agentId)?.filter(run => run.status === 'running' && run.startedAt === worker.startedAt)
  if (active?.length !== 1 || !active[0].taskId) return
  const row = findTask(view.rows, active[0].taskId)
  if (!row || row.task.status === 'cancelled' || row.task.status === 'merged' || !row.task.owners.includes(agentId)) return
  const parent = row.task.parentId ? findTask(view.rows, row.task.parentId) : undefined
  const phase = canReportPhase(row.task, agentId, view.session.id)
    ? row.runningPhases.find(event => event.agentId === agentId && event.start >= worker.startedAt)?.phase : undefined
  // A task snapshot may carry a note from a previous run or a different owner.
  const updated = row.rounds.some(round => round.versions.some(v => v.at >= worker.startedAt
    && v.actorId === agentId && v.task.note === row.task.note && v.previous?.note !== v.task.note))
  return { row, parent, phase, note: updated ? row.task.note : undefined }
}

type Draft = { text: string; state?: 'sending' | 'failed' }

// The popover remounts its body while navigating. Keep the in-flight lock and draft
// together in the session, so a second visit cannot resend an unacknowledged prompt.
export function createDrafts() {
  const drafts = new Map<string, Draft>()
  const listeners = new Set<() => void>()
  const empty: Draft = { text: '' }
  function set(id: string, next: Draft) {
    if (next.text) drafts.set(id, next)
    else drafts.delete(id)
    listeners.forEach(fn => fn())
  }
  return {
    read: (id: string) => drafts.get(id) ?? empty,
    subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn) } },
    edit(id: string, text: string) { if (drafts.get(id)?.state !== 'sending') set(id, { text }) },
    async send(id: string, deliver: (id: string, text: string) => Promise<void>) {
      const draft = drafts.get(id)
      if (!draft?.text.trim() || draft.state === 'sending') return
      const pending: Draft = { text: draft.text, state: 'sending' }
      set(id, pending)
      try {
        await deliver(id, draft.text.trim())
        if (drafts.get(id) === pending) set(id, empty)
      } catch {
        if (drafts.get(id) === pending) set(id, { text: draft.text, state: 'failed' })
      }
    },
  }
}
