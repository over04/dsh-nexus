import { startNexus } from '../src/index.ts'

// These fixtures model the host services only. The real preset root runs in runtime-smoke.
export function apply(ctx) {
  return startNexus(ctx, { key: agent => agent.ctx, acquire: () => () => {} })
}
