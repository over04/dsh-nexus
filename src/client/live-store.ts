import { isActivity } from '../activity.ts'
import type { BoardSession } from '../dashboard.ts'
import { isBoardMessages, isMessageId } from '../dashboard.ts'
import { isDecision, isDecisionAnswer } from '../decision-types.ts'
import type { Decision } from '../decision-types.ts'
import { isBoardConfig } from '../phases.ts'
import { path } from '../shared.ts'
import { isTaskBook } from '../tasks.ts'
import { isPublishedCards } from '../card-data.ts'
import { record } from '../templates.ts'
import type { Transport } from './store.ts'

interface Update extends Omit<BoardSession, 'id' | 'title'> {
  revision: string; title?: string; decision?: Decision; sessions?: BoardSession[]
}
interface View { update?: Update; error?: boolean }
const initial: View = {}

function validData({ activity, tasks, config, cards, cwd, pendingDecision, messages, messageTargets }: Record<string, unknown>, id: string) {
  return isActivity(activity) && (activity.coordinatorId === undefined || activity.coordinatorId === id)
    && (cwd === undefined || (typeof cwd === 'string' && cwd.length > 0 && cwd.length <= 4096 && !/[\x00-\x1f\x7f]/.test(cwd)))
    && (pendingDecision === undefined || typeof pendingDecision === 'boolean')
    && (tasks === undefined || (isTaskBook(tasks) && tasks.sessionId === id))
    && (config === undefined || isBoardConfig(config))
    && (messages === undefined || isBoardMessages(messages))
    && (messageTargets === undefined || (Array.isArray(messageTargets) && messageTargets.every(isMessageId)))
    && (cards === undefined || isPublishedCards(cards))
}

function valid(value: unknown, id: string, compare: boolean): value is Update {
  if (!record(value) || typeof value.revision !== 'string' || !validData(value, id)
    || (value.id !== undefined && value.id !== id)
    || (value.title !== undefined && typeof value.title !== 'string')
    || (value.decision !== undefined && !isDecision(value.decision))) return false
  const { sessions } = value
  return sessions === undefined || (compare && Array.isArray(sessions)
    && sessions.every(s => record(s) && typeof s.id === 'string' && s.id && s.id !== id && typeof s.title === 'string'
      && s.decision === undefined && s.messages === undefined && s.messageTargets === undefined && validData(s, s.id))
    && new Set(sessions.map(s => s.id)).size === sessions.length)
}

// A single outstanding read per visible Session; the server releases it on change or heartbeat.
export function createLiveStore(send: Transport, supportsCards: () => boolean) {
  const active = new Map<string, ReturnType<typeof create>>()
  const url = (id: string) => path + '?view=live&sessionId=' + encodeURIComponent(id)
  function create(id: string) {
    let value = initial
    let comparisons = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    let controller: AbortController | undefined
    const listeners = new Set<() => void>()
    function set(next: View) { value = next; listeners.forEach(fn => fn()) }
    function stop() { clearTimeout(timer); controller?.abort() }
    async function read(force = false) {
      stop()
      controller = new AbortController()
      const { signal } = controller
      const compare = comparisons > 0
      try {
        const since = !force && !value.error && value.update ? '&since=' + encodeURIComponent(value.update.revision) : ''
        const response = await send(url(id) + since + (supportsCards() ? '&cards=1' : '') + (compare ? '&compare=1' : ''), {
          method: 'GET', cache: 'no-store', signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
        })
        if (!response.ok) throw new Error()
        if (response.status !== 204) {
          const update: unknown = await response.json()
          if (!valid(update, id, compare)) throw new Error()
          if (!signal.aborted) set({ update })
        } else if (!signal.aborted && value.error) set({ update: value.update })
      } catch {
        if (!signal.aborted && !value.error) set({ ...value, error: true })
      }
      if (!signal.aborted) timer = setTimeout(() => void read(), value.error ? 3000 : 120)
    }
    return {
      snapshot: () => value, stop, refresh: () => void read(true),
      subscribe(fn: () => void, compare: boolean) {
        listeners.add(fn)
        if (compare) comparisons++
        // The dashboard projection can change while the current session revision stays identical.
        if (listeners.size === 1 || (compare && comparisons === 1)) void read(true)
        return () => {
          if (!listeners.delete(fn) || active.get(id)?.stop !== stop) return
          if (compare) comparisons--
          if (!listeners.size) { stop(); active.delete(id) }
          else if (compare && !comparisons) {
            if (value.update?.sessions) set({ ...value, update: { ...value.update, sessions: undefined } })
            void read(true)
          }
        }
      },
    }
  }
  return {
    source(id: string, compare = false) {
      return {
        snapshot: () => active.get(id)?.snapshot() ?? initial,
        decisionTarget(target: string) {
          const current = active.get(id)?.snapshot()
          if (!current?.update || current.error) return
          if (target === id) return current.update.decision ? id : undefined
          if (compare) return current.update.sessions?.find(s => s.id === target && s.pendingDecision)?.id
        },
        subscribe(fn: () => void) {
          const source = active.get(id) ?? create(id)
          active.set(id, source)
          return source.subscribe(() => fn(), compare)
        },
      }
    },
    async answer(id: string, input: unknown) {
      if (!isDecisionAnswer(input) || active.get(id)?.snapshot().update?.decision?.id !== input.id) throw new Error('stale')
      const response = await send(url(id), { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify(input), signal: AbortSignal.timeout(15_000) })
      active.get(id)?.refresh()
      if (!response.ok) throw new Error(response.status === 409 ? 'stale' : 'retry')
    },
    refresh() { active.forEach(source => source.refresh()) },
    dispose() { active.forEach(source => source.stop()); active.clear() },
  }
}
