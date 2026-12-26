import { defaultTemplateId, primitives } from './reply.ts'
import type { Primitive, Section, Template } from './reply.ts'

function section(id: string, title: string, kind: Primitive = 'items', limit = 400, highlight = false): Section {
  return { id, title, kind, limit, required: true, ...(highlight ? { highlight } : {}) }
}
const summary = section('summary', '结论', 'summary', 180)
const files = section('files', '涉及文件', 'files', 2000)
const telemetry = section('telemetry', '执行概览', 'telemetry')
const points = section('points', '核心要点')
const metrics = section('metrics', '核心指标', 'metrics')
const boundary = (title: string) => section('boundary', title, 'items', 360, true)

export const builtins: Template[] = [
  { id: defaultTemplateId, name: '开发交付', sections: [summary, section('changes', '关键改动与技术要点'),
    files, boundary('边界设计与自主判断'), telemetry] },
  { id: 'research', name: '调研选型', sections: [summary, section('options', '方案对比', 'comparison', 600),
    boundary('前提假设与边界条件'), { ...metrics, title: '调研覆盖' }, telemetry] },
  { id: 'diagnosis', name: '故障排查', sections: [{ ...summary, title: '根因结论' }, section('evidence', '证据与定位'),
    boundary('影响范围与边界'), section('fix', '修复方案'), telemetry] },
  { id: 'data', name: '数据与文档', sections: [summary, metrics, { ...points, title: '分项要点' }, boundary('前提说明'), telemetry] },
  { id: 'brief', name: '通用简洁', sections: [summary, { ...points, limit: 220 }, { ...boundary('关键前提'), limit: 140 }] },
]

export function getTemplate(id?: string, custom: Template[] = []): Template {
  return builtins.find(t => t.id === id) ?? custom.find(t => t.id === id) ?? builtins[0]
}

export function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
const id = (text: unknown) => typeof text === 'string' && /^[a-z][a-z0-9-]{0,47}$/.test(text) && text !== 'constructor'
const title = (text: unknown) => typeof text === 'string' && text === text.trim() && text.length > 0 && text.length <= 64
  && !/[\u0000-\u001f\u007f]/.test(text)
export function sectionLimits(kind: Primitive) {
  return { min: kind === 'items' || kind === 'comparison' ? 2 : 1, max: kind === 'summary' ? 240 : 2000 }
}

function isSection(value: unknown): value is Section {
  if (!record(value) || !id(value.id) || !title(value.title)) return false
  const kind = primitives.find(p => value.kind === p)
  if (!kind) return false
  const { min, max } = sectionLimits(kind)
  return typeof value.required === 'boolean' && typeof value.limit === 'number' && Number.isInteger(value.limit)
    && value.limit >= min && value.limit <= max && (value.highlight === undefined || typeof value.highlight === 'boolean')
    && Object.keys(value).every(key => ['id', 'title', 'kind', 'required', 'limit', 'highlight'].includes(key))
}

export function isTemplate(value: unknown): value is Template {
  if (!record(value) || !id(value.id) || !title(value.name) || Object.keys(value).length !== 3) return false
  const { sections } = value
  return Array.isArray(sections) && sections.length > 0 && sections.length <= 12 && sections.every(isSection)
    && new Set(sections.map(s => s.id)).size === sections.length
    && sections.filter(s => s.kind === 'summary').length === 1 && sections.some(s => s.kind === 'summary' && s.required)
    && sections.filter(s => s.kind === 'telemetry').length <= 1
}
