import { randomUUID } from 'node:crypto'
import type { Agent, PresetContext } from './host.ts'
import { decisionInput, isDecisionAnswer, maxRelated } from './decision-types.ts'
import type { Decision } from './decision-types.ts'
import { readHistory, recall, resolved, validChoice } from './decision-history.ts'
import type { QuestionState } from './decision-history.ts'
import { isTemplate, templateFor } from './templates.ts'
import type { Template } from './reply.ts'

export interface DecisionHost {
  current?(sessionId: string): Agent | undefined
  template?(sessionId: string): Template | undefined
  // Material scope only. Progress, model selection and unrelated tasks are not revisions of this choice.
  scope?(sessionId: string, taskId?: string): string | number | undefined
  read?(sessionId: string): unknown
  write?(sessionId: string, value: string): Promise<void> | void
}

interface Waiting {
  agent: Agent
  decision: Decision & { template: Template }
  states: QuestionState[]
  history: ReturnType<typeof readHistory>
  signal: AbortSignal
  abort(): void
  resolve(result: string): void
  reject(reason: unknown): void
}

export function createDecisions(host: DecisionHost = {}) {
  if (!!host.read !== !!host.write) throw new Error('Decision storage requires both read and write')
  const memory = new Map<string, string>()
  const waiting = new Map<string, Waiting>()
  const saving = new Set<string>()
  let disposed = false

  function owner(agent: Agent) {
    const { id, session } = agent
    if (!id || (session.id !== undefined && session.id !== id) || agent.status !== 'running') return false
    const header = session.header
    if (header && ('origin' in header ? header.origin === 'subagent' : header.parentSession !== undefined)) return false
    return !host.current || host.current(id) === agent
  }

  function scope(id: string, taskId?: string) {
    const version = host.scope ? host.scope(id, taskId) : taskId === undefined ? 0 : undefined
    if (version === undefined) throw new Error('Unknown task scope in this session')
    return version
  }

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

  function active(sessionId: string) {
    const entry = waiting.get(sessionId)
    if (!entry) return
    try {
      if (!entry.signal.aborted && owner(entry.agent)
        && entry.states.every(row => row.scope === scope(sessionId, row.question.taskId))) return entry
    } catch { /* Removed or inaccessible tasks invalidate the entire submitted group. */ }
    cancel(sessionId)
  }

  return {
    async ask(agent: Agent, input: unknown, signal: AbortSignal): Promise<string> {
      signal.throwIfAborted()
      if (disposed) throw new Error('Nexus decisions are unavailable')
      if (!owner(agent)) throw new Error('Only the main session can request a decision')
      const sessionId = agent.id
      if (active(sessionId) || saving.has(sessionId)) throw new Error('A decision is already pending in this session')
      const { related, ...first } = decisionInput(input)
      const template = structuredClone(host.template?.(sessionId) ?? templateFor('decision'))
      if (!isTemplate(template) || template.mode !== 'interactive') throw new Error('Invalid decision template')
      const history = readHistory(host.read ? host.read(sessionId) : memory.get(sessionId))
      const states = [first, ...related ?? []].map(question =>
        recall(history, sessionId, question, scope(sessionId, question.taskId), template))
      const [head, ...rest] = states.filter(row => !row.saved).map(row => row.question)
      signal.throwIfAborted()
      if (!head) return resolved(history, states, []).result
      const decision = { id: randomUUID(), template, ...head, ...(rest.length ? { related: rest } : {}) }
      return new Promise<string>((resolve, reject) => {
        const abort = () => release(sessionId)?.reject(signal.reason)
        waiting.set(sessionId, { agent, decision, states, history, signal, abort, resolve, reject })
        signal.addEventListener('abort', abort, { once: true })
      })
    },
    refresh(sessionId: string) { active(sessionId) },
    pending(sessionId: string): Decision | undefined {
      const entry = active(sessionId)
      if (entry) return structuredClone(entry.decision)
    },
    // The user route is the sole writer. No card response is a DSH permission grant.
    async answer(sessionId: string, input: unknown): Promise<boolean> {
      const entry = active(sessionId)
      if (!entry || saving.has(sessionId) || !isDecisionAnswer(input) || input.id !== entry.decision.id) return false
      const { id, related, ...first } = input
      const fresh = [first, ...related ?? []]
      const open = entry.states.filter(row => !row.saved)
      if (open.length !== fresh.length || !open.every((row, i) => validChoice(entry.decision.template, row.question, fresh[i]))) return false
      const next = resolved(entry.history, entry.states, fresh)
      // Claim before yielding. Only the durable commit releases the tool; a failed
      // write leaves the same request open for a retry, never a second answer.
      saving.add(sessionId)
      try {
        if (host.write) {
          await host.write(sessionId, next.history)
          if (active(sessionId) !== entry) {
            await host.write(sessionId, JSON.stringify(entry.history))
            return false
          }
        } else memory.set(sessionId, next.history)
        release(sessionId)
        entry.resolve(next.result)
        return true
      } finally { saving.delete(sessionId) }
    },
    cancel,
    dispose() {
      disposed = true
      for (const id of waiting.keys()) cancel(id)
      memory.clear()
    },
  }
}

const questionSchema = {
  type: 'object', additionalProperties: false, required: ['question', 'context', 'options'],
  properties: {
    taskId: { type: 'string', description: 'Existing task ID in this session, if the choice is local to that task.' },
    question: { type: 'string', description: 'Short question in the user’s language (up to 96 characters).' },
    context: { type: 'string', description: 'One sentence explaining the trade-off (up to 240 characters).' },
    options: {
      type: 'array', minItems: 2, maxItems: 5, description: 'Offer at least two selectable alternatives with distinct effects.',
      items: {
        type: 'object', additionalProperties: false, required: ['label', 'description', 'impact'],
        properties: {
          label: { type: 'string', description: 'Option name (up to 80 characters).' },
          description: { type: 'string', description: 'Effect or cost in one sentence (up to 240 characters).' },
          impact: { type: 'array', items: { type: 'string' }, description: '1–4 scope or impact tags (up to 48 characters each).' },
          recommended: { type: 'boolean', description: 'Recommend at most one selectable option.' },
          excluded: { type: 'string', description: 'Disable this option and explain why (up to 180 characters).' },
        },
      },
    },
  },
}

export function registerDecision(ctx: PresetContext) {
  ctx.tools.register({
    name: 'nexus_decide', host: 'independent',
    description: 'Resolve genuine product trade-offs not settled by the user. Group related choices in one request. Never request system permissions or authorization. Returns confirmed selections in order as JSON; unchanged choices are reused.',
    parameters: { ...questionSchema, properties: { ...questionSchema.properties,
      related: { type: 'array', minItems: 1, maxItems: maxRelated, items: questionSchema },
    } },
    isConcurrencySafe: () => false,
    output: { schema: { type: 'string' }, render: (_, result) => [{ type: 'text', text: String(result) }] },
    async execute(input, { agent, signal }) {
      signal.throwIfAborted()
      if (!agent) throw new Error('A live main session is required')
      return ctx.nexusDispatch.ask(agent, input, signal)
    },
  })
}
