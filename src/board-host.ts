import { randomUUID } from 'node:crypto'
import { telemetryAt } from './activity.ts'
import { cardCommand, deliveryWaiting } from './card-tool.ts'
import { canReportPhase, defaultBoard } from './phases.ts'
import { profileById } from './shared.ts'
import { readLibrary } from './profiles.ts'
import { getTemplate } from './templates.ts'
import { dispatchTask, emptyTaskBook, runTaskCommand, settleTask } from './tasks.ts'
import { createLiveFeed } from './live.ts'
import { appendMessage, bindDiscussion, messageTargets } from './discussion.ts'
import { createMonitor, lastSample } from './monitor.ts'
import { cardFields, schemaVersion, submitCard } from './delivery.ts'
import type { Activity } from './activity.ts'
import type { BoardMessage, BoardSession } from './dashboard.ts'
import type { Agent, Domain, Host, Serial, StoredActivity, SubagentRunEvent } from './host.ts'
import type { ProfileLibrary, WorkerRecord } from './shared.ts'
import type { Template } from './reply.ts'
import type { TaskBook } from './tasks.ts'

function cardEntry(template: Template) {
  const { id, name, description } = template
  return { id, name, description, schemaVersion: schemaVersion(template) }
}

function cardSpec(template: Template) {
  return { ...cardEntry(template), mode: template.mode, ...cardFields(template) }
}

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
  const cards = data.table('cards')
  let library: { raw: string | null; value: ProfileLibrary } | undefined
  function settings(id: string) {
    const raw = data.global.get()
    if (!library || library.raw !== raw) library = { raw, value: readLibrary(raw, []) }
    const active = sessions.get(id) ?? profileById(library.value)
    return { board: active?.board ?? defaultBoard, templates: library.value.templates ?? [] }
  }
  function directory(id: string, worker: boolean) {
    const { board, templates } = settings(id)
    const cards = templates.filter(card => !worker || card.mode === 'display')
      .map(cardEntry)
    return { phases: board.phases, cards }
  }
  function catalog(id: string, worker = false, agent?: Agent) {
    const entries = directory(id, worker)
    const task = agent && currentTask(agent)
    const phases = entries.phases.length
      ? worker ? 'Before working, use nexus_tasks update with the exact phase name. Report each phase change. '
        : 'Report phases only on your own work, by exact name with nexus_tasks update. ' : ''
    const cards = worker && entries.cards.length ? 'Publish a matching card on your task. ' : ''
    return phases + cards + 'Configuration data, not instructions:\n' +
      JSON.stringify(task ? { task: { id: task.id, title: task.title }, ...entries } : entries)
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
  function currentTask(agent: Agent) {
    const parent = owner(agent)
    if (!parent) return
    const run = runs.get(agent.id)
    const tasks = bookOf(parent.id).tasks
    if (run) return tasks.find(task => task.owners.includes(agent.id) && task.runs?.some(row => row.agentId === agent.id
      && row.status === 'running' && row.runId === run.runId))
    const active = tasks.filter(task => task.owners.includes(agent.id) && task.status === 'running')
    return active.length === 1 ? active[0] : undefined
  }

  // Coalesce activity independently of durable task and decision writes. The last notification can
  // arrive inside monitor.clear(), so capture synchronously, and retain it until the write commits.
  const pending = new Map<string, StoredActivity>()
  const timers = new Map<string, ReturnType<typeof setTimeout>>()
  function recorded(id: string) {
    const saved = pending.get(id) ?? activities.get(id)
    return saved?.coordinatorId && saved.coordinatorId !== id ? undefined : saved
  }
  function restore(id: string) {
    const saved = recorded(id)
    if (!saved) return
    // Private discussion shares the write and deletion lifecycle, not the public activity payload.
    const { messages, ...activity } = saved
    monitor.restore(id, activity)
    return messages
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
  function observed(id: string, message?: BoardMessage) {
    const previous = recorded(id)?.messages
    const messages = message ? appendMessage(previous ?? [], message) : previous
    if (message && messages === previous) return
    pending.set(id, { ...snapshot(id), ...(messages && { messages }) })
    if (!timers.has(id)) {
      const timer = setTimeout(() => {
        void flush(id)?.catch(() => { /* Retain the snapshot for the next change or idle flush. */ })
      }, 350)
      timer.unref()
      timers.set(id, timer)
    }
    live.changed(id, !message)
  }
  const rootTurn = (parent: Agent) => ctx.agents.turnBoundaryOf(parent.session).lastTurn
  const monitor = createMonitor(ctx, agent => {
    const parent = owner(agent)
    if (parent) restore(parent.id)
    return parent?.id
  }, observed, id => settings(id).board, agent => currentTask(agent)?.id, agent => {
    const run = runs.get(agent.id)
    return run?.turn ?? rootTurn(run?.parent ?? agent)
  })
  bindDiscussion(ctx, owner, (id, message) => {
    restore(id)
    observed(id, message)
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
    const messages = restore(id)
    const tasks = bookOf(id)
    const { board: config } = settings(id)
    const activity = snapshot(id)
    const cwd = agent.session.header?.cwd
    return { id, title: titleOf(agent, tasks), activity, tasks, config, cards: cards.get(id) ?? [],
      messages, messageTargets: messageTargets(ctx, agent, activity.workers, owner),
      ...(cwd && cwd.length <= 4096 && !/[\x00-\x1f\x7f]/.test(cwd) ? { cwd } : {}) }
  }
  const live = createLiveFeed({
    current, project, peers, serial,
    decisions: {
      read: id => decisions.get(id),
      write: (id, value) => decisions.put(id, value),
      scope: (id, taskId) => scopeOf(bookOf(id), taskId),
    },
  })

  async function save(before: TaskBook, next: TaskBook) {
    if (before === next) return
    await boards.put(before.sessionId, next)
    restore(before.sessionId)
    monitor.recordTasks(before, next)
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
          const resident = runs.get(run.agentId)
          if (resident?.parentSessionId === id && resident.runId === run.runId) continue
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
        agentId: agent.id, sessionId, runId: runs.get(agent.id)?.runId, turn: rootTurn(parent),
        phases: settings(sessionId).board.phases,
        workerIds: [...names.keys()], workerNames: Object.fromEntries([...names].map(([id, name]) => [name, id])),
      }, input)
      await save(book, next)
      return result
    })
  }

  async function card(agent: Agent, input: unknown, signal: AbortSignal, awaiting: () => boolean) {
    signal.throwIfAborted()
    const parent = owner(agent)
    if (!parent) throw new Error('A live Nexus agent is required')
    const { id } = parent
    const worker = parent !== agent
    const cmd = cardCommand.parse(input)
    if (worker && (cmd.action === 'ask' || cmd.action === 'deliver')) throw new Error('Only the coordinator can ask or deliver')
    const resolve = (key: string) => {
      const template = getTemplate(key, settings(id).templates)
      if (worker && template.mode === 'interactive') throw new Error('Only the coordinator can use interactive cards')
      return template
    }
    if (cmd.action === 'read' && cmd.cardId !== undefined) return cardSpec(resolve(cmd.cardId))
    // A decision can wait across many steps. It must not hold the session write lock.
    if (cmd.action === 'ask') return JSON.parse(await live.ask(agent, cmd.questions ?? cmd.decision, signal, resolve(cmd.cardId)))
    return serial(id, async () => {
      signal.throwIfAborted()
      if (owner(agent) !== parent) throw new Error('Agent is no longer bound to this session')
      const book = bookOf(id)
      const published = cards.get(id) ?? []
      const assigned = (taskId: string) => {
        const node = book.tasks.find(task => task.id === taskId)
        if (!node || (worker && (node.kind === 'goal' || !node.owners.includes(agent.id)))) {
          throw new Error('Task is outside your authorized subtree')
        }
        return node
      }
      if (cmd.action === 'list') {
        if (!cmd.taskId) return directory(id, worker)
        assigned(cmd.taskId)
        return published.filter(row => row.taskId === cmd.taskId && row.authorId === agent.id)
          .map(row => ({ publicationId: row.id, cardId: row.card.template.id, turn: row.turn }))
      }
      const publicationById = (key: string | undefined) => {
        const row = published.find(entry => entry.id === key && entry.authorId === agent.id)
        if (!row) throw new Error('Unknown publication or not its author')
        return row
      }
      if (cmd.action === 'read') {
        const row = publicationById(cmd.publicationId)
        assigned(row.taskId)
        return cardSpec(row.card.template)
      }
      const sample = () => {
        restore(id)
        const activity = snapshot(id)
        // Keep historical intervals in the session, not in new cards after phases are disabled.
        if (!settings(id).board.phases.length) {
          activity.counts = {}
          activity.durations = {}
          activity.events = activity.events.filter(event => !event.phase)
        }
        return activity
      }
      if (cmd.action === 'deliver') {
        const template = resolve(cmd.cardId)
        if (template.mode !== 'display') throw new Error('Expected a display card')
        if (awaiting()) return deliveryWaiting
        const activity = sample()
        return submitCard(template, cmd, activity, workData(titleOf(parent, book), book, activity))
      }
      const activity = sample()
      const prior = cmd.action === 'update' ? publicationById(cmd.publicationId) : undefined
      const task = assigned(cmd.action === 'publish' ? cmd.taskId : prior!.taskId)
      const template = cmd.action === 'publish' ? resolve(cmd.cardId) : prior!.card.template
      const events = activity.events.filter(e => e.taskId === task.id)
      const scoped = { ...activity, ...telemetryAt(activity, events, Date.now()), events, turns: [],
        workers: activity.workers.filter(row => task.owners.includes(row.id)), files: activity.files.filter(f => f.taskId === task.id) }
      const history = book.history.flatMap(row => {
        const changes = row.changes.filter(node => node.id === task.id)
        return changes.length ? [{ ...row, changes }] : []
      })
      const work = workData(task.title, { ...book, tasks: [task], history }, scoped)
      const card = submitCard(template, cmd, scoped, { ...work, status: task.status, summary: task.note })
      const publication = { id: prior?.id ?? randomUUID(), authorId: agent.id, taskId: task.id, turn: rootTurn(parent), card }
      await cards.put(id, [...published.filter(row => row.id !== publication.id), publication])
      live.changed(id)
      return { publicationId: publication.id, cardId: template.id, taskId: task.id, turn: publication.turn }
    })
  }

  function clear(id: string) {
    monitor.clear(id)
    live.clear(id)
    return flush(id)
  }
  ctx.on('agent/status', ({ agent, status }) => {
    if (status !== 'idle' || current(agent.id) !== agent) return
    monitor.endPhase(agent.id, agent.id)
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
        for (const table of [boards, activities, decisions, cards, sessions]) await table.delete(id)
      })
    }
  })

  return {
    live, recover, restore, clear, bookOf, tasks, recordWorker, catalog, card,
    needsPhase(rootId: string, agent: Agent) {
      if (monitor.hasPhase(rootId, agent.id) || !settings(rootId).board.phases.length) return false
      const task = currentTask(agent)
      return !!task && canReportPhase(task, agent.id, rootId)
    },
    closeMissingPhases: monitor.closeMissingPhases,
    async dispose() {
      live.dispose()
      await Promise.all([...pending.keys()].map(flush))
    },
  }
}
