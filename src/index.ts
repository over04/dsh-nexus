import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import {
  availablePresets, configOf, contains, initialChoice, initialProfileId, modelPreference, parseGlobalDefaults, path, profileById,
  presetId, resolveRoute, sanitizeSummary, serializeGlobalDefaults, settingFor, uniqueRoutes,
} from './shared.ts'
import type { Choice, GlobalDefaults, ProfileLibrary, Route, Snapshot, WorkerRecord, WorkerStatus } from './shared.ts'
import { dispatchValue, editProfile, id, mutation, readLibrary } from './profiles.ts'
import type { Mutation } from './profiles.ts'
import type { Agent, Activation, Dispatch, Host, SubagentEndEvent, SubagentRunEvent } from './host.ts'
import { allowedCoordinatorTools, coordinatorOnlyTools } from './policy.ts'
import { bindRequestTools } from './request-tools.ts'
import { preparePresets, type PresetBindings } from './tools.ts'
import { bindContextWindow, contextWindows, hasPendingSettlement } from './runtime-context.ts'
import { choice, maxResultLength, openStorage } from './storage.ts'
import { createBoardHost, lastObservation } from './board-host.ts'
import type { ActiveRun } from './board-host.ts'
import { cardTool } from './card-tool.ts'
import { bindPeerMessages, bindWorkerPrompt, sendMessageTool } from './communication.ts'
import { startWorker } from './activation.ts'
import { taskTool } from './task-tool.ts'
import { templateCommand } from './template-tool.ts'
import { validateContinuation, validateDispatch } from './tasks.ts'
import { bindTimelineIsolation } from './timeline.ts'

export const name = 'dsh-nexus'
export const inject = ['agents', 'agentPresets', 'tools', 'systemPrompt', 'subagents', 'sessionProjections', 'storageDomain', 'connection']

const maxStoredWorkers = 32

interface CoordinatorBinding {
  presetKey: object
  desiredKey: string
  allow: string[]
  disposeMask(): void
  disposeLoop(): void
}

interface WorkerBinding {
  rootId: string
  dispose(): void
}

function hasTool(tools: Host['tools'], toolName: string, agent: Agent): boolean {
  if (typeof tools.getRegistration === 'function') return tools.getRegistration(toolName, agent) !== undefined
  return tools.get(toolName, agent) !== undefined
}

function toStopStatus(reason: string): WorkerStatus {
  if (reason === 'completed' || reason === 'aborted' || reason === 'error' || reason === 'max-tokens' || reason === 'refusal') {
    return reason
  }
  return 'error'
}

type ClosingText = Pick<WorkerRecord, 'summary' | 'truncated'>
function closingText(blocks?: readonly { readonly type: string; readonly text?: string }[]): ClosingText {
  const text = blocks?.flatMap(b => b.type === 'text' && typeof b.text === 'string' ? [b.text] : []).join('\n').trim()
  if (!text) return {}
  if (text.length <= maxResultLength) return { summary: text }
  return { summary: text.slice(0, maxResultLength).replace(/[\uD800-\uDBFF]$/, ''), truncated: true }
}

function trimWorkers(workers: WorkerRecord[]): WorkerRecord[] {
  if (workers.length <= maxStoredWorkers) return workers
  // End events retire live ownership synchronously, but their durable settlement can still be queued.
  const running = workers.filter(w => w.status === 'running')
  const settled = workers.filter(w => w.status !== 'running')
  const keepSettled = Math.max(0, maxStoredWorkers - running.length)
  return [...(keepSettled ? settled.slice(-keepSettled) : []), ...running]
}

// Unwind partial registrations too, including effects installed on a separate Agent context.
function bindAll(...installers: (() => () => void)[]) {
  const releases: (() => void)[] = []
  function dispose() {
    const release = releases.pop()
    if (release) { try { release() } finally { dispose() } }
  }
  try {
    for (const install of installers) releases.push(install())
    return dispose
  } catch (error) {
    dispose()
    throw error
  }
}

const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
const editFailure = (error: string, status: number) => ({ error, status })
type EditResult = { snapshot: Snapshot & { library: ProfileLibrary } } | ReturnType<typeof editFailure>
const editReply = (result: EditResult) => 'error' in result ? reply({ error: result.error }, result.status) : reply(result.snapshot)

export async function apply(ctx: Host) {
  return startNexus(ctx, await preparePresets(ctx))
}

export async function startNexus(ctx: Host, presets: PresetBindings) {
  const windows = await ctx.sessionProjections.register(contextWindows)
  const data = await openStorage(ctx.storageDomain)
  const saved = data.table('sessions')

  // Older Nexus settings could associate a single effort with no route or multiple routes.
  const storedDefaults = data.global.get()
  if (storedDefaults?.startsWith('{') && storedDefaults.includes('"reasoningEffort"') && !Object.hasOwn(JSON.parse(storedDefaults), 'profiles')) {
    const defaults = parseGlobalDefaults(storedDefaults)
    const normalized = serializeGlobalDefaults(defaults)
    if (defaults.preset && !defaults.reasoningEffort && normalized !== storedDefaults) await data.global.set(normalized)
  }

  // DSH reuses a child Session on continuation but assigns a fresh runId to each residency.
  const liveWorkers = new Map<string, ActiveRun>()
  type Settlement = ClosingText & { status: WorkerStatus; endedAt: number; superseded?: boolean }
  interface Launch {
    parent: Agent; label: string; taskId: string; startedAt: number; route?: Route; reasoningEffort?: string
    runId?: string; settlement?: Settlement; committed?: Promise<void>
  }
  const startingChildren = new Map<string, Launch>()
  interface Continuation {
    parent: Agent; cancel: AbortController; run?: ActiveRun; startedAt?: number; settlement?: Settlement; messageId?: string
  }
  const continuing = new Map<string, Continuation>()
  const deliveryScope = new AsyncLocalStorage<Continuation>()
  function workerCount(parentId: string) {
    let count = 0
    for (const run of liveWorkers.values()) if (run.parentSessionId === parentId) count++
    return count
  }
  const awaitingResults = (agent: Agent) => workerCount(agent.id) > 0 || hasPendingSettlement(agent)

  // A plugin update preserves the Host and its agents. Only reclaim a recorded run
  // when both ends still belong to the same live tree and the assignment matches.
  for (const parent of ctx.agents.list()) {
    if (!isNexus(parent)) continue
    const book = data.table('boards').get(parent.id)
    if (book?.sessionId !== parent.id) continue
    for (const task of book.tasks) {
      for (const run of task.runs ?? []) {
        if (run.status !== 'running' || !run.runId) continue
        const child = ctx.agents.get(run.agentId)
        if (!child || child === parent || child.session.header?.parentSession !== parent.id) continue
        try {
          if (ctx.subagents.rootOf(child) !== parent) continue
          const name = ctx.subagents.namesOf(child).self
          liveWorkers.set(child.id, { parent, child, id: child.id, parentSessionId: parent.id, name, runId: run.runId, turn: task.turn })
        } catch {
          // A departing child can still be listed after its runtime owner was released.
        }
      }
    }
  }
  if (typeof saved.entries === 'function') {
    for (const [parentId, record] of saved.entries()) {
      const cutoff = lastObservation(data, parentId)
      let dirty = false
      const updatedWorkers = record.workers?.map((worker) => {
        if (worker.status === 'running') {
          if (liveWorkers.get(worker.id)?.parentSessionId === parentId) return worker
          dirty = true
          const { truncated: _truncated, ...rest } = worker
          return {
            ...rest,
            status: 'aborted' as const,
            superseded: true,
            endedAt: Math.max(worker.startedAt, worker.endedAt ?? cutoff),
            summary: 'Interrupted by host restart',
          }
        }
        return worker
      })
      const orphan = record.models.length !== 1 && record.reasoningEffort !== undefined
      if (dirty || orphan) {
        const next = { ...record, ...(updatedWorkers ? { workers: updatedWorkers } : {}) }
        if (orphan) delete next.reasoningEffort
        await saved.put(parentId, choice.parse(next))
      }
    }
  }

  // Serialize initial binding, writes, ledger updates, and the first model step per session.
  const preferenceWrites = Symbol('Nexus preferences')
  const locks = new Map<string | symbol, Promise<void>>()
  function serial<T>(key: string | symbol, run: () => Promise<T>): Promise<T> {
    const result = (locks.get(key) ?? Promise.resolve()).then(run)
    const done = result.then(() => {}, () => {})
    locks.set(key, done)
    void done.then(() => { if (locks.get(key) === done) locks.delete(key) })
    return result
  }
  function isNexus(agent: Agent) {
    const { id, header } = agent.session
    return ctx.agents.get(agent.id) === agent && (id === undefined || id === agent.id)
      && header?.origin !== 'subagent' && header?.origin !== 'side'
      && ctx.agentPresets.composedPreset(agent.ctx) === presetId && ctx.subagents.rootOf(agent) === agent
  }
  function coordinator(id: string) {
    const agent = ctx.agents.get(id)
    return agent && isNexus(agent) ? agent : undefined
  }
  const dashboard = createBoardHost(ctx, data, serial, coordinator, liveWorkers)
  const { live } = dashboard
  await dashboard.recover()

  const locked = (agent: Agent) => {
    const turn = ctx.agents.turnBoundaryOf(agent.session)
    return turn.lastTurn > 0 || turn.openTurnStartSeq != null
  }
  const defaultModel = () => ctx.get('subagentModelSelection')?.defaultRoute?.()
  // Preset listing audits each mounted preset. Share ongoing audits only; never cache a stale roster.
  let listing: Promise<Snapshot['presets']> | undefined
  const roster = () => listing ??= ctx.agentPresets.list().then(availablePresets).finally(() => { listing = undefined })

  async function supportsEffort(route: Route, reasoningEffort: string, signal?: AbortSignal) {
    const llm = ctx.get('llm')
    if (!llm?.resolveCallConfig) throw new Error('Model capabilities are not available')
    try {
      await llm.resolveCallConfig({ ...route, reasoningEffort }, signal)
      return true
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'UNSUPPORTED_REASONING_EFFORT') return false
      throw error
    }
  }

  // DSH's own composer checks registered catalog membership, not the subagent tool policy.
  // Only the user's saved subset is ever returned to the coordinator.
  const missing = new WeakMap<Agent, Route[]>()
  async function listed(route: Route) {
    const llm = ctx.get('llm')
    if (!llm) throw new Error('Model catalog is not available')
    if (typeof llm.isModelInCatalog === 'function') return llm.isModelInCatalog(route.provider, route.model)
    // The pre-registry LLM service exposes the exact same membership inputs separately.
    if (!llm.listProviders().some(provider => provider.id === route.provider)) return false
    return (await llm.listModels(route.provider)).some(entry => entry.id === route.model)
  }
  async function currentModels(agent: Agent, models: Route[]) {
    const present = await Promise.all(models.map(listed))
    missing.set(agent, models.filter((_, i) => !present[i]))
    return models.filter((_, i) => present[i])
  }
  function effectiveModels(agent: Agent): Route[] {
    const models = saved.get(agent.id)?.models ?? parseGlobalDefaults(data.global.get()).models
    const unavailable = missing.get(agent) ?? []
    return models.filter(route => !contains(unavailable, route))
  }

  function desiredTools(agent: Agent): string[] {
    return allowedCoordinatorTools(effectiveModels(agent).length > 1)
  }

  function snapshotOf(current: Choice, presets: Snapshot['presets'], book: ProfileLibrary, agent?: Agent): Snapshot & { library: ProfileLibrary } {
    return {
      ...configOf(current), profileId: current.profileId ?? initialProfileId, library: book,
      ...(agent ? { dispatchCount: current.dispatchCount ?? 0 } : {}),
      defaultModel: defaultModel(), revision: current.revision, presets, locked: !!agent && locked(agent),
      activeWorkers: agent ? workerCount(agent.id) : 0,
    }
  }

  function clearEfforts(current: Choice, routes: Route[]): Choice {
    const { reasoningEffort: _single, modelSettings: _settings, ...rest } = current
    let preference = modelPreference(current)
    for (const route of routes) preference = modelPreference(preference, { setting: { ...route, reasoningEffort: '' } })
    return { ...rest, ...preference, revision: current.revision + 1 }
  }

  async function bind(agent: Agent, options: Snapshot['presets']): Promise<Choice> {
    const existing = saved.get(agent.id)
    const raw = data.global.get()
    const book = existing ? undefined : readLibrary(raw, options)
    const preference = existing ?? profileById(book!)!
    const settings = modelPreference(preference)
    const supported = await Promise.all(settings.models.map(route => {
      const value = settingFor(settings, route)?.reasoningEffort
      return value ? supportsEffort(route, value).catch(() => undefined) : undefined
    }))
    // A disconnected provider is not proof of removal. Settings remain editable offline.
    const available = await currentModels(agent, preference.models).catch(() => undefined)
    const current = existing ?? { ...initialChoice(preference, options, available ?? preference.models), profileId: book!.defaultId }
    const invalid = settings.models.filter((route, i) => settingFor(settings, route)?.reasoningEffort
      && (supported[i] === false || (available && !contains(available, route))))
    const next = invalid.length ? clearEfforts(current, invalid) : current
    if (!existing && next.preset) {
      // Pin only a current profile snapshot after asynchronous capability checks.
      next.revision = 0
      const committed = await serial(preferenceWrites, async () => {
        if (data.global.get() !== raw) return false
        if (!isNexus(agent)) throw new Error('Session unavailable')
        await saved.put(agent.id, next)
        return true
      })
      if (!committed) return bind(agent, options)
    } else if (existing && next !== current && next.preset) {
      await saved.put(agent.id, next)
    }
    return next
  }

  const settings = (agent: Agent, revalidate = false) => serial(agent.id, async () => {
    if (!isNexus(agent)) throw new Error('Nexus requires its own main session')
    const existing = saved.get(agent.id)
    const current = !existing || (revalidate && existing.models.length)
      ? await bind(agent, existing ? [] : await roster()) : existing
    if (!current.preset || current.preset === presetId) throw new Error('No eligible worker preset')
    return current
  })

  async function writeLedger(
    parentId: string, id: string, runId: string | undefined, start: boolean,
    mutate: (previous?: WorkerRecord) => WorkerRecord | undefined, taskId?: string,
  ): Promise<void> {
    const existing = saved.get(parentId)
    if (!existing) return
    const rows = existing.workers ?? []
    const record = mutate(rows.find(row => row.id === id))
    if (!record) return
    const workers = [...rows.filter(row => row.id !== id), record]
    const next = choice.parse({ ...existing, workers: trimWorkers(workers) })
    await saved.put(parentId, next)
    await dashboard.recordWorker(parentId, record, runId, start, taskId)
  }

  function updateLedger(...args: Parameters<typeof writeLedger>) {
    return serial(args[0], () => writeLedger(...args))
  }

  async function sendMessage(parent: Agent, address: string, message: string, signal: AbortSignal, taskId?: string) {
    signal.throwIfAborted()
    if (!isNexus(parent)) throw new Error('Only the Nexus coordinator can use this registration')
    const target = await ctx.subagents.resolveName(parent, address, signal)
    const content = [{ type: 'text' as const, text: message }]
    if (taskId === undefined) {
      const active = liveWorkers.get(target)
      if (!active || active.parent !== parent || active.child.status !== 'running' || ctx.agents.get(target) !== active.child) {
        throw new Error('To resume an idle worker, assign an open task and pass task_id.')
      }
      return ctx.subagents.sendMessage(parent, target, content, { signal: AbortSignal.any([signal, messages.untilIdle(active.child)]) })
    }

    // Hold the task book stable until the native receipt. Lifecycle edges can still arrive;
    // only the activation created by this delivery is staged, without making a durable change.
    return serial(parent.id, async () => {
      signal.throwIfAborted()
      if (coordinator(parent.id) !== parent) throw new Error('Session unavailable')
      const book = dashboard.bookOf(parent.id)
      const prior = saved.get(parent.id)?.workers?.find(row => row.id === target)
      if (target === parent.id || (!prior && !Object.hasOwn(book.agentNames ?? {}, target))) {
        throw new Error('Select an existing worker in this Nexus session')
      }
      if (ctx.agents.get(target) || liveWorkers.has(target) || startingChildren.has(target)) {
        throw new Error('Target worker is running or has not finished settling')
      }
      const task = validateContinuation(book, taskId, target)
      const pending: Continuation = { parent, cancel: new AbortController() }
      continuing.set(target, pending)
      content.push({ type: 'text', text: `Nexus task ID: ${task.id}` })
      let accepted = false
      try {
        const deliverySignal = AbortSignal.any([signal, pending.cancel.signal])
        const messageId = await deliveryScope.run(pending, () => ctx.subagents.sendMessage(parent, target, content, { signal: deliverySignal }))
        accepted = true
        const { run, startedAt, settlement } = pending
        if (!run || startedAt === undefined || pending.messageId !== messageId) throw new Error('Message delivered but no matching task activation was recorded')
        await writeLedger(parent.id, target, run.runId, true, () => ({
          id: target, name: run.name, label: task.title, startedAt, status: 'running',
          ...(prior?.route && { route: prior.route }), ...(prior?.reasoningEffort && { reasoningEffort: prior.reasoningEffort }),
          ...settlement,
        }), task.id)
        // Settlement may have arrived while the durable write was in flight.
        if (!settlement && pending.settlement) await writeLedger(parent.id, target, run.runId, false, previous =>
          previous?.status === 'running' ? { ...previous, ...pending.settlement } : undefined)
        return messageId
      } finally {
        continuing.delete(target)
        if (!accepted && pending.run && liveWorkers.get(target) === pending.run) {
          liveWorkers.delete(target)
          detachWorker(pending.run.child)
        }
      }
    })
  }

  // A start edge precedes acceptance and can be rolled back by DSH. Either the accepted receipt or
  // the first actual worker step publishes the assignment. Very short runs may have already ended.
  function publish(id: string, name: string, launch: Launch) {
    if (launch.committed) return launch.committed
    startingChildren.delete(id)
    const { parent, label, startedAt, route, reasoningEffort, settlement, taskId, runId } = launch
    const row: WorkerRecord = {
      id, name, label, startedAt, status: 'running', ...(route && { route }),
      ...(reasoningEffort && { reasoningEffort }), ...settlement,
    }
    return launch.committed = updateLedger(parent.id, id, runId, true, () => row, taskId)
  }

  function admitWorker(agent: Agent) {
    const run = liveWorkers.get(agent.id)
    if (!run || run.child !== agent || coordinator(run.parentSessionId) !== run.parent) return
    const launch = startingChildren.get(agent.id)
    return launch ? publish(agent.id, run.name, launch) : locks.get(run.parentSessionId)
  }

  // Changing the tool mask must not reopen the current runtime-context window.
  const coordinators = new Map<Agent, CoordinatorBinding>()
  const isActiveCoordinator = (agent: Agent) => coordinators.has(agent) && isNexus(agent)
  let syncingMasks = false
  function detachCoordinator(agent: Agent, unloading = false) {
    const binding = coordinators.get(agent)
    if (!binding) return
    for (const pending of continuing.values()) {
      if (pending.parent === agent) pending.cancel.abort(new Error('Nexus coordinator is no longer available'))
    }
    if (!unloading) {
      for (const run of liveWorkers.values()) {
        if (run.parent === agent) void endWorker({ ...run, stopReason: 'aborted' })?.catch(() => {
          // A failed final write is reconciled on the next open.
        })
      }
    }
    void dashboard.clear(agent.id)?.catch(() => { /* Retained until the next flush. */ })
    syncingMasks = true
    try {
      coordinators.delete(agent)
      try { binding.disposeLoop() } finally { binding.disposeMask() }
    } finally {
      syncingMasks = false
    }
  }

  function applyAllowMask(agent: Agent, tools: string[]): () => void {
    try {
      return agent.ctx.tools.restrict({ allow: tools })
    } catch {
      const filtered: string[] = []
      for (const tool of tools) {
        try {
          const probe = agent.ctx.tools.restrict({ allow: [tool] })
          probe()
          filtered.push(tool)
        } catch {
          // Own-layer tool stays visible without being listed in allow.
        }
      }
      return agent.ctx.tools.restrict({ allow: filtered })
    }
  }

  function bindCoordinatorLoop(agent: Agent, presetKey: object) {
    return bindAll(
      () => presets.acquire(presetKey, dispatch),
      () => agent.ctx.tools.register(sendMessageTool(sendMessage)),
      () => bindRequestTools(agent, () => desiredTools(agent)),
      () => bindContextWindow(agent, windows),
      () => bindTimelineIsolation(agent),
    )
  }

  function syncCoordinator(agent: Agent, onToolsChange = false) {
    if (!isNexus(agent)) return detachCoordinator(agent)
    const desired = desiredTools(agent)
    const desiredKey = desired.join('\0')
    const presetKey = presets.key(agent)
    const existing = coordinators.get(agent)
    const samePreset = existing?.presetKey === presetKey
    if (!existing) {
      dashboard.restore(agent.id)
      live.membershipChanged()
    }
    if (samePreset && existing.desiredKey === desiredKey) {
      if (!onToolsChange || existing.allow.length === desired.length) return
    }
    syncingMasks = true
    let disposeLoop = samePreset ? existing.disposeLoop : undefined
    try {
      if (existing && !samePreset) {
        coordinators.delete(agent)
        existing.disposeLoop()
      }
      existing?.disposeMask()
      disposeLoop ??= bindCoordinatorLoop(agent, presetKey)
      // The Nexus registry already narrows both discovery and dispatch. A second mask
      // would hide registrations from the native rejection path before approvals.
      const registry = typeof ctx.tools.setRoot === 'function'
      const allow = registry ? desired : desired.filter(tool => hasTool(ctx.tools, tool, agent))
      const disposeMask = registry ? () => {} : applyAllowMask(agent, allow)
      coordinators.set(agent, { presetKey, desiredKey, allow, disposeMask, disposeLoop })
    } catch (error) {
      if (!samePreset) disposeLoop?.()
      throw error
    } finally {
      syncingMasks = false
    }
  }

  const workers = new Map<Agent, WorkerBinding>()
  const messages = bindPeerMessages(ctx, workers, liveWorkers)
  async function sendWorkerMessage(sender: Agent, address: string, message: string, signal: AbortSignal) {
    const run = liveWorkers.get(sender.id)
    if (!run || run.child !== sender || coordinator(run.parentSessionId) !== run.parent) throw new Error('Worker is no longer active')
    const target = await ctx.subagents.resolveName(sender, address, signal)
    signal.throwIfAborted()
    if (liveWorkers.get(sender.id) !== run || coordinator(run.parentSessionId) !== run.parent) throw new Error('Assignment changed')
    if (target !== run.parentSessionId) {
      const peer = liveWorkers.get(target)
      if (!peer || peer === run || peer.parent !== run.parent || ctx.agents.get(target) !== peer.child || peer.child.status !== 'running') {
        throw new Error('Message an active peer only.')
      }
      signal = AbortSignal.any([signal, messages.untilIdle(peer.child)])
    }
    return ctx.subagents.sendMessage(sender, target, [{ type: 'text', text: message }], { signal })
  }
  function detachWorker(agent: Agent) {
    const binding = workers.get(agent)
    if (!binding) return
    syncingMasks = true
    try {
      workers.delete(agent)
      messages.close(agent)
      binding.dispose()
    } finally {
      syncingMasks = false
    }
  }

  function syncWorker(agent: Agent) {
    if (workers.has(agent)) return
    const run = liveWorkers.get(agent.id)
    if (!run || run.child !== agent || ctx.agents.get(agent.id) !== agent) return
    const rootId = run.parentSessionId
    if (coordinator(rootId) !== run.parent || ctx.subagents.rootOf(agent) !== run.parent) return
    syncingMasks = true
    try {
      const dispose = bindAll(
        () => agent.ctx.tools.guard(run => {
          if (run.name === 'send_message') return messages.check(agent, rootId, run)
          if (coordinatorOnlyTools.includes(run.name)) return 'Only the coordinator can perform this action.'
          if (!['nexus_tasks', 'nexus_card', 'list_agents', 'run_code', 'job_kill', 'terminal_close'].includes(run.name)
            && dashboard.needsPhase(rootId, agent)) return 'Choose a configured phase first with nexus_tasks update (phase only).'
        }),
        () => {
          // Older registries require every restricted name to exist when the mask is installed.
          const deny = ctx.tools.setRoot ? [...coordinatorOnlyTools] : coordinatorOnlyTools.filter(tool => hasTool(ctx.tools, tool, agent))
          return deny.length ? agent.ctx.tools.restrict({ deny }) : () => {}
        },
        () => agent.ctx.tools.register(taskTool(dispatch.tasks, true)),
        () => agent.ctx.tools.register(cardTool(dispatch, true)),
        () => agent.ctx.tools.register(sendMessageTool(sendWorkerMessage, true)),
        () => bindTimelineIsolation(agent),
        () => bindWorkerPrompt(agent, ctx.subagents, () => dashboard.catalog(rootId, true, agent)),
      )
      workers.set(agent, { rootId, dispose })
    } finally {
      syncingMasks = false
    }
  }

  async function validateModels(current: GlobalDefaults, next: GlobalDefaults, change: Mutation, signal: AbortSignal) {
    if (change.reasoningEffort?.trim() && next.models.length !== 1) return 'effort'
    // Apply a saved profile as a unit: recheck every route, including ones already enabled.
    const added = change.profile?.kind === 'use' ? next.models : next.models.filter(route => !contains(current.models, route))
    const check = uniqueRoutes([...added, ...(change.setting ? [change.setting] : []),
      ...(change.reasoningEffort?.trim() ? next.models : [])])
    for (const route of check) {
      if (!await listed(route)) return 'models'
      if (!contains(added, route) && change.setting && change.setting.reasoningEffort === undefined) continue
      const requested = settingFor(next, route)?.reasoningEffort
      if (requested) {
        if (!await supportsEffort(route, requested, signal)) return 'effort'
      } else if (contains(added, route)) {
        const llm = ctx.get('llm')
        if (!llm) throw new Error('Model catalog is not available')
        await llm.resolveCallConfig(route, signal)
      }
    }
    if ((await Promise.all(check.map(listed))).includes(false)) return 'models'
  }

  async function edit(current: Choice, presets: Snapshot['presets'], change: Mutation | undefined, signal: AbortSignal,
    { agent, templateCaller }: { agent?: Agent; templateCaller?: Agent } = {}): Promise<EditResult> {
    const raw = data.global.get()
    const book = readLibrary(raw, presets)
    if (!change) return { snapshot: snapshotOf(current, presets, book, agent) }
    const profileId = current.profileId ?? initialProfileId
    if (change.revision !== current.revision || (change.profileId !== undefined && change.profileId !== profileId)
      || (change.libraryRevision !== undefined && change.libraryRevision !== book.revision)) return editFailure('stale', 409)
    const update = editProfile(book, profileId, current, change)
    if (typeof update === 'string') return editFailure(update, update === 'stale' ? 409 : 422)
    const next = update.config
    const changesMode = change.preset !== undefined || next.preset !== current.preset
    if (agent && changesMode && locked(agent)) return editFailure('locked', 409)
    if ((changesMode || change.profile?.kind === 'use' || !next.preset) && !presets.some(p => p.id === next.preset)) {
      return editFailure('preset', 422)
    }
    const problem = await validateModels(current, next, change, signal)
    if (problem) return editFailure(problem, 422)
    const candidate = choice.parse({
      ...next, profileId: update.profileId, revision: current.revision + 1,
      ...(current.dispatchCount !== undefined ? { dispatchCount: current.dispatchCount } : {}),
      ...(current.workers ? { workers: current.workers } : {}),
    })
    // Only the short commit uses the shared lock. Capability checks above may take time.
    return serial(preferenceWrites, async () => {
      if (signal.aborted || (agent && !isNexus(agent)) || (templateCaller && !isActiveCoordinator(templateCaller))) {
        return editFailure('session', 409)
      }
      if (agent && changesMode && locked(agent)) return editFailure('locked', 409)
      if (data.global.get() !== raw) return editFailure('stale', 409)
      try {
        if (agent) {
          await saved.put(agent.id, candidate)
          if (!isDeepStrictEqual(saved.get(agent.id), candidate)) throw new Error('Session write mismatch')
        }
        if (update.library !== book) {
          const json = JSON.stringify(update.library)
          await data.global.set(json)
          if (data.global.get() !== json) throw new Error('Profile write mismatch')
        }
      } catch {
        if (agent) await saved.put(agent.id, current)
        return editFailure('storage', 503)
      }
      if (agent && (change.models !== undefined || change.profile?.kind === 'use')) {
        missing.set(agent, (missing.get(agent) ?? []).filter(route => contains(candidate.models, route)))
        syncCoordinator(agent)
      }
      if (agent) {
        if (!isDeepStrictEqual(current.board?.phases, candidate.board?.phases)) dashboard.closeMissingPhases(agent.id)
        live.changed(agent.id)
      }
      return { snapshot: snapshotOf(candidate, presets, update.library, agent) }
    })
  }

  async function manageTemplates(agent: Agent, input: unknown, signal: AbortSignal) {
    function requireCoordinator() {
      signal.throwIfAborted()
      if (!isActiveCoordinator(agent)) throw new Error('Only an active Nexus coordinator can manage card templates')
    }
    requireCoordinator()
    const cmd = templateCommand.parse(input)
    if (cmd.action === 'list' || cmd.action === 'read') {
      const { revision, templates = [] } = readLibrary(data.global.get(), [])
      if (cmd.action === 'list') return { revision, templates: templates.map(({ id, name, description, mode }) => ({ id, name, description, mode })) }
      const template = templates.find(row => row.id === cmd.id)
      if (!template) throw new Error('Unknown card template. List the current library.')
      return { revision, template }
    }

    const presets = await roster()
    requireCoordinator()
    const book = readLibrary(data.global.get(), presets)
    const row = profileById(book)!
    const change = { profileId: row.id, revision: cmd.revision, libraryRevision: cmd.revision,
      ...(cmd.action === 'save' ? { saveTemplate: cmd.template } : { deleteTemplate: cmd.id }) }
    // A template caller must still own the coordinator at commit, but never writes a session snapshot.
    const result = await edit({ ...configOf(row), profileId: row.id, revision: book.revision }, presets, change, signal, { templateCaller: agent })
    if ('error' in result) {
      signal.throwIfAborted()
      if (result.error === 'stale') throw new Error('Template library revision conflict. List or read before retrying.')
      if (result.error === 'session') throw new Error('Only an active Nexus coordinator can manage card templates')
      if (result.error === 'duplicate') throw new Error('Card template name is already in use')
      if (result.error === 'invalid') throw new Error('Unknown card template. List the current library.')
      throw new Error(`Could not save the card template library: ${result.error}`)
    }
    return { revision: result.snapshot.library.revision, id: cmd.action === 'save' ? cmd.template.id : cmd.id }
  }

  ctx.connection.fetch.register({
    path, methods: ['GET', 'POST'], requestBody: 'buffered',
    async fetch(request) {
      try {
        const write = request.method === 'POST'
        if (write && request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') return reply({ error: 'invalid' }, 415)
        const params = new URL(request.url).searchParams
        if (params.get('view') === 'live') return await live.fetch(id.parse(params.get('sessionId')), params, request)
        const change = write ? mutation.parse(await request.json()) : undefined
        if (params.get('view') === 'profiles') {
          // The Plugins page has no Session binding. Never resolve or write the visible conversation here.
          if (change && (change.sessionId || !change.profileId || change.profile?.kind === 'use')) return reply({ error: 'invalid' }, 400)
          const presets = await roster()
          const book = readLibrary(data.global.get(), presets)
          const selected = profileById(book, change?.profileId ?? params.get('profileId') ?? book.defaultId)
          if (change && !selected) return reply({ error: 'stale' }, 409)
          const row = selected ?? profileById(book)!
          return editReply(await edit({ ...configOf(row), profileId: row.id, revision: book.revision }, presets, change, request.signal))
        }
        const key = id.parse(change ? change.sessionId : params.get('sessionId'))
        // The browser catalog omits inputModalities. This read is optional, independent of settings and
        // outside their queue: a slow provider must never delay the menu, a selection or a dispatch.
        if (!write && params.get('view') === 'images') {
          const agent = ctx.agents.get(key)
          if (!agent || !isNexus(agent)) return reply({ error: 'session' }, 409)
          const llm = ctx.get('llm')
          if (!llm) return reply([])
          const matches = await Promise.allSettled(llm.listProviders().map(async provider => {
            const entries = await llm.listModels(provider.id)
            return entries.filter(m => m.inputModalities?.includes('image')).map(m => ({ provider: provider.id, model: m.id }))
          }))
          if (ctx.agents.get(key) !== agent || !isNexus(agent)) return reply({ error: 'session' }, 409)
          return reply(matches.flatMap(m => m.status === 'fulfilled' ? m.value : []))
        }
        // The GUI can observe a saved session before its live Agent has been promoted. Use the
        // same resolver as Session commands, never a synthetic Agent or an unrelated session.
        if (!ctx.agents.get(key) && saved.get(key)) {
          const controller = ctx.get('sessionController')
          if (controller) {
            const result = await controller.resolveAgent(key)
            if (!result.agent || result.agent.id !== key) return reply({ error: 'session' }, 409)
          }
        }
        return await serial(key, async () => {
          const agent = ctx.agents.get(key)
          if (!agent || !isNexus(agent)) return reply({ error: 'session' }, 409)
          const presets = await roster()
          if (ctx.agents.get(key) !== agent || !isNexus(agent)) return reply({ error: 'session' }, 409)
          const current = await bind(agent, presets)
          if (ctx.agents.get(key) !== agent || !isNexus(agent)) return reply({ error: 'session' }, 409)
          syncCoordinator(agent)
          return editReply(await edit(current, presets, change, request.signal, { agent }))
        })
      } catch (error) {
        return error instanceof z.ZodError || error instanceof SyntaxError ? reply({ error: 'invalid' }, 400) : reply({ error: 'unavailable' }, 503)
      }
    },
  })

  function checkBudget(row: Choice) {
    const used = row.dispatchCount ?? 0
    if (row.dispatchLimit !== undefined && used >= row.dispatchLimit) {
      throw new Error(`Session dispatch limit reached (${used} used, limit ${row.dispatchLimit}, 0 remaining).`)
    }
  }

  // Charge before publication, under the same lock as settings. Never hold it while
  // starting the worker: lifecycle callbacks use this queue too. Ledger eviction,
  // completion and send_message do not touch the lifetime count.
  function reserveDispatch(agent: Agent, revision: number, signal: AbortSignal, taskId: string) {
    return serial(agent.id, async () => {
      signal.throwIfAborted()
      const row = saved.get(agent.id)
      if (ctx.agents.get(agent.id) !== agent || !isNexus(agent)) throw new Error('Session unavailable')
      if (!row || row.revision !== revision) throw new Error('Worker selection changed; retry with the current session settings')
      if (!taskId) throw new Error('Create a task before dispatch and supply task_id')
      const task = validateDispatch(dashboard.bookOf(agent.id), taskId)
      checkBudget(row)
      const dispatchCount = dispatchValue.parse((row.dispatchCount ?? 0) + 1)
      await saved.put(agent.id, { ...row, dispatchCount })
      return task.title
    })
  }

  function refundDispatch(sessionId: string) {
    return serial(sessionId, async () => {
      const row = saved.get(sessionId)
      if (row?.dispatchCount) await saved.put(sessionId, { ...row, dispatchCount: row.dispatchCount - 1 })
    })
  }

  const dispatch: Dispatch = {
    skillDirectory: fileURLToPath(new URL('../skills/', import.meta.url)),
    catalog: dashboard.catalog,
    template: manageTemplates,
    canRender: live.canRender,
    async tasks(agent, input, signal) {
      signal.throwIfAborted()
      await admitWorker(agent)
      return dashboard.tasks(agent, input, signal)
    },
    async card(agent, input, signal) {
      signal.throwIfAborted()
      if (liveWorkers.has(agent.id)) await admitWorker(agent)
      return dashboard.card(agent, input, signal, () => awaitingResults(agent))
    },
    budget(sessionId) {
      const row = saved.get(sessionId)
      return { limit: row?.dispatchLimit, used: row?.dispatchCount ?? 0 }
    },
    allowedTools(agent) {
      return isActiveCoordinator(agent) ? desiredTools(agent) : []
    },
    async models(agent) {
      const config = await settings(agent)
      const routes = await currentModels(agent, config.models)
      return routes.map(route => {
        const scenario = settingFor(config, route)?.scenario
        return scenario ? { ...route, scenario } : route
      })
    },
    async start(agent, job, signal): Promise<Activation> {
      const config = await settings(agent)
      checkBudget(config)
      const requested: Route | undefined = job.provider && job.model ? { provider: job.provider, model: job.model } : undefined
      if (Boolean(job.provider) !== Boolean(job.model) || (job.reasoningEffort && !requested)) {
        throw new Error('reasoning_effort requires provider and model together')
      }
      const useDefault = !config.followParent && !config.models.length && !requested
      let selected = resolveRoute(config.models, requested, useDefault ? defaultModel() : undefined)
      if (selected && !useDefault && !await listed(selected)) throw new Error('model-unavailable')
      let revision = config.revision
      const label = sanitizeSummary(job.description.replace(/[\x00-\x1f\x7f]/g, ' '), 512) ?? 'task'

      const preference = selected && !useDefault ? settingFor(modelPreference(config), selected) : undefined
      let effortChoice = job.reasoningEffort ?? preference?.reasoningEffort
      if (effortChoice && (!selected || !await supportsEffort(selected, effortChoice, signal))) {
        if (job.reasoningEffort) throw new Error('unsupported reasoning_effort for the selected model')
        if (!preference) throw new Error('model-unavailable')
        await serial(agent.id, async () => {
          const live = saved.get(agent.id)
          if (!live || live.revision !== config.revision) return
          const clean = clearEfforts(live, [preference])
          revision = clean.revision
          await saved.put(agent.id, clean)
        })
        effortChoice = undefined
      }
      const maxDepth = ctx.subagents.resolveMaxDepth()
      signal.throwIfAborted()

      const childId = randomUUID()
      let charged = false
      let published = false
      try {
        // Capability checks may outlive the catalog entry or the user's selection.
        if (selected && !useDefault && !await listed(selected)) throw new Error('model-unavailable')
        const title = await reserveDispatch(agent, revision, signal, job.taskId)
        charged = true
        selected = resolveRoute(config.models, requested, useDefault ? defaultModel() : undefined)
        // An explicit undefined also clears the parent's effort when the selected route is identical.
        const agentOptions = selected ? { ...selected, reasoningEffort: effortChoice } : undefined
        const initial: Launch = { parent: agent, startedAt: Date.now(), label: title, taskId: job.taskId, route: selected, reasoningEffort: effortChoice }
        startingChildren.set(childId, initial)

        const instructions = [job.prompt]
        if (job.verification) instructions.push('Verify only: ' + job.verification)
        if (job.persistentTests) instructions.push(job.persistentTests === 'update'
          ? 'Add or update only required focused tests.'
          : 'Verify temporarily; do not create persistent test files.')
        signal.throwIfAborted()
        const result = await startWorker(ctx.subagents, {
          provider: 'spawn', parent: agent, agentPreset: config.preset, signal, delivery: 'parent',
          childId,
          label, prompt: [{ type: 'text', text: instructions.join('\n\n') }, { type: 'text', text: `Nexus task ID: ${job.taskId}` }],
          ...(job.name ? { name: job.name } : {}),
          ...(maxDepth === undefined ? {} : { maxDepth }),
          ...(agentOptions ? { agentOptions } : {}),
        })
        published = true
        try {
          await publish(childId, result.name, initial)
        } catch {
          // Startup already succeeded; never refund or report a duplicate dispatch on a storage failure.
        }
        const { limit, used } = dispatch.budget(agent.id)
        return {
          kind: 'activation',
          name: result.name,
          ...(limit === undefined ? {} : { remaining: Math.max(0, limit - used) }),
        }
      } catch (error) {
        if (!published) {
          const run = liveWorkers.get(childId)
          if (run) detachWorker(run.child)
          liveWorkers.delete(childId)
          startingChildren.delete(childId)
          if (charged) await refundDispatch(agent.id)
        }
        throw error
      }
    },
  }
  ctx.provide('nexusDispatch', dispatch)

  ctx.on('agent/created', ({ agent }) => {
    if (isNexus(agent)) syncCoordinator(agent)
  })
  ctx.on('agent/disposed', ({ agent }) => {
    detachCoordinator(agent)
    detachWorker(agent)
  })
  ctx.on('agent-preset/selected', key => {
    const agent = ctx.agents.get(key)
    if (agent) {
      syncCoordinator(agent)
      if (isNexus(agent)) void roster().catch(() => { /* the settings request handles failure */ })
    }
  })
  ctx.on('tools/change', () => {
    if (syncingMasks) return
    for (const agent of [...coordinators.keys()]) syncCoordinator(agent, true)
  })
  ctx.on('agent/inbox/inserted', ({ agent, message }) => {
    const pending = continuing.get(agent.id)
    if (pending?.run?.child !== agent || pending.messageId) return
    if (deliveryScope.getStore() === pending && message && typeof message === 'object' && 'id' in message
      && typeof message.id === 'string' && 'source' in message && message.source && typeof message.source === 'object') {
      const source = message.source
      if ('kind' in source && source.kind === 'agent-message' && 'form' in source && source.form === 'relay'
        && 'senderSessionId' in source && source.senderSessionId === pending.parent.id) {
        pending.messageId = message.id
        return
      }
    }
    pending.cancel.abort(new Error('Target worker received unrelated work before delivery'))
  })
  ctx.on('subagent/start', (info: SubagentRunEvent) => {
    const { id, parentSessionId: parentId, runId } = info
    if (!runId || info.local === false || id === parentId) return
    const child = ctx.agents.get(id)
    const parent = coordinator(parentId)
    if (!parent || !child || ctx.subagents.rootOf(child) !== parent) return
    const creator = child.session.header?.parentSession
    if (creator !== undefined && creator !== parentId) return
    const pending = startingChildren.get(id)
    if (pending && (pending.parent !== parent || pending.runId === runId)) return
    const displaced = liveWorkers.get(id)
    if (displaced && (displaced.parent !== parent || displaced.runId === runId || displaced.child === child)) return
    const name = ctx.subagents.namesOf(child).self
    // A replacement Agent is a new residency. Settle the missing edge before its new assignment.
    const interrupted = displaced && endWorker({ ...displaced, stopReason: 'aborted' })
    const startedAt = Date.now()
    const run: ActiveRun = { ...info, parent, child, name }
    liveWorkers.set(id, run)
    const continuation = continuing.get(id)
    if (continuation?.parent === parent && continuation === deliveryScope.getStore()) {
      continuation.run = run
      continuation.startedAt = startedAt
      if (child.status !== 'idle' || child.inbox?.nextStep.length || child.inbox?.nextTurn.length) {
        continuation.cancel.abort(new Error('Target worker already has work'))
      }
      syncWorker(child)
      return
    }
    continuation?.cancel.abort(new Error('Target worker started another activation'))
    syncWorker(child)
    if (pending && !pending.runId) {
      pending.startedAt = startedAt
      pending.runId = runId
      return
    }
    // A continuation can start before the first receipt is returned, or after the ledger was trimmed.
    const first = pending && publish(id, name, pending)
    const resumed = updateLedger(parentId, id, runId, true, previous => ({
      id, name, label: previous?.label ?? name, status: 'running', startedAt,
      ...(previous?.route ? { route: previous.route } : {}),
      ...(previous?.reasoningEffort ? { reasoningEffort: previous.reasoningEffort } : {}),
    }))
    return Promise.all([interrupted, first, resumed])
  })
  function endWorker(info: SubagentEndEvent) {
    // The host sends the notice, and can dispose the Agent before this matching end edge.
    const run = liveWorkers.get(info.id)
    if (!run || run.runId !== info.runId || run.parentSessionId !== info.parentSessionId) return
    liveWorkers.delete(info.id)
    detachWorker(run.child)
    const status = toStopStatus(info.stopReason)
    const settlement: Settlement = {
      status, endedAt: Date.now(), ...closingText(info.lastAssistantMessage),
      ...(status === 'aborted' ? { superseded: true } : {}),
    }
    const continuation = continuing.get(info.id)
    if (continuation?.run === run) {
      continuation.settlement = settlement
      return
    }
    const pending = startingChildren.get(info.id)
    if (pending?.runId === info.runId) {
      pending.settlement = settlement
      return
    }
    return updateLedger(info.parentSessionId, info.id, info.runId, false, previous =>
      previous?.status === 'running' ? { ...previous, ...settlement } : undefined)
  }
  ctx.on('subagent/end', endWorker)
  ctx.on('agent/pre-step', async ({ agent }, next) => {
    if (isNexus(agent)) {
      await settings(agent, true)
      syncCoordinator(agent)
    } else {
      syncWorker(agent)
      await admitWorker(agent)
    }
    return next()
  })
  ctx.effect(() => async () => {
    try {
      for (const agent of [...coordinators.keys()]) detachCoordinator(agent, true)
      for (const agent of [...workers.keys()]) detachWorker(agent)
      await dashboard.dispose()
    } finally {
      while (locks.size) await Promise.all(locks.values())
      await data.close()
    }
  })
  // A profile reload does not replay agent/created for resident sessions.
  for (const agent of ctx.agents.list()) if (isNexus(agent)) syncCoordinator(agent)
  for (const run of liveWorkers.values()) {
    if (ctx.agents.get(run.id) === run.child && coordinator(run.parentSessionId) === run.parent) syncWorker(run.child)
    else await endWorker({ ...run, stopReason: 'aborted' })
  }
}
