import type { Agent } from './host.ts'

// Without the native Timeline owner its Todo mask is released. Hide Todo here as well:
// the host only injects stale-list reminders while todo_write is visible to the agent.
const planningTools = ['timeline_tree', 'timeline_tasks', 'timeline_pull', 'timeline_read', 'timeline_reply', 'todo_write']

interface InstallationEvents {
  on?(name: 'timeline/installation', collect: (installations: { scope: object | undefined }[]) => void): () => void
}

// The caller owns the verified coordinator/worker binding. DSH uses the agent
// object itself (not its session id or preset) as this context's scope key.
export function bindTimelineIsolation(agent: Agent): () => void {
  const ctx: Agent['ctx'] & InstallationEvents = agent.ctx
  if (typeof ctx.on !== 'function') return () => {}
  const releases: (() => void)[] = []
  // Release ownership before lifting the mask: tools/change then sees the
  // native installation again, including its decision whether to mask Todo.
  const dispose = () => { for (const release of releases.splice(0)) release() }
  try {
    // A nearer scoped installation owns reminders and timed reports. Timeline's
    // prompt providers are separate and must be shadowed by their own names.
    releases.push(ctx.on('timeline/installation', installations => { installations.push({ scope: agent }) }))
    releases.push(ctx.systemPrompt.section({ name: 'timeline:planning', order: 120, text: '' }))
    releases.push(ctx.systemPrompt.context({ name: 'timeline:state', order: 120, text: '' }))
    releases.push(ctx.systemPrompt.context({ name: 'timeline:maintenance', order: 121, text: '' }))
    releases.push(ctx.tools.guard(run => planningTools.includes(run.name) ? 'Use nexus_tasks for planning and progress in this session.' : undefined))
    releases.push(ctx.tools.restrict({ deny: [...planningTools] }))
    return dispose
  } catch (error) {
    dispose()
    throw error
  }
}
