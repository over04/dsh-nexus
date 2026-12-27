import type { ActivityEvent } from '../activity.ts'
import type { TaskNode, TaskStatus } from '../tasks.ts'
import type { TaskVersion } from './board-data.ts'

export type TaskChange =
  | { kind: 'created' | 'recorded' | 'reopened' | 'resumed' | 'note' | 'dependencies' | 'parent' | 'scope' | 'blockers' }
  | { kind: 'dispatch' | 'startedRun' | 'completedBy' | 'settled'; ids: string[] }
  | { kind: 'owners'; added: string[]; removed: string[] }
  | { kind: 'phase'; from?: string; to: string }
  | { kind: 'phaseRecorded'; to: string }
  | { kind: 'status'; status: TaskStatus }
  | { kind: 'title'; title: string }
  | { kind: 'progress'; progress?: number }
  | { kind: 'split' | 'child' | 'merge'; count: number }

export interface TaskActivityRow {
  version: TaskVersion; changes: TaskChange[]; revisions: TaskVersion[]
}

const setDiff = (left: readonly string[] = [], right: readonly string[] = []) => left.filter(id => !right.includes(id))
const setChanged = (a: readonly string[] = [], b: readonly string[] = []) =>
  a.length !== b.length || setDiff(a, b).length > 0
const finished = (status: TaskStatus) => status === 'completed' || status === 'cancelled' || status === 'merged'

function eventKey(actorId: string | undefined, taskId: string, at: number, phase: string) {
  return JSON.stringify([actorId, taskId, at, phase])
}

// Reports belong to their actor. The task snapshot remembers only the latest reporter,
// so comparing task.phase alone would mistake another owner’s report for a switch.
export function taskActivity(versions: readonly TaskVersion[], events: readonly ActivityEvent[] = []): TaskActivityRow[] {
  const starts = new Set(events.flatMap(event => event.phase && event.taskId
    ? [eventKey(event.agentId, event.taskId, event.start, event.phase)] : []))
  const phases = new Map<string, string>()
  const rows: TaskActivityRow[] = []
  for (const version of [...versions].sort((a, b) => a.revision - b.revision)) {
    const { task, previous, actorId, action, reportedPhase, related = [] } = version
    const changes: TaskChange[] = []
    const record = (change: TaskChange) => changes.push(change)
    const added = setDiff(task.owners, previous?.owners)
    const removed = setDiff(previous?.owners, task.owners)
    const beforeRuns = new Map(previous?.runs?.map(run => [run.agentId, run]))
    const started = (task.runs ?? []).filter(run => {
      const prior = beforeRuns.get(run.agentId)
      return run.status === 'running' && (!prior || run.status !== prior.status || run.runId !== prior.runId || run.startedAt !== prior.startedAt)
    }).map(run => run.agentId)
    for (const agent of started) phases.delete(agent)

    const observedReport = (!action || action === 'update') && !!task.phase && !!actorId
      && starts.delete(eventKey(actorId, task.id, version.at, task.phase))
    const legacyReport = (!action || action === 'update') && !!actorId && task.phaseBy === actorId
      && (task.phase !== previous?.phase || task.phaseBy !== previous?.phaseBy)
    const phase = reportedPhase ?? ((observedReport || legacyReport) ? task.phase : undefined)
    if (phase && actorId) {
      if (phase !== task.phase) starts.delete(eventKey(actorId, task.id, version.at, phase))
      const from = phases.get(actorId)
      if (phase !== from || observedReport) record({ kind: 'phase', from: phase !== from ? from : undefined, to: phase })
      phases.set(actorId, phase)
    } else if ((phase || task.phase) && (task.phase !== previous?.phase || phase !== undefined)) {
      const nextPhase = phase ?? task.phase
      if (nextPhase) record({ kind: 'phaseRecorded', to: nextPhase })
    }

    if (!previous && task.version === 1) changes.unshift({ kind: 'created' })
    if (started.length) {
      const assigned = started.filter(id => added.includes(id))
      const resumed = started.filter(id => !added.includes(id))
      if (assigned.length) record({ kind: 'dispatch', ids: assigned })
      if (resumed.length) record({ kind: 'startedRun', ids: resumed })
      const otherAdditions = added.filter(id => !started.includes(id))
      const otherRemovals = removed.filter(id => id !== actorId)
      if (previous && (otherAdditions.length || otherRemovals.length)) record({ kind: 'owners', added: otherAdditions, removed: otherRemovals })
    } else if (previous && (added.length || removed.length)) {
      record({ kind: 'owners', added, removed })
    }
    if (previous && task.status !== previous.status) {
      if ((action === 'reopen' || finished(previous.status)) && !finished(task.status) && task.status !== 'blocked') record({ kind: 'reopened' })
      else if (task.status === 'running' && previous.status === 'blocked' && !started.length) record({ kind: 'resumed' })
      else if (task.status !== 'running' || (!started.length && !phase)) record({ kind: 'status', status: task.status })
    }

    const addedChildren = related.filter(node => node.parentId === task.id && node.version === 1).length
    if (addedChildren && (action === 'create' || action === 'split')) record({ kind: action === 'split' ? 'split' : 'child', count: addedChildren })
    const merged = related.filter(node => node.mergedInto === task.id && node.status === 'merged').length
    if (action === 'merge' && merged) record({ kind: 'merge', count: merged })
    if (previous) {
      if (task.title !== previous.title) record({ kind: 'title', title: task.title })
      if ((task.note ?? '') !== (previous.note ?? '')) record({ kind: 'note' })
      if (task.progress !== previous.progress && !(task.status === 'completed' && task.progress === 100 && task.status !== previous.status)) {
        record({ kind: 'progress', progress: task.progress })
      }
      if (setChanged(task.dependsOn, previous.dependsOn)) record({ kind: 'dependencies' })
      if (task.parentId !== previous.parentId) record({ kind: 'parent' })
      if (task.scopeVersion !== previous.scopeVersion && !changes.some(change => ['title', 'dependencies', 'parent', 'split', 'child', 'merge', 'status'].includes(change.kind))) {
        record({ kind: 'scope' })
      }
      const completed = setDiff(task.doneBy, previous.doneBy)
      if (completed.length && task.status !== 'completed') record({ kind: 'completedBy', ids: completed })
      if (task.status === previous.status && setChanged(task.blockedBy, previous.blockedBy)) record({ kind: 'blockers' })
      const settled = (task.runs ?? []).filter(run => {
        return run.status !== 'running' && beforeRuns.get(run.agentId)?.status === 'running'
      }).map(run => run.agentId)
      if (!changes.length && settled.length && !finished(previous.status)) record({ kind: 'settled', ids: settled })
    }

    const coordinator = task.id.slice(0, task.id.lastIndexOf(':'))
    for (const agent of phases.keys()) {
      if (!task.owners.includes(agent) || task.doneBy?.includes(agent) || task.status === 'pending' || finished(task.status)
        || action === 'reopen' || (action === 'settle' && agent === actorId)
        || (task.status === 'blocked' && (!task.blockedBy || task.blockedBy.includes(agent) || task.blockedBy.includes(coordinator)))) phases.delete(agent)
    }

    const last = rows.at(-1)
    if (!changes.length && last) last.revisions.push(version)
    else rows.push({ version, changes: changes.length ? changes : [{ kind: 'recorded' }], revisions: [version] })
  }
  return rows.reverse()
}
