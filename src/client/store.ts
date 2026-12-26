import { isBoardConfig } from '../phases.ts'
import type { Template } from '../reply.ts'
import {
  configOf, isDispatchValue, isModelSetting, matchesConfig, maxProfileName, path, profileById, sameJson, sameRoute,
  upsertTemplate, validTemplateId, validTemplateRefs, validTemplates,
} from '../shared.ts'
import type { ConfigChange, ProfileAction, ProfileLibrary, Snapshot, Route, Preset } from '../shared.ts'
import { record } from '../templates.ts'

export type Change = ConfigChange & {
  profile?: ProfileAction; templateOverride?: string | null; saveTemplate?: Template; deleteTemplate?: string
}
export type SettingsError = 'retry' | 'stale' | 'locked' | 'unavailable' | 'session' | 'models' | 'effort' | 'preset'
  | 'invalid' | 'response' | 'storage' | 'access' | 'unconfirmed' | 'duplicate' | 'last' | 'in-use'
type LoadState = { data?: Snapshot; busy: boolean; pending?: Change; error?: SettingsError }
type Outcome = { data: Snapshot; error?: never } | { error: SettingsError; data?: never }
export type Transport = (input: string, init: RequestInit) => Promise<Response>

// Like DSH's Web transport, keep the URL relative to the document or carrier base.
export function settingsTransport(carrier: { __DSH_TRANSPORT__?: { fetch?: Transport }; fetch: Transport }): Transport {
  return (url, init) => {
    const route = url.slice(1)
    return carrier.__DSH_TRANSPORT__?.fetch?.(route, init) ?? carrier.fetch(route, init)
  }
}

function route(value: unknown): value is Route {
  return record(value) && typeof value.provider === 'string' && !!value.provider && typeof value.model === 'string' && !!value.model
}
function preset(value: unknown): value is Preset {
  return record(value) && typeof value.id === 'string' && (value.name === undefined || typeof value.name === 'string')
    && (value.description === undefined || typeof value.description === 'string')
}
function preference(value: Record<string, unknown>, templates?: Template[]) {
  return typeof value.preset === 'string' && Array.isArray(value.models) && value.models.every(route)
    && validTemplateRefs(value.templateId, value.templateBindings, templates)
    && (value.board === undefined || isBoardConfig(value.board))
    && (value.dispatchLimit === undefined || isDispatchValue(value.dispatchLimit))
    && value.models.every((r, i, all) => all.findIndex(other => sameRoute(r, other)) === i)
    && (value.modelSettings === undefined || (Array.isArray(value.modelSettings) && value.modelSettings.every(isModelSetting)
      && value.modelSettings.every((r, i, all) => all.findIndex(other => sameRoute(r, other)) === i)))
    && (!value.followParent || !value.models.length) && (!value.reasoningEffort || value.models.length === 1)
    && (value.followParent === undefined || typeof value.followParent === 'boolean')
    && (value.reasoningEffort === undefined || typeof value.reasoningEffort === 'string')
}
function validLibrary(library: unknown): library is ProfileLibrary {
  if (!record(library) || (library.templates !== undefined && !validTemplates(library.templates))) return false
  const { templates } = library
  return typeof library.revision === 'number' && Number.isSafeInteger(library.revision) && library.revision >= 0
    && Array.isArray(library.profiles) && library.profiles.every(p => record(p) && typeof p.id === 'string' && !!p.id
      && typeof p.name === 'string' && p.name.length <= maxProfileName && p.templateOverride === undefined && preference(p, templates))
    && library.profiles.some(p => p.id === library.defaultId)
    && new Set(library.profiles.map(p => p.id)).size === library.profiles.length
}
function valid(value: unknown, standalone: boolean): value is Snapshot {
  if (!record(value) || (value.library !== undefined && !validLibrary(value.library))) return false
  return preference(value, value.library?.templates) && typeof value.revision === 'number'
    && Number.isSafeInteger(value.revision) && value.revision >= 0 && typeof value.locked === 'boolean'
    && (value.library === undefined ? value.profileId === undefined : typeof value.profileId === 'string')
    && (standalone ? value.templateOverride === undefined : validTemplateId(value.templateOverride, value.library?.templates))
    && Array.isArray(value.presets) && value.presets.every(preset)
    && (value.defaultModel === undefined || route(value.defaultModel))
    && (value.dispatchCount === undefined || isDispatchValue(value.dispatchCount))
    && (value.activeWorkers === undefined || Number.isSafeInteger(value.activeWorkers))
}

function problem(status: number, value: unknown): SettingsError {
  const code = record(value) ? value.error : undefined
  if (status === 401 || status === 403) return 'access'
  if (status === 409 && (code === 'locked' || code === 'stale' || code === 'session')) return code
  if (status === 422 && (code === 'models' || code === 'effort' || code === 'preset' || code === 'duplicate'
    || code === 'last' || code === 'in-use')) return code
  if (status === 400 || status === 415 || status === 422) return 'invalid'
  if (status === 503 && code === 'storage') return 'storage'
  return 'unavailable'
}

// Template library edits and session overrides cannot be merged into a profile patch.
function independent(change: Change) {
  return !!change.saveTemplate || change.deleteTemplate !== undefined || change.templateOverride !== undefined
}

// A revision increase alone is not an acknowledgement. Check the actual scope and contents.
function confirms(before: Snapshot, change: Change, after: Snapshot, standalone: boolean) {
  if (after.revision !== before.revision + 1) return false
  const op = change.profile
  const reset = op?.kind === 'use' || op?.kind === 'create' || (standalone && op?.kind === 'delete')
  const override = change.templateOverride === undefined ? before.templateOverride : change.templateOverride ?? undefined
  if (after.templateOverride !== (reset ? undefined : override)) return false
  const prev = before.library, book = after.library
  if (prev) {
    if (!book || !after.profileId) return false
    const templates = change.saveTemplate ? upsertTemplate(change.saveTemplate, prev.templates)
      : change.deleteTemplate ? prev.templates?.filter(row => row.id !== change.deleteTemplate) : prev.templates
    if (!sameJson(templates ?? [], book.templates ?? [])) return false
    if (independent(change)) {
      if (change.deleteTemplate && !prev.templates?.some(row => row.id === change.deleteTemplate)) return false
      return book.revision === prev.revision + (change.saveTemplate || change.deleteTemplate ? 1 : 0)
        && before.profileId === after.profileId && matchesConfig(before, after)
        && prev.defaultId === book.defaultId && prev.profiles.length === book.profiles.length
        && prev.profiles.every((p, i) => {
          const row = book.profiles[i]
          return p.id === row.id && p.name === row.name && matchesConfig(p, row)
        })
    }
    const selected = profileById(book, after.profileId)
    const source = profileById(prev, before.profileId)
    const linked = source && matchesConfig(source, before)
    if ((change.templateId !== undefined || change.templateBindings !== undefined) && !linked) return false
    const writesBook = op?.kind !== 'use' && (op || linked)
    if (writesBook && book.revision !== prev.revision + 1) return false
    if (!writesBook && (op || !source) && book.revision !== prev.revision) return false
    if (!op && linked && (!selected || !matchesConfig(selected, after))) return false
    if (op?.kind === 'use') {
      const expected = profileById(prev, op.id)
      return !!expected && after.profileId === op.id && matchesConfig(expected, after)
    }
    if (op?.kind === 'create') return !!selected && !profileById(prev, selected.id) && selected.name === op.name.trim()
      && matchesConfig(before, selected) && matchesConfig(before, after)
    if (op?.kind === 'delete') return !profileById(book, before.profileId) && (standalone
      ? !!selected && selected.id === book.defaultId && matchesConfig(selected, after)
      : after.profileId === before.profileId && matchesConfig(before, after))
    if (before.profileId !== after.profileId) return false
    if (op?.kind === 'rename' && selected?.name !== op.name.trim()) return false
    if (op?.kind === 'default' && book.defaultId !== after.profileId) return false
  } else if (op || independent(change) || change.templateId !== undefined || change.templateBindings !== undefined || change.board) return false
  return matchesConfig(configOf(before, change), after)
}

function mergeChange(base: Change | undefined, next: Change): Change {
  const merged = { ...base, ...next }
  if (next.models !== undefined) {
    // Changing the selection supersedes single-selection effort, not a named model edit.
    if (next.reasoningEffort === undefined) delete merged.reasoningEffort
    if (next.followParent === undefined) delete merged.followParent
  }
  if (next.templateBindings !== undefined) delete merged.templateId
  else if (next.templateId !== undefined && merged.templateBindings) {
    merged.templateBindings = { ...merged.templateBindings, final: next.templateId }
  }
  return merged
}

// A blank id denotes the standalone Plugins page, which never addresses a session.
export class SessionSettings {
  private current: LoadState = { busy: false }
  private listeners = new Set<() => void>()
  private abort?: AbortController
  private readonly queued: Change[] = []
  private queuedReload = false
  private activeLoop?: Promise<void>
  private owners = 0
  private started = false
  // Drafts belong to a single session, profile and provider/model pair.
  private readonly drafts = new Map<string, string>()
  readonly id: string
  private readonly send: Transport
  constructor(id: string, send: Transport) { this.id = id; this.send = send }
  snapshot = () => this.current
  getSnapshot = this.snapshot
  // Several slots can mount together. Only the first visible owner reads the session.
  mount(started: boolean) {
    const transition = started && !this.started
    this.started ||= started
    const first = this.owners++ === 0
    if (transition && !this.current.data?.locked) void this.refresh()
    else if (first && !this.current.busy) void this.load()
    return () => { this.owners-- }
  }
  refresh() { return this.load(undefined, true) }
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn) } }
  get subscribers() { return this.listeners.size }
  browse(profileId: string) {
    const { data, busy } = this.current
    if (!data?.library || this.id || busy) return
    const profile = profileById(data.library, profileId)
    if (!profile) return
    this.set({ busy: false, data: { ...configOf(profile), profileId, library: data.library,
      revision: data.revision, locked: false, presets: data.presets, defaultModel: data.defaultModel } })
  }
  private draftKey(route: Route) { return JSON.stringify([this.current.data?.profileId, route.provider, route.model]) }
  scenarioDraft(route: Route) { return this.drafts.get(this.draftKey(route)) }
  setScenarioDraft(route: Route, text?: string) {
    const key = this.draftKey(route)
    if (text === undefined) this.drafts.delete(key)
    else this.drafts.set(key, text)
  }
  private set(state: LoadState) { this.current = state; this.listeners.forEach(fn => fn()) }
  // Cache only against the exact host directory generation.
  private readonly images = new WeakMap<object, Promise<Route[]>>()
  private readonly lifetime = new AbortController()
  imageRoutes(groups: object) {
    const prior = this.images.get(groups)
    if (prior) return prior
    const task = this.send(path + '?view=images&sessionId=' + encodeURIComponent(this.id), {
      method: 'GET', cache: 'no-store', signal: this.lifetime.signal,
    }).then(async response => {
      const body: unknown = response.ok ? await response.json() : undefined
      if (!Array.isArray(body) || !body.every(route)) throw new Error('Invalid input capability metadata')
      return body
    }).catch(() => { this.images.delete(groups); return [] })
    this.images.set(groups, task)
    return task
  }
  dispose() {
    this.drafts.clear()
    this.queued.length = 0; this.queuedReload = false; this.abort?.abort(); this.lifetime.abort(); this.listeners.clear()
  }
  load(change?: Change, invalidate = false): Promise<void> {
    if (change && !this.current.data) return this.activeLoop ?? Promise.resolve()
    if (this.current.busy && this.activeLoop) {
      if (change) {
        if (change.profile || this.current.pending?.profile) return this.activeLoop
        const last = this.queued.at(-1)
        if (last && !independent(last) && !independent(change)) this.queued[this.queued.length - 1] = mergeChange(last, change)
        else this.queued.push(change)
        this.set({ ...this.current, pending: mergeChange(this.current.pending, change) })
      } else if (invalidate || this.current.pending) {
        this.queuedReload = true
      }
      return this.activeLoop
    }
    // Assign activeLoop before drain() notifies subscribers synchronously so re-entrant load() calls join it.
    let resolve!: () => void
    const promise = new Promise<void>(r => { resolve = r })
    this.activeLoop = promise
    void this.drain(change).finally(() => {
      if (this.activeLoop === promise) this.activeLoop = undefined
      resolve()
    })
    return promise
  }

  private async request(signal: AbortSignal, data?: Snapshot, change?: Change): Promise<Outcome> {
    try {
      const profileId = data?.profileId
      const url = this.id ? path + (change ? '' : '?sessionId=' + encodeURIComponent(this.id))
        : path + '?view=profiles' + (!change && profileId ? '&profileId=' + encodeURIComponent(profileId) : '')
      const response = await this.send(url, {
        method: change ? 'POST' : 'GET', signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]), cache: 'no-store',
        ...(change ? { headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sessionId: this.id || undefined, revision: data?.revision, profileId, libraryRevision: data?.library?.revision, ...change }) } : {}),
      })
      const value: unknown = await response.json().catch(() => undefined)
      if (!response.ok) return { error: problem(response.status, value) }
      return valid(value, !this.id) ? { data: value } : { error: 'response' }
    } catch {
      return { error: 'retry' }
    }
  }

  private async drain(change?: Change): Promise<void> {
    const controller = new AbortController()
    const { signal } = controller
    this.abort = controller
    let data = this.current.data
    while (!signal.aborted) {
      this.set({ data, busy: true, pending: change })
      let error: SettingsError | undefined
      let selection = data
      if (change && data) {
        const outcome = await this.request(signal, data, change)
        if (signal.aborted) return
        const ack = outcome.data && confirms(data, change, outcome.data, !this.id)
        if (ack) selection = outcome.data
        // A queued write is conditional on the preceding, fully matched acknowledgement.
        // Verify the final write in the batch against a separate, uncached read.
        if (ack && this.queued.length) {
          data = outcome.data
          change = this.queued.shift()
          continue
        }
        error = outcome.error ?? (ack ? undefined : 'unconfirmed')
        if (error === 'locked' && change.preset !== undefined) {
          // The first turn can lock the preset while saving. Only drop the locked field.
          const first = this.queued[0]
          const { preset: _locked, ...remaining } = first && !independent(first) ? mergeChange(change, this.queued.shift()!) : change
          if (Object.keys(remaining).length) this.queued.unshift(remaining)
          change = undefined
          error = undefined
        }
      }

      // Read after a rejection too: a stale revision or a lost response must not poison the
      // next click. Never resend a POST implicitly, especially after a connection reset.
      let read: Outcome
      do {
        this.queuedReload = false
        read = await this.request(signal, selection)
        if (signal.aborted) return
      } while (this.queuedReload)
      const fresh = read.data && (!data || (read.data.library?.revision ?? 0) >= (data.library?.revision ?? 0)
        && (read.data.revision > data.revision || (read.data.revision === data.revision
          && read.data.profileId === data.profileId && data.templateOverride === read.data.templateOverride
          && matchesConfig(data, read.data))))
        ? read.data : undefined
      if (change && data) {
        const verified = fresh && confirms(data, change, fresh, !this.id)
        if (verified && (error === 'retry' || error === 'response' || error === 'unconfirmed')) error = undefined
        if (!verified) error ??= read.error ?? (fresh && fresh.revision > data.revision + 1 ? 'stale' : 'unconfirmed')
      } else if (!fresh) error = read.error ?? 'stale'
      data = fresh ?? data
      if (error || !this.queued.length) {
        this.queued.length = 0
        this.set({ data, busy: false, ...(error ? { error } : {}) })
        return
      }
      change = this.queued.shift()
    }
  }
}
