export const templateManagementTool = 'nexus_template'

// The coordinator handles scheduling and user-facing decisions and deliveries.
export const coreCoordinatorTools = [
  'subagent', 'send_message', 'interrupt_agent', 'list_agents',
  'nexus_tasks', 'nexus_card', templateManagementTool, 'skill',
] as const

export const modelDiscoveryTool = 'list_subagent_models'
export const coordinatorTools: readonly string[] = [...coreCoordinatorTools, modelDiscoveryTool]

// Workers coordinate through guarded peer messages and return results through DSH notices.
// Direct Session delivery would bypass both routes and can wake unrelated workspaces.
export const coordinatorOnlyTools: readonly string[] = [
  'ask_user_question', 'present', 'subagent', 'subagent_fork',
  'session_send_message', templateManagementTool,
]

export function allowedCoordinatorTools(includeModelDiscovery: boolean): string[] {
  return includeModelDiscovery ? [...coordinatorTools] : [...coreCoordinatorTools]
}
