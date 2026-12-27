import { z } from 'zod'
import { isCard, plainReply } from './card-data.ts'
import { decisionSchema } from './decision.ts'
import { sectionSchema } from './delivery.ts'
import type { Dispatch, PresetContext } from './host.ts'
import { record } from './templates.ts'

const id = z.string().trim().min(1).max(1024)
const text = z.string().trim().min(1).max(4000).optional()
const content = { title: text, summary: text, reason: text, sections: z.array(z.unknown()).max(12).default([]) }
export const cardCommand = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('list'), taskId: id.optional() }),
  z.strictObject({ action: z.literal('read'), cardId: id }),
  z.strictObject({ action: z.literal('publish'), cardId: id, taskId: id, ...content }),
  z.strictObject({ action: z.literal('update'), publicationId: id, ...content }),
  z.strictObject({ action: z.literal('ask'), cardId: id, decision: z.unknown() }),
  z.strictObject({ action: z.literal('deliver'), cardId: id, ...content }),
])

type Tool = Parameters<PresetContext['tools']['register']>[0]
function delivered(raw: unknown) {
  if (typeof raw === 'string') {
    const result: unknown = JSON.parse(raw)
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
    description: 'Choose cards by description. Read a card for its fields. Publish or replace your own task cards with factual content; measured fields are supplied automatically.' +
      (worker ? '' : ' Ask for unresolved choices with an interactive card, or deliver a display card as the final answer. Never request system permissions.'),
    parameters: { type: 'object', required: ['action'], additionalProperties: false, properties: {
      action: { type: 'string', enum: actions },
      cardId: { ...string, description: 'Catalog ID. Required except for list and update.' },
      taskId: { ...string, description: 'Required for publish. With list, show your publications for this task.' },
      publicationId: { ...string, description: 'Update: ID returned by publish. Send all replacement fields.' },
      title: string, summary: string, reason: string, sections: sectionSchema,
      ...(!worker && { decision: decisionSchema }),
    } },
    isConcurrencySafe: () => false,
    output: {
      schema: { type: 'string' },
      render: (args, raw) => {
        if (!record(args) || args.action !== 'deliver') return [{ type: 'text', text: String(raw) }]
        const { card, terminal } = delivered(raw)
        return [{ type: 'text', text: (terminal ? '' : 'Send this answer as plain Markdown without another call:\n') + plainReply(card) }]
      },
      presentationMeta: (args, raw) => record(args) && args.action === 'deliver'
        ? { nexusDelivery: 1, ...delivered(raw) } : {},
    },
    async execute(input, run) {
      run.signal.throwIfAborted()
      if (!run.agent || !record(input)) throw new Error('A live Nexus agent and a card command are required')
      if (!actions.includes(String(input.action))) throw new Error('Unavailable card action')
      const result = await dispatch.card(run.agent, input, run.signal)
      if (input.action !== 'deliver') return JSON.stringify(result)
      const terminal = typeof run.concludeTurn === 'function' && dispatch.canRender(run.agent.id)
      if (terminal) run.concludeTurn?.()
      return JSON.stringify({ card: result, terminal })
    },
  }
}
