import { z } from 'zod/mini'
import { isPhaseName } from './phases.ts'
import type { PhaseDefinition } from './phases.ts'

export const taskStatuses = ['pending', 'running', 'blocked', 'completed', 'cancelled'] as const
export const taskWrites = ['create', 'update', 'assign', 'split', 'merge', 'reopen'] as const

const integer = z.int().check(z.gte(0))
const positive = z.int().check(z.gte(1))
const id = z.string().check(z.minLength(1), z.maxLength(2048))
const line = (limit: number) => z.string().check(z.trim(), z.minLength(1), z.maxLength(limit), z.regex(/^[^\u0000-\u001f\u007f]+$/))
const title = line(1024)
const phase = z.string().check(z.refine(isPhaseName))
const progress = z.int().check(z.gte(0), z.lte(100))
const note = z.string().check(z.trim(), z.maxLength(2048))
const ids = z.array(id).check(z.refine<string[]>(items => new Set(items).size === items.length, 'Duplicate IDs'))
const owners = ids.check(z.minLength(1))
const kind = z.enum(['goal', 'task', 'subtask'])
const runSchema = z.strictObject({
  agentId: id, runId: z.optional(id), startedAt: integer, endedAt: z.optional(integer), status: z.enum(['running', 'completed', 'blocked']),
})
const nodeSchema = z.strictObject({
  id, kind, title, parentId: z.optional(id), status: z.enum([...taskStatuses, 'merged']), owners, dependsOn: ids,
  note: z.optional(note), phase: z.optional(phase), phaseBy: z.optional(id), progress: z.optional(progress), mergedInto: z.optional(id),
  runs: z.optional(z.array(runSchema)), doneBy: z.optional(ids), blockedBy: z.optional(owners),
  version: positive, scopeVersion: z.optional(integer),
  turn: integer, createdAt: integer, updatedAt: integer,
})
const revisionSchema = z.strictObject({
  revision: positive, turn: integer, at: integer, actorId: id, action: id, changes: z.array(nodeSchema).check(z.minLength(1)),
  // The report belongs to this revision’s actor. A task snapshot only remembers the latest report.
  reportedPhase: z.optional(phase),
})
const bookSchema = z.strictObject({
  sessionId: id, revision: integer, turn: integer, tasks: z.array(nodeSchema), history: z.array(revisionSchema),
  agentNames: z.optional(z.record(id, id)),
})

export type TaskRun = z.infer<typeof runSchema>
export type TaskNode = z.infer<typeof nodeSchema>
export type TaskStatus = TaskNode['status']
export type TaskRevision = z.infer<typeof revisionSchema>
export type TaskBook = z.infer<typeof bookSchema>
export interface TaskDiff { before?: TaskNode; after?: TaskNode }

// Identity and the root turn come from the live Host binding, never from tool input.
export interface TaskActor {
  sessionId: string; agentId: string; turn: number; runId?: string; now?: number
  workerIds?: readonly string[]; workerNames?: Record<string, string>
  phases?: readonly PhaseDefinition[]
}

export function emptyTaskBook(sessionId: string): TaskBook {
  return { sessionId: id.parse(sessionId), revision: 0, turn: 0, tasks: [], history: [] }
}

function required(tasks: readonly TaskNode[], taskId: string): TaskNode {
  const node = tasks.find(task => task.id === taskId)
  if (!node) throw new Error(`Unknown task ${taskId} in this session`)
  return node
}

const closed = (task: TaskNode) => task.status === 'completed' || task.status === 'cancelled' || task.status === 'merged'
const unique = (items: string[]) => [...new Set(items)]
const same = (a: string[], b: string[]) => a.length === b.length && a.every(item => b.includes(item))

// A parent waits for its children. Include these implicit edges when detecting dependency cycles.
function checkGraph(tasks: TaskNode[], root: string) {
  const byId = new Map(tasks.map(task => [task.id, task]))
  if (byId.size !== tasks.length) throw new Error('Duplicate task ID')
  const edges = new Map(tasks.map(task => [task.id, [...task.dependsOn]]))
  for (const task of tasks) {
    const parent = task.parentId && byId.get(task.parentId)
    if (task.parentId && !parent) throw new Error('Unknown parent task')
    const valid = task.kind === 'goal' ? !parent && same(task.owners, [root])
      : task.kind === (parent && parent.kind !== 'goal' ? 'subtask' : 'task')
    if (!valid) {
      throw new Error('Invalid goal or task hierarchy')
    }
    if (parent) edges.get(parent.id)!.push(task.id)
    if (task.dependsOn.some(key => !byId.has(key) || byId.get(key)?.status === 'merged')) throw new Error('Unknown or merged dependency')
    if ((task.status === 'merged') !== !!task.mergedInto) throw new Error('Invalid merge target')
    if (task.mergedInto) edges.get(task.id)!.push(task.mergedInto)
    if (task.doneBy?.some(key => !task.owners.includes(key))) throw new Error('Invalid completion owner')
    if (task.blockedBy?.some(key => task.status !== 'blocked' || (key !== root && !task.owners.includes(key)) || task.doneBy?.includes(key))) {
      throw new Error('Invalid blocking owner')
    }
    if (task.runs?.some(run => (run.status === 'running') !== (run.endedAt === undefined))) throw new Error('Invalid execution window')
  }
  const visiting = new Set<string>(), visited = new Set<string>()
  function visit(key: string) {
    if (visiting.has(key)) throw new Error('Task dependency cycle')
    if (visited.has(key)) return
    const next = edges.get(key)
    if (!next) throw new Error('Unknown task reference')
    visiting.add(key)
    next.forEach(visit)
    visiting.delete(key)
    visited.add(key)
  }
  for (const key of byId.keys()) visit(key)
}

export function isTaskBook(value: unknown): value is TaskBook {
  const result = bookSchema.safeParse(value)
  if (!result.success) return false
  const { sessionId, tasks, history, revision, turn } = result.data
  if (revision !== history.length || turn !== (history.at(-1)?.turn ?? 0)) return false
  const latest = new Map<string, TaskNode>()
  for (const [i, entry] of history.entries()) {
    if (entry.revision !== i + 1 || entry.turn < (history[i - 1]?.turn ?? 0)) return false
    for (const node of entry.changes) {
      if (!node.id.startsWith(sessionId + ':') || node.turn !== entry.turn || node.version !== (latest.get(node.id)?.version ?? 0) + 1) return false
      latest.set(node.id, node)
    }
  }
  if (latest.size !== tasks.length || tasks.some(node => JSON.stringify(node) !== JSON.stringify(latest.get(node.id)))) return false
  try { checkGraph(tasks, sessionId); return true } catch { return false }
}

export function taskSnapshot(book: TaskBook, revision = book.revision): TaskNode[] {
  if (!Number.isSafeInteger(revision) || revision < 0 || revision > book.revision) throw new Error('Unknown task revision')
  const snapshot = new Map<string, TaskNode>()
  for (const entry of book.history) {
    if (entry.revision > revision) break
    for (const node of entry.changes) snapshot.set(node.id, node)
  }
  return structuredClone([...snapshot.values()])
}

export function taskDiff(book: TaskBook, from: number, to = book.revision): TaskDiff[] {
  const before = new Map(taskSnapshot(book, from).map(task => [task.id, task]))
  const after = new Map(taskSnapshot(book, to).map(task => [task.id, task]))
  const changes: TaskDiff[] = []
  for (const key of new Set([...before.keys(), ...after.keys()])) {
    const a = before.get(key), b = after.get(key)
    if (a?.version !== b?.version) changes.push({ ...(a && { before: a }), ...(b && { after: b }) })
  }
  return changes
}

// Only scope changes invalidate a decision. Routine progress and worker wakeups do not.
export function taskScopeVersion(book: TaskBook, taskId?: string): number {
  const affected = new Set<string>()
  if (taskId !== undefined) {
    let node: TaskNode | undefined = required(book.tasks, taskId)
    while (node) {
      affected.add(node.id)
      node = node.parentId ? required(book.tasks, node.parentId) : undefined
    }
  }
  return book.tasks.reduce((version, task) => taskId === undefined || affected.has(task.id)
    ? Math.max(version, task.scopeVersion ?? 0) : version, 0)
}

function editBook(book: TaskBook, actor: TaskActor, action: string) {
  const { agentId, turn } = actor
  if (turn < book.turn) throw new Error(`Stale turn; latest is ${book.turn}`)
  const at = integer.parse(actor.now ?? Date.now())
  const revision = book.revision + 1
  const tasks = book.tasks.slice()
  const touched = new Set<string>()
  function put(node: TaskNode, scope = false) {
    const index = tasks.findIndex(row => row.id === node.id)
    const version = touched.has(node.id) ? node.version : node.version + 1
    const next = { ...node, turn, version, updatedAt: at, ...(scope && { scopeVersion: revision }) }
    if (next.phaseBy && (!next.owners.includes(next.phaseBy) || action === 'reopen')) {
      delete next.phase
      delete next.phaseBy
    }
    if (index < 0) tasks.push(next)
    else tasks[index] = next
    touched.add(node.id)
    return next
  }
  function add(label: string, parent: TaskNode | undefined, ownerIds: string[], goal = false, dependencies: string[] = []) {
    return put({
      id: `${book.sessionId}:${tasks.length + 1}`, title: label, owners: ownerIds, dependsOn: dependencies,
      kind: goal ? 'goal' : parent && parent.kind !== 'goal' ? 'subtask' : 'task',
      ...(parent && { parentId: parent.id }), status: 'pending', version: 0, turn, createdAt: at, updatedAt: at,
    }, action !== 'dispatch')
  }
  // A transfer changes inherited grants, including closed children that might later reopen.
  // An independently assigned branch keeps its own grants.
  function transfer(node: TaskNode, nextOwners: string[]) {
    const changed = put(reassign(node, nextOwners, at, book.sessionId))
    if (!same(node.owners, nextOwners)) {
      for (const child of book.tasks) {
        if (child.parentId === node.id && same(child.owners, node.owners)) transfer(child, nextOwners)
      }
    }
    return changed
  }
  function finish(reportedPhase?: string): TaskBook {
    if (!touched.size) return book
    checkGraph(tasks, book.sessionId)
    const changes = structuredClone(tasks.filter(task => touched.has(task.id)))
    const entry = { revision, turn, at, actorId: agentId, action, changes, ...(reportedPhase !== undefined && { reportedPhase }) }
    const names = { ...book.agentNames }
    for (const [name, key] of Object.entries(actor.workerNames ?? {})) {
      if (changes.some(node => node.owners.includes(key))) names[key] = name
    }
    return { ...book, revision, turn, tasks, history: [...book.history, entry], ...(Object.keys(names).length && { agentNames: names }) }
  }
  return { add, put, transfer, at, finish }
}

function ensureOpen(tasks: TaskNode[], node: TaskNode, includeSelf = true) {
  let current: TaskNode | undefined = includeSelf ? node : node.parentId ? required(tasks, node.parentId) : undefined
  while (current) {
    if (closed(current)) throw new Error(`Task ${current.id} is closed; reopen it first`)
    current = current.parentId ? required(tasks, current.parentId) : undefined
  }
}

function ready(tasks: TaskNode[], task: TaskNode) {
  return task.dependsOn.every(key => required(tasks, key).status === 'completed')
}

function canFinish(tasks: TaskNode[], task: TaskNode) {
  return ready(tasks, task) && !tasks.some(child => child.parentId === task.id && !closed(child))
}

// A co-owner can continue working without clearing another owner’s outstanding block.
function withBlocks({ blockedBy: _, ...node }: TaskNode, blockers?: string[]): TaskNode {
  return blockers?.length ? { ...node, status: 'blocked', blockedBy: blockers } : node
}

function reassign(node: TaskNode, nextOwners: string[], at: number, root: string): TaskNode {
  const doneBy = node.doneBy?.filter(owner => nextOwners.includes(owner))
  const blockers = node.blockedBy?.filter(owner => owner === root || nextOwners.includes(owner))
  const runs = node.runs?.map(run => run.status === 'running' && !nextOwners.includes(run.agentId)
    ? { ...run, status: 'blocked' as const, endedAt: at } : run)
  const next = { ...node, owners: nextOwners, ...(doneBy && { doneBy }), ...(runs && { runs }) }
  if (node.blockedBy && !blockers?.length) next.status = runs?.some(run => run.status === 'running') ? 'running' : 'pending'
  return withBlocks(next, blockers)
}

const page = { offset: z.optional(integer), limit: z.optional(positive.check(z.lte(20))) }
const edit = { id, revision: z.optional(integer), version: z.optional(positive) }
const commandSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('list'), id: z.optional(id), ...page }),
  z.strictObject({ action: z.literal('history'), id: z.optional(id), ...page }),
  z.strictObject({ action: z.literal('snapshot'), revision: z.optional(integer), turn: z.optional(integer), ...page }),
  z.strictObject({ action: z.literal('diff'), from: integer, to: z.optional(integer), ...page }),
  z.strictObject({ action: z.literal('create'), revision: integer, title, kind: z.optional(kind), parentId: z.optional(id),
    owners: z.optional(owners), dependsOn: z.optional(ids) }),
  z.strictObject({ action: z.literal('update'), ...edit, id: z.optional(id), title: z.optional(title), note: z.optional(note),
    phase: z.optional(phase), progress: z.optional(progress), status: z.optional(z.enum(taskStatuses)), dependsOn: z.optional(ids) }),
  z.strictObject({ action: z.literal('assign'), id, revision: integer, owners }),
  z.strictObject({ action: z.literal('split'), id, revision: integer, parts: z.array(title).check(z.minLength(2), z.maxLength(16)) }),
  z.strictObject({ action: z.literal('merge'), id, revision: integer, ids: ids.check(z.minLength(1), z.maxLength(16)) }),
  z.strictObject({ action: z.literal('reopen'), ...edit, note: z.optional(note) }),
])
type Command = z.infer<typeof commandSchema>

function parseTaskCommand(input: unknown): Command {
  if (input !== null && typeof input === 'object' && 'action' in input && input.action === 'history') {
    if ('from' in input || 'to' in input) input = { ...input, action: 'diff' }
    else if ('revision' in input || 'turn' in input) input = { ...input, action: 'snapshot' }
  }
  const parsed = commandSchema.safeParse(input)
  if (parsed.success) return parsed.data
  const issue = parsed.error.issues[0]
  if (issue.code === 'unrecognized_keys') throw new Error(`Remove unsupported field: ${issue.keys[0].slice(0, 64)}`)
  const field = issue.path[0] ?? 'action'
  if (field === 'action') throw new Error(`Use list, history or ${taskWrites.join(', ')}`)
  if (field === 'status') throw new Error(`Use status: ${taskStatuses.join(', ')}`)
  if (field === 'progress') throw new Error('Use integer progress 0–99, or status: completed for 100%.')
  throw new Error(`Invalid ${issue.path.join('.')}: ${issue.message}`)
}

// Only a live activation can omit the target. Never infer it from ownership or a prior run.
function reportTarget(tasks: TaskNode[], actor: TaskActor, command: Command) {
  if (command.action !== 'update' || actor.agentId === actor.sessionId || command.title !== undefined
    || command.dependsOn !== undefined || command.revision !== undefined || command.version !== undefined
    || command.status === 'pending' || command.status === 'cancelled') {
    throw new Error('Provide the task ID and version for this update.')
  }
  const bound = tasks.filter(task => task.owners.includes(actor.agentId)
    && task.runs?.some(run => run.agentId === actor.agentId && run.status === 'running' && run.runId === actor.runId))
  if (!actor.runId || bound.length !== 1) throw new Error('No unique dispatched task. Read list and specify id and version.')
  return bound[0]
}

function updateTask(tasks: TaskNode[], task: TaskNode, input: Extract<Command, { action: 'update' }>, actor: TaskActor) {
  const { action, revision, version, id, phase, ...patch } = input
  if (phase === undefined && !Object.keys(patch).length) throw new Error('No task changes supplied')
  const scope = (patch.title !== undefined && patch.title !== task.title) || (patch.dependsOn !== undefined && !same(patch.dependsOn, task.dependsOn))
  const next = { ...task, ...patch }
  if (phase !== undefined) {
    if (!actor.phases?.some(item => item.name === phase)) throw new Error(`Unknown phase name: ${phase}`)
    if (!task.owners.includes(actor.agentId)) throw new Error('Report phases only on your own tasks. Let the assigned worker report this phase.')
    if (!ready(tasks, next)) throw new Error('Unfinished dependencies')
    if (actor.agentId !== actor.sessionId && task.blockedBy?.includes(actor.sessionId)) {
      throw new Error('The coordinator has blocked this task')
    }
    if (patch.status && patch.status !== 'running') throw new Error(`Omit phase when setting status: ${patch.status}.`)
    if (!patch.status && (task.blockedBy?.includes(actor.agentId) || task.doneBy?.includes(actor.agentId))) {
      throw new Error('Resume with status: running before reporting a phase.')
    }
    if (next.status === 'pending') next.status = 'running'
    next.phase = phase
    next.phaseBy = actor.agentId
  }
  const lead = actor.agentId === actor.sessionId
  let blockers = task.blockedBy
  if (patch.status === 'blocked') blockers = unique([...(blockers ?? []), actor.agentId])
  else if (patch.status) blockers = lead ? undefined : blockers?.filter(key => key !== actor.agentId)
  if (scope) delete next.doneBy
  if (next.status === 'running' && !ready(tasks, next)) throw new Error('Unfinished dependencies')
  if (next.status === 'cancelled' && blockers?.length) throw new Error('Another owner is still blocked')
  if (next.status === 'cancelled' && tasks.some(child => child.parentId === task.id && !closed(child))) {
    throw new Error('Close subtasks before cancellation')
  }
  if (next.status === 'completed') {
    if (!canFinish(tasks, next)) throw new Error('Unfinished dependencies or subtasks. Finish them before completing this task.')
    const done = lead ? task.owners : unique([...(next.doneBy ?? []), actor.agentId])
    next.doneBy = done
    if (!blockers?.length && same(done, task.owners)) next.progress = 100
    else {
      next.status = 'running'
      next.progress = Math.min(99, Math.floor(100 * done.length / task.owners.length))
    }
  } else if (patch.status !== undefined) {
    next.doneBy = (next.doneBy ?? []).filter(key => key !== actor.agentId)
  }
  if (next.progress === 100 && next.status !== 'completed') throw new Error('Use completed status for 100% progress')
  return { next: withBlocks(next, blockers), scope }
}

function mergeTasks(tasks: TaskNode[], target: TaskNode, sources: string[], authorize: (node: TaskNode) => void, actor: TaskActor,
  put: ReturnType<typeof editBook>['put'], at: number) {
  if (sources.includes(target.id) || target.kind === 'goal') throw new Error('Merge distinct sibling tasks')
  const lead = actor.agentId === actor.sessionId
  const merged = sources.map(key => required(tasks, key))
  for (const source of merged) {
    authorize(source)
    ensureOpen(tasks, source)
    if (source.parentId !== target.parentId || source.kind !== target.kind) throw new Error('Merge only sibling tasks')
    if (!lead && !same(source.owners, target.owners)) throw new Error('Only the coordinator may change ownership')
    if (!lead && source.blockedBy?.some(key => key !== actor.agentId)) throw new Error('Another owner is still blocked')
  }
  const deps = unique([target, ...merged].flatMap(node => node.dependsOn)).filter(key => key !== target.id && !sources.includes(key))
  for (const task of tasks) {
    if (sources.includes(task.id)) {
      const runs = task.runs?.map((run): TaskRun => run.status === 'running' ? { ...run, status: 'blocked', endedAt: at } : run)
      put(withBlocks({ ...task, ...(runs && { runs }), status: 'merged', mergedInto: target.id, dependsOn: [] }), true)
    } else if (task.id === target.id) {
      const next = { ...target, dependsOn: deps, doneBy: [] }
      if (next.status === 'running' && !ready(tasks, next)) next.status = 'blocked'
      put(next, true)
    } else {
      const reparent = task.parentId && sources.includes(task.parentId)
      if (!reparent && !task.dependsOn.some(key => sources.includes(key))) continue
      authorize(task)
      const dependsOn = unique(task.dependsOn.map(key => sources.includes(key) ? target.id : key))
      put({ ...task, dependsOn, ...(reparent && { parentId: target.id }) }, true)
    }
  }
}

// Check the actual write set after planning the edit, before it can be published. Transfers and
// merges may also change descendants and dependents not explicitly named by the caller.
function checkRevision(book: TaskBook, base: number | undefined, changes: TaskNode[]) {
  if (base === undefined || base === book.revision) return
  const affected = new Set(changes.flatMap(node => [node.id, ...node.dependsOn]))
  const root = changes.find(node => node.version === 1 && !node.parentId)
  const conflict = base > book.revision || book.history.slice(base).some(entry => entry.changes.some(node =>
    affected.has(node.id) || (root && !node.parentId && node.version === 1 && node.title === root.title)))
  if (conflict) throw new Error(`Task revision conflict on this branch. Read list before retrying (latest ${book.revision}).`)
}

// The caller serializes the read/compute/write of a book under its root-session lock.
export function runTaskCommand(book: TaskBook, actor: TaskActor, input: unknown): { book: TaskBook; result: unknown } {
  const { agentId, sessionId, turn } = actor
  const workers = new Set(actor.workerIds ?? Object.values(actor.workerNames ?? {}))
  const lead = agentId === sessionId
  if (sessionId !== book.sessionId || (!lead && !workers.has(agentId))) throw new Error('Agent is not bound to this session')
  integer.parse(turn)
  const command = parseTaskCommand(input)
  const { tasks, history, revision } = book
  const assigned = (task: TaskNode) => lead || (task.kind !== 'goal' && task.owners.includes(agentId))
  function authorize(task: TaskNode) {
    if (!assigned(task)) throw new Error('Task is outside your authorized subtree')
  }
  const current = lead ? tasks : tasks.filter(assigned)
  const visibleIds = new Set(current.map(task => task.id))
  // A transfer revokes past access too. A new grant starts after the last unassigned version.
  const prior = new Map<string, TaskNode>()
  if (!lead) for (const entry of history) for (const task of entry.changes) {
    if (visibleIds.has(task.id) && !assigned(task)) prior.set(task.id, task)
  }
  const visible = (task: TaskNode) => lead || (visibleIds.has(task.id) && task.version > (prior.get(task.id)?.version ?? 0))
  function project(task: TaskNode) {
    if (lead) return task
    const row = { ...task }
    // Reassignment can carry an old note or execution window forward without a new report.
    if (prior.get(task.id)?.note === task.note) delete row.note
    if (row.runs) row.runs = row.runs.filter(run => row.owners.includes(run.agentId))
    // Do not present another owner’s last report as this worker’s phase.
    if (row.phaseBy && row.phaseBy !== agentId) {
      delete row.phase
      delete row.phaseBy
      for (let i = history.length - 1; i >= 0; i--) {
        const entry = history[i]
        if (entry.action !== 'reopen' && !(entry.actorId === agentId && entry.reportedPhase)) continue
        const changed = entry.changes[0]
        if (changed.id !== task.id || changed.version > task.version) continue
        if (!visible(changed) || !entry.reportedPhase) break
        row.phase = entry.reportedPhase
        row.phaseBy = agentId
        break
      }
    }
    return row
  }
  const names: Record<string, string> = { ...book.agentNames, [sessionId]: 'lead' }
  for (const [name, key] of Object.entries(actor.workerNames ?? {})) if (workers.has(key)) names[key] = name
  if (!lead) {
    const peers = new Set([sessionId, agentId, ...current.flatMap(task => task.owners)])
    for (const key of Object.keys(names)) if (!peers.has(key)) delete names[key]
  }
  function response(next: TaskBook, content: object) {
    return { book: next, result: structuredClone({ revision: next.revision, turn: next.turn, agentId, agentNames: names, ...content }) }
  }
  function read(field: string, rows: readonly unknown[], { offset = 0, limit = 12 }: { offset?: number; limit?: number }, meta = {}) {
    return response(book, { ...meta, [field]: rows.slice(offset, offset + limit), total: rows.length,
      ...(offset + limit < rows.length && { nextOffset: offset + limit }) })
  }
  switch (command.action) {
    case 'list': return read('tasks', (command.id ? [required(current, command.id)] : current).map(project), command)
    case 'history': {
      const rows = history.flatMap(({ changes, ...entry }) => {
        const ids = changes.filter(visible).map(task => task.id)
        return ids.length && (!command.id || ids.includes(command.id)) ? [{ ...entry, ids }] : []
      })
      return read('history', rows.reverse(), command)
    }
    case 'snapshot': {
      if ((command.turn === undefined) === (command.revision === undefined)) throw new Error('Provide either turn or revision')
      if (command.turn !== undefined && command.turn > turn) throw new Error('Unknown turn')
      const atRevision = command.revision ?? history.filter(entry => entry.turn <= command.turn!).at(-1)?.revision ?? 0
      return read('tasks', taskSnapshot(book, atRevision).filter(visible).map(project), command, { atRevision })
    }
    case 'diff': {
      const changes = taskDiff(book, command.from, command.to).map(({ before, after }) => ({
        ...(before && visible(before) && { before: project(before) }),
        ...(after && visible(after) && { after: project(after) }),
      })).filter(change => change.before || change.after)
      return read('changes', changes, command, { from: command.from, to: command.to ?? revision })
    }
  }
  function resolveOwners(values: string[]) {
    if (!lead) throw new Error('Only the coordinator may assign owners')
    const resolved = values.map(value => {
      if (value === sessionId || value === 'lead') return sessionId
      const workerId = workers.has(value) ? value : actor.workerNames && Object.hasOwn(actor.workerNames, value) && actor.workerNames[value]
      if (!workerId || !workers.has(workerId)) throw new Error(`Unknown worker in this session: ${value}`)
      return workerId
    })
    if (new Set(resolved).size !== resolved.length) throw new Error('Specify each owner once, by name or ID.')
    return resolved
  }
  const { put, add, transfer, finish, at } = editBook(book, actor, command.action)
  if (command.action === 'create') {
    const parent = command.parentId ? required(tasks, command.parentId) : undefined
    const goal = command.kind === 'goal'
    if (!lead && (!parent || goal)) throw new Error('Only the coordinator may create goals or root tasks')
    if (goal && (parent || command.owners)) throw new Error('Goals belong to the coordinator and have no parent')
    if (parent) { authorize(parent); ensureOpen(tasks, parent) }
    const assigned = command.owners ? resolveOwners(command.owners) : parent?.owners ?? [sessionId]
    const child = add(command.title, parent, assigned, goal, command.dependsOn)
    if (command.kind !== undefined && child.kind !== command.kind) throw new Error('Task kind does not match parent')
    if (parent) put(parent, true)
  } else {
    const task = command.id === undefined ? reportTarget(tasks, actor, command) : required(tasks, command.id)
    authorize(task)
    if (command.action === 'update' || command.action === 'reopen') {
      if (command.id !== undefined && command.version === undefined && command.revision === undefined) throw new Error('Provide revision or task version')
      if (command.version !== undefined && command.version !== task.version) throw new Error(`Task version conflict; latest is ${task.version}. Read list before retrying.`)
    }
    ensureOpen(tasks, task, command.action !== 'reopen')
    switch (command.action) {
      case 'update': {
        const { next, scope } = updateTask(tasks, task, command, actor)
        put(next, scope)
        break
      }
      case 'reopen': {
        if (task.status !== 'completed' && task.status !== 'cancelled' && task.status !== 'blocked') throw new Error('Only completed, cancelled or blocked tasks can reopen')
        if (!lead && task.blockedBy && !task.blockedBy.includes(agentId)) throw new Error('Another owner is still blocked')
        const blockers = lead ? undefined : task.blockedBy?.filter(key => key !== agentId)
        const doneBy = task.blockedBy ? task.doneBy ?? [] : []
        const status = task.blockedBy && task.runs?.some(run => run.status === 'running') ? 'running' : 'pending'
        const progress = Math.min(99, Math.floor(100 * doneBy.length / task.owners.length))
        put(withBlocks({ ...task, status, doneBy, progress, ...(command.note !== undefined && { note: command.note }) }, blockers))
        break
      }
      case 'assign': {
        if (task.kind === 'goal') throw new Error('Goals belong to the coordinator')
        transfer(task, resolveOwners(command.owners))
        break
      }
      case 'split': {
        put(task, true)
        for (const part of command.parts) add(part, task, task.owners)
        break
      }
      case 'merge': mergeTasks(tasks, task, command.ids, authorize, actor, put, at); break
    }
  }
  const next = finish(command.action === 'update' ? command.phase : undefined)
  const changes = next.history.at(-1)!.changes
  checkRevision(book, command.revision, changes)
  return response(next, { changes: changes.filter(assigned).map(project) })
}

export function validateDispatch(book: TaskBook, taskId: string) {
  const task = required(book.tasks, taskId)
  if (task.kind === 'goal' || task.status === 'merged' || task.status === 'cancelled') throw new Error('Select a dispatchable task, not a goal or retired task')
  if (task.status === 'completed') throw new Error('Select an unfinished task or reopen it first.')
  if (task.blockedBy?.includes(book.sessionId)) throw new Error('The coordinator has blocked this task')
  ensureOpen(book.tasks, task, false)
  if (!ready(book.tasks, task)) throw new Error('Unfinished dependencies')
  return task
}

export function validateContinuation(book: TaskBook, taskId: string, workerId: string) {
  const task = validateDispatch(book, taskId)
  if (task.doneBy?.includes(workerId)) throw new Error('Select an unfinished task')
  if (!task.owners.includes(workerId)) throw new Error('Assign the task to the target worker first')
  if (book.tasks.some(node => node.runs?.some(run => run.agentId === workerId && run.status === 'running'))) {
    throw new Error('Target worker still has an active task run')
  }
  return task
}

interface DispatchWorker { id: string; name?: string; label: string; runId?: string }

// Each activation binds one logical task. A native wakeup resumes its latest binding, not a new row.
export function dispatchTask(book: TaskBook, worker: DispatchWorker, turn: number, taskId?: string, now = Date.now()): TaskBook {
  const workerId = id.parse(worker.id)
  if (workerId === book.sessionId) throw new Error('Expected a worker')
  const target = taskId === undefined ? undefined : validateDispatch(book, taskId)
  const bound = book.tasks.flatMap(node => {
    const run = node.runs?.find(item => item.agentId === workerId)
    return run ? [{ node, run }] : []
  }).sort((a, b) => b.run.startedAt - a.run.startedAt)
  const active = bound.find(item => item.run.status === 'running')
  if (active) {
    if (taskId && active.node.id !== taskId) throw new Error('Worker already bound to a different active task')
    if (worker.runId && worker.runId !== active.run.runId) throw new Error('Worker already has an active task run')
    return book
  }
  const existing = target ?? bound[0]?.node
  // A native message without an assignment must never revive completed work or fall through
  // to an older task after a transfer, cancellation or merge.
  if (!existing && (Object.hasOwn(book.agentNames ?? {}, workerId) || book.tasks.some(node => node.owners.includes(workerId)))) return book
  if (!taskId && existing) {
    if (closed(existing) || !existing.owners.includes(workerId) || existing.doneBy?.includes(workerId)
      || existing.blockedBy?.includes(book.sessionId) || !ready(book.tasks, existing)
      || bound[1]?.run.startedAt === bound[0].run.startedAt) return book
    validateDispatch(book, existing.id)
  }
  const actor = { sessionId: book.sessionId, agentId: book.sessionId, turn: integer.parse(turn), now,
    ...(worker.name && { workerNames: { [worker.name]: workerId } }) }
  const { put, add, transfer, finish, at } = editBook(book, actor, 'dispatch')
  const goal = book.tasks.filter(task => task.kind === 'goal' && !closed(task)).at(-1)
  const owners = existing?.owners.includes(workerId) ? existing.owners
    : unique([...(existing?.owners ?? []).filter(key => key !== book.sessionId), workerId])
  const node = existing ? transfer(existing, owners) : add(title.parse(worker.label.replace(/\s+/g, ' ')), goal, owners)
  const runs = (node.runs ?? []).filter(run => run.agentId !== workerId)
  runs.push({ agentId: workerId, status: 'running', startedAt: at, ...(worker.runId && { runId: worker.runId }) })
  const doneBy = (node.doneBy ?? []).filter(key => key !== workerId && owners.includes(key))
  const blockers = node.blockedBy?.filter(key => key !== workerId)
  put(withBlocks({ ...node, owners, runs, doneBy, status: 'running' }, blockers))
  return finish()
}

export function settleTask(book: TaskBook, worker: { id: string; status: string; summary?: string; runId?: string }, turn: number, now = Date.now()): TaskBook {
  const task = book.tasks.find(node => node.owners.includes(worker.id) && node.status !== 'merged'
    && node.runs?.some(run => run.agentId === worker.id && run.status === 'running' && run.runId === worker.runId))
  if (!task || worker.status === 'running') return book
  const { put, finish, at } = editBook(book, { sessionId: book.sessionId, agentId: worker.id, turn: integer.parse(turn), now }, 'settle')
  const done = (task.doneBy ?? []).filter(key => key !== worker.id)
  // A normal return with unfinished children must leave the last owner eligible to retry.
  const pendingWork = done.length + 1 === task.owners.length && !canFinish(book.tasks, task)
  const succeeded = worker.status === 'completed' && !pendingWork && !task.blockedBy?.includes(worker.id)
    && !task.blockedBy?.includes(book.sessionId)
  const runs = task.runs?.map((run): TaskRun => run.agentId === worker.id
    ? { ...run, endedAt: at, status: succeeded ? 'completed' : 'blocked' } : run)
  const next = { ...task, runs }
  // An explicit block/cancellation or completion is authoritative, even if the turn ended normally.
  if (task.status === 'running' || task.status === 'blocked') {
    next.doneBy = succeeded ? [...done, worker.id] : done
    if (!succeeded) next.blockedBy = unique([...(task.blockedBy ?? []), worker.id])
    if (next.blockedBy) next.status = 'blocked'
    else if (same(next.doneBy, task.owners)) { next.status = 'completed'; next.progress = 100 }
    if (!task.note && worker.summary?.trim()) next.note = worker.summary.trim().slice(0, 2048).replace(/[\uD800-\uDBFF]$/, '')
  }
  put(next)
  return finish()
}
