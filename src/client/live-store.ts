import { phases } from '../activity.ts'
import type { Activity } from '../activity.ts'
import { isTelemetry } from '../card-data.ts'
import { isDecision } from '../decision-types.ts'
import type { Decision } from '../decision-types.ts'
import { path } from '../shared.ts'
import { record } from '../templates.ts'
import type { Transport } from './store.ts'

interface Update { revision: string; activity: Activity; decision?: Decision }
interface View { update?: Update; error?: boolean }
const initial: View = {}
const string = (v: unknown) => typeof v === 'string'
function valid(value: unknown): value is Update {
  if (!record(value) || !string(value.revision) || (value.decision !== undefined && !isDecision(value.decision))) return false
  const data = value.activity
  if (!record(data) || !isTelemetry(data)) return false
  return Array.isArray(data.workers) && data.workers.every(w => record(w) && string(w.id) && string(w.name) && string(w.label)
    && Number.isFinite(w.startedAt) && (w.endedAt === undefined || Number.isFinite(w.endedAt))
    && ['running', 'completed', 'aborted', 'error', 'max-tokens', 'refusal'].some(s => s === w.status))
    && Array.isArray(data.files) && data.files.every(f => record(f) && string(f.agentId) && string(f.path)
      && typeof f.created === 'boolean' && (f.kind === 'source' || f.kind === 'test' || f.kind === 'other'))
    && Array.isArray(data.events) && data.events.every(e => record(e) && phases.some(p => p === e.phase)
      && string(e.agentId) && string(e.tool) && string(e.label) && Number.isFinite(e.start)
      && (e.end === undefined || Number.isFinite(e.end)))
}

// A single outstanding read per visible Session; the server releases it on change or heartbeat.
export function createLiveStore(send: Transport, supportsCards: () => boolean) {
  const active = new Map<string, ReturnType<typeof create>>()
  const url = (id: string) => path + '?view=live&sessionId=' + encodeURIComponent(id)
  function create(id: string) {
    let value = initial
    let timer: ReturnType<typeof setTimeout> | undefined
    let controller: AbortController | undefined
    const listeners = new Set<() => void>()
    function set(next: View) { value = next; listeners.forEach(fn => fn()) }
    function stop() { clearTimeout(timer); controller?.abort() }
    async function read(force = false) {
      stop()
      controller = new AbortController()
      const { signal } = controller
      try {
        const since = !force && value.update ? '&since=' + encodeURIComponent(value.update.revision) : ''
        const response = await send(url(id) + since + (supportsCards() ? '&cards=1' : ''), {
          method: 'GET', cache: 'no-store', signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
        })
        if (!response.ok) throw new Error()
        if (response.status !== 204) {
          const update: unknown = await response.json()
          if (!valid(update)) throw new Error()
          if (!signal.aborted) set({ update })
        } else if (!signal.aborted && value.error) set({ update: value.update })
      } catch {
        if (!signal.aborted && !value.error) set({ ...value, error: true })
      }
      if (!signal.aborted) timer = setTimeout(() => void read(), value.error ? 3000 : 120)
    }
    return {
      snapshot: () => value, stop, refresh: () => void read(true),
      subscribe(fn: () => void) {
        listeners.add(fn)
        if (listeners.size === 1) void read()
        return () => {
          listeners.delete(fn)
          if (!listeners.size) { stop(); active.delete(id) }
        }
      },
    }
  }
  return {
    source(id: string) {
      return {
        snapshot: () => active.get(id)?.snapshot() ?? initial,
        subscribe(fn: () => void) {
          const source = active.get(id) ?? create(id)
          active.set(id, source)
          return source.subscribe(fn)
        },
      }
    },
    async answer(id: string, input: unknown) {
      const response = await send(url(id), { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify(input), signal: AbortSignal.timeout(15_000) })
      active.get(id)?.refresh()
      if (!response.ok) throw new Error(response.status === 409 ? 'stale' : 'retry')
    },
    refresh() { active.forEach(source => source.refresh()) },
    dispose() { active.forEach(source => source.stop()); active.clear() },
  }
}
