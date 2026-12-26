import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { record } from './templates.ts'
import type { Agent } from './host'

// The log, not the current surface or an in-memory turn counter, owns admission.
// A fork has its own first window; a resumed Session replays the same window.
const stateSchema = z.strictObject({
  inherited: z.int().nonnegative(),
  admitted: z.boolean(),
  dispatchPolicy: z.string().nullable(),
  compaction: z.string().nullable(),
  summarized: z.boolean(),
  correction: z.enum(['none', 'needed', 'sent', 'delivered']),
})
type State = z.infer<typeof stateSchema>
interface SessionEvent {
  seq: number
  type: string
  data: { source?: { kind?: string; sections?: readonly unknown[] }; compactionId?: string; error?: unknown
    meta?: unknown; message?: { content?: unknown[]; isError?: boolean }; interrupted?: boolean }
}
export interface Admission { stateOf(session: object): State }

function dispatchPolicy(sections: readonly unknown[] = []) {
  const keys: string[] = []
  for (const row of sections) {
    if (record(row) && (row.name === 'nexus:dispatch-limit' || row.name === 'nexus:reply-template')
      && typeof row.text === 'string') keys.push(row.text)
  }
  return keys.length ? JSON.stringify(keys) : null
}

function needsCard(content: unknown[] = []) {
  if (content.some(b => record(b) && b.type === 'tool-call')) return false
  const text = content.flatMap(b => record(b) && b.type === 'text' && typeof b.text === 'string' ? [b.text] : []).join('\n').trim()
  return text.length > 160 || /^(?:对不起|抱歉|很抱歉|sorry\b|i apologi[sz]e\b)|\n\s*\S|[。！？.!?]\s+\S|[。！？]\S/i.test(text)
}

// The Host wakes an idle parent or steers an active one. Do not issue a correction or
// publish a final result while its settlement message still awaits a model step.
export function hasPendingSettlement(agent: Agent): boolean {
  const inbox = agent.inbox
  return !!inbox && (inbox.nextStep.some(m => m.source?.kind === 'subagent-settled')
    || inbox.nextTurn.some(m => m.source?.kind === 'subagent-settled'))
}

export function correctReply(agent: Agent, windows: Admission) {
  if (windows.stateOf(agent.session).correction !== 'needed') return
  agent.inject({ role: 'user', id: randomUUID(), source: { kind: 'nexus-format', form: 'notice', summary: 'Nexus delivery format' },
    content: [{ type: 'text', text: 'Give the final answer using nexus_deliver now. Complete the required sections of the active template from the available facts. No new work, extra tests, apologies, private reasoning or follow-up prose.' }] })
}

export const contextWindows = {
  key: 'nexusContextWindows',
  stateVersion: 3,
  stateSchema,
  init: (_header: unknown, inherited: number): State => ({ inherited, admitted: false, dispatchPolicy: null, compaction: null,
    summarized: false, correction: 'none' }),
  apply(state: State, event: SessionEvent): State {
    if (event.seq < state.inherited) return state
    const { type, data } = event
    if (type === 'turn/start' && state.correction !== 'none') return { ...state, correction: 'none' }
    if (type === 'user/message' && data.source?.kind === 'nexus-format') return { ...state, correction: 'sent' }
    if (type === 'tool/result' && record(data.meta) && data.meta.nexusDelivery === 1 && !data.message?.isError) {
      return { ...state, correction: 'delivered' }
    }
    if (type === 'assistant/message' && !data.interrupted && state.correction !== 'sent' && state.correction !== 'delivered') {
      const correction = needsCard(data.message?.content) ? 'needed' : 'none'
      return correction === state.correction ? state : { ...state, correction }
    }
    if (type === 'user/message' && data.source?.kind === 'runtime-context') {
      const policy = dispatchPolicy(data.source.sections)
      return state.admitted && policy === state.dispatchPolicy ? state : { ...state, admitted: true, dispatchPolicy: policy }
    }
    if (type === 'compaction/start' && data.compactionId) {
      return { ...state, compaction: data.compactionId, summarized: false }
    }
    if (state.compaction === null) return state
    if (type === 'session/end-seed') return { ...state, compaction: null, summarized: false }
    if (data.compactionId !== state.compaction) return state
    if (type === 'compaction/summary') return { ...state, summarized: true }
    if (type !== 'compaction/end') return state
    const committed = state.summarized && data.error === undefined
    return { ...state, admitted: state.admitted && !committed, compaction: null, summarized: false }
  },
}

interface Projector { project(sections: readonly unknown[]): unknown }
function isProjector(value: unknown): value is Projector {
  return !!value && typeof value === 'object' && 'project' in value && typeof value.project === 'function'
}

// rc.5 calls project() both when proposing a step and again AFTER refreshing required
// providers on every attempt. Filtering pre-step messages or the prompt waterfall
// cannot stop that second append. Adapt only this agent, never the shared service,
// class prototype, session writer or provider. The host still builds and logs the message.
export function bindContextWindow(agent: Agent, windows: Admission): () => void {
  const target = agent.runtimeContext
  if (!isProjector(target)) throw new Error('Nexus requires the DSH agent loop runtime-context projector')
  const own = Object.getOwnPropertyDescriptor(target, 'project')
  const native = target.project
  let active = true
  const project = (sections: readonly unknown[]) => {
    if (!active) return native.call(target, sections)
    const state = windows.stateOf(agent.session)
    if (state.admitted && state.dispatchPolicy === dispatchPolicy(sections)) return undefined
    const candidate = native.call(target, sections)
    if (candidate !== undefined || !sections.length) return candidate
    // A successful partial compaction can retain an identical snapshot. Render
    // with native supersession framing without writing the real retained state.
    const fresh = Object.create(target, { retained: { value: null } })
    return native.call(fresh, sections)
  }
  Object.defineProperty(target, 'project', { configurable: true, writable: true, value: project })
  return () => {
    active = false
    if (target.project !== project) return
    if (own) Object.defineProperty(target, 'project', own)
    else Reflect.deleteProperty(target, 'project')
  }
}
