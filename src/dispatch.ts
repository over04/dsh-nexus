import type { Agent, Assignment, PresetContext, ToolRun } from './host.ts'
import { coordinatorTools } from './policy.ts'
import { validWorkerName } from './shared.ts'
import { cardTool } from './card-tool.ts'
import { taskTool } from './task-tool.ts'
import { templateTool } from './template-tool.ts'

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
    description: 'Assignment, constraints and acceptance criteria.',
  },
  task_id: { type: 'string', description: 'Open branch ID from nexus_tasks. Create it before dispatch.' },
  verification: { type: 'string', description: 'Minimum verification for affected behavior or paths.' },
  persistent_tests: { type: 'string', enum: ['update', 'none'],
    description: 'update: add or update focused tests; none: verify temporarily without creating test files.' },
  name: {
    type: 'string',
    description: 'Optional unique lowercase name (1-32 chars: [a-z][a-z0-9-]*, not "lead").',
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
  if (!args.task_id) throw new Error('Create an open task with nexus_tasks and pass its task_id')
  if (args.description.length > maxDescriptionLength) {
    throw new Error(`description must be at most ${maxDescriptionLength} characters`)
  }
  if (args.name !== undefined && !validWorkerName(args.name)) {
    throw new Error('Invalid worker name: use 1-32 lowercase letters, digits, or hyphens starting with a letter, and not "lead"')
  }
  if (args.task_id?.length > 1024) throw new Error('task_id must be at most 1024 characters')
  if (!!args.provider !== !!args.model) throw new Error('Select provider and model together')
  if (args.reasoning_effort && !args.provider) throw new Error('reasoning_effort requires provider and model')
  if (args.reasoning_effort !== undefined && args.reasoning_effort.length > 64) {
    throw new Error('Invalid reasoning_effort')
  }
  const strategy = args.persistent_tests
  if (strategy !== undefined && strategy !== 'update' && strategy !== 'none') throw new Error('Invalid persistent_tests')
  if (args.verification?.length > 1024) throw new Error('verification must be at most 1024 characters')
  return {
    description: args.description,
    prompt: args.prompt,
    ...(args.verification ? { verification: args.verification } : {}),
    ...(strategy ? { persistentTests: strategy } : {}),
    ...(args.name ? { name: args.name } : {}),
    taskId: args.task_id,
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
  ctx.tools.register(taskTool(ctx.nexusDispatch.tasks))
  ctx.tools.register(cardTool(ctx.nexusDispatch))
  if (ctx.nexusDispatch.template) ctx.tools.register(templateTool(ctx.nexusDispatch.template))
  ctx.systemPrompt.context({
    name: 'nexus:catalog', order: 125, required: true, interpolate: false,
    text: ({ session, agent }) => {
      const id = session?.id ?? agent?.id
      return id ? ctx.nexusDispatch.catalog(id) : ''
    },
  })
  ctx.systemPrompt.context({
    name: 'nexus:dispatch-limit', order: 123, required: true, interpolate: false,
    text: ({ session, agent }) => {
      const id = session?.id ?? agent?.session.id
      if (!id) return ''
      const { limit } = ctx.nexusDispatch.budget(id)
      return `New-worker limit: ${limit ?? 'unlimited'}.`
    },
  })
  ctx.systemPrompt.context({
    name: 'nexus:dispatch-balance', order: 124, required: true, interpolate: false,
    text: ({ session, agent }) => {
      const id = session?.id ?? agent?.session.id
      if (!id) return ''
      const { limit, used } = ctx.nexusDispatch.budget(id)
      if (limit === undefined) return ''
      return `New-worker slots left: ${Math.max(0, limit - used)}.`
    },
  })
  ctx.tools.guard((run) => {
    const allowed = run.agent && ctx.nexusDispatch.allowedTools
      ? ctx.nexusDispatch.allowedTools(run.agent)
      : coordinatorTools
    if (!allowed.includes(run.name)) return {
      reason: 'Delegate this work to a subagent.', info: { name: 'ToolNotFoundError', code: 'UNKNOWN_TOOL' },
    }
  })
  ctx.tools.register({
    name: 'subagent', host: 'independent',
    description: 'Start a new worker on a task. The worker tracks its own progress; the host settles its run.',
    parameters: { type: 'object', properties: fields, required: ['task_id', 'description', 'prompt'], additionalProperties: false },
    isConcurrencySafe: () => true,
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['kind', 'name'],
        properties: {
          kind: { type: 'string', const: 'activation' },
          name: { type: 'string' },
          remaining: { type: 'integer' },
        },
      },
      render: (_, value) => {
        if (!value || typeof value !== 'object') return [{ type: 'text', text: 'started subagent' }]
        const v = value as { name?: string; remaining?: number }
        const parts = [`started subagent ${v.name ?? ''}`.trim()]
        if (v.remaining !== undefined) parts.push(`Session dispatch slots remaining: ${v.remaining}.`)
        return [{ type: 'text', text: parts.join(' ') }]
      },
      presentationMeta: (_, value) => value,
    },
    execute: (input, run) => ctx.nexusDispatch.start(caller(run), assignment(input), run.signal),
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
