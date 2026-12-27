import { isMessageId, maxMessageLength, messageLimits } from './dashboard.ts'
import { record } from './templates.ts'
import type { BoardMessage } from './dashboard.ts'
import type { Agent, Host } from './host.ts'

function textOf(value: unknown) {
  if (typeof value !== 'string' || !value.trim()) return
  if (value.length <= maxMessageLength) return value
  return value.slice(0, maxMessageLength - 1).replace(/[\uD800-\uDBFF]$/, '') + '…'
}

export function appendMessage(previous: BoardMessage[], message: BoardMessage) {
  if (previous.some(row => row.id === message.id)) return previous
  const rows = [...previous, message].sort((a, b) => a.at - b.at)
  let chars = 0
  for (let i = rows.length - 1; i >= 0; i--) {
    chars += rows[i].text.length
    if (chars > messageLimits.chars || rows.length - i > messageLimits.count) return rows.slice(i + 1)
  }
  return rows
}

type Owner = (agent: Agent) => Agent | undefined
interface Delivery { root: Agent; to: string; at: number }

// Only advertise browser prompt routes. The Gateway still authorizes the actual caller
// and DSH checks residency, capacity and resumability again at admission.
export function messageTargets(ctx: Host, root: Agent, workers: readonly { id: string }[], owner: Owner) {
  const targets: string[] = []
  try {
    const archived = new Set(ctx.get('workspaceRegistry')?.archivedSessionIds)
    if (archived.has(root.id) || owner(root) !== root) return targets
    if (typeof ctx.get('sessionController')?.prompt === 'function') targets.push(root.id)
    if (!workers.length || typeof ctx.subagents.prompt !== 'function') return targets
    const snapshot = ctx.sessionProjections.getProjections?.(root.session, ['subagentCatalog'])
    if (!record(snapshot) || 'error' in snapshot || !record(snapshot.values)) return targets
    const catalog = snapshot.values.subagentCatalog
    if (!Array.isArray(catalog)) return targets
    const allowed = new Set(workers.map(worker => worker.id))
    allowed.delete(root.id)
    for (const entry of catalog) {
      if (!record(entry) || entry.mode !== 'continuable' || !isMessageId(entry.id)
        || !allowed.delete(entry.id) || archived.has(entry.id)) continue
      const resident = ctx.agents.get(entry.id)
      if (!resident || owner(resident) === root) targets.push(entry.id)
    }
  } catch { /* Missing or changing native services must not break the live board. */ }
  return targets
}

export function bindDiscussion(ctx: Host, owner: Owner, publish: (id: string, message: BoardMessage) => void) {
  // A new assignment and a real send_message both enter the inbox as agent-message.
  // Keep only delivery coordinates until the final tool outcome confirms the same inbox id.
  const deliveries = new WeakMap<Agent, Map<string, Delivery>>()
  ctx.on('agent/inbox/inserted', ({ agent, message }) => {
    if (!record(message) || message.role !== 'user' || !record(message.source)
      || !isMessageId(message.id) || !isMessageId(agent.id)) return
    const { id, source, content } = message
    try {
      if (source.kind === 'user') {
        if (!isMessageId(source.rpcId) || !/^nexus-.+/.test(source.rpcId) || !Array.isArray(content)
          || content.length !== 1 || !record(content[0]) || content[0].type !== 'text') return
        const text = textOf(content[0].text)
        if (!text) return
        const root = owner(agent)
        if (root) publish(root.id, { id, from: null, to: agent.id, at: Date.now(), text })
        return
      }
      if (source.kind !== 'agent-message' || source.form !== 'relay' || !isMessageId(source.senderSessionId)) return
      const sender = ctx.agents.get(source.senderSessionId)
      const root = owner(agent)
      if (!root || !sender || sender.id !== source.senderSessionId || sender === agent || owner(sender) !== root) return
      const pending = deliveries.get(sender) ?? new Map<string, Delivery>()
      if (pending.has(id)) return
      if (pending.size >= messageLimits.count) {
        const oldest = pending.keys().next()
        if (!oldest.done) pending.delete(oldest.value)
      }
      pending.set(id, { root, to: agent.id, at: Date.now() })
      deliveries.set(sender, pending)
    } catch { /* Observation must never reject an inbox insertion. */ }
  })
  ctx.on('tools/result', ({ name, agent, arguments: args }, result) => {
    if (name !== 'send_message' || !agent || !record(result) || result.isError !== false || !record(result.value)) return
    const id = result.value.messageId
    if (!isMessageId(id)) return
    const pending = deliveries.get(agent)
    if (!pending) return
    const delivery = pending.get(id)
    if (!delivery) return
    pending.delete(id)
    const text = record(args) && textOf(args.message)
    if (text && owner(agent) === delivery.root) {
      publish(delivery.root.id, { id, from: agent.id, to: delivery.to, at: delivery.at, text })
    }
  })
}
