import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import {
  availablePresets, configOf, contains, initialChoice, initialProfileId, modelPreference, parseGlobalDefaults, path, profileById,
  presetId, resolveRoute, sanitizeSummary, serializeGlobalDefaults, settingFor, uniqueRoutes,
} from './shared'
import type { Choice, GlobalDefaults, ProfileLibrary, Route, Snapshot, WorkerIsolation, WorkerMode, WorkerRecord, WorkerStatus } from './shared'
import { dispatchValue, editProfile, effort, id, mutation, readLibrary, route, routes, setting } from './profiles'
import type { Mutation } from './profiles'
import type { Agent, Activation, Dispatch, Host, ToolRun } from './host'
import { allowedCoordinatorTools, deniedWorkerTools } from './policy'
import { bindRequestTools } from './request-tools'
import { bindContextWindow, contextWindows, correctReply } from './runtime-context'
import { createLiveFeed } from './live'
import { createMonitor } from './monitor'
import { getTemplate } from './templates'
import { assembleCard } from './delivery'
import { bindPeerMessages, bindWorkerPrompt } from './communication'
import type { WorkerMandate } from './communication'
import { startWorker } from './activation'
import { cleanupEmptyWorkerWorktree, createWorkerWorktree, removeWorkerWorktree } from './worktree'
import type { WorktreeInfo } from './worktree'

export const name = 'dsh-nexus'
export const inject = ['agents', 'agentPresets', 'tools', 'subagents', 'sessionProjections', 'storageDomain', 'connection']

const maxResultLength = 8192
const workerMode = z.enum(['readonly', 'write'])
const workerIsolation = z.enum(['shared', 'worktree'])
const workerStatus = z.enum(['running', 'completed', 'aborted', 'error', 'max-tokens', 'refusal'])
const workerRecord = z.strictObject({
  id,
  name: id,
  label: z.string().max(1024),
  mode: workerMode,
  isolation: workerIsolation,
  cwd: id.optional(),
  worktreeRoot: id.optional(),
  branch: id.optional(),
  route: route.optional(),
  reasoningEffort: effort.optional(),
  status: workerStatus,
  superseded: z.boolean().optional(),
  summary: z.string().max(maxResultLength).optional(),
  truncated: z.boolean().optional(),
  startedAt: z.number(),
  endedAt: z.number().optional(),
})
const choice = z.strictObject({
  profileId: id.optional(),
  templateId: id.optional(),
  templateOverride: id.optional(),
  dispatchLimit: dispatchValue.optional(),
  dispatchCount: dispatchValue.optional(),
  preset: id,
  models: routes,
  modelSettings: z.array(setting).optional(),
  followParent: z.boolean().optional(),
  revision: z.int().nonnegative(),
  reasoningEffort: id.max(64).optional(),
  workers: z.array(workerRecord).optional(),
  workerModes: z.record(id, workerMode).optional(),
})
const maxStoredWorkers = 32
const maxStoredModes = 256

interface CoordinatorBinding {
  desiredKey: string
  allow: string[]
  disposeMask(): void
  disposeLoop(): void
}

interface WorkerBinding {
  rootId: string
  mode: WorkerMode
  deny: string[]
  disposeMask?: () => void
  disposeGuard(): void
  disposeContext(): void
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

function trimWorkers(workers: WorkerRecord[], liveWorkers: ReadonlySet<string>): WorkerRecord[] {
  if (workers.length <= maxStoredWorkers) return workers
  const running = workers.filter(w => w.status === 'running' && liveWorkers.has(w.id))
  const settled = workers.filter(w => !(w.status === 'running' && liveWorkers.has(w.id)))
  const keepSettled = Math.max(0, maxStoredWorkers - running.length)
  return [...(keepSettled ? settled.slice(-keepSettled) : []), ...running]
}

function recordWorkerMode(existing: Record<string, WorkerMode> | undefined, childId: string, mode: WorkerMode): Record<string, WorkerMode> {
  const next: Record<string, WorkerMode> = { ...existing, [childId]: mode }
  const keys = Object.keys(next)
  if (keys.length > maxStoredModes) {
    for (const oldKey of keys.slice(0, keys.length - maxStoredModes)) delete next[oldKey]
  }
  return next
}

function isRunCodeEscalation(args: unknown): boolean {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return false
  const perms = (args as Record<string, unknown>).sandbox_permissions
  return typeof perms === 'string' && perms !== '' && perms !== 'use_default' && perms !== 'read-only'
}

const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })

export async function apply(ctx: Host) {
  const windows = await ctx.sessionProjections.register(contextWindows)
  const data = await ctx.storageDomain.open({
    name: 'dsh_nexus', version: 1, global: { schema: z.string(), initial: '' },
    tables: { sessions: { valueSchema: choice } },
  })
  const saved = data.table('sessions')

  // Older Nexus settings could associate a single effort with no route or multiple routes.
  const storedDefaults = data.global.get()
  if (storedDefaults?.startsWith('{') && !storedDefaults.includes('"profiles":') && storedDefaults.includes('"reasoningEffort"')) {
    const defaults = parseGlobalDefaults(storedDefaults)
    const normalized = serializeGlobalDefaults(defaults)
    if (defaults.preset && !defaults.reasoningEffort && normalized !== storedDefaults) await data.global.set(normalized)
  }

  // Durable childId -> mandate index hydrated from persisted session ledgers so cold resumes keep boundaries.
  const childMandates = new Map<string, WorkerMandate>()
  // Live worker ids in this process prevent stale persisted "running" rows from deadlocking after a restart.
  const liveWorkers = new Set<string>()
  // Tracks the active shared-write holder per parent session from pre-activation through settlement.
  const sharedWriteHolders = new Map<string, { id: string; name: string }>()
  // Tracks childIds whose startActivation is still in flight so settledChildren only buffers real early-end races.
  const startingChildren = new Set<string>()
  const settledChildren = new Map<string, ClosingText & { status: WorkerStatus; endedAt: number }>()
  // Live worktree metadata for auto-reclaiming empty aborted/errored worktrees.
  const worktreeInfos = new Map<string, WorktreeInfo>()

  // Hydrate mandates AND recover any stale persisted "running" rows from a prior crashed/restarted host.
  if (typeof saved.entries === 'function') {
    const recoveredAt = Date.now()
    for (const [parentId, record] of saved.entries()) {
      for (const [cid, mode] of Object.entries(record.workerModes ?? {})) {
        childMandates.set(cid, { parentId, mode, isolation: 'shared' })
      }
      let dirty = false
      const updatedWorkers = record.workers?.map((worker) => {
        childMandates.set(worker.id, {
          parentId,
          mode: worker.mode,
          isolation: worker.isolation,
          ...(worker.cwd ? { cwd: worker.cwd } : {}),
          ...(worker.branch ? { branch: worker.branch } : {}),
        })
        if (worker.status === 'running') {
          dirty = true
          const { truncated: _truncated, ...rest } = worker
          return {
            ...rest,
            status: 'aborted' as const,
            superseded: true,
            endedAt: worker.endedAt ?? recoveredAt,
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

  // Serialize initial binding, writes, ledger updates, write-lock reservation, and the first model step per session.
  const preferenceWrites = Symbol('Nexus preferences')
  const locks = new Map<string | symbol, Promise<void>>()
  function serial<T>(key: string | symbol, run: () => Promise<T>): Promise<T> {
    const result = (locks.get(key) ?? Promise.resolve()).then(run)
    const done = result.then(() => {}, () => {})
    locks.set(key, done)
    void done.then(() => { if (locks.get(key) === done) locks.delete(key) })
    return result
  }
  ctx.effect(() => async () => { await Promise.all(locks.values()); await data.close() })

  const isNexus = (agent: Agent) => ctx.agentPresets.composedPreset(agent.ctx) === presetId && ctx.subagents.rootOf(agent) === agent
  function coordinator(id: string) {
    const agent = ctx.agents.get(id)
    return agent && isNexus(agent) ? agent : undefined
  }
  function templateFor(id: string) {
    const row = saved.get(id)
    const book = readLibrary(data.global.get(), [])
    const active = row ?? profileById(book)
    return getTemplate(row?.templateOverride ?? active?.templateId, book.templates)
  }
  function activityFor(id: string) {
    const workers = (saved.get(id)?.workers ?? []).map(({ id, name, label, status, startedAt, endedAt }) =>
      ({ id, name, label, status, startedAt, endedAt }))
    return monitor.snapshot(id, workers)
  }
  const live = createLiveFeed(coordinator, activityFor)
  const monitor = createMonitor(ctx, agent => {
    const rootId = childMandates.get(agent.id)?.parentId ?? ctx.subagents.rootOf(agent).id
    return coordinator(rootId)?.id
  }, live.changed)
  ctx.effect(() => () => live.dispose())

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

  function activeSharedWriteFor(parentId: string, excludeWorkerId?: string): { id: string; name: string } | undefined {
    const holder = sharedWriteHolders.get(parentId)
    if (holder && holder.id !== excludeWorkerId) return holder
    const existing = saved.get(parentId)
    const running = (existing?.workers ?? []).find(
      w => w.id !== excludeWorkerId && w.status === 'running' && liveWorkers.has(w.id) && w.mode === 'write' && w.isolation === 'shared',
    )
    return running ? { id: running.id, name: running.name } : undefined
  }

  function snapshotOf(current: Choice, presets: Snapshot['presets'], book: ProfileLibrary, agent?: Agent): Snapshot {
    return {
      ...configOf(current), profileId: current.profileId ?? initialProfileId, library: book,
      ...(current.templateOverride ? { templateOverride: current.templateOverride } : {}),
      ...(agent ? { dispatchCount: current.dispatchCount ?? 0 } : {}),
      defaultModel: defaultModel(), revision: current.revision, presets, locked: !!agent && locked(agent),
      activeWorkers: (current.workers ?? []).filter(w => w.status === 'running' && liveWorkers.has(w.id)).length,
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
    const book = existing ? undefined : readLibrary(data.global.get(), options)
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
    if (invalid.length) {
      const clean = clearEfforts(current, invalid)
      if (!existing) clean.revision = 0
      if (clean.preset) await saved.put(agent.id, clean)
      return clean
    }
    if (!existing && current.preset) await saved.put(agent.id, current)
    return current
  }

  const settings = (agent: Agent, revalidate = false) => serial(agent.id, async () => {
    if (!isNexus(agent)) throw new Error('Nexus requires its own main session')
    const existing = saved.get(agent.id)
    const current = !existing || (revalidate && existing.models.length)
      ? await bind(agent, existing ? [] : await roster()) : existing
    if (!current.preset || current.preset === presetId) throw new Error('No eligible worker preset')
    return current
  })

  async function updateLedger(
    parentId: string,
    mutate: (workers: WorkerRecord[], workerModes: Record<string, WorkerMode> | undefined) => {
      workers: WorkerRecord[]
      workerModes?: Record<string, WorkerMode>
    } | undefined,
  ): Promise<void> {
    await serial(parentId, async () => {
      const existing = saved.get(parentId)
      if (!existing) return
      const result = mutate([...(existing.workers ?? [])], existing.workerModes)
      if (!result) return
      const nextModes = result.workerModes ?? existing.workerModes
      const next = choice.parse({
        ...existing,
        workers: trimWorkers(result.workers, liveWorkers),
        ...(nextModes ? { workerModes: nextModes } : {}),
      })
      await saved.put(parentId, next)
      live.changed(parentId)
    })
  }

  // Changing the tool mask must not reopen the current runtime-context window.
  const coordinators = new Map<Agent, CoordinatorBinding>()
  let syncingMasks = false
  function detachCoordinator(agent: Agent) {
    const binding = coordinators.get(agent)
    if (!binding) return
    live.clear(agent.id)
    monitor.clear(agent.id)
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

  function bindCoordinatorLoop(agent: Agent) {
    const restoreTools = bindRequestTools(agent, () => desiredTools(agent))
    try {
      const restoreContext = bindContextWindow(agent, windows)
      return () => { try { restoreContext() } finally { restoreTools() } }
    } catch (error) {
      restoreTools()
      throw error
    }
  }

  function syncCoordinator(agent: Agent, onToolsChange = false) {
    if (!isNexus(agent)) return detachCoordinator(agent)
    const desired = desiredTools(agent)
    const desiredKey = desired.join('\0')
    const existing = coordinators.get(agent)
    if (existing && existing.desiredKey === desiredKey) {
      if (!onToolsChange || existing.allow.length === desired.length) return
    }
    syncingMasks = true
    let disposeLoop = existing?.disposeLoop
    try {
      disposeLoop ??= bindCoordinatorLoop(agent)
      existing?.disposeMask()
      // The Nexus registry already narrows both discovery and dispatch. A second mask
      // would hide registrations from the native rejection path before approvals.
      const registry = typeof ctx.tools.setRoot === 'function'
      const allow = registry ? desired : desired.filter(tool => hasTool(ctx.tools, tool, agent))
      const disposeMask = registry ? () => {} : applyAllowMask(agent, allow)
      coordinators.set(agent, { desiredKey, allow, disposeMask, disposeLoop })
    } catch (error) {
      if (!existing) disposeLoop?.()
      throw error
    } finally {
      syncingMasks = false
    }
  }

  // Worker bindings: SuperAgent-style boundary mask, readonly sandbox+mandate, defense-in-depth guard, context.
  const workers = new Map<Agent, WorkerBinding>()
  const messages = bindPeerMessages(ctx, workers, liveWorkers)
  function detachWorker(agent: Agent) {
    const binding = workers.get(agent)
    if (!binding) return
    syncingMasks = true
    try {
      messages.close(agent)
      binding.disposeMask?.()
      binding.disposeGuard()
      binding.disposeContext()
      workers.delete(agent)
    } finally {
      syncingMasks = false
    }
  }

  function resolveWorkerMandate(agent: Agent, visited = new Set<string>()): WorkerMandate | undefined {
    if (visited.has(agent.id)) return undefined
    visited.add(agent.id)

    const direct = childMandates.get(agent.id)
    if (direct) return direct

    const parentId = agent.session.header?.parentSession
    if (parentId) {
      const parentRecord = saved.get(parentId)
      if (parentRecord) {
        const stored = parentRecord.workers?.find(w => w.id === agent.id)
        if (stored) {
          const hydrated: WorkerMandate = {
            parentId,
            mode: stored.mode,
            isolation: stored.isolation,
            ...(stored.cwd ? { cwd: stored.cwd } : {}),
            ...(stored.branch ? { branch: stored.branch } : {}),
          }
          childMandates.set(agent.id, hydrated)
          return hydrated
        }
        const persistedMode = parentRecord.workerModes?.[agent.id]
        // Fail-closed: an evicted historical child whose mode is unknown defaults to readonly.
        const hydrated: WorkerMandate = {
          parentId,
          mode: persistedMode ?? 'readonly',
          isolation: 'shared',
        }
        childMandates.set(agent.id, hydrated)
        return hydrated
      }
      // Grandchild (depth >= 2): inherit boundaries from parent mandate if parent belongs to a Nexus tree.
      const parentMandate = childMandates.get(parentId)
        ?? (ctx.agents.get(parentId) ? resolveWorkerMandate(ctx.agents.get(parentId)!, visited) : undefined)
      if (parentMandate) {
        const inherited: WorkerMandate = {
          parentId: parentMandate.parentId,
          mode: parentMandate.mode === 'readonly' ? 'readonly' : 'write',
          isolation: 'shared',
        }
        childMandates.set(agent.id, inherited)
        return inherited
      }
    }

    // Fallback check against the live subagent tree root (covers depth >= 2 even without header.parentSession).
    try {
      const root = ctx.subagents.rootOf(agent)
      if (root !== agent && isNexus(root)) {
        return { parentId: root.id, mode: 'write', isolation: 'shared' }
      }
    } catch {
      // Root unavailable during teardown.
    }
    return undefined
  }

  function applyDenyMask(agent: Agent, denyList: readonly string[]): { deny: string[]; disposeMask?: () => void } {
    if (denyList.length === 0) return { deny: [] }
    // DSH >= 0.3.0 accepts unknown tool names in restrict({ deny }) and applies them across both Native & PTC roots.
    try {
      const deny = [...denyList]
      return { deny, disposeMask: agent.ctx.tools.restrict({ deny }) }
    } catch {
      // DSH 0.2.2 validates deny names against restrictable inherited tools; filter and probe safely.
      const candidates = denyList.filter(tool => hasTool(ctx.tools, tool, agent))
      if (candidates.length === 0) return { deny: [] }
      try {
        return { deny: candidates, disposeMask: agent.ctx.tools.restrict({ deny: candidates }) }
      } catch {
        const restrictable: string[] = []
        for (const tool of candidates) {
          try {
            const probe = agent.ctx.tools.restrict({ deny: [tool] })
            probe()
            restrictable.push(tool)
          } catch {
            // Covered by guard below.
          }
        }
        return restrictable.length > 0
          ? { deny: restrictable, disposeMask: agent.ctx.tools.restrict({ deny: restrictable }) }
          : { deny: [] }
      }
    }
  }

  function enforceReadonlySandbox(agent: Agent) {
    if (typeof agent.session.append !== 'function') return
    const sandboxPolicy = ctx.get('sandboxPolicy')
    const currentMode = sandboxPolicy?.overrideOf?.(agent.session)
      ?? sandboxPolicy?.resolve?.({ session: agent.session })?.mode
    if (currentMode !== 'read-only') {
      try {
        agent.session.append('sandbox/mode', { mode: 'read-only', source: 'delegation' })
      } catch {
        // Non-writable session; guard below enforces fail-closed fallback on run_code.
      }
    }
  }

  function syncWorker(agent: Agent, onToolsChange = false) {
    const mandate = resolveWorkerMandate(agent)
    if (!mandate) return
    if (mandate.mode === 'readonly') enforceReadonlySandbox(agent)

    const denyList = deniedWorkerTools(mandate.mode)
    const denySet = new Set(denyList)
    const existing = workers.get(agent)
    if (existing && existing.mode === mandate.mode) {
      if (!onToolsChange || !denyList.some(tool => hasTool(ctx.tools, tool, agent))) return
    }
    syncingMasks = true
    try {
      const modeChanged = existing !== undefined && existing.mode !== mandate.mode
      existing?.disposeMask?.()
      if (modeChanged) {
        existing.disposeGuard()
        existing.disposeContext()
      }
      const { deny, disposeMask } = applyDenyMask(agent, denyList)
      const disposeGuard = (!modeChanged && existing?.disposeGuard) || agent.ctx.tools.guard((run) => {
        if (run.name === 'send_message') return messages.check(agent, mandate.parentId, run)
        // Only the coordinator can reserve a slot under a finite session budget.
        if ((run.name === 'subagent' || run.name === 'subagent_fork') && saved.get(mandate.parentId)?.dispatchLimit !== undefined) {
          return 'Worker delegation is disabled under a session dispatch limit.'
        }
        if (denySet.has(run.name)) {
          return mandate.mode === 'readonly'
            ? `Tool "${run.name}" is disabled in readonly worker mode.`
            : `Tool "${run.name}" is disabled for workers.`
        }
        if (mandate.mode === 'readonly' && run.name === 'run_code') {
          if (isRunCodeEscalation(run.arguments)) {
            return 'Sandbox escalation is forbidden in readonly worker mode.'
          }
          const sandboxPolicy = ctx.get('sandboxPolicy')
          const resolvedMode = sandboxPolicy?.resolve?.({ session: agent.session })?.mode
          if (resolvedMode !== 'read-only') {
            return 'run_code is blocked in readonly worker mode without an active read-only file sandbox.'
          }
        }
        return undefined
      })
      const disposeContext = (!modeChanged && existing?.disposeContext) || bindWorkerPrompt(agent, ctx.subagents, mandate,
        () => JSON.stringify(templateFor(mandate.parentId).sections.filter(s => s.kind !== 'telemetry').map(s => s.title)))
      workers.set(agent, { rootId: mandate.parentId, mode: mandate.mode, deny, disposeMask, disposeGuard, disposeContext })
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

  async function edit(current: Choice, presets: Snapshot['presets'], change: Mutation | undefined, signal: AbortSignal, agent?: Agent) {
    const raw = data.global.get()
    const book = readLibrary(raw, presets)
    if (!change) return reply(snapshotOf(current, presets, book, agent))
    const profileId = current.profileId ?? initialProfileId
    if (change.revision !== current.revision || (change.profileId !== undefined && change.profileId !== profileId)
      || (change.libraryRevision !== undefined && change.libraryRevision !== book.revision)) return reply({ error: 'stale' }, 409)
    const update = editProfile(book, profileId, current, change)
    if (typeof update === 'string') return reply({ error: update }, update === 'stale' ? 409 : 422)
    const next = update.config
    const changesMode = change.preset !== undefined || next.preset !== current.preset
    if (agent && changesMode && locked(agent)) return reply({ error: 'locked' }, 409)
    if ((changesMode || change.profile?.kind === 'use' || !next.preset) && !presets.some(p => p.id === next.preset)) {
      return reply({ error: 'preset' }, 422)
    }
    const problem = await validateModels(current, next, change, signal)
    if (problem) return reply({ error: problem }, 422)
    const candidate = choice.parse({
      ...next, profileId: update.profileId, revision: current.revision + 1,
      ...(update.templateOverride ? { templateOverride: update.templateOverride } : {}),
      ...(current.dispatchCount !== undefined ? { dispatchCount: current.dispatchCount } : {}),
      ...(current.workers ? { workers: current.workers } : {}),
      ...(current.workerModes ? { workerModes: current.workerModes } : {}),
    })
    // Only the short commit uses the shared lock. Capability checks above may take time.
    return serial(preferenceWrites, async () => {
      if (signal.aborted || (agent && (ctx.agents.get(agent.id) !== agent || !isNexus(agent)))) return reply({ error: 'session' }, 409)
      if (agent && changesMode && locked(agent)) return reply({ error: 'locked' }, 409)
      if (data.global.get() !== raw) return reply({ error: 'stale' }, 409)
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
        return reply({ error: 'storage' }, 503)
      }
      if (agent && (change.models !== undefined || change.profile?.kind === 'use')) {
        missing.set(agent, (missing.get(agent) ?? []).filter(route => contains(candidate.models, route)))
        syncCoordinator(agent)
      }
      return reply(snapshotOf(candidate, presets, update.library, agent))
    })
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
          return await edit({ ...configOf(row), profileId: row.id, revision: book.revision }, presets, change, request.signal)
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
          return edit(current, presets, change, request.signal, agent)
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
  function reserveDispatch(agent: Agent, revision: number, signal: AbortSignal) {
    return serial(agent.id, async () => {
      signal.throwIfAborted()
      const row = saved.get(agent.id)
      if (ctx.agents.get(agent.id) !== agent || !isNexus(agent)) throw new Error('Session unavailable')
      if (!row || row.revision !== revision) throw new Error('Worker selection changed; retry with the current session settings')
      checkBudget(row)
      const dispatchCount = dispatchValue.parse((row.dispatchCount ?? 0) + 1)
      await saved.put(agent.id, { ...row, dispatchCount })
    })
  }

  function refundDispatch(sessionId: string) {
    return serial(sessionId, async () => {
      const row = saved.get(sessionId)
      if (row?.dispatchCount) await saved.put(sessionId, { ...row, dispatchCount: row.dispatchCount - 1 })
    })
  }

  const dispatch: Dispatch = {
    ask: live.ask,
    template: templateFor,
    canRender: live.canRender,
    deliver(agent, input) {
      if (coordinator(agent.id) !== agent) throw new Error('Session unavailable')
      return assembleCard(templateFor(agent.id), input, activityFor(agent.id))
    },
    budget(sessionId) {
      const row = saved.get(sessionId)
      return { limit: row?.dispatchLimit, used: row?.dispatchCount ?? 0 }
    },
    allowedTools(agent) {
      return desiredTools(agent)
    },
    checkToolCall(run: ToolRun & { name: string }) {
      if (run.name !== 'send_message' || !run.agent) return undefined
      const args = run.arguments
      if (!args || typeof args !== 'object' || Array.isArray(args)) return undefined
      const targetName = (args as Record<string, unknown>).agent
      if (typeof targetName !== 'string' || !targetName.trim()) return undefined
      const record = saved.get(run.agent.id)
      const targetWorker = record?.workers?.find(w => w.name === targetName || w.id === targetName)
      if (!targetWorker || targetWorker.mode !== 'write' || targetWorker.isolation !== 'shared') return undefined
      const holder = activeSharedWriteFor(run.agent.id, targetWorker.id)
      if (!holder) return undefined
      return `Cannot resume shared write worker "${targetWorker.name}" while "${holder.name}" holds the shared workspace write lock.`
    },
    async models(agent) {
      const config = await settings(agent)
      const routes = await currentModels(agent, config.models)
      return routes.map(route => {
        const scenario = settingFor(config, route)?.scenario
        return scenario ? { ...route, scenario } : route
      })
    },
    result(agent, name) {
      return serial(agent.id, async () => {
        if (ctx.agents.get(agent.id) !== agent || !isNexus(agent)) throw new Error('Session unavailable')
        const records = saved.get(agent.id)?.workers ?? []
        const status = (w: WorkerRecord) =>
          w.status === 'running' && !liveWorkers.has(w.id) ? 'unknown' : w.status
        if (!name) return records.map(w => ({
          name: w.name, label: sanitizeSummary(w.label, 96), status: status(w),
          ...(w.superseded ? { superseded: true } : {}),
        }))
        const row = records.find(w => w.name === name)
        if (!row) return { name, status: 'unknown' }
        return {
          name, label: row.label, status: status(row), mode: row.mode, isolation: row.isolation,
          ...(row.branch ? { branch: row.branch } : {}),
          ...(row.superseded ? { superseded: true } : {}),
          ...(row.status !== 'running' && row.summary ? { text: row.summary, truncated: !!row.truncated } : {}),
        }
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
      // Fail-closed: default to readonly unless write is explicitly requested.
      const mode: WorkerMode = job.mode ?? 'readonly'
      const requestedIsolation = mode === 'readonly' ? 'shared' : job.isolation
      const label = sanitizeSummary(job.description, 512) ?? 'task'

      // Preflight reasoning effort & depth limit BEFORE acquiring write locks or creating git worktrees.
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
      // Atomically decide shared vs worktree and reserve the shared write slot inside serial(agent.id).
      const plan = await serial(agent.id, async () => {
        if (mode !== 'write') return { kind: 'shared' as const }
        const holder = activeSharedWriteFor(agent.id)
        if (requestedIsolation === 'worktree') return { kind: 'worktree' as const, holder }
        if (holder) {
          if (requestedIsolation === 'shared') {
            throw new Error(`Write worker "${holder.name}" is already running on the shared workspace.`)
          }
          return { kind: 'worktree' as const, holder }
        }
        sharedWriteHolders.set(agent.id, { id: childId, name: job.name ?? label })
        return { kind: 'shared' as const, reservedShared: true }
      })

      let worktree: WorktreeInfo | undefined
      let isolation: WorkerIsolation = 'shared'
      let published = false
      let charged = false

      try {
        if (plan.kind === 'worktree') {
          const wd = ctx.get('workingDirectory')
          const remoteHost = wd?.host?.(agent.session)
          const baseCwd = wd?.get(agent.session) ?? agent.session.header?.cwd
          if (remoteHost) {
            if (requestedIsolation === 'worktree') {
              throw new Error('Worktree isolation is unavailable on a remote execution host.')
            }
            throw new Error(`Write worker "${plan.holder!.name}" is already running on the shared workspace. Worktree isolation is unavailable on a remote execution host.`)
          }
          if (!baseCwd) {
            if (requestedIsolation === 'worktree') throw new Error('Worktree isolation requires a local workspace directory.')
            throw new Error(`Write worker "${plan.holder!.name}" is already running on the shared workspace. Worktree isolation requires a local workspace directory.`)
          }
          try {
            worktree = await createWorkerWorktree(baseCwd, agent.id, job.name ?? label, signal)
            isolation = 'worktree'
          } catch (error) {
            if (requestedIsolation === 'worktree') {
              throw new Error(`Failed to create isolated git worktree: ${error instanceof Error ? error.message : String(error)}`)
            }
            throw new Error(`Write worker "${plan.holder!.name}" is already running on the shared workspace and automatic git worktree isolation was unavailable.`)
          }
        }

        // Queueing and worktree setup may outlive the catalog entry or the user's selection.
        if (selected && !useDefault && !await listed(selected)) throw new Error('model-unavailable')
        await reserveDispatch(agent, revision, signal)
        charged = true
        selected = resolveRoute(config.models, requested, useDefault ? defaultModel() : undefined)
        // An explicit undefined also clears the parent's effort when the selected route is identical.
        const agentOptions = selected ? { ...selected, reasoningEffort: effortChoice } : undefined
        const mandate: WorkerMandate = {
          parentId: agent.id,
          mode,
          isolation,
          ...(worktree ? { cwd: worktree.cwd, branch: worktree.branch } : {}),
        }
        childMandates.set(childId, mandate)
        liveWorkers.add(childId)
        startingChildren.add(childId)
        if (worktree) worktreeInfos.set(childId, worktree)

        const instructions = [job.prompt]
        if (job.verification) instructions.push('Minimum verification only: ' + job.verification)
        if (job.persistentTests) instructions.push(job.persistentTests === 'update'
          ? 'Add or update only the focused persistent tests required by the assignment.'
          : 'Use temporary verification only. Do not create persistent test files.')
        signal.throwIfAborted()
        const result = await startWorker(ctx.subagents, {
          provider: 'spawn', parent: agent, agentPreset: config.preset, signal, delivery: 'parent',
          childId,
          label, prompt: [{ type: 'text', text: instructions.join('\n\n') }],
          ...(job.name ? { name: job.name } : {}),
          ...(worktree ? { cwd: worktree.cwd } : {}),
          ...(maxDepth === undefined ? {} : { maxDepth }),
          ...(agentOptions ? { agentOptions } : {}),
        })
        published = true

        const resolvedId = result.childId ?? childId
        if (resolvedId !== childId) {
          childMandates.delete(childId)
          childMandates.set(resolvedId, mandate)
          liveWorkers.delete(childId)
          liveWorkers.add(resolvedId)
          startingChildren.delete(childId)
          startingChildren.add(resolvedId)
          if (worktree) {
            worktreeInfos.delete(childId)
            worktreeInfos.set(resolvedId, worktree)
          }
        }
        if (sharedWriteHolders.get(agent.id)?.id === childId || sharedWriteHolders.get(agent.id)?.id === resolvedId) {
          sharedWriteHolders.set(agent.id, { id: resolvedId, name: result.name })
        }
        const liveChild = ctx.agents.get(resolvedId)
        if (liveChild) syncWorker(liveChild)

        const earlyEnd = settledChildren.get(resolvedId)
        startingChildren.delete(resolvedId)
        if (earlyEnd) {
          settledChildren.delete(resolvedId)
          liveWorkers.delete(resolvedId)
          if (sharedWriteHolders.get(agent.id)?.id === resolvedId) sharedWriteHolders.delete(agent.id)
          if (worktree && (earlyEnd.status === 'aborted' || earlyEnd.status === 'error')) {
            void cleanupEmptyWorkerWorktree(worktree).then((removed) => {
              if (removed) worktreeInfos.delete(resolvedId)
            })
          }
        }
        const record: WorkerRecord = {
          id: resolvedId,
          name: result.name,
          label,
          mode,
          isolation,
          ...(worktree ? { cwd: worktree.cwd, worktreeRoot: worktree.rootDir, branch: worktree.branch } : {}),
          ...(selected ? { route: selected } : {}),
          ...(effortChoice ? { reasoningEffort: effortChoice } : {}),
          status: earlyEnd?.status ?? 'running',
          ...(earlyEnd?.status === 'aborted' ? { superseded: true } : {}),
          ...(earlyEnd?.summary ? { summary: earlyEnd.summary, truncated: !!earlyEnd.truncated } : {}),
          startedAt: Date.now(),
          ...(earlyEnd ? { endedAt: earlyEnd.endedAt } : {}),
        }
        // Ledger persistence is isolated from startup rollback so a storage error never orphans a live worker.
        try {
          await updateLedger(agent.id, (list, modes) => ({
            workers: [...list.filter(w => w.id !== resolvedId), record],
            workerModes: recordWorkerMode(modes, resolvedId, mode),
          }))
        } catch {
          // Keep live worker & in-memory mandate intact even if ledger persistence fails.
        }
        const { limit, used } = dispatch.budget(agent.id)
        return {
          kind: 'activation',
          name: result.name,
          ...(limit === undefined ? {} : { remaining: Math.max(0, limit - used) }),
          mode,
          isolation,
          ...(worktree ? { branch: worktree.branch, cwd: worktree.cwd } : {}),
        }
      } catch (error) {
        if (!published) {
          childMandates.delete(childId)
          liveWorkers.delete(childId)
          startingChildren.delete(childId)
          settledChildren.delete(childId)
          worktreeInfos.delete(childId)
          if (sharedWriteHolders.get(agent.id)?.id === childId) sharedWriteHolders.delete(agent.id)
          try { if (charged) await refundDispatch(agent.id) }
          finally { if (worktree) await removeWorkerWorktree(worktree) }
        }
        throw error
      }
    },
  }
  ctx.provide('nexusDispatch', dispatch)

  ctx.on('agent/created', ({ agent }) => {
    if (isNexus(agent)) syncCoordinator(agent)
    else syncWorker(agent)
  })
  ctx.on('agent/disposed', ({ agent }) => {
    detachCoordinator(agent)
    detachWorker(agent)
    liveWorkers.delete(agent.id)
    for (const [parentId, holder] of sharedWriteHolders) {
      if (holder.id === agent.id) sharedWriteHolders.delete(parentId)
    }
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
    for (const agent of [...workers.keys()]) syncWorker(agent, true)
  })
  ctx.on('subagent/start', info => {
    liveWorkers.add(info.id)
    settledChildren.delete(info.id)
    const live = ctx.agents.get(info.id)
    if (live) syncWorker(live)
    const mandate = childMandates.get(info.id)
    const parentId = mandate?.parentId ?? info.parentSessionId
    const parentRecord = saved.get(parentId)
    if (!parentRecord) return
    const existing = parentRecord.workers?.find(w => w.id === info.id)
    if (mandate?.mode === 'write' && mandate.isolation === 'shared' && !sharedWriteHolders.has(parentId)) {
      sharedWriteHolders.set(parentId, { id: info.id, name: existing?.name ?? info.id })
    }
    void updateLedger(parentId, (list) => {
      const idx = list.findIndex(w => w.id === info.id)
      if (idx === -1) return undefined
      const { superseded: _superseded, endedAt: _endedAt, summary: _summary, truncated: _truncated, ...rest } = list[idx]
      list.splice(idx, 1)
      list.push({ ...rest, status: 'running', startedAt: Date.now() })
      return { workers: list }
    })
  })
  ctx.on('subagent/end', info => {
    liveWorkers.delete(info.id)
    const parentId = childMandates.get(info.id)?.parentId ?? info.parentSessionId
    if (sharedWriteHolders.get(parentId)?.id === info.id) sharedWriteHolders.delete(parentId)
    const status = toStopStatus(info.stopReason)
    const text = closingText(info.lastAssistantMessage)
    const endedAt = Date.now()
    if (startingChildren.has(info.id)) {
      settledChildren.set(info.id, { status, ...text, endedAt })
    } else {
      settledChildren.delete(info.id)
    }
    const wt = worktreeInfos.get(info.id)
    if (wt && (status === 'aborted' || status === 'error')) {
      void cleanupEmptyWorkerWorktree(wt).then((removed) => {
        if (removed) worktreeInfos.delete(info.id)
      })
    }
    if (!saved.get(parentId)) return
    void updateLedger(parentId, (list) => {
      const idx = list.findIndex(w => w.id === info.id)
      if (idx === -1) return undefined
      settledChildren.delete(info.id)
      const { superseded: _superseded, summary: _summary, truncated: _truncated, ...rest } = list[idx]
      list[idx] = {
        ...rest,
        status,
        endedAt,
        ...(status === 'aborted' ? { superseded: true } : {}),
        ...text,
      }
      return { workers: list }
    })
  })
  ctx.on('agent/turn-stopping', ({ agent, signal }) => {
    if (signal.aborted || !isNexus(agent)) return
    if (saved.get(agent.id)?.workers?.some(w => w.status === 'running' && liveWorkers.has(w.id))) return
    correctReply(agent, windows)
  })
  ctx.on('agent/pre-step', async ({ agent }, next) => {
    if (isNexus(agent)) {
      await settings(agent, true)
      syncCoordinator(agent)
    } else {
      syncWorker(agent)
    }
    return next()
  })
  ctx.effect(() => () => {
    for (const agent of [...coordinators.keys()]) detachCoordinator(agent)
    for (const agent of [...workers.keys()]) detachWorker(agent)
  })
}
