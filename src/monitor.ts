import { activityLimits, fileKind, isActivity } from './activity.ts'
import type { Activity, ActivityCheck, ActivityEvent, ActivityFile, ActivityWorker } from './activity.ts'
import type { Agent } from './host.ts'
import { defaultBoard, isBoardConfig, matchPhase } from './phases.ts'
import type { BoardConfig } from './phases.ts'
import { activityHints, beginCall, changedFile, finishCheck } from './verification.ts'
import type { OpenCall } from './verification.ts'

interface Run {
  readonly agent?: Agent
  readonly name: string
  readonly token: symbol
  readonly arguments: unknown
  readonly host?: { readonly id: string; readonly cwd: string }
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

const researchTools = new Set([
  'read', 'read_image', 'glob', 'grep', 'file_search', 'skill', 'web_search', 'web_fetch', 'research',
  'advanced_search', 'platform_search', 'domain_search', 'multi_search', 'video_search', 'cache_search',
  'free_search_test', 'user_terminal_read', 'user_terminal_list', 'ssh_list', 'find_inspiration',
  'scholar_citations', 'scholar_fulltext', 'weather', 'cordis_inspect', 'terminal_read', 'terminal_list',
])

type Action = Pick<ActivityEvent, 'phase' | 'label' | 'verification'> & { masked?: boolean }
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
  const read = (name: string): Action => ({ phase: 'research', label: name })
  const test = (name: string): Action => ({ phase: 'test', label: label(name), verification: true })
  if (/^(?:--version|--help|-h|-v)$/.test(words[0])) return read(head)
  if (/^(?:pwd|ls|dir|cat|head|tail|wc|du|df|stat|rg|grep|which|where|tree|type|file|diff|get-content|get-childitem)$/.test(head)) return read(head)
  if (head === 'git' && /^(?:status|log|diff|show|blame|ls-files|ls-tree|rev-parse|grep|describe)$/.test(words[0])) return read(`git ${words[0]}`)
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
  return { phase: 'execute', label: head }
}

function commandAction(input: unknown): Action | undefined {
  if (typeof input !== 'string') return
  const command = input.slice(0, 4096).trim().replace(/;$/, '').replace(/'[^']*'|"[^"]*"/g, '…')
  const parts = command.split(/&&|[&|;\n]/).map(commandPart)
  const check = parts.find(p => p?.verification)
  // A script, pipeline, or fallback can hide a failing command behind exit 0.
  if (check) return { ...check, masked: input.length > 4096 || /[&|;\n]/.test(command.replaceAll('&&', '')) }
  return parts.find(p => p?.phase === 'execute') ?? parts.find(Boolean)
}

function classify(name: string, args: Record<string, unknown>, board: BoardConfig): Action | undefined {
  const shell = name === 'bash' || name === 'pwsh'
  const command = shell && typeof args.command === 'string' ? args.command.trim() : undefined
  const path = args.file_path ?? args.path
  const paths = typeof path === 'string' ? [path] : []
  let inferred: Action | undefined
  if (shell) inferred = commandAction(command)
  else if (researchTools.has(name) || (name === 'str_replace_editor' && args.command === 'view')) {
    inferred = { phase: 'research', label: label(path) || name }
  } else if (name === 'write' || name === 'edit' || name === 'apply_patch' || name === 'str_replace_editor') {
    if (name === 'apply_patch' && typeof args.input === 'string') {
      for (const header of args.input.matchAll(/^\*\*\* (?:Add File|Update File|Move to|Delete File):[ \t]*(.+)$/gm)) {
        paths.push(header[1])
        if (paths.length >= maxFiles) break
      }
    }
    const testPath = paths.find(p => fileKind(p) === 'test')
    inferred = { phase: testPath ? 'test' : 'execute', label: label(testPath ?? paths[0]) || name }
  }
  const phase = matchPhase(board, name, command, paths, inferred?.phase)
  if (phase) return { label: name, ...inferred, phase }
}

type Outcome = NonNullable<ActivityEvent['outcome']>

function totals(saved?: Record<string, number>): Record<string, number> {
  return { research: 0, execute: 0, test: 0, ...saved }
}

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
  const events = (saved?.events ?? []).map(event => event.end === undefined
    ? { ...event, outcome: 'unknown' as const, end: cutoff(event.start) } : { ...event })
  const workers = (saved?.workers ?? []).map(worker => worker.status === 'running'
    ? { ...worker, status: 'aborted' as const, endedAt: cutoff(worker.startedAt) } : { ...worker })
  return {
    startedAt: saved?.startedAt ?? events[0]?.start ?? Date.now(), truncated: !!saved?.truncated,
    turns: (saved?.turns ?? []).map(turn => ({ ...turn })), events, workers,
    files: new Map<string, ActivityFile>(files.map(file => [file.path, { ...file }])),
    pathChars: files.reduce((sum, file) => sum + file.path.length, 0),
    checks: new Map<string, ActivityCheck>((saved?.checks ?? []).map(check => [check.key, { ...check }])),
    open: new Map<symbol | string, OpenCall>(),
    counts: totals(saved?.counts), durations: totals(saved?.durations),
    phaseNames: { ...saved?.phaseNames }, phaseColors: { ...saved?.phaseColors },
    passed: saved?.passed ?? 0, failed: saved?.failed ?? 0, pending: saved?.pending ?? 0,
  }
}
type Session = ReturnType<typeof newSession>

function addFile(session: Session, call: OpenCall, path: unknown, created: boolean) {
  if (typeof path !== 'string' || !path || /[\x00-\x1f\x7f]/.test(path)) return
  const { agentId, taskId } = call.event
  const kind = fileKind(path)
  changedFile(session, call, path, kind)
  const existing = session.files.get(path)
  if (!existing) {
    if (session.files.size >= maxFiles || path.length > 4096 || session.pathChars + path.length > maxPathChars) {
      session.truncated = true
      return
    }
    session.pathChars += path.length
  }
  session.files.set(path, { path, created: created || !!existing?.created, agentId, kind, ...(taskId ? { taskId } : {}) })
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
      addFile(session, call, change.path, op.kind === 'add' && change.before === null && typeof change.after === 'string')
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
    addFile(session, call, value.path, tool === 'write' && value.operation === 'create')
  }
  if (tool === 'str_replace_editor' && record(run.arguments) && run.arguments.command !== 'view') {
    addFile(session, call, run.arguments.path, run.arguments.command === 'create')
  }
  return 'passed'
}

function finish(session: Session, key: symbol | string, call: OpenCall, outcome: Outcome, end = Date.now()) {
  session.open.delete(key)
  const event = call.event
  event.end = Math.max(event.start, end)
  event.outcome = outcome
  session.durations[event.phase] += event.end - event.start
  finishCheck(session, call)
  if (event.verification && outcome !== 'unknown') {
    session[outcome]++
    session.pending--
  }
}

function project(coordinatorId: string, session: Session, workers: ActivityWorker[], board: BoardConfig): Activity {
  const sampledAt = Date.now()
  const counts = { ...session.counts }, durations = { ...session.durations }
  const phaseNames: Record<string, string> = {}, phaseColors: Record<string, string> = {}
  for (const { id, name, color } of board.phases) {
    phaseNames[id] = name
    phaseColors[id] = color
    counts[id] ??= 0
    durations[id] ??= 0
  }
  // Historical calls retain their classification even if the user deletes the rule.
  for (const phase of Object.keys(counts)) {
    if (!counts[phase] || Object.hasOwn(phaseNames, phase)) continue
    if (session.phaseNames[phase]) phaseNames[phase] = session.phaseNames[phase]
    if (session.phaseColors[phase]) phaseColors[phase] = session.phaseColors[phase]
  }
  const unconfirmed = new Set<string>()
  for (const { event, key } of session.open.values()) {
    durations[event.phase] += Math.max(0, sampledAt - event.start)
    if (key) unconfirmed.add(key)
  }
  const hints = activityHints(session, durations, board)
  const roster = new Map(session.workers.map(worker => [worker.id, worker]))
  for (const worker of workers) roster.set(worker.id, worker)
  return {
    coordinatorId, sampledAt, startedAt: session.startedAt, counts, durations, phaseNames, phaseColors,
    hints, warning: hints.length > 0, passed: session.passed, failed: session.failed, pending: session.pending,
    turns: session.turns.map(turn => ({ ...turn })), events: session.events.map(event => ({ ...event })),
    files: Array.from(session.files.values(), file => ({ ...file })),
    checks: [...session.checks.values()].filter(check => !unconfirmed.has(check.key)).map(check => ({ ...check })),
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
  function clear(id: string) {
    const session = sessions.get(id)
    if (!session) return
    if (session.open.size) {
      for (const [token, call] of session.open) finish(session, token, call, 'unknown')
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
    const board = boardFor(id)
    const args = record(run.arguments) ? run.arguments : {}
    const action = classify(run.name, args, board)
    if (!action) return next()
    const session = sessions.get(id) ?? newSession()
    if (session.open.has(token)) return next()
    if (session.open.size >= maxOpen) {
      session.truncated = true
      return next()
    }
    sessions.set(id, session)
    owners.set(agent.id, id)
    if (session.events.length >= maxEvents) {
      // With maxOpen < maxEvents there is always a settled event to discard.
      session.events.splice(session.events.findIndex(event => event.end !== undefined), 1)
      session.truncated = true
    }
    const { masked, ...details } = action
    // The human input markers are distinct from the root turn that owns a worker activation.
    const turn = turnOf?.(agent) ?? session.turns.at(-1)?.turn ?? 0
    const event: ActivityEvent = { ...details, start: Date.now(), turn, tool: run.name, agentId: agent.id }
    try {
      const task = taskOf?.(agent)
      if (task) event.taskId = task
    } catch { /* No attribution is better than an ambiguous task. */ }
    const phase = board.phases.find(row => row.id === event.phase)
    if (phase) {
      session.phaseNames[phase.id] = phase.name
      session.phaseColors[phase.id] = phase.color
    }
    session.open.set(token, beginCall(session, event, masked, board, args, run.host?.id ?? '',
      run.host?.cwd ?? agent.session?.header?.cwd ?? ''))
    session.events.push(event)
    session.counts[event.phase] = (session.counts[event.phase] ?? 0) + 1
    session.durations[event.phase] ??= 0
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
    for (const [key, call] of session.open) {
      if (call.event.agentId === agent.id) finish(session, key, call, 'unknown')
    }
    notify(id)
  })

  return {
    clear,
    restore(rootId: string, saved: Activity) {
      if (sessions.has(rootId) || !isActivity(saved) || (saved.coordinatorId && saved.coordinatorId !== rootId)) return
      sessions.set(rootId, newSession(saved))
    },
    snapshot(rootId: string, workers: ActivityWorker[] = []): Activity {
      return project(rootId, sessions.get(rootId) ?? newSession(), workers, boardFor(rootId))
    },
  }
}
