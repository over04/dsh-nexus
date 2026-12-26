import type { Agent, Assignment, PresetContext, ToolRun } from './host'
import { coordinatorTools } from './policy'
import { validWorkerName } from './shared'
import { registerDecision } from './decision'
import { registerDelivery } from './delivery'
import type { WorkerIsolation, WorkerMode } from './shared'

export const name = 'nexus-dispatch'
export const inject = ['tools', 'nexusDispatch', 'systemPrompt']

const maxDescriptionLength = 1024

const fields = {
  description: {
    type: 'string',
    description: 'Short task label in the user’s language (max 1024 chars).',
  },
  prompt: {
    type: 'string',
    description: 'Goal, constraints, known findings and acceptance criteria.',
  },
  verification: { type: 'string', description: 'Required for write. Minimum verification: only the specific behavior or affected paths to check.' },
  persistent_tests: { type: 'string', enum: ['update', 'none'],
    description: 'Required for write. update: add or update focused tests; none: verify temporarily without creating test files.' },
  name: {
    type: 'string',
    description: 'Optional unique lowercase name (1-32 chars: [a-z][a-z0-9-]*, not "lead").',
  },
  mode: {
    type: 'string',
    enum: ['readonly', 'write'],
  },
  isolation: {
    type: 'string',
    enum: ['shared', 'worktree'],
  },
  provider: {
    type: 'string',
    description: 'Required with model.',
  },
  model: {
    type: 'string',
    description: 'Required with provider.',
  },
  reasoning_effort: {
    type: 'string',
    description: 'Requires provider and model.',
  },
}

function assignment(value: unknown): Assignment {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected assignment')
  const args: Record<string, string> = {}
  for (const [key, v] of Object.entries(value)) {
    if (!Object.hasOwn(fields, key) || typeof v !== 'string' || !v.trim()) throw new Error('Invalid field: ' + key)
    args[key] = v.trim()
  }
  if (!args.description || !args.prompt) throw new Error('Provide description and prompt')
  if (args.description.length > maxDescriptionLength) {
    throw new Error(`description must be at most ${maxDescriptionLength} characters`)
  }
  if (args.name !== undefined && !validWorkerName(args.name)) {
    throw new Error('Invalid worker name: use 1-32 lowercase letters, digits, or hyphens starting with a letter, and not "lead"')
  }
  if (args.mode !== undefined && args.mode !== 'readonly' && args.mode !== 'write') {
    throw new Error('Invalid mode: expected "readonly" or "write"')
  }
  if (args.isolation !== undefined && args.isolation !== 'shared' && args.isolation !== 'worktree') {
    throw new Error('Invalid isolation: expected "shared" or "worktree"')
  }
  if (!!args.provider !== !!args.model) throw new Error('Select provider and model together')
  if (args.reasoning_effort && !args.provider) throw new Error('reasoning_effort requires provider and model')
  if (args.reasoning_effort !== undefined && args.reasoning_effort.length > 64) {
    throw new Error('Invalid reasoning_effort')
  }
  const mode: WorkerMode = (args.mode as WorkerMode | undefined) ?? 'readonly'
  const strategy = args.persistent_tests
  if (mode === 'write' && (!args.verification || !strategy)) throw new Error('Write assignments require verification and persistent_tests')
  if (strategy !== undefined && strategy !== 'update' && strategy !== 'none') throw new Error('Invalid persistent_tests')
  if (mode === 'readonly' && strategy === 'update') throw new Error('Read-only assignments cannot change tests')
  if (args.verification?.length > 1024) throw new Error('verification must be at most 1024 characters')
  const isolation = mode === 'readonly' ? 'shared' : args.isolation as WorkerIsolation | undefined
  return {
    description: args.description,
    prompt: args.prompt,
    ...(args.verification ? { verification: args.verification } : {}),
    ...(strategy ? { persistentTests: strategy } : {}),
    ...(args.name ? { name: args.name } : {}),
    mode,
    ...(isolation ? { isolation } : {}),
    ...(args.provider ? { provider: args.provider, model: args.model } : {}),
    ...(args.reasoning_effort ? { reasoningEffort: args.reasoning_effort } : {}),
  }
}

function caller(run: ToolRun): Agent {
  run.signal.throwIfAborted()
  if (!run.agent) throw new Error('A live parent agent is required')
  return run.agent
}

export function apply(ctx: PresetContext) {
  registerDecision(ctx)
  registerDelivery(ctx)
  // Only the limit and reply format reopen the window. Usage belongs in an admitted snapshot or
  // a successful dispatch receipt, not a new full runtime reminder on each call.
  ctx.systemPrompt.context({
    name: 'nexus:dispatch-limit', order: 123, required: true, interpolate: false,
    text: ({ session, agent }) => {
      const id = session?.id ?? agent?.session.id
      if (!id) return ''
      const { limit } = ctx.nexusDispatch.budget(id)
      return `Session subagent limit: ${limit ?? 'unlimited'}.`
    },
  })
  ctx.systemPrompt.context({
    name: 'nexus:dispatch-balance', order: 124, required: true, interpolate: false,
    text: ({ session, agent }) => {
      const id = session?.id ?? agent?.session.id
      if (!id) return ''
      const { limit, used } = ctx.nexusDispatch.budget(id)
      if (limit === undefined) return ''
      return `Used: ${used}; remaining: ${Math.max(0, limit - used)}.`
    },
  })
  ctx.tools.guard((run) => {
    const allowed = run.agent && ctx.nexusDispatch.allowedTools
      ? ctx.nexusDispatch.allowedTools(run.agent)
      : coordinatorTools
    if (!allowed.includes(run.name)) return {
      reason: 'Delegate this work to a subagent.', info: { name: 'ToolNotFoundError', code: 'UNKNOWN_TOOL' },
    }
    return ctx.nexusDispatch.checkToolCall?.(run)
  })
  ctx.tools.register({
    name: 'subagent', host: 'independent',
    description: 'Delegate a task to a new subagent.',
    parameters: { type: 'object', properties: fields, required: ['description', 'prompt'], additionalProperties: false },
    isConcurrencySafe: () => true,
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['kind', 'name', 'mode', 'isolation'],
        properties: {
          kind: { type: 'string', const: 'activation' },
          name: { type: 'string' },
          remaining: { type: 'integer' },
          mode: { type: 'string', enum: ['readonly', 'write'] },
          isolation: { type: 'string', enum: ['shared', 'worktree'] },
          branch: { type: 'string' },
          cwd: { type: 'string' },
        },
      },
      render: (_, value) => {
        if (!value || typeof value !== 'object') return [{ type: 'text', text: 'started subagent' }]
        const v = value as { name?: string; mode?: string; isolation?: string; branch?: string; remaining?: number }
        const parts = [`started subagent ${v.name ?? ''}`.trim()]
        if (v.mode) parts.push(`[${v.mode}${v.isolation === 'worktree' ? `, worktree${v.branch ? `:${v.branch}` : ''}` : ''}]`)
        if (v.remaining !== undefined) parts.push(`Session dispatch slots remaining: ${v.remaining}.`)
        return [{ type: 'text', text: parts.join(' ') }]
      },
      presentationMeta: (_, value) => value,
    },
    execute: (input, run) => ctx.nexusDispatch.start(caller(run), assignment(input), run.signal),
  })
  ctx.tools.register({
    name: 'get_subagent_result', host: 'independent',
    description: 'Get a subagent’s result or list results if no name is given.',
    parameters: {
      type: 'object', additionalProperties: false,
      properties: { name: { type: 'string', description: 'Direct worker name.' } },
    },
    isConcurrencySafe: () => true,
    output: { schema: { type: 'string' }, render: (_, value) => [{ type: 'text', text: String(value) }] },
    async execute(input, run) {
      if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => key !== 'name')) {
        throw new Error('Expected an optional worker name')
      }
      const name = 'name' in input ? input.name : undefined
      if (name !== undefined && (typeof name !== 'string' || !validWorkerName(name))) throw new Error('Invalid worker name')
      return JSON.stringify(await ctx.nexusDispatch.result(caller(run), name))
    },
  })
  ctx.tools.register({
    name: 'list_subagent_models', host: 'independent',
    description: 'List available subagent models.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    isConcurrencySafe: () => true,
    output: { schema: { type: 'string' }, render: (_, value) => [{ type: 'text', text: String(value) }] },
    async execute(_, run) {
      const routes = await ctx.nexusDispatch.models(caller(run))
      return routes.length ? JSON.stringify(routes) : 'No explicit choice. Omit provider and model to use the session default.'
    },
  })
}
