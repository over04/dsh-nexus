import type { Host } from './host'

type Subagents = Host['subagents']

// DSH samples the capacity inside its manager after asynchronous preparation.
// Shadow only that read for this start: the real pool, name reservations,
// lifecycle and shutdown state remain shared. Never mutate the service or its config.
export function startWorker(service: Subagents, options: Parameters<Subagents['startActivation']>[0]) {
  const manager = 'manager' in service ? service.manager : undefined
  if (manager !== undefined && (!manager || typeof manager !== 'object'
    || !('maxActiveSubagents' in manager) || typeof manager.maxActiveSubagents !== 'function')) {
    throw new Error('Nexus requires the DSH subagent manager capacity reader')
  }
  const scoped: Subagents = Object.create(service, {
    manager: { value: manager && Object.create(manager, {
      maxActiveSubagents: { value: () => Number.MAX_SAFE_INTEGER },
    }) },
  })
  return scoped.startActivation(options)
}
