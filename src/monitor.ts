import { fileKind, testShareLimit, testStreakLimit } from './activity.ts'
import type { Activity, ActivityEvent, ActivityFile, ActivityWorker } from './activity.ts'
import type { Agent } from './host.ts'

interface Run {
  readonly agent?: Agent
  readonly name: string
  readonly token: symbol
  readonly arguments: unknown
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

const maxEvents = 384
const maxOpen = 128
const maxFiles = 512
const maxPathChars = 64 * 1024
const maxWorkers = 64

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function label(value: unknown): string {
  return typeof value === 'string' ? value.slice(0, 160).replace(/[\x00-\x1f\x7f]/g, ' ').trim() : ''
}

const researchTools = new Set([
  'read', 'read_image', 'glob', 'grep', 'file_search', 'skill', 'web_search', 'web_fetch', 'research',
  'advanced_search', 'platform_search', 'domain_search', 'multi_search', 'video_search', 'cache_search',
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

function classify(run: Run): Action | undefined {
  const args = record(run.arguments) ? run.arguments : {}
  if (run.name === 'bash' || run.name === 'pwsh') return commandAction(args.command)
  if (researchTools.has(run.name) || (run.name === 'str_replace_editor' && args.command === 'view')) {
    return { phase: 'research', label: label(args.file_path ?? args.path) || run.name }
  }
  let path = ''
  if (run.name === 'write' || run.name === 'edit') path = typeof args.file_path === 'string' ? args.file_path : ''
  else if (run.name === 'str_replace_editor' && typeof args.command === 'string' && /^(?:create|str_replace|insert)$/.test(args.command)) path = typeof args.path === 'string' ? args.path : ''
  else if (run.name === 'apply_patch' && typeof args.input === 'string') {
    for (const header of args.input.matchAll(/^\*\*\* (?:Add File|Update File|Move to|Delete File):[ \t]*(.+)$/gm)) {
      if (!path) path = label(header[1])
      if (fileKind(header[1]) === 'test') return { phase: 'test', label: label(header[1]) }
    }
  } else return
  return { phase: fileKind(path) === 'test' ? 'test' : 'execute', label: label(path) || run.name }
}

interface OpenCall { event: ActivityEvent; masked?: boolean }
type Outcome = NonNullable<ActivityEvent['outcome']>
function newRound(turn = 0) {
  return {
    turn, startedAt: Date.now(), truncated: false, pathChars: 0,
    events: [] as ActivityEvent[], files: new Map<string, ActivityFile>(),
    open: new Map<symbol | string, OpenCall>(),
    counts: { research: 0, execute: 0, test: 0 }, durations: { research: 0, execute: 0, test: 0 },
    passed: 0, failed: 0, pending: 0,
  }
}
type Round = ReturnType<typeof newRound>

function addFile(round: Round, agentId: string, path: unknown, created: boolean) {
  if (typeof path !== 'string' || !path || /[\x00-\x1f\x7f]/.test(path)) return
  const existing = round.files.get(path)
  if (existing) {
    existing.created ||= created
    existing.agentId = agentId
    return
  }
  if (round.files.size >= maxFiles || path.length > 4096 || round.pathChars + path.length > maxPathChars) {
    round.truncated = true
    return
  }
  round.pathChars += path.length
  round.files.set(path, { path, created, agentId, kind: fileKind(path) })
}

// `changes` holds only committed effects, even for a move whose source removal failed.
function patchOutcome(round: Round, agentId: string, value: unknown): Outcome {
  if (!record(value) || value.phase !== 'commit' || !Array.isArray(value.operations)) return 'unknown'
  let complete = !value.cancelled
  for (const op of value.operations) {
    if (!record(op) || op.status !== 'completed') complete = false
    if (!record(op) || !(op.status === 'completed' || (op.status === 'failed' && op.kind === 'move')) || !Array.isArray(op.changes)) continue
    for (const change of op.changes) {
      if (!record(change) || change.before === change.after) continue
      addFile(round, agentId, change.path, op.kind === 'add' && change.before === null && typeof change.after === 'string')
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

function toolOutcome(round: Round, call: OpenCall, run: Run, result: unknown): Outcome {
  if (!record(result) || typeof result.isError !== 'boolean') return 'unknown'
  if (result.isError) return 'failed'
  const { value } = result
  const { agentId, tool } = call.event
  if (tool === 'bash' || tool === 'pwsh') {
    return record(value) && value.kind === 'foreground' ? exitOutcome(value, call.masked) : 'unknown'
  }
  if (tool === 'apply_patch') return patchOutcome(round, agentId, value)
  if ((tool === 'write' || tool === 'edit') && record(value) && value.before !== value.after) {
    addFile(round, agentId, value.path, tool === 'write' && value.operation === 'create')
  }
  if (tool === 'str_replace_editor' && record(run.arguments) && run.arguments.command !== 'view') {
    addFile(round, agentId, run.arguments.path, run.arguments.command === 'create')
  }
  return 'passed'
}

function finish(round: Round, key: symbol | string, call: OpenCall, outcome: Outcome, end = Date.now()) {
  round.open.delete(key)
  const event = call.event
  event.end = Math.max(event.start, end)
  event.outcome = outcome
  round.durations[event.phase] += event.end - event.start
  if (event.verification && outcome !== 'unknown') {
    round[outcome]++
    round.pending--
  }
}

function warning(round: Round): boolean {
  const { research, execute, test } = round.counts
  if (test > (research + execute + test) * testShareLimit) return true
  const streaks = new Map<string, number>()
  for (const { agentId, phase } of round.events) {
    if (phase === 'test') streaks.set(agentId, (streaks.get(agentId) ?? 0) + 1)
    else streaks.delete(agentId)
  }
  return [...streaks.values()].some(n => n >= testStreakLimit)
}

function project(coordinatorId: string, round: Round, workers: ActivityWorker[]): Activity {
  const sampledAt = Date.now()
  const durations = { ...round.durations }
  for (const { event } of round.open.values()) durations[event.phase] += Math.max(0, sampledAt - event.start)
  const participants = new Set(round.events.map(event => event.agentId))
  const current = workers.filter(w => w.status === 'running' || w.startedAt >= round.startedAt || participants.has(w.id))
  return {
    coordinatorId, sampledAt, counts: { ...round.counts }, durations, warning: warning(round),
    passed: round.passed, failed: round.failed, pending: round.pending,
    events: round.events.map(event => ({ ...event })),
    files: Array.from(round.files.values(), file => ({ ...file })),
    workers: current.slice(-maxWorkers).map(({ id, name, label: title, status, startedAt, endedAt }) => ({
      id, name: label(name), label: label(title), status, startedAt, ...(endedAt === undefined ? {} : { endedAt }),
    })),
    ...(round.truncated || current.length > maxWorkers ? { truncated: true } : {}),
  }
}

export function createMonitor(
  ctx: MonitorHost, rootOf: (agent: Agent) => string | undefined, changed: (rootId: string) => void = () => {},
) {
  const rounds = new Map<string, Round>()
  const owners = new Map<string, string>()
  const jobs = ctx.get?.('jobs')

  function notify(id: string) {
    try { changed(id) } catch { /* Delivery must not affect the observed call. */ }
  }
  function locate(agent: Agent) {
    try { return rootOf(agent) } catch { return undefined }
  }
  function clear(id: string) {
    if (!rounds.delete(id)) return
    for (const [owner, root] of owners) if (root === id) owners.delete(owner)
    notify(id)
  }

  // An idle parent can start a new DSH turn on a child's notice, not a new user request.
  ctx.on('agent/inbox/claimed', ({ agent, message, turn }) => {
    if (message.source.kind !== 'user' || locate(agent) !== agent.id) return
    if ((rounds.get(agent.id)?.turn ?? 0) >= turn) return
    rounds.set(agent.id, newRound(turn))
    notify(agent.id)
  })

  // PTC bindings and direct tools have distinct invocation tokens. No run_code source parsing.
  ctx.on('tools/execute', (run, next) => {
    const { agent, token } = run
    if (!agent || typeof token !== 'symbol') return next()
    const action = classify(run)
    if (!action) return next()
    const id = locate(agent)
    if (!id) return next()
    const round = rounds.get(id) ?? newRound()
    if (round.open.has(token)) return next()
    if (round.open.size >= maxOpen) {
      round.truncated = true
      return next()
    }
    rounds.set(id, round)
    owners.set(agent.id, id)
    if (round.events.length >= maxEvents) {
      // With maxOpen < maxEvents there is always a settled event to discard.
      round.events.splice(round.events.findIndex(event => event.end !== undefined), 1)
      round.truncated = true
    }
    const { masked, ...details } = action
    const event: ActivityEvent = { ...details, start: Date.now(), tool: run.name, agentId: agent.id }
    round.events.push(event)
    round.open.set(token, { event, masked })
    round.counts[event.phase]++
    if (event.verification) round.pending++
    notify(id)
    return next()
  })

  function settleJob(job: unknown) {
    if (!record(job) || typeof job.id !== 'string' || typeof job.owner !== 'string') return
    const root = owners.get(job.owner)
    if (!root) return
    const round = rounds.get(root)
    const call = round?.open.get(job.id)
    if (!round || !call || call.event.agentId !== job.owner || call.event.tool !== job.kind) return
    if (job.status === 'running' || job.status === 'stopping') return
    const outcome = job.status === 'completed' ? exitOutcome(job, call.masked) : 'failed'
    finish(round, job.id, call, outcome, typeof job.finishedAt === 'number' ? job.finishedAt : Date.now())
    notify(root)
  }
  // Both this subscription and the Cordis listeners belong to the plugin effect scope.
  jobs?.events?.subscribe({ owners: 'scope' }, event => {
    if (record(event) && event.type === 'settled') settleJob(event.job)
  })

  ctx.on('tools/result', (run, result) => {
    const id = run.agent && owners.get(run.agent.id)
    if (!id) return
    const round = rounds.get(id)
    const call = round?.open.get(run.token)
    if (!round || !call || call.event.agentId !== run.agent?.id) return
    const value = record(result) && result.isError === false ? result.value : undefined
    if (jobs?.events && (run.name === 'bash' || run.name === 'pwsh') && record(value)
      && (value.kind === 'background' || value.kind === 'promoted') && typeof value.jobId === 'string') {
      // A fast job may already have settled before tools/result.
      let job: unknown
      try { job = jobs.get(value.jobId, call.event.agentId) } catch { /* Unknown is not a pass. */ }
      if (record(job) && job.id === value.jobId && job.owner === call.event.agentId && job.kind === run.name) {
        round.open.delete(run.token)
        round.open.set(value.jobId, call)
        settleJob(job)
        return
      }
    }
    finish(round, run.token, call, toolOutcome(round, call, run, result))
    notify(id)
  })

  ctx.on('agent/disposed', ({ agent }) => {
    if (rounds.has(agent.id)) return clear(agent.id)
    const id = owners.get(agent.id)
    if (!id) return
    owners.delete(agent.id)
    const round = rounds.get(id)
    if (!round) return
    for (const [key, call] of round.open) {
      if (call.event.agentId === agent.id) finish(round, key, call, 'unknown')
    }
    notify(id)
  })

  return {
    clear,
    snapshot(rootId: string, workers: ActivityWorker[]): Activity {
      return project(rootId, rounds.get(rootId) ?? newRound(), workers)
    },
  }
}
