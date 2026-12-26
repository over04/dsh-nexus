import type { CardNode, Template } from '../reply.ts'
import { isContainer, isTemplate, maxDepth, maxNodes } from '../templates.ts'

// A slot describes the gap before index in the original tree. The empty parent is the card root.
export interface Slot { parent: string; index: number }
export interface Entry extends Slot { node: CardNode; depth: number }
export function outline(rows: CardNode[], parent = '', depth = 1): Entry[] {
  return rows.flatMap((node, index): Entry[] => [{ node, parent, index, depth },
    ...outline(node.children ?? [], node.id, depth + 1)])
}

export function insertSlot(rows: CardNode[], selected?: Entry): Slot {
  if (!selected) return { parent: '', index: rows.length }
  const { node, parent, index } = selected
  return node.children ? { parent: node.id, index: node.children.length } : { parent, index: index + 1 }
}

export function dropSlot(entry: Entry, fraction: number): Slot {
  if (entry.node.children && fraction > 0.22 && fraction < 0.78) return insertSlot([], entry)
  return { parent: entry.parent, index: entry.index + Number(fraction >= 0.5) }
}

export function replaceNode(nodes: CardNode[], id: string, node?: CardNode): CardNode[] {
  return nodes.flatMap(item => item.id === id ? node ? [node] : []
    : item.children ? [{ ...item, children: replaceNode(item.children, id, node) }] : [item])
}

// Reject invalid moves before removing the source: a failed drop must never lose a subtree.
export function placeNode(rows: CardNode[], source: string | CardNode, slot: Slot) {
  const entries = outline(rows)
  const from = typeof source === 'string' ? entries.find(e => e.node.id === source) : undefined
  const node = typeof source === 'string' ? from?.node : source
  const dest = entries.find(e => e.node.id === slot.parent)
  const siblings = slot.parent ? dest?.node.children : rows
  if (!node || !siblings || !Number.isInteger(slot.index) || slot.index < 0 || slot.index > siblings.length) return rows
  const subtree = outline([node])
  if (subtree.some(e => e.node.id === slot.parent || e.depth + (dest?.depth ?? 0) > maxDepth)) return rows
  if (!from && (entries.length + subtree.length > maxNodes || subtree.some(e => entries.some(item => item.node.id === e.node.id)))) return rows
  const index = slot.index - Number(from?.parent === slot.parent && from.index < slot.index)
  if (from?.parent === slot.parent && from.index === index) return rows
  const insert = (children: CardNode[], parent: string): CardNode[] => {
    const next = children.filter(item => item.id !== from?.node.id).map(item => item.children
      ? { ...item, children: insert(item.children, item.id) } : item)
    if (parent === slot.parent) next.splice(index, 0, node)
    return next
  }
  return insert(rows, '')
}

export function parents(rows: CardNode[], node: CardNode) {
  const excluded = new Set(outline([node]).map(e => e.node.id))
  return outline(rows).filter(e => isContainer(e.node.type) && !excluded.has(e.node.id))
}

export interface Frame { template: Template; selected: string }
export interface History { past: Frame[]; current: Frame; future: Frame[]; group?: string }
export function startHistory(template: Template): History {
  return { past: [], current: { template, selected: template.ui[0]?.id ?? '' }, future: [] }
}

// Coalesce changes to a single text field until blur; keep selection with each revision.
export function recordEdit(history: History, current: Frame, group?: string): History {
  if (history.current.template === current.template) return { ...history, current }
  const past = group && group === history.group ? history.past : [...history.past.slice(-59), history.current]
  return { past, current, future: [], group }
}
export function stepHistory({ past, current, future }: History, redo: boolean): History {
  if (redo && future.length) return { past: [...past, current], current: future[0], future: future.slice(1) }
  if (!redo && past.length) return { past: past.slice(0, -1), current: past[past.length - 1], future: [current, ...future] }
  return { past, current, future }
}

// Editing JSON cannot retarget another template, nor can malformed data reach the renderer.
export function parseSource(text: string, id: string): Template | 'tplSyntax' | 'tplInvalid' | 'tplChangedId' {
  let value: unknown
  try { value = JSON.parse(text) } catch { return 'tplSyntax' }
  if (!isTemplate(value)) return 'tplInvalid'
  return value.id === id ? value : 'tplChangedId'
}
