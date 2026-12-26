import type { Telemetry } from './activity.ts'

export const primitives = ['summary', 'items', 'files', 'comparison', 'metrics', 'telemetry'] as const
export type Primitive = typeof primitives[number]
export interface Section { id: string; title: string; kind: Primitive; required: boolean; limit: number; highlight?: boolean }

export const cardTypes = [
  'stack', 'row', 'grid', 'group', 'fold', 'heading', 'text', 'badge', 'divider', 'stat', 'metrics', 'list', 'table',
  'chart', 'ring', 'files', 'phases', 'checks', 'rounds', 'tasks', 'agents', 'progress',
  'input', 'textarea', 'checkbox', 'select', 'choices', 'multi', 'submit',
] as const
export type CardType = typeof cardTypes[number]
export interface CardStyle {
  tone?: 'neutral' | 'accent' | 'success' | 'warning' | 'danger'
  gap?: number; padding?: number; columns?: number; align?: 'start' | 'center' | 'end'
}
export interface CardNode {
  id: string; type: CardType; title?: string; text?: string; bind?: string; children?: CardNode[]
  style?: CardStyle
  when?: { bind: string; op: 'present' | 'empty' | 'eq' | 'neq'; value?: string | number | boolean }
  chart?: 'ring' | 'bars' | 'list'; format?: 'clock' | 'short'; showTotal?: boolean; showRatio?: boolean; hideEmpty?: boolean
  event?: 'select' | 'note' | 'check' | 'confirm'; required?: boolean; field?: string; options?: string[]
  showDescription?: boolean; showRecommendation?: boolean
}

// Sections define the delivery tool input; only the independent UI tree controls presentation.
export interface Template {
  id: string; name: string; mode: 'display' | 'interactive'; sections: Section[]; ui: CardNode[]
}
export const defaultTemplateId = 'development'

export interface Detail {
  title: string; text: string; file?: string; line?: number
  chosen?: string; alternatives?: string; reason?: string; code?: string
}
export type Content =
  | { kind: 'summary'; text: string; status?: string }
  | { kind: 'items'; items: Detail[] }
  | { kind: 'files'; files: { path: string; line?: number; kind: 'source' | 'test' | 'config' }[] }
  | { kind: 'comparison'; rows: { title: string; text: string; status: 'recommended' | 'alternative' | 'excluded' }[] }
  | { kind: 'metrics'; metrics: { label: string; value: number; unit?: string }[] }
  | { kind: 'telemetry'; data: Telemetry }
export interface ReplyCard { template: Template; blocks: Record<string, Content>; work?: Record<string, unknown> }
