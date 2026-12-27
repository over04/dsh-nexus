import type { Agent, Host, ToolRun } from './host'

export function sendMessageTool(send: (agent: Agent, target: string, message: string, signal: AbortSignal, taskId?: string) => Promise<string>) {
  return {
    name: 'send_message', host: 'independent' as const,
    description: 'Send a message to another agent. A working agent receives it at its next step; an idle agent starts a new turn. Returns delivery confirmation.',
    parameters: { type: 'object', additionalProperties: false, required: ['agent', 'message'], properties: {
      agent: { type: 'string', description: 'The name or session ID of another agent, as shown by list_agents.' },
      message: { type: 'string', description: 'The message to deliver.' },
      task_id: { type: 'string', minLength: 1, maxLength: 2048,
        description: 'Bind an idle worker to this open task. Assign the task to the worker with nexus_tasks first.' },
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
        'Work only on your assigned branch; use the supplied task ID for updates. Coordinate with active peers.',
        'Return results, changes, evidence, blockers and decisions to your coordinator in your final reply. Never ask or decide for the user.',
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
