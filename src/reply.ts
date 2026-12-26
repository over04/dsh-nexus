import type { Telemetry } from './activity.ts'

export const primitives = ['summary', 'items', 'files', 'comparison', 'metrics', 'telemetry'] as const
export type Primitive = typeof primitives[number]
export interface Section { id: string; title: string; kind: Primitive; required: boolean; limit: number; highlight?: boolean }
export interface Template { id: string; name: string; sections: Section[] }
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
export interface ReplyCard { template: Template; blocks: Record<string, Content> }
