import type { Agent, Host, ToolRun } from './host'

type Send = (agent: Agent, target: string, message: string, signal: AbortSignal, taskId?: string) => Promise<string>

export function sendMessageTool(send: Send, worker = false) {
  return {
    name: 'send_message', host: 'independent' as const,
    description: worker
      ? 'Coordinate with an active peer, or escalate a blocker or decision to lead. Results are delivered automatically.'
      : 'Message an active worker or resume an idle worker on an assigned task.',
    parameters: { type: 'object', additionalProperties: false, required: ['agent', 'message'], properties: {
      agent: { type: 'string', description: 'Exact agent name or session ID from list_agents.' },
      message: { type: 'string', description: 'The message to deliver.' },
      ...(worker ? { reason: { type: 'string', enum: ['blocker', 'decision'], description: 'Required only when contacting lead.' } }
        : { task_id: { type: 'string', description: 'Required for idle workers: assign the open task first. Omit for active workers.' } }),
    } },
    isConcurrencySafe: () => false,
    output: {
      schema: { type: 'object', additionalProperties: false, required: ['messageId'], properties: { messageId: { type: 'string' } } },
      render: (input: unknown) => [{ type: 'text' as const, text: `message delivered to agent ${input && typeof input === 'object' && 'agent' in input ? input.agent : ''}` }],
    },
    async execute(input: unknown, run: ToolRun) {
      if (!run.agent) throw new Error('send_message requires a calling agent')
      if (!input || typeof input !== 'object' || !('agent' in input) || typeof input.agent !== 'string'
        || !('message' in input) || typeof input.message !== 'string') throw new Error('Expected an agent and message')
      if (!input.message.trim()) throw new Error('Provide a message')
      if (worker && 'task_id' in input) throw new Error('Only the coordinator can bind a task')
      const taskId = 'task_id' in input ? input.task_id : undefined
      if (taskId !== undefined && (typeof taskId !== 'string' || !taskId.trim() || taskId.length > 2048)) throw new Error('Invalid task_id')
      return { messageId: await send(run.agent, input.agent, input.message, run.signal, taskId) }
    },
  }
}

// The host delivers one completion notice per activation to the coordinator.
export function bindWorkerPrompt(agent: Agent, subagents: Host['subagents'], catalog?: () => string) {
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
    name: 'nexus:collaboration', order: 122, required: true, interpolate: false,
    text: () => {
      const lines = [
        'Work only on your assigned branch. Plan and track it yourself using nexus_tasks only. Split it if needed and finish its subtasks.',
        'Use update without id or version for this run: report progress at milestones, note decisions and mark blockers promptly. Never combine phase with completion.',
        'Coordinate with active peers by exact name. Alert lead only for blockers or decisions requiring action. Your final reply delivers results and evidence automatically; do not send a duplicate. Never ask or decide for the user.',
        'Verify affected paths only.',
      ]
      if (catalog) lines.push(catalog())
      return lines.join('\n')
    },
  })
  return () => { scope(); identity(); progress() }
}

export function bindPeerMessages(
  ctx: Host,
  workers: ReadonlyMap<Agent, { rootId: string }>,
  live: { has(id: string): boolean },
) {
  // A name lookup can yield after the guard. Cancel the native delivery if its
  // recipient stops working in the meantime, before DSH can cold-resume it.
  const inboxes = new WeakMap<Agent, AbortController>()
  const deliveries = new WeakMap<ToolRun, AbortSignal>()
  function close(agent: Agent) {
    inboxes.get(agent)?.abort()
    inboxes.delete(agent)
  }
  function untilIdle(agent: Agent) {
    let inbox = inboxes.get(agent)
    if (!inbox) {
      inbox = new AbortController()
      inboxes.set(agent, inbox)
    }
    return inbox.signal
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
    if (args && typeof args === 'object' && 'task_id' in args) return 'Only the coordinator can bind a task.'
    const to = args && typeof args === 'object' && 'agent' in args ? args.agent : undefined
    const reason = args && typeof args === 'object' && 'reason' in args ? args.reason : undefined
    if (to === 'lead' || to === rootId) {
      if (reason !== 'blocker' && reason !== 'decision') return 'Specify reason: blocker or decision for lead. Return routine results in your final reply.'
      if (!live.has(sender.id) || ctx.agents.get(sender.id) !== sender || workers.get(sender)?.rootId !== rootId
        || ctx.agents.get(rootId) !== ctx.subagents.rootOf(sender)) return 'Coordinator is unavailable.'
      return undefined
    }
    if (reason !== undefined) return 'Use reason only for escalations to lead.'
    if (typeof to !== 'string' || !to || to === sender.id) return 'Message an active peer only.'
    for (const [peer, binding] of workers) {
      if (binding.rootId !== rootId || peer === sender || !live.has(peer.id)) continue
      if (peer.status !== 'running' || ctx.agents.get(peer.id) !== peer) continue
      if (to !== peer.id && to !== ctx.subagents.namesOf(peer).self) continue
      deliveries.set(run, untilIdle(peer))
      return undefined
    }
    return 'Message an active peer only. Use the exact name from list_agents.'
  }
  return { check, close, untilIdle }
}
