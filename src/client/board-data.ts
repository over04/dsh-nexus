import type { Activity, ActivityEvent, ActivityFile, ActivityFileChange, Telemetry } from '../activity.ts'
import type { BoardSession } from '../dashboard.ts'
import type { TaskNode, TaskRun } from '../tasks.ts'

export function duration(value: number) {
  const ms = Math.max(0, Math.floor(value))
  if (!ms) return '0s'
  if (ms < 1000) return ms + 'ms'
  if (ms < 60000) return Math.floor(ms / 100) / 10 + 's'
  const minutes = Math.floor(ms / 60000)
  if (minutes < 60) return `${minutes}m ${Math.floor(ms / 1000) % 60}s`
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`
}

export function elapsed(value: number) {
  const seconds = Math.floor(Math.max(0, value) / 1000)
  if (!seconds && value > 0) return duration(value)
  const parts = [Math.floor(seconds / 60) % 60, seconds % 60]
  if (seconds >= 3600) parts.unshift(Math.floor(seconds / 3600))
  return parts.map(n => String(n).padStart(2, '0')).join(':')
}

export function share(count: number, total: number) {
  if (!total) return '—'
  const percent = Math.round(1000 * count / total) / 10
  if (count && !percent) return '<0.1%'
  if (count < total && percent === 100) return '>99.9%'
  return percent + '%'
}

export function eventCount({ counts }: Telemetry) {
  return Object.values(counts).reduce((total, count) => total + count, 0)
}

export { telemetryAt } from '../activity.ts'

export function activePhases(events: ActivityEvent[]) {
  return events.filter((event): event is ActivityEvent & { phase: string } => event.end === undefined && !!event.phase)
}

export interface TaskVersion {
  task: TaskNode; previous?: TaskNode; revision: number; at: number; actorId?: string
  action?: string; reportedPhase?: string; related?: readonly TaskNode[]
}
export interface TaskRound {
  turn: number; versions: TaskVersion[]; events: ActivityEvent[]; runs: TaskRun[]
  outsideRuns: ActivityEvent[]
}
export interface TaskRow {
  task: TaskNode; owners: string[]; children: TaskRow[]; rounds: TaskRound[]
  events: ActivityEvent[]; runningPhases: ReturnType<typeof activePhases>; files: ActivityFile[]; done: number; total: number; progress: number
}
export interface BoardFilter {
  query: string; phase: string; status: string; agent?: string
  labels?: { worker: string; direct: string }
}

export function workerLabel(template: string, ordinal: number) {
  return template.replace('{n}', String(ordinal).padStart(2, '0'))
}

export function finalTask(task: TaskNode) {
  return task.status === 'completed' || task.status === 'merged' || task.status === 'cancelled'
}

export function reopened({ task, previous }: TaskVersion) {
  return previous !== undefined && (finalTask(previous) || previous.status === 'blocked') && !finalTask(task) && task.status !== 'blocked'
}

function versionsByTask({ tasks: book }: BoardSession) {
  const index = new Map<string, TaskVersion[]>()
  for (const task of book?.tasks ?? []) index.set(task.id, [])
  for (const entry of book?.history ?? []) {
    for (const task of entry.changes) {
      const versions = index.get(task.id)
      versions?.push({ task, previous: versions.at(-1)?.task, at: entry.at, actorId: entry.actorId, revision: entry.revision,
        action: entry.action, related: entry.changes, reportedPhase: entry.changes[0] === task ? entry.reportedPhase : undefined })
    }
  }
  return index
}

function taskAt(versions: TaskVersion[], time: number) {
  for (let i = versions.length - 1; i >= 0; i--) if (versions[i].at <= time) return versions[i].task
}

// Shared owners can be active on several tasks. Only a unique assignment at the time of the event
// is attributable without a host-supplied task id. Ambiguous work stays at session level.
function eventTask(event: ActivityEvent, index: Map<string, TaskVersion[]>) {
  if (event.taskId) return event.taskId
  let match: string | undefined
  for (const [id, versions] of index) {
    const task = taskAt(versions, event.start)
    if (!task) continue
    const assigned = task.runs?.some(run => run.agentId === event.agentId && run.startedAt <= event.start
      && (run.endedAt === undefined || run.endedAt > event.start))
    if (!assigned && !(task.status === 'running' && task.owners.includes(event.agentId))) continue
    if (match) return
    match = id
  }
  return match
}

function groupRounds(versions: TaskVersion[], events: ActivityEvent[], owners: Set<string>, phase: string) {
  const rounds = new Map<number, TaskRound>()
  function get(turn: number) {
    const round: TaskRound = rounds.get(turn) ?? { turn, versions: [], events: [], runs: [], outsideRuns: [] }
    rounds.set(turn, round)
    return round
  }
  // A later revision can settle an earlier run. Attribute it once, to its original turn.
  const runs = new Map<string, TaskRun>()
  for (const version of versions) {
    const round = get(version.task.turn)
    round.versions.push(version)
    for (const run of version.task.runs ?? []) {
      if (phase || !owners.has(run.agentId)) continue
      const key = `${run.agentId}:${run.runId ?? ''}:${run.startedAt}`
      const known = runs.get(key)
      if (known) Object.assign(known, run)
      else {
        const copy = { ...run }
        runs.set(key, copy)
        round.runs.push(copy)
      }
    }
  }
  const windows = [...runs.values()]
  for (const event of events) {
    const round = get(event.turn ?? taskAt(versions, event.start)?.turn ?? versions[0].task.turn)
    round.events.push(event)
    // A coordinator wakeup can advance the event turn before a running worker settles.
    if (!windows.some(run => run.agentId === event.agentId && run.startedAt <= event.start
      && (run.endedAt === undefined || event.start <= run.endedAt))) round.outsideRuns.push(event)
  }
  return [...rounds.values()].sort((a, b) => a.turn - b.turn)
}

export function roundTime(round: TaskRound, now: number) {
  const time = round.runs.reduce((sum, run) => sum + Math.max(0, (run.endedAt ?? now) - run.startedAt), 0)
  // A reported interval may include many observed tool calls. Count each agent’s time only once.
  const until = new Map<string, number>()
  return [...round.outsideRuns].sort((a, b) => a.start - b.start).reduce((sum, event) => {
    const from = Math.max(event.start, until.get(event.agentId) ?? 0)
    const to = Math.max(from, event.end ?? now)
    until.set(event.agentId, to)
    return sum + to - from
  }, time)
}

export function taskTime(row: TaskRow, now: number): number {
  const own = row.rounds.reduce((sum, round) => sum + roundTime(round, now), 0)
  return row.children.reduce((sum, child) => sum + taskTime(child, now), own)
}

function totals(rows: TaskRow[]) {
  const done = rows.reduce((sum, row) => sum + row.done, 0)
  const total = rows.reduce((sum, row) => sum + row.total, 0)
  const progress = total ? Math.round(rows.reduce((sum, row) => sum + row.progress * row.total, 0) / total) : 0
  return { done, total, progress }
}

export function selectFiles(files: ActivityFile[], include: (file: Pick<ActivityFileChange, 'agentId' | 'taskId'>) => boolean) {
  return files.flatMap(file => {
    if (!file.changes) return include(file) ? [file] : []
    const changes = file.changes.filter(include)
    if (changes.length === file.changes.length) return [file]
    const latest = changes.at(-1)
    if (!latest) return []
    return [{ ...file, changes, agentId: latest.agentId, taskId: latest.taskId,
      created: changes.some(change => change.status === 'A') }]
  })
}

export function projectSession(session: BoardSession, filter: BoardFilter, coordinator: string) {
  const { activity, tasks: book } = session
  const nodes = book?.tasks ?? []
  const versionMap = versionsByTask(session)
  const names = new Map(Object.entries(book?.agentNames ?? {}))
  for (const worker of activity.workers) names.set(worker.id, worker.name)
  names.set(activity.coordinatorId ?? session.id, coordinator)
  const name = (id: string) => names.get(id) ?? id
  const normalize = (text: string) => text.toLowerCase().replace(/\s+/g, '')
  const query = normalize(filter.query)
  const bySession = normalize(session.title).includes(query)
  const found = new Set<string>()
  if (query) {
    for (const [id, label] of names) if (normalize(label).includes(query)) found.add(id)
    activity.workers.forEach((worker, i) => {
      if (normalize(worker.label).includes(query) || (filter.labels && normalize(workerLabel(filter.labels.worker, i + 1)).includes(query))) found.add(worker.id)
    })
  }
  const byAgent = (id: string) => !query || found.has(id) || (!names.has(id) && normalize(id).includes(query))
  const { phase, status, agent } = filter
  const filtered = Boolean(query || phase || status || agent)
  const byPhase = (e: ActivityEvent) => (!phase || e.phase === phase) && (!agent || e.agentId === agent)
  const linked = new Map<string, ActivityEvent[]>()
  const unassigned: ActivityEvent[] = []
  for (const event of activity.events) {
    if (!byPhase(event)) continue
    const id = eventTask(event, versionMap)
    if (id && versionMap.has(id)) {
      const events = linked.get(id) ?? []
      events.push(event)
      linked.set(id, events)
    } else if (!status && (bySession || byAgent(event.agentId))) unassigned.push(event)
  }
  const branches = new Map<string | undefined, TaskNode[]>()
  for (const task of nodes) {
    const children = branches.get(task.parentId) ?? []
    children.push(task)
    branches.set(task.parentId, children)
  }
  const visible = new Set<string>()
  const members = new Set<string>(unassigned.map(e => e.agentId))
  const matches = new Set<ActivityEvent>(unassigned)
  function visit(task: TaskNode, parentMatch: boolean): TaskRow[] {
    const versions = versionMap.get(task.id)!
    const events = linked.get(task.id) ?? []
    const ids = new Set(versions.flatMap(v => [...v.task.owners, ...(v.task.runs ?? []).map(r => r.agentId)]))
    for (const event of events) ids.add(event.agentId)
    const direct = task.kind !== 'goal' && !branches.has(task.id) && task.owners.length === 1
      && (task.owners[0] === session.id || task.owners[0] === activity.coordinatorId)
    const titleMatch = parentMatch || [task.title, task.note, direct && filter.labels?.direct].some(text => text && normalize(text).includes(query))
    const children = (branches.get(task.id) ?? []).flatMap(child => visit(child, titleMatch))
    const stateMatch = !status || (status === 'unfinished' ? !finalTask(task) : task.status === status)
    const ownMatch = stateMatch && (!phase || events.length > 0)
      && (!agent || ids.has(agent)) && (titleMatch || [...ids].some(byAgent))
    if (!children.length && !ownMatch) return []
    const ownEvents = ownMatch ? events.filter(e => titleMatch || byAgent(e.agentId)) : []
    if (ownMatch) visible.add(task.id)
    for (const event of ownEvents) matches.add(event)
    const owners = new Set(ownMatch ? [...ids].filter(id => (!agent || id === agent) && (titleMatch || byAgent(id))
      && (!phase || ownEvents.some(event => event.agentId === id))) : [])
    for (const id of owners) members.add(id)
    for (const child of children) for (const id of child.owners) owners.add(id)
    const done = Number(task.status === 'completed')
    const total = Number(task.status !== 'cancelled' && task.status !== 'merged' && !branches.has(task.id))
    const stats = children.length ? totals(children) : { done: done * total, total, progress: done ? 100 : task.progress ?? 0 }
    const files = ownMatch ? selectFiles(activity.files, f => f.taskId === task.id && owners.has(f.agentId)) : []
    return [{ task, ...stats, owners: [...owners], children, rounds: groupRounds(versions, ownEvents, owners, phase),
      runningPhases: activePhases(ownEvents),
      events: [...ownEvents, ...children.flatMap(c => c.events)], files: [...files, ...children.flatMap(c => c.files)] }]
  }
  const rows = (branches.get(undefined) ?? []).flatMap(task => visit(task, bySession))
  const events = filtered ? activity.events.filter(e => matches.has(e)) : activity.events
  const workers = activity.workers.filter(w => !filtered || members.has(w.id)
    || (!status && !phase && (!agent || agent === w.id) && (bySession || byAgent(w.id))))
  const files = filtered ? selectFiles(activity.files, f => members.has(f.agentId) && (!f.taskId || visible.has(f.taskId))) : activity.files
  // Auto-scroll has one target; the status column lists every active report for its task.
  let followEvent: ActivityEvent | undefined
  for (const event of events) if (event.end === undefined && (!followEvent?.phase || event.phase)) followEvent = event
  const active = workers.some(w => w.status === 'running') || !!followEvent
  const match = !filtered || rows.length > 0 || workers.length > 0 || events.length > 0
    || (!phase && !status && !agent && (bySession || byAgent(session.id)))
  return { session, rows, events, followEvent, workers, files, name, filtered, active, match, ...totals(rows) }
}

export type SessionView = ReturnType<typeof projectSession>

// Use the current feed (never its comparison copy) for the session with actionable controls.
export function boardSources(source: Omit<BoardSession, 'id' | 'title'> & { sessionId?: string; sessions?: BoardSession[] }, label: string) {
  const { activity, tasks, config, cards, cwd, pendingDecision, messages, messageTargets, sessions = [] } = source
  const id = source.sessionId ?? tasks?.sessionId ?? activity.coordinatorId ?? ''
  const title = sessions.find(session => session.id === id)?.title || label
  const current: BoardSession = { id, title, activity, tasks, config, cards, cwd, pendingDecision, messages, messageTargets }
  return [current, ...sessions.filter(session => session.id !== id)]
}

export function sessionTime({ activity, tasks }: BoardSession, now: number) {
  let start = Infinity, end = -Infinity
  function include(from: number, to: number) { start = Math.min(start, from); end = Math.max(end, to) }
  if (activity.startedAt !== undefined) include(activity.startedAt, activity.startedAt)
  for (const turn of activity.turns ?? []) include(turn.startedAt, turn.startedAt)
  for (const e of activity.events) include(e.start, e.end ?? now)
  for (const w of activity.workers) include(w.startedAt, w.status === 'running' ? now : w.endedAt ?? w.startedAt)
  for (const node of tasks?.tasks ?? []) include(node.createdAt, node.updatedAt)
  return Math.max(0, end - start)
}
