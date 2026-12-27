import { z } from 'zod'
import { isCard, plainReply } from './card-data.ts'
import { maxRelated } from './decision-types.ts'
import type { Dispatch, PresetContext } from './host.ts'
import { record } from './templates.ts'

const id = z.string().trim().min(1).max(1024)
const text = z.string().trim().min(1).max(4000).optional()
const workFields = { title: text, summary: text, reason: text }
const data = z.strictObject({ ...workFields, sections: z.record(z.string(), z.unknown()).optional() })
const content = { data: data.optional(), ...workFields, sections: z.array(z.unknown()).max(12).optional() }
const oneContent = (cmd: { data?: unknown; title?: unknown; summary?: unknown; reason?: unknown; sections?: unknown }) =>
  cmd.data === undefined || [cmd.title, cmd.summary, cmd.reason, cmd.sections].every(value => value === undefined)

// Keep the strict checks on the host; return one actionable issue rather than a JSON error array.
export function cardInput<T>(schema: z.ZodType<T>, hint: string) {
  return { parse(input: unknown) {
    const result = schema.safeParse(input)
    if (result.success) return result.data
    const issue = result.error.issues[0]
    const field = issue.path.join('.')
    const reason = issue.code === 'unrecognized_keys' ? `Unexpected field: ${issue.keys[0].slice(0, 80)}` : issue.message
    throw new Error(`${field ? field + ': ' : ''}${reason}. ${hint}`)
  } }
}

export const cardCommand = cardInput(z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('list'), taskId: id.optional() }),
  z.strictObject({ action: z.literal('read'), cardId: id.optional(), publicationId: id.optional() })
    .refine(cmd => Boolean(cmd.cardId) !== Boolean(cmd.publicationId), 'Specify one card or publication ID'),
  z.strictObject({ action: z.literal('publish'), cardId: id, taskId: id, ...content }).refine(oneContent, 'Do not mix data and legacy fields'),
  z.strictObject({ action: z.literal('update'), publicationId: id, ...content }).refine(oneContent, 'Do not mix data and legacy fields'),
  z.strictObject({ action: z.literal('ask'), cardId: id, questions: z.array(z.unknown()).min(1).max(maxRelated + 1).optional(),
    decision: z.unknown().optional() }).refine(cmd => (cmd.questions === undefined) !== (cmd.decision === undefined), 'Provide questions only'),
  z.strictObject({ action: z.literal('deliver'), cardId: id, ...content }).refine(oneContent, 'Do not mix data and legacy fields'),
]), 'Use nexus_card read for the selected fields.')

type Tool = Parameters<PresetContext['tools']['register']>[0]
export const deliveryWaiting = Object.freeze({ status: 'waiting' } as const)

function isDeliveryWaiting(value: unknown): value is typeof deliveryWaiting {
  return record(value) && value.status === deliveryWaiting.status && Object.keys(value).length === 1
}

function deliveryOutput(raw: unknown) {
  if (typeof raw === 'string') {
    const result: unknown = JSON.parse(raw)
    if (isDeliveryWaiting(result)) return result
    if (record(result) && isCard(result.card)) return { card: result.card, terminal: result.terminal === true }
  }
  throw new Error('Invalid delivery')
}

export function cardTool(dispatch: Dispatch, worker = false): Tool {
  const actions = ['list', 'read', 'publish', 'update']
  if (!worker) actions.push('ask', 'deliver')
  const string = { type: 'string' }
  return {
    name: 'nexus_card', host: 'independent',
    description: 'List configured cards; read the selected template or publication before filling it.' +
      (worker ? '' : ' Never use cards to request system permissions.'),
    parameters: { type: 'object', required: ['action'], additionalProperties: false, properties: {
      action: { type: 'string', enum: actions },
      cardId: { ...string, description: worker ? 'Template ID from list: read or publish.' : 'Template ID from list: read, publish, ask or deliver.' },
      taskId: { ...string, description: 'Publish target, or list your publications for this task.' },
      publicationId: { ...string, description: 'Read or update your published snapshot.' },
      data: { type: 'object', description: 'Display fields from read; update replaces all content.' },
      ...(!worker && { questions: { type: 'array', items: { type: 'object' },
        description: `Ask: 1–${maxRelated + 1} questions per read spec, primary first.` } }),
    } },
    isConcurrencySafe: () => false,
    output: {
      schema: { type: 'string' },
      render: (args, raw) => {
        if (!record(args) || args.action !== 'deliver') return [{ type: 'text', text: String(raw) }]
        const result = deliveryOutput(raw)
        if (!('card' in result)) return [{ type: 'text', text: '尚未交付：仍有子代理结果待处理。' }]
        const { card, terminal } = result
        return [{ type: 'text', text: (terminal ? '' : 'Send this answer as plain Markdown without another call:\n') + plainReply(card) }]
      },
      presentationMeta: (args, raw) => {
        if (!record(args) || args.action !== 'deliver') return {}
        const result = deliveryOutput(raw)
        return 'card' in result ? { nexusDelivery: 1, ...result } : {}
      },
    },
    async execute(input, run) {
      run.signal.throwIfAborted()
      if (!run.agent || !record(input)) throw new Error('A live Nexus agent and a card command are required')
      if (!actions.includes(String(input.action))) throw new Error('Unavailable card action')
      const result = await dispatch.card(run.agent, input, run.signal)
      if (input.action !== 'deliver' || isDeliveryWaiting(result)) return JSON.stringify(result)
      if (!isCard(result)) throw new Error('Invalid delivery')
      const terminal = typeof run.concludeTurn === 'function' && dispatch.canRender(run.agent.id)
      if (terminal) run.concludeTurn?.()
      return JSON.stringify({ card: result, terminal })
    },
  }
}
