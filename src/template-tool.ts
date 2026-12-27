import { z } from 'zod'
import type { Dispatch, PresetContext } from './host.ts'
import { cardInput } from './card-tool.ts'
import { templateManagementTool } from './policy.ts'
import type { Template } from './reply.ts'
import { isTemplate } from './templates.ts'

const id = z.string().min(1).max(48)
const revision = z.int().nonnegative()
const actions = ['list', 'read', 'save', 'remove'] as const

export const templateCommand = cardInput(z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('list') }),
  z.strictObject({ action: z.literal('read'), id }),
  z.strictObject({ action: z.literal('save'), revision, template: z.custom<Template>(isTemplate, 'Invalid card template') }),
  z.strictObject({ action: z.literal('remove'), revision, id }),
]), 'Use nexus_template list for current IDs and revision.')

type Tool = Parameters<PresetContext['tools']['register']>[0]

export function templateTool(execute: NonNullable<Dispatch['template']>): Tool {
  return {
    name: templateManagementTool, host: 'independent',
    description: 'Manage global card templates. List or read before saving or removing.',
    parameters: { type: 'object', required: ['action'], additionalProperties: false, properties: {
      action: { type: 'string', enum: actions },
      id: { type: 'string', description: 'Template ID for read or remove.' },
      revision: { type: 'integer', description: 'Library revision from list or read for save or remove.' },
      template: { type: 'object', description: 'Save: complete template with id, name, description, mode, sections and ui. Same ID replaces.' },
    } },
    isConcurrencySafe: () => false,
    output: { schema: { type: 'string' }, render: (_, value) => [{ type: 'text', text: String(value) }] },
    async execute(input, run) {
      run.signal.throwIfAborted()
      if (!run.agent) throw new Error('A live Nexus coordinator is required')
      return JSON.stringify(await execute(run.agent, input, run.signal))
    },
  }
}
