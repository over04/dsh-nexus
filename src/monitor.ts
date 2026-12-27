import { activityLimits, fileKind, isActivity } from './activity.ts'
import type { Activity, ActivityEvent, ActivityFile, ActivityWorker, FileStatus } from './activity.ts'
import { normalPath, pathKey } from './file-path.ts'
import type { Agent } from './host.ts'
import { defaultBoard, isBoardConfig, isPhaseName } from './phases.ts'
import type { TaskBook } from './tasks.ts'
import type { BoardConfig } from './phases.ts'

interface OpenCall { event: ActivityEvent; masked?: boolean }

interface Run {
  readonly agent?: Agent
  readonly name: string
  readonly token: symbol
  readonly arguments: unknown
  readonly host?: { readonly cwd: string }
}

export interface MonitorHost {
  on(key: 'tools/execute', listener: (run: Run, next: () => Promise<unknown>) => Promise<unknown>): void
  on(key: 'tools/result', listener: (run: Run, result: unknown) => void): void
  on(key: 'agent/inbox/claimed', listener: (event: { agent: Agent; turn: number; message: { source: { kind: string } } }) => void): void
  on(key: 'agent/disposed', listener: (event: { agent: Agent }) => void): void
  get?(key: 'jobs'): {
    get(id: string, owner: string): unknown
    events?: { subscribe(filter: { owners: 'scope' }, listen: (event: unknown) => void): () => void }
  } | undefined
}

const { events: maxEvents, files: maxFiles, pathChars: maxPathChars, workers: maxWorkers } = activityLimits
const maxOpen = 128

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function label(value: unknown): string {
  return typeof value === 'string' ? value.slice(0, 160).replace(/[\x00-\x1f\x7f]/g, ' ').trim() : ''
}

const observedTools = new Set([
  'write', 'edit', 'apply_patch', 'str_replace_editor',
  'read', 'read_image', 'glob', 'grep', 'file_search', 'skill', 'web_search', 'web_fetch', 'research',
  'advanced_search', 'platform_search', 'domain_search', 'multi_search', 'video_search', 'cache_search',
  'free_search_test', 'user_terminal_read', 'user_terminal_list', 'ssh_list', 'find_inspiration',
  'scholar_citations', 'scholar_fulltext', 'weather', 'cordis_inspect', 'terminal_read', 'terminal_list',
])

type Action = Pick<ActivityEvent, 'label' | 'verification'> & { masked?: boolean }
const verifyTask = /^(?:tests?|spec|build|check|lint|verify|validate|smoke|type[-_]?check|e2e|coverage|ci:test)(?:[.:_-][\w:.-]+)?$/
const runner = /^(?:jest|vitest|mocha|ava|pytest|tox|playwright|cypress|tsc|vue-tsc|tsgo|eslint|mypy|pyright|ctest|javac|xcodebuild|swiftlint|shellcheck|ruff)$/
const packageRunner = /^(?:npm|pnpm|yarn|bun|npx|bunx)$/
const buildTool = /^(?:go|cargo|make|cmake|gradlew?|mvnw?|dotnet|deno|swift|vite|ng|next|nx|turbo|uv)$/

// Keep only a command head, never raw scripts, stdin, environment values or output.
function commandPart(part: string): Action | undefined {
  const words = part.trim().split(/\s+/)
  if (words[0] === 'env') words.shift()
  while (/^\w+=/.test(words[0])) words.shift()
  const head = words.shift()?.split(/[\\/]/).pop()?.toLowerCase().replace(/\.exe$/, '')
  if (!head || !/^[\w.+-]{1,64}$/.test(head)) return
  const test = (name: string): Action => ({ label: label(name), verification: true })
  if (/^(?:--version|--help|-h|-v)$/.test(words[0])) return { label: head }
  if (runner.test(head)) return test(head)
  if (packageRunner.test(head)) {
    while (words[0]?.startsWith('-')) {
      const flag = words.shift()!
      if (/^(?:--filter|--dir|-C|-F|--prefix|--workspace)$/.test(flag) || (flag === '-w' && head === 'npm')) words.shift()
    }
    const prefix = /^(?:run|run-script|exec|x)$/.test(words[0]) ? ` ${words.shift()}` : ''
    if (verifyTask.test(words[0]) || runner.test(words[0])) return test(`${head}${prefix} ${words[0]}`)
  }
  if (buildTool.test(head) && (verifyTask.test(words[0]) || /^(?:--build|clippy|compile)$/.test(words[0]))) return test(`${head} ${words[0]}`)
  if (/^(?:node|nodejs|tsx|bun|deno|python[\d.]*|bash|sh|ruby|php)$/.test(head)) {
    if ((/^(?:node|nodejs|tsx)$/.test(head) && /^(?:--test|--check|-c)$/.test(words[0]))
      || (/^(?:sh|bash)$/.test(head) && words[0] === '-n')) return test(`${head} ${words[0]}`)
    if (words[0] === '-m' && /^(?:unittest|pytest|compileall|py_compile|mypy)$/.test(words[1])) return test(`${head} -m ${words[1]}`)
    if (words[0] && !words[0].startsWith('-') && fileKind(words[0]) === 'test') return test(`${head} ${label(words[0])}`)
  }
  return { label: head }
}

function commandAction(input: unknown): Action | undefined {
  if (typeof input !== 'string') return
  const command = input.slice(0, 4096).trim().replace(/;$/, '').replace(/'[^']*'|"[^"]*"/g, '…')
  const parts = command.split(/&&|[&|;\n]/).map(commandPart)
  const check = parts.find(p => p?.verification)
  // A script, pipeline, or fallback can hide a failing command behind exit 0.
  if (check) return { ...check, masked: input.length > 4096 || /[&|;\n]/.test(command.replaceAll('&&', '')) }
  return parts.find(Boolean)
}

function observation(name: string, args: Record<string, unknown>): Action | undefined {
  if (name === 'bash' || name === 'pwsh') return commandAction(args.command)
  if (observedTools.has(name)) return { label: label(args.file_path ?? args.path) || name }
}

type Outcome = NonNullable<ActivityEvent['outcome']>

// The recovery clock is not evidence of work. Only use timestamps committed before interruption.
export function lastSample(saved?: Activity) {
  if (!saved) return 0
  let at = Math.max(saved.sampledAt ?? 0, saved.startedAt ?? 0)
  for (const event of saved.events) at = Math.max(at, event.end ?? event.start)
  for (const worker of saved.workers) at = Math.max(at, worker.endedAt ?? worker.startedAt)
  for (const turn of saved.turns ?? []) at = Math.max(at, turn.startedAt)
  return at
}

function newSession(saved?: Activity) {
  const files = saved?.files ?? []
  // The saved durations already include all elapsed time through sampledAt. Tokens
  // and jobs do not survive restart, so never resume an old call against the new clock.
  const until = lastSample(saved)
  const cutoff = (start: number) => Math.max(start, until)
  const phases: ActivityEvent[] = [], tools: ActivityEvent[] = []
  for (const event of saved?.events ?? []) {
    if (event.phase) {
      phases.push({ ...event, end: event.end ?? Math.max(event.start, saved?.sampledAt ?? until) })
    } else {
      tools.push(event.end === undefined ? { ...event, outcome: 'unknown', end: cutoff(event.start) } : { ...event })
    }
  }
  const workers = (saved?.workers ?? []).map(worker => worker.status === 'running'
    ? { ...worker, status: 'aborted' as const, endedAt: cutoff(worker.startedAt) } : { ...worker })
  return {
    startedAt: saved?.startedAt ?? saved?.events[0]?.start ?? Date.now(), truncated: !!saved?.truncated,
    turns: (saved?.turns ?? []).map(turn => ({ ...turn })), phases, tools, workers,
    files: new Map<string, ActivityFile>(files.map(file => [file.path, structuredClone(file)])),
    fileChanges: files.reduce((sum, file) => sum + (file.changes?.length ?? 0), 0),
    pathChars: files.reduce((sum, file) => sum + file.path.length, 0),
    open: new Map<symbol | string, OpenCall>(),
    active: new Map<string, ActivityEvent & { phase: string }>(),
    counts: { ...saved?.counts }, durations: { ...saved?.durations },
    passed: saved?.passed ?? 0, failed: saved?.failed ?? 0, pending: saved?.pending ?? 0,
  }
}
type Session = ReturnType<typeof newSession>

function appendTool(session: Session, event: ActivityEvent) {
  if (session.tools.length >= maxEvents) {
    // At most maxOpen calls are live, so a settled call is always available.
    session.tools.splice(session.tools.findIndex(row => row.end !== undefined), 1)
    session.truncated = true
  }
  session.tools.push(event)
}

function closePhase(session: Session, agentId: string, at: number) {
  const event = session.active.get(agentId)
  if (!event) return false
  event.end = Math.max(event.start, at)
  session.durations[event.phase] += event.end - event.start
  session.active.delete(agentId)
  return true
}

function addFile(session: Session, call: OpenCall, path: unknown, status?: FileStatus, cwd?: string, created = status === 'A') {
  if (typeof path !== 'string' || !path || /[\x00-\x1f\x7f]/.test(path)) return
  const { agentId, taskId } = call.event
  const actual = cwd ? normalPath(path, cwd) : path
  const key = pathKey(normalPath(actual))
  const kind = fileKind(actual)
  let existing = session.files.get(key)
  if (!existing) {
    if (session.files.size >= maxFiles || actual.length > 4096 || session.pathChars + actual.length > maxPathChars) {
      session.truncated = true
      return
    }
    session.pathChars += actual.length
  }
  let changes = existing?.changes ?? []
  if (changes.length >= activityLimits.changesPerFile) {
    changes = changes.slice(1)
    session.fileChanges--
    session.truncated = true
  } else if (session.fileChanges >= activityLimits.fileChanges) {
    let oldest: [string, ActivityFile] | undefined
    for (const item of session.files) {
      const first = item[1].changes?.[0]
      if (first && (!oldest || first.at < oldest[1].changes![0].at)) oldest = item
    }
    if (oldest) {
      const [oldKey, file] = oldest
      const { changes: history, ...old } = file
      const remaining = history!.slice(1)
      session.files.set(oldKey, remaining.length ? { ...old, changes: remaining } : old)
      if (oldKey === key) { existing = session.files.get(key); changes = remaining }
      session.fileChanges--
      session.truncated = true
    }
  }
  const change = { at: Date.now(), agentId, ...(taskId ? { taskId } : {}), ...(status ? { status } : {}) }
  session.files.set(key, { path: existing?.path ?? actual, created: created || !!existing?.created, kind,
    agentId, ...(taskId ? { taskId } : {}), changes: [...changes, change] })
  session.fileChanges++
}

// `changes` holds only committed effects, even for a move whose source removal failed.
function patchOutcome(session: Session, call: OpenCall, value: unknown): Outcome {
  if (!record(value) || value.phase !== 'commit' || !Array.isArray(value.operations)) return 'unknown'
  let complete = !value.cancelled
  for (const op of value.operations) {
    if (!record(op) || op.status !== 'completed') complete = false
    if (!record(op) || !(op.status === 'completed' || (op.status === 'failed' && op.kind === 'move')) || !Array.isArray(op.changes)) continue
    for (const change of op.changes) {
      if (!record(change) || change.before === change.after) continue
      const status = change.before === null && typeof change.after === 'string' ? 'A'
        : typeof change.before === 'string' && change.after === null ? 'D'
        : typeof change.before === 'string' && typeof change.after === 'string' ? 'M' : undefined
      addFile(session, call, change.path, status, undefined, op.kind === 'add' && status === 'A')
    }
  }
  return complete ? 'passed' : 'failed'
}

function exitOutcome(value: Record<string, unknown>, masked?: boolean): Outcome {
  if (value.timedOut || value.aborted || value.signal || value.stopped !== undefined
    || (record(value.sandbox) && (value.sandbox.denied || value.sandbox.runnerFailed))) return 'failed'
  if (!Number.isInteger(value.exitCode)) return 'unknown'
  return value.exitCode !== 0 ? 'failed' : masked ? 'unknown' : 'passed'
}

function toolOutcome(session: Session, call: OpenCall, run: Run, result: unknown): Outcome {
  if (!record(result) || typeof result.isError !== 'boolean') return 'unknown'
  if (result.isError) return 'failed'
  const { value } = result
  const { tool } = call.event
  if (tool === 'bash' || tool === 'pwsh') {
    return record(value) && value.kind === 'foreground' ? exitOutcome(value, call.masked) : 'unknown'
  }
  if (tool === 'apply_patch') return patchOutcome(session, call, value)
  if ((tool === 'write' || tool === 'edit') && record(value) && value.before !== value.after) {
    addFile(session, call, value.path, tool === 'write' && value.operation === 'create' ? 'A' : 'M')
  }
  if (tool === 'str_replace_editor' && record(run.arguments) && run.arguments.command !== 'view') {
    const command = run.arguments.command
    const status = command === 'create' ? 'A' : command === 'str_replace' || command === 'insert' ? 'M' : undefined
    addFile(session, call, run.arguments.path, status, run.host?.cwd ?? run.agent?.session?.header?.cwd)
  }
  return 'passed'
}

function finish(session: Session, key: symbol | string, call: OpenCall, outcome: Outcome, end = Date.now()) {
  session.open.delete(key)
  const event = call.event
  event.end = Math.max(event.start, end)
  event.outcome = outcome
  if (event.verification && outcome !== 'unknown') {
    session[outcome]++
    session.pending--
  }
}

function project(coordinatorId: string, session: Session, workers: ActivityWorker[], board: BoardConfig): Activity {
  const sampledAt = Date.now()
  const counts = Object.fromEntries(board.phases.map(({ name }) => [name, 0]))
  const durations = { ...counts }
  // Keep historical reports, never unused definitions left by a previous snapshot.
  for (const [name, count] of Object.entries(session.counts)) {
    if (!count) continue
    counts[name] = count
    durations[name] = session.durations[name]
  }
  for (const event of session.active.values()) durations[event.phase] += Math.max(0, sampledAt - event.start)
  const roster = new Map(session.workers.map(worker => [worker.id, worker]))
  for (const worker of workers) roster.set(worker.id, worker)
  return {
    coordinatorId, sampledAt, startedAt: session.startedAt, counts, durations,
    passed: session.passed, failed: session.failed, pending: session.pending,
    turns: session.turns.map(turn => ({ ...turn })),
    events: [...session.phases, ...session.tools].sort((a, b) => a.start - b.start).map(event => ({ ...event })),
    files: Array.from(session.files.values(), file => structuredClone(file)),
    workers: [...roster.values()].slice(-maxWorkers).map(({ id, name, label: title, status, startedAt, endedAt }) => ({
      id, name: label(name), label: label(title), status, startedAt, ...(endedAt === undefined ? {} : { endedAt }),
    })),
    ...(session.truncated || roster.size > maxWorkers ? { truncated: true } : {}),
  }
}

export function createMonitor(
  ctx: MonitorHost, rootOf: (agent: Agent) => string | undefined, changed: (rootId: string) => void = () => {},
  config?: (rootId: string) => BoardConfig | undefined, taskOf?: (agent: Agent) => string | undefined,
  turnOf?: (agent: Agent) => number,
) {
  const sessions = new Map<string, Session>()
  const owners = new Map<string, string>()
  const jobs = ctx.get?.('jobs')

  function notify(id: string) {
    try { changed(id) } catch { /* Delivery must not affect the observed call. */ }
  }
  function locate(agent: Agent) {
    try { return rootOf(agent) } catch { return undefined }
  }
  function boardFor(id: string) {
    try {
      const selected = config?.(id)
      return isBoardConfig(selected) ? selected : defaultBoard
    } catch { return defaultBoard }
  }
  function endPhase(rootId: string, agentId: string) {
    const session = sessions.get(rootId)
    if (session && closePhase(session, agentId, Date.now())) notify(rootId)
  }
  function closeMissingPhases(sessionId: string) {
    const session = sessions.get(sessionId)
    if (!session?.active.size) return
    const names = new Set(boardFor(sessionId).phases.map(({ name }) => name))
    const at = Date.now(), active = session.active.size
    for (const [agentId, { phase }] of session.active) {
      if (!names.has(phase)) closePhase(session, agentId, at)
    }
    if (active !== session.active.size) notify(sessionId)
  }

  // Called only after the task revision has been authorized and saved. A phase belongs to its
  // reporter, not to all owners of the same task. A bare status or progress update never opens one.
  function recordTasks(before: TaskBook, next: TaskBook) {
    const id = next.sessionId
    const entry = next.history.at(-1)
    if (!entry || before.sessionId !== id || entry.revision <= before.revision) return
    const { actorId, changes, turn, at, reportedPhase } = entry
    const task = changes[0]
    if (!task) return
    const phase = entry.action === 'update' && isPhaseName(reportedPhase) ? reportedPhase : undefined
    const session = sessions.get(id) ?? newSession()
    let updated = false
    for (const [agentId, event] of session.active) {
      const node = changes.find(row => row.id === event.taskId)
      const settled = entry.action === 'settle' && agentId === actorId
      const stopped = node && (!node.owners.includes(agentId) || node.doneBy?.includes(agentId)
        || node.status === 'pending' || node.status === 'completed' || node.status === 'cancelled' || node.status === 'merged'
        || (node.status === 'blocked' && (!node.blockedBy || node.blockedBy.includes(id) || node.blockedBy.includes(agentId))))
      const switched = agentId === actorId && phase !== undefined && (task.id !== event.taskId || phase !== event.phase)
      if (settled || stopped || switched) {
        closePhase(session, agentId, at)
        updated = true
      }
    }
    if (phase && !session.active.has(actorId)) {
      const event = { agentId: actorId, taskId: task.id, turn, phase, tool: 'nexus_tasks', label: label(task.title), start: at }
      session.startedAt = Math.min(session.startedAt, at)
      session.counts[phase] = (session.counts[phase] ?? 0) + 1
      session.durations[phase] ??= 0
      session.active.set(actorId, event)
      session.phases.push(event)
      sessions.set(id, session)
      owners.set(actorId, id)
      updated = true
    }
    if (updated) notify(id)
  }

  function clear(id: string) {
    const session = sessions.get(id)
    if (!session) return
    if (session.open.size || session.active.size) {
      for (const [token, call] of session.open) finish(session, token, call, 'unknown')
      for (const agentId of session.active.keys()) closePhase(session, agentId, Date.now())
      notify(id)
    }
    sessions.delete(id)
    for (const [owner, root] of owners) if (root === id) owners.delete(owner)
  }

  // An idle parent can start a new DSH turn on a child's notice, not a new user request.
  ctx.on('agent/inbox/claimed', ({ agent, message, turn }) => {
    if (message.source.kind !== 'user' || locate(agent) !== agent.id) return
    const session = sessions.get(agent.id) ?? newSession()
    if ((session.turns.at(-1)?.turn ?? 0) >= turn) return
    if (session.turns.length >= maxEvents) { session.turns.shift(); session.truncated = true }
    session.turns.push({ turn, startedAt: Date.now() })
    sessions.set(agent.id, session)
    notify(agent.id)
  })

  // PTC bindings and direct tools have distinct invocation tokens. No run_code source parsing.
  ctx.on('tools/execute', (run, next) => {
    const { agent, token } = run
    if (!agent || typeof token !== 'symbol' || run.name === 'run_code') return next()
    const id = locate(agent)
    if (!id) return next()
    const args = record(run.arguments) ? run.arguments : {}
    const action = observation(run.name, args)
    if (!action) return next()
    const session = sessions.get(id) ?? newSession()
    if (session.open.has(token)) return next()
    if (session.open.size >= maxOpen) {
      session.truncated = true
      return next()
    }
    sessions.set(id, session)
    owners.set(agent.id, id)
    const { masked, ...details } = action
    // The human input markers are distinct from the root turn that owns a worker activation.
    const turn = turnOf?.(agent) ?? session.turns.at(-1)?.turn ?? 0
    const event: ActivityEvent = { ...details, start: Date.now(), turn, tool: run.name, agentId: agent.id }
    try {
      const task = session.active.get(agent.id)?.taskId ?? taskOf?.(agent)
      if (task) event.taskId = task
    } catch { /* No attribution is better than an ambiguous task. */ }
    session.open.set(token, { event, masked })
    appendTool(session, event)
    if (event.verification) session.pending++
    notify(id)
    return next()
  })

  function settleJob(job: unknown) {
    if (!record(job) || typeof job.id !== 'string' || typeof job.owner !== 'string') return
    const root = owners.get(job.owner)
    if (!root) return
    const session = sessions.get(root)
    const call = session?.open.get(job.id)
    if (!session || !call || call.event.agentId !== job.owner || call.event.tool !== job.kind) return
    if (job.status === 'running' || job.status === 'stopping') return
    const outcome = job.status === 'completed' ? exitOutcome(job, call.masked) : 'failed'
    finish(session, job.id, call, outcome, typeof job.finishedAt === 'number' ? job.finishedAt : Date.now())
    notify(root)
  }
  // Both this subscription and the Cordis listeners belong to the plugin effect scope.
  jobs?.events?.subscribe({ owners: 'scope' }, event => {
    if (record(event) && event.type === 'settled') settleJob(event.job)
  })

  ctx.on('tools/result', (run, result) => {
    const id = run.agent && owners.get(run.agent.id)
    if (!id) return
    const session = sessions.get(id)
    const call = session?.open.get(run.token)
    if (!session || !call || call.event.agentId !== run.agent?.id) return
    const value = record(result) && result.isError === false ? result.value : undefined
    if (jobs?.events && (run.name === 'bash' || run.name === 'pwsh') && record(value)
      && (value.kind === 'background' || value.kind === 'promoted') && typeof value.jobId === 'string') {
      // A fast job may already have settled before tools/result.
      let job: unknown
      try { job = jobs.get(value.jobId, call.event.agentId) } catch { /* Unknown is not a pass. */ }
      if (record(job) && job.id === value.jobId && job.owner === call.event.agentId && job.kind === run.name) {
        session.open.delete(run.token)
        session.open.set(value.jobId, call)
        settleJob(job)
        return
      }
    }
    finish(session, run.token, call, toolOutcome(session, call, run, result))
    notify(id)
  })

  ctx.on('agent/disposed', ({ agent }) => {
    if (sessions.has(agent.id)) return clear(agent.id)
    const id = owners.get(agent.id)
    if (!id) return
    owners.delete(agent.id)
    const session = sessions.get(id)
    if (!session) return
    closePhase(session, agent.id, Date.now())
    for (const [key, call] of session.open) {
      if (call.event.agentId === agent.id) finish(session, key, call, 'unknown')
    }
    notify(id)
  })

  return {
    clear, recordTasks, endPhase, closeMissingPhases,
    hasPhase(rootId: string, agentId: string) { return !!sessions.get(rootId)?.active.has(agentId) },
    restore(rootId: string, saved: Activity) {
      if (sessions.has(rootId) || !isActivity(saved) || (saved.coordinatorId && saved.coordinatorId !== rootId)) return
      sessions.set(rootId, newSession(saved))
    },
    snapshot(rootId: string, workers: ActivityWorker[] = []): Activity {
      return project(rootId, sessions.get(rootId) ?? newSession(), workers, boardFor(rootId))
    },
  }
}
