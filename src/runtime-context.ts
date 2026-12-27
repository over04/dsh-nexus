import { z } from 'zod'
import type { Agent } from './host'

// The log, not the current surface or an in-memory turn counter, owns admission.
// A fork has its own first window; a resumed Session replays the same window.
const stateSchema = z.strictObject({
  inherited: z.int().nonnegative(),
  admitted: z.boolean(),
  compaction: z.string().nullable(),
  summarized: z.boolean(),
})
type State = z.infer<typeof stateSchema>
interface SessionEvent {
  seq: number
  type: string
  data: { source?: { kind?: string }; compactionId?: string; error?: unknown }
}
export interface Admission { stateOf(session: object): State }

// Publication of a final answer must not race a pending completion notice.
export function hasPendingSettlement(agent: Agent): boolean {
  const inbox = agent.inbox
  return !!inbox && (inbox.nextStep.some(m => m.source?.kind === 'subagent-settled')
    || inbox.nextTurn.some(m => m.source?.kind === 'subagent-settled'))
}

export const contextWindows = {
  key: 'nexusContextWindows',
  stateVersion: 5,
  stateSchema,
  init: (_header: unknown, inherited: number): State => ({ inherited, admitted: false, compaction: null, summarized: false }),
  apply(state: State, event: SessionEvent): State {
    if (event.seq < state.inherited) return state
    const { type, data } = event
    if (type === 'user/message' && data.source?.kind === 'runtime-context') {
      return state.admitted ? state : { ...state, admitted: true }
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
    // Only a committed compaction reopens admission, never a change in provider output.
    if (windows.stateOf(agent.session).admitted) return undefined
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
