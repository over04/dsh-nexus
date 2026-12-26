import { isDeepStrictEqual } from 'node:util'

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

// DSH merges systemPrompt.tools providers separately from the native registry.
// Keep only the schemas of this step’s actual callable entries. A provider can
// also reuse an allowed name, so a name filter alone is not sufficient.
function requestStep(agent: object, input: unknown, allowed: readonly string[]) {
  if (!record(input) || input.kind !== 'enter' || !record(input.assembly) || !Array.isArray(input.assembly.tools)
    || !record(input.toolStep) || input.toolStep.agent !== agent || !Array.isArray(input.toolStep.declarations)) {
    throw new Error('Nexus requires a prepared DSH step with captured tool declarations')
  }
  const captured = new Map<string, Record<string, unknown>>()
  for (const entry of input.toolStep.declarations) {
    if (record(entry) && typeof entry.name === 'string' && allowed.includes(entry.name)) captured.set(entry.name, entry)
  }
  const tools = input.assembly.tools.filter((schema: unknown) => {
    if (!record(schema) || typeof schema.name !== 'string') return false
    const entry = captured.get(schema.name)
    if (!entry || schema.description !== entry.description || (schema.deferLoading === true) !== (entry.deferLoading === true)
      || !isDeepStrictEqual(schema.parameters, entry.parameters)) return false
    captured.delete(schema.name)
    return true
  })
  if (tools.length === input.assembly.tools.length) return input
  return { ...input, assembly: { ...input.assembly, tools } }
}

// rc.5 exposes no tool list to the presentation waterfall. Intercept only the
// admitted step of this Nexus coordinator, before the native request header is
// recorded. Leave messages, systemUpdates, context, tool identities and retries intact.
export function bindRequestTools(agent: object, allowed: () => readonly string[]): () => void {
  if (!('step' in agent) || typeof agent.step !== 'function') throw new Error('Nexus requires the DSH agent loop step method')
  const own = Object.getOwnPropertyDescriptor(agent, 'step')
  const native = agent.step
  let active = true
  const step = (input: unknown, ...args: unknown[]) => {
    const decision = active ? requestStep(agent, input, allowed()) : input
    return Reflect.apply(native, agent, [decision, ...args])
  }
  Object.defineProperty(agent, 'step', { configurable: true, writable: true, value: step })
  return () => {
    active = false
    if (agent.step !== step) return
    if (own) Object.defineProperty(agent, 'step', own)
    else Reflect.deleteProperty(agent, 'step')
  }
}
