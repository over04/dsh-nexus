import { randomUUID } from 'node:crypto'
import type { Agent, PresetContext } from './host.ts'
import { decisionInput, isDecisionAnswer } from './decision-types.ts'
import type { Decision } from './decision-types.ts'

interface Waiting {
  decision: Decision
  signal: AbortSignal
  abort(): void
  resolve(result: string): void
  reject(reason: unknown): void
}

export function createDecisions() {
  const waiting = new Map<string, Waiting>()
  let disposed = false

  function release(sessionId: string) {
    const entry = waiting.get(sessionId)
    if (entry) {
      waiting.delete(sessionId)
      entry.signal.removeEventListener('abort', entry.abort)
    }
    return entry
  }

  function cancel(sessionId: string) {
    release(sessionId)?.reject(new DOMException('Nexus decision cancelled', 'AbortError'))
  }

  return {
    async ask(agent: Agent, input: unknown, signal: AbortSignal): Promise<string> {
      signal.throwIfAborted()
      if (disposed) throw new Error('Nexus decisions are unavailable')
      const sessionId = agent.id
      if (!sessionId || agent.session.header?.parentSession) throw new Error('Only the main session can request a decision')
      if (waiting.has(sessionId)) throw new Error('A decision is already pending in this session')
      const decision = { id: randomUUID(), ...decisionInput(input) }
      return new Promise<string>((resolve, reject) => {
        const abort = () => release(sessionId)?.reject(signal.reason)
        waiting.set(sessionId, { decision, signal, abort, resolve, reject })
        signal.addEventListener('abort', abort, { once: true })
      })
    },
    pending(sessionId: string): Decision | undefined {
      const entry = waiting.get(sessionId)
      if (entry) return structuredClone(entry.decision)
    },
    // Only the user-facing route has this method. Validate and claim the request before waking the agent.
    answer(sessionId: string, input: unknown): boolean {
      const entry = waiting.get(sessionId)
      if (!entry || entry.signal.aborted || !isDecisionAnswer(input) || input.id !== entry.decision.id) return false
      const option = entry.decision.options[input.index]
      if (!option || option.excluded) return false
      release(sessionId)
      entry.resolve(JSON.stringify({ index: input.index, label: option.label, note: input.note?.trim() || undefined }))
      return true
    },
    cancel,
    dispose() {
      disposed = true
      for (const id of waiting.keys()) cancel(id)
    },
  }
}

export function registerDecision(ctx: PresetContext) {
  ctx.tools.register({
    name: 'nexus_decide', host: 'independent',
    description: 'Ask the user to choose one option. Wait for their confirmation and return the selected label, zero-based index and optional note as JSON.',
    parameters: {
      type: 'object', additionalProperties: false, required: ['question', 'context', 'options'],
      properties: {
        question: { type: 'string', description: 'Short question in the user’s language (up to 96 characters).' },
        context: { type: 'string', description: 'One sentence explaining the trade-off (up to 240 characters).' },
        options: {
          type: 'array', description: '2–5 distinct options, at least one selectable.',
          items: {
            type: 'object', additionalProperties: false, required: ['label', 'description', 'impact'],
            properties: {
              label: { type: 'string', description: 'Option name (up to 80 characters).' },
              description: { type: 'string', description: 'Effect or cost in one sentence (up to 240 characters).' },
              impact: { type: 'array', items: { type: 'string' }, description: '1–4 short scope or impact tags (up to 48 characters each).' },
              recommended: { type: 'boolean', description: 'Recommend at most one selectable option.' },
              excluded: { type: 'string', description: 'Disable this option and explain why (up to 180 characters).' },
            },
          },
        },
      },
    },
    isConcurrencySafe: () => false,
    output: { schema: { type: 'string' }, render: (_, result) => [{ type: 'text', text: String(result) }] },
    async execute(input, { agent, signal }) {
      signal.throwIfAborted()
      if (!agent) throw new Error('A live main session is required')
      return ctx.nexusDispatch.ask(agent, input, signal)
    },
  })
}
