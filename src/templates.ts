import type { Template } from './reply.ts'
export { bindingsFor, controls, eventFor, isContainer, isControl, isTemplate, maxDepth, maxNodes, record, requiresCheck,
  requiresNote, sectionLimits, validateFields } from './card-schema.ts'

export const unknownCardMessage = 'Unknown card. Read the current catalog with nexus_card list.'

export function getTemplate(id: string, templates: readonly Template[]): Template {
  const card = templates.find(t => t.id === id)
  if (!card) throw new Error(unknownCardMessage)
  return card
}
