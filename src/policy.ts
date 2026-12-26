// Minimal coordinator surface: dispatch, messaging, interruption, discovery and result retrieval.
export const coreCoordinatorTools = [
  'subagent', 'send_message', 'interrupt_agent', 'list_agents', 'get_subagent_result',
  'nexus_decide', 'nexus_deliver',
] as const

export const modelDiscoveryTool = 'list_subagent_models'

// Full ceiling permitted on a Nexus coordinator (model discovery is exposed conditionally).
export const coordinatorTools: readonly string[] = [...coreCoordinatorTools, modelDiscoveryTool]

// Tools stripped from Nexus-spawned workers (and their descendants) so Nexus remains the
// single human-facing gateway and workers cannot mutate host configuration or block on wait loops.
export const workerDeniedTools: readonly string[] = [
  'nexus_decide', 'nexus_deliver',
  'ask_user_question',
  'plan', 'enter_plan_mode', 'exit_plan_mode',
  'present',
  'plugin_manager', 'plugin_market', 'install_plugin', 'uninstall_plugin',
  'session_send_message',
  'schedule_create', 'schedule_edit', 'schedule_view', 'schedule_list', 'schedule_update', 'schedule_delete',
  'create_goal', 'update_goal',
  'wait_agent',
  'enter_worktree', 'exit_worktree',
]

// Additional mutating/shell/orchestration tools stripped when a worker runs under a readonly mandate.
export const readonlyDeniedTools: readonly string[] = [
  'write', 'edit', 'apply_patch', 'multi_edit', 'str_replace_editor', 'notebook_edit',
  'delete', 'remove', 'mkdir', 'move', 'rename', 'copy',
  'bash', 'pwsh', 'shell', 'exec',
  'terminal_open', 'terminal_send', 'terminal_signal', 'terminal_close',
  'terminal_write', 'terminal_create', 'terminal_run', 'terminal_kill',
  'pty_create', 'pty_write', 'pty_kill', 'pty_resize',
  'job_kill',
  'cua', 'cua_run_code',
  'workflow',
  'team_task_create', 'team_task_update',
  'subagent', 'subagent_fork',
]

export function allowedCoordinatorTools(includeModelDiscovery: boolean): string[] {
  return includeModelDiscovery ? [...coreCoordinatorTools, modelDiscoveryTool] : [...coreCoordinatorTools]
}

export function deniedWorkerTools(mode: 'readonly' | 'write'): readonly string[] {
  return mode === 'readonly' ? [...workerDeniedTools, ...readonlyDeniedTools] : workerDeniedTools
}
