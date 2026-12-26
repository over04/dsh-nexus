import { randomUUID } from 'node:crypto'
import { createDecisions } from './decision.ts'
import type { Agent } from './host.ts'
import type { Activity } from './activity.ts'

interface Channel {
  revision: string
  cardsUntil: number
  readers: Set<() => void>
}

// One event-driven feed for the toolbar, dock and panel. Nothing is retained for unopened sessions.
export function createLiveFeed(current: (id: string) => Agent | undefined, activity: (id: string) => Activity) {
  const channels = new Map<string, Channel>()
  const decisions = createDecisions()
  function changed(id: string) {
    const channel = channels.get(id)
    if (!channel) return
    channel.revision = randomUUID()
    for (const resolve of channel.readers) resolve()
  }
  function clear(id: string) {
    decisions.cancel(id)
    changed(id)
    channels.delete(id)
  }
  function wait(channel: Channel, signal: AbortSignal) {
    signal.throwIfAborted()
    return new Promise<void>(resolve => {
      const finish = () => {
        channel.readers.delete(finish)
        signal.removeEventListener('abort', finish)
        clearTimeout(timeout)
        resolve()
      }
      const timeout = setTimeout(finish, 12_000)
      channel.readers.add(finish)
      signal.addEventListener('abort', finish, { once: true })
    })
  }
  const stale = () => Response.json({ error: 'stale' }, { status: 409 })
  return {
    changed, clear,
    canRender: (id: string) => (channels.get(id)?.cardsUntil ?? 0) > Date.now(),
    async ask(agent: Agent, input: unknown, signal: AbortSignal) {
      if (current(agent.id) !== agent) throw new Error('Session unavailable')
      const answer = decisions.ask(agent, input, signal)
      changed(agent.id)
      try { return await answer } finally { changed(agent.id) }
    },
    async fetch(id: string, params: URLSearchParams, request: Request) {
      const agent = current(id)
      if (!agent) return stale()
      if (request.method === 'POST') {
        const input: unknown = await request.json()
        if (request.signal.aborted || current(id) !== agent || !decisions.answer(id, input)) return stale()
        return Response.json({ accepted: true })
      }
      let channel = channels.get(id)
      if (!channel) {
        channel = { revision: randomUUID(), readers: new Set(), cardsUntil: 0 }
        channels.set(id, channel)
      }
      if (params.get('cards') === '1') channel.cardsUntil = Date.now() + 30_000
      const since = params.get('since')
      if (since === channel.revision) await wait(channel, request.signal)
      if (request.signal.aborted || channels.get(id) !== channel || current(id) !== agent) return stale()
      const headers = { 'Cache-Control': 'no-store' }
      if (since === channel.revision) return new Response(null, { status: 204, headers })
      return Response.json({ revision: channel.revision, activity: activity(id), decision: decisions.pending(id) }, { headers })
    },
    dispose() {
      decisions.dispose()
      for (const id of channels.keys()) clear(id)
    },
  }
}
