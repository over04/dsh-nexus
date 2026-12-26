import { randomUUID } from 'node:crypto'
import { createDecisions } from './decision.ts'
import type { DecisionHost } from './decision.ts'
import type { Agent, Serial } from './host.ts'
import type { BoardSession } from './dashboard.ts'

interface FeedHost {
  current(id: string): Agent | undefined
  project(agent: Agent): BoardSession
  peers(id: string): Agent[]
  decisions: DecisionHost
  serial: Serial
}

interface Stream { revision: string; readers: Set<() => void> }
interface Channel {
  main: Stream
  compare?: Stream & { members: Set<string> }
  cardsUntil: number
}

const stream = (): Stream => ({ revision: randomUUID(), readers: new Set() })
function wake(target: Stream) {
  target.revision = randomUUID()
  for (const resolve of target.readers) resolve()
}

function wait(target: Stream, signal: AbortSignal) {
  signal.throwIfAborted()
  return new Promise<void>(resolve => {
    const finish = () => {
      target.readers.delete(finish)
      signal.removeEventListener('abort', finish)
      clearTimeout(timeout)
      resolve()
    }
    const timeout = setTimeout(finish, 12_000)
    target.readers.add(finish)
    signal.addEventListener('abort', finish, { once: true })
  })
}

const headers = { 'Cache-Control': 'no-store' }
const stale = () => Response.json({ error: 'stale' }, { status: 409, headers })

// Separate cursors: a toolbar must not wake for another session, or acknowledge its changes for the panel.
export function createLiveFeed({ current, project, peers, serial, decisions: host }: FeedHost) {
  const channels = new Map<string, Channel>()
  const decisions = createDecisions({ ...host, current })
  function changed(id: string, share = true) {
    decisions.refresh(id)
    for (const [owner, channel] of channels) {
      if (owner === id) wake(channel.main)
      if (channel.compare && (owner === id || (share && channel.compare.members.has(id)))) wake(channel.compare)
    }
  }
  function clear(id: string) {
    decisions.cancel(id)
    changed(id)
    channels.delete(id)
  }
  return {
    changed, clear,
    membershipChanged() {
      for (const channel of channels.values()) if (channel.compare) wake(channel.compare)
    },
    templatesChanged() {
      for (const id of channels.keys()) changed(id, false)
    },
    canRender: (id: string) => (channels.get(id)?.cardsUntil ?? 0) > Date.now(),
    async ask(agent: Agent, input: unknown, signal: AbortSignal) {
      if (current(agent.id) !== agent) throw new Error('Session unavailable')
      const waiting = !!decisions.pending(agent.id)
      const answer = decisions.ask(agent, input, signal)
      const opened = !waiting && !!decisions.pending(agent.id)
      if (opened) changed(agent.id)
      try { return await answer } finally { if (opened) changed(agent.id) }
    },
    async fetch(id: string, params: URLSearchParams, request: Request) {
      const agent = current(id)
      if (!agent) return stale()
      const compare = params.get('compare') === '1'
      if (request.method === 'POST') {
        if (compare) return stale()
        const input: unknown = await request.json()
        // Serialize the check and durable receipt, not the wait for human input.
        return serial(id, async () => {
          if (request.signal.aborted || current(id) !== agent || !await decisions.answer(id, input)) return stale()
          return Response.json({ accepted: true }, { headers })
        })
      }
      let channel = channels.get(id)
      if (!channel) {
        channel = { main: stream(), cardsUntil: 0 }
        channels.set(id, channel)
      }
      if (params.get('cards') === '1') channel.cardsUntil = Date.now() + 30_000
      const target = compare ? channel.compare ??= { ...stream(), members: new Set() } : channel.main
      const since = params.get('since')
      if (since === target.revision) await wait(target, request.signal)
      if (request.signal.aborted || channels.get(id) !== channel || current(id) !== agent) return stale()
      if (since === target.revision) return new Response(null, { status: 204, headers })
      // Resolve membership after the wait. Never forward private decisions or wake a cold Agent.
      const sessions = compare ? peers(id).map(peer => {
        const { id, title, activity, tasks, config, templates } = project(peer)
        const { decision: _privateForm, ...display } = templates ?? {}
        return { id, title, activity, tasks, config, templates: display, pendingDecision: !!decisions.pending(id) }
      }) : undefined
      if (sessions && channel.compare) channel.compare.members = new Set(sessions.map(row => row.id))
      const decision = decisions.pending(id)
      return Response.json({ revision: target.revision, ...project(agent), pendingDecision: !!decision, decision, sessions }, { headers })
    },
    dispose() {
      decisions.dispose()
      for (const id of channels.keys()) clear(id)
    },
  }
}
