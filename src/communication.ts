import type { Agent, Host, ToolRun } from './host'
import type { WorkerIsolation, WorkerMode } from './shared'

export interface WorkerMandate {
  /** Nexus root, even for a nested worker. */
  parentId: string
  mode: WorkerMode
  isolation: WorkerIsolation
  cwd?: string
  branch?: string
}

// Shadow the preset contributions on this worker only. The host already sends
// its final answer to the delegating agent when the turn settles.
export function bindWorkerPrompt(agent: Agent, subagents: Host['subagents'], mandate: WorkerMandate, fields?: () => string) {
  const prompt = agent.ctx.systemPrompt
  const progress = prompt.section({ name: 'behavior:progress-updates', order: 100, text: '' })
  const identity = prompt.context({
    name: 'subagent:identity', order: 120, required: true, interpolate: false,
    text: () => {
      const { self, parent } = subagents.namesOf(agent)
      return `You are ${JSON.stringify(self)}, delegated by ${JSON.stringify(parent)}.`
    },
  })
  const scope = prompt.context({
    name: 'nexus:worker-mandate', order: 122, required: true, interpolate: false,
    text: () => {
      const lines = [
        'Investigate within the assignment. Coordinate only with active peers. Escalate uncertain trade-offs before making a consequential change.',
        'Report succinctly: conclusion; key changes or evidence; boundary decisions with locations and reasons; unresolved choices for the coordinator. Omit empty headings.',
        'Only verify directly affected paths. Do not repeat successful checks, narrate test runs or include private reasoning. Report failures that affect the result.',
        'Do not prompt the user or change host/plugin settings.',
      ]
      if (fields) lines.push('Cover these delivery fields where relevant: ' + fields())
      if (mandate.mode === 'readonly') lines.push('Read-only assignment.')
      if (mandate.isolation === 'worktree') {
        lines.push(`Worktree: ${mandate.cwd ?? ''}${mandate.branch ? ` (${mandate.branch})` : ''}`)
      }
      return lines.join('\n')
    },
  })
  return () => { scope(); identity(); progress() }
}

export function bindPeerMessages(
  ctx: Host,
  workers: ReadonlyMap<Agent, { rootId: string }>,
  live: ReadonlySet<string>,
) {
  // A name lookup can yield after the guard. Cancel the native delivery if its
  // recipient stops working in the meantime, before DSH can cold-resume it.
  const inboxes = new WeakMap<Agent, AbortController>()
  const deliveries = new WeakMap<ToolRun, AbortSignal>()
  function close(agent: Agent) {
    inboxes.get(agent)?.abort()
    inboxes.delete(agent)
  }
  ctx.on('agent/status', ({ agent, status }) => {
    if (status === 'idle') close(agent)
  })
  ctx.on('tools/execute', async (run, next) => {
    const untilIdle = deliveries.get(run)
    if (!untilIdle) return next()
    const original = run.signal
    run.signal = AbortSignal.any([original, untilIdle])
    try { return await next() } finally { run.signal = original }
  })

  function check(sender: Agent, rootId: string, run: ToolRun) {
    const args = run.arguments
    const to = args && typeof args === 'object' && 'agent' in args ? args.agent : undefined
    if (to === 'lead' || to === rootId) return 'Return results or critical decisions in your final reply.'
    if (typeof to !== 'string' || !to || to === sender.id) return 'Message an active peer only.'
    for (const [peer, binding] of workers) {
      if (binding.rootId !== rootId || peer === sender || !live.has(peer.id)) continue
      if (peer.status !== 'running' || ctx.agents.get(peer.id) !== peer) continue
      if (to !== peer.id && to !== ctx.subagents.namesOf(peer).self) continue
      let inbox = inboxes.get(peer)
      if (!inbox) {
        inbox = new AbortController()
        inboxes.set(peer, inbox)
      }
      deliveries.set(run, inbox.signal)
      return undefined
    }
    return 'Message an active peer only.'
  }
  return { check, close }
}
