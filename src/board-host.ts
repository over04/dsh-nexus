import { defaultBoard } from './phases.ts'
import { profileById } from './shared.ts'
import { readLibrary } from './profiles.ts'
import { cardMoments, templateFor } from './templates.ts'
import { dispatchTask, emptyTaskBook, runTaskCommand, settleTask } from './tasks.ts'
import { createLiveFeed } from './live.ts'
import { createMonitor, lastSample } from './monitor.ts'
import { assembleCard } from './delivery.ts'
import type { Activity } from './activity.ts'
import type { BoardSession } from './dashboard.ts'
import type { Agent, Domain, Host, Serial, SubagentRunEvent } from './host.ts'
import type { ProfileLibrary, WorkerRecord } from './shared.ts'
import type { TaskBook } from './tasks.ts'
import type { CardMoment } from './templates.ts'

export interface ActiveRun extends SubagentRunEvent {
  parent: Agent
  child: Agent
  name: string
  turn?: number
}

export function lastObservation(data: Domain, id: string) {
  const activity = data.table('activities').get(id)
  const book = data.table('boards').get(id)
  const sample = activity?.coordinatorId && activity.coordinatorId !== id ? 0 : lastSample(activity)
  return Math.max(sample, book?.sessionId === id ? book.history.at(-1)?.at ?? 0 : 0)
}

// A dependency or an ancestor can change the meaning of a local choice. Other branches and progress cannot.
function scopeOf(book: TaskBook, taskId?: string) {
  const nodes = new Map(book.tasks.map(task => [task.id, task]))
  const related = new Set(taskId ? [taskId] : book.tasks.filter(task => task.kind === 'goal').map(task => task.id))
  let scope = 0
  for (const id of related) {
    const node = nodes.get(id)
    if (!node || (id === taskId && (node.status === 'merged' || node.status === 'cancelled'))) return
    scope = Math.max(scope, node.scopeVersion ?? 0)
    if (node.parentId) related.add(node.parentId)
    if (node.mergedInto) related.add(node.mergedInto)
    for (const key of node.dependsOn) related.add(key)
  }
  return scope
}

function workData(title: string, book: TaskBook, activity: Activity) {
  const { tasks, history } = book
  const parents = new Set(tasks.map(node => node.parentId))
  const leaves = tasks.filter(node => !parents.has(node.id) && node.status !== 'cancelled' && node.status !== 'merged')
  const blocked = leaves.find(node => node.status === 'blocked')
  const done = leaves.filter(node => node.status === 'completed').length
  const progress = leaves.reduce((sum, task) => sum + (task.status === 'completed' ? 100 : task.progress ?? 0), 0)
  const status = blocked ? 'blocked' : done === leaves.length ? 'completed'
    : leaves.some(node => node.status === 'running') ? 'running' : 'pending'
  const turns = new Map<number, { turn: number; version?: number; title?: string; status?: string }>()
  for (const { turn } of activity.turns ?? []) turns.set(turn, { turn })
  for (const { turn, revision, changes } of history) {
    const latest = changes.at(-1)
    turns.set(turn, { turn, version: revision, title: latest?.title, status: latest?.status })
  }
  return {
    title, status, tasks, count: leaves.length, reason: blocked?.note, summary: history.at(-1)?.changes.at(-1)?.note,
    rounds: [...turns.values()].sort((a, b) => a.turn - b.turn).slice(-100),
    ...(leaves.length ? { progress: Math.round(progress / leaves.length),
      metrics: [{ label: '已完成', value: done }, { label: '任务总数', value: leaves.length }] } : {}),
  }
}

export function createBoardHost(ctx: Host, data: Domain, serial: Serial, current: (id: string) => Agent | undefined,
  runs: ReadonlyMap<string, ActiveRun>) {
  const sessions = data.table('sessions')
  const boards = data.table('boards')
  const activities = data.table('activities')
  const decisions = data.table('decisions')
  let library: { raw: string | null; value: ProfileLibrary } | undefined
  function templates(id: string) {
    const raw = data.global.get()
    if (!library || library.raw !== raw) library = { raw, value: readLibrary(raw, []) }
    const config = sessions.get(id)
    const active = config ?? profileById(library.value)
    const bindings = { ...active?.templateBindings, final: config?.templateOverride ?? active?.templateBindings?.final ?? active?.templateId }
    const custom = library.value.templates
    return { board: active?.board ?? defaultBoard, resolve: (moment: CardMoment) => templateFor(moment, bindings, custom) }
  }
  function bookOf(id: string) {
    const book = boards.get(id) ?? emptyTaskBook(id)
    if (book.sessionId !== id) throw new Error('Task book belongs to a different session')
    return book
  }
  function owner(agent: Agent) {
    if (ctx.agents.get(agent.id) !== agent || (agent.session.id !== undefined && agent.session.id !== agent.id)) return
    const run = runs.get(agent.id)
    if (!run) return current(agent.id)
    if (run.child !== agent || current(run.parentSessionId) !== run.parent) return
    return ctx.subagents.rootOf(agent) === run.parent ? run.parent : undefined
  }
  function taskOf(agent: Agent) {
    const parent = owner(agent)
    if (!parent) return
    const run = runs.get(agent.id)
    const active = bookOf(parent.id).tasks.filter(task => task.owners.includes(agent.id) && task.status === 'running')
    const bound = run && active.find(task => task.runs?.some(row => row.agentId === agent.id
      && row.status === 'running' && row.runId === run.runId))
    return bound?.id ?? (active.length === 1 ? active[0].id : undefined)
  }

  // Coalesce activity independently of durable task and decision writes. The last notification can
  // arrive inside monitor.clear(), so capture synchronously, and retain it until the write commits.
  const pending = new Map<string, Activity>()
  const timers = new Map<string, ReturnType<typeof setTimeout>>()
  function restore(id: string) {
    const saved = pending.get(id) ?? activities.get(id)
    if (saved) monitor.restore(id, saved)
  }
  function snapshot(id: string) {
    const activity = monitor.snapshot(id, sessions.get(id)?.workers)
    // A session may have a durable dispatch but no recorded tool call or user-input marker yet.
    const first = boards.get(id)?.history[0]?.at
    if (first !== undefined) activity.startedAt = Math.min(first, activity.startedAt ?? first)
    for (const row of activity.workers) activity.startedAt = Math.min(row.startedAt, activity.startedAt ?? row.startedAt)
    return activity
  }
  function flush(id: string) {
    clearTimeout(timers.get(id))
    timers.delete(id)
    const value = pending.get(id)
    if (!value) return
    return serial(id, async () => {
      if (pending.get(id) !== value) return
      await activities.put(id, value)
      if (pending.get(id) === value) pending.delete(id)
    })
  }
  function observed(id: string) {
    pending.set(id, snapshot(id))
    if (!timers.has(id)) {
      const timer = setTimeout(() => {
        void flush(id)?.catch(() => { /* Retain the snapshot for the next change or idle flush. */ })
      }, 350)
      timer.unref()
      timers.set(id, timer)
    }
    live.changed(id)
  }
  const rootTurn = (parent: Agent) => ctx.agents.turnBoundaryOf(parent.session).lastTurn
  const monitor = createMonitor(ctx, agent => {
    const parent = owner(agent)
    if (parent) restore(parent.id)
    return parent?.id
  }, observed, id => templates(id).board, taskOf, agent => {
    const run = runs.get(agent.id)
    return run?.turn ?? rootTurn(run?.parent ?? agent)
  })

  function peers(id: string) {
    const registry = ctx.get('workspaceRegistry')
    const workspace = registry?.resolveBySession(id)
    if (!registry || !workspace || !workspace.sessionIds.includes(id)) return []
    const hidden = new Set(registry.archivedSessionIds)
    if (hidden.has(id)) return []
    const result: Agent[] = []
    for (const other of workspace.sessionIds) {
      if (other === id || hidden.has(other)) continue
      const agent = current(other)
      if (agent && registry.resolveBySession(other)?.id === workspace.id) result.push(agent)
    }
    return result
  }
  function titleOf(agent: Agent, book: TaskBook) {
    return ctx.get('sessionTitle')?.get(agent.session)?.title ?? book.tasks.find(task => task.kind === 'goal')?.title
      ?? book.tasks[0]?.title ?? agent.id
  }
  function project(agent: Agent): BoardSession {
    const { id } = agent
    restore(id)
    const tasks = bookOf(id)
    const { board: config, resolve } = templates(id)
    const { checks: _checks, ...activity } = snapshot(id)
    return { id, title: titleOf(agent, tasks), activity, tasks, config,
      templates: Object.fromEntries(cardMoments.map(moment => [moment, resolve(moment)])) }
  }
  const live = createLiveFeed({
    current, project, peers, serial,
    decisions: {
      read: id => decisions.get(id),
      write: (id, value) => decisions.put(id, value),
      template: id => templates(id).resolve('decision'),
      scope: (id, taskId) => scopeOf(bookOf(id), taskId),
    },
  })

  async function save(before: TaskBook, next: TaskBook) {
    if (before === next) return
    await boards.put(before.sessionId, next)
    live.changed(before.sessionId)
  }

  // Reconcile orphaned runs even when their worker was evicted from the bounded session ledger.
  async function recover() {
    for (const [id, book] of boards.entries?.() ?? []) {
      if (book.sessionId !== id) continue
      const cutoff = lastObservation(data, id)
      let next = book
      for (const task of book.tasks) {
        for (const run of task.runs ?? []) {
          if (run.status !== 'running') continue
          const row = sessions.get(id)?.workers?.find(worker => worker.id === run.agentId && worker.startedAt === run.startedAt)
          const worker = row && row.status !== 'running' ? row : { id: run.agentId, status: 'aborted' }
          next = settleTask(next, { ...worker, runId: run.runId }, book.turn, Math.max(run.startedAt, row?.endedAt ?? cutoff))
        }
      }
      if (next !== book) await boards.put(id, next)
    }
  }

  // Already inside the same root-session queue as the worker ledger mutation.
  async function recordWorker(id: string, worker: WorkerRecord, runId: string | undefined, start: boolean, taskId?: string) {
    const book = bookOf(id)
    const parent = current(id)
    const turn = parent ? rootTurn(parent) : book.turn
    const resident = runs.get(worker.id)
    if (start && resident && resident.runId === runId) resident.turn = turn
    const run = { ...worker, runId }
    let next = start ? dispatchTask(book, run, turn, taskId, worker.startedAt) : book
    if (worker.status !== 'running') next = settleTask(next, run, turn, worker.endedAt)
    await save(book, next)
    if (next === book) live.changed(id)
  }

  async function tasks(agent: Agent, input: unknown, signal: AbortSignal) {
    const parent = owner(agent)
    if (!parent) throw new Error('A live Nexus agent is required')
    const sessionId = parent.id
    return serial(sessionId, async () => {
      signal.throwIfAborted()
      if (owner(agent) !== parent) throw new Error('Agent is no longer bound to this session')
      const book = bookOf(sessionId)
      const names = new Map(Object.entries(book.agentNames ?? {}))
      for (const row of sessions.get(sessionId)?.workers ?? []) names.set(row.id, row.name)
      for (const run of runs.values()) if (run.parent === parent) names.set(run.id, run.name)
      for (const id of names.keys()) {
        const live = ctx.agents.get(id)
        if (live && (runs.get(id)?.child !== live || runs.get(id)?.parent !== parent)) names.delete(id)
      }
      const { book: next, result } = runTaskCommand(book, {
        agentId: agent.id, sessionId, turn: rootTurn(parent),
        workerIds: [...names.keys()], workerNames: Object.fromEntries([...names].map(([id, name]) => [name, id])),
      }, input)
      await save(book, next)
      return result
    })
  }

  function clear(id: string) {
    monitor.clear(id)
    live.clear(id)
    return flush(id)
  }
  ctx.on('agent/status', ({ agent, status }) => {
    if (status !== 'idle' || current(agent.id) !== agent) return
    live.changed(agent.id, false)
    return flush(agent.id)
  })
  ctx.on('domain/changed', change => {
    if (change.domain === 'workspace') live.membershipChanged()
  })
  ctx.on('workspace/session-deleted', async ({ sessionIds }) => {
    for (const id of sessionIds) {
      monitor.clear(id)
      live.clear(id)
      clearTimeout(timers.get(id))
      timers.delete(id)
      pending.delete(id)
      await serial(id, async () => {
        for (const table of [boards, activities, decisions, sessions]) await table.delete(id)
      })
    }
  })

  return {
    live, recover, restore, clear, bookOf, tasks, recordWorker,
    template: (id: string) => templates(id).resolve('final'),
    deliver(agent: Agent, input: unknown) {
      const { id } = agent
      restore(id)
      const book = bookOf(id)
      const activity = snapshot(id)
      return assembleCard(templates(id).resolve('final'), input, activity, workData(titleOf(agent, book), book, activity))
    },
    async dispose() {
      live.dispose()
      await Promise.all([...pending.keys()].map(flush))
    },
  }
}
