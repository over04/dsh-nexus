import { defaultTemplateId } from './reply.ts'
import type { CardNode, Primitive, Section, Template } from './reply.ts'
export { bindingsFor, controls, eventFor, isContainer, isControl, isTemplate, maxDepth, maxNodes, record, requiresCheck,
  requiresNote, sectionLimits, validateFields } from './card-schema.ts'

export const cardMoments = ['decision', 'progress', 'round', 'change', 'alert', 'final'] as const
export type CardMoment = typeof cardMoments[number]

function section(id: string, title: string, kind: Primitive = 'items', limit = 400, highlight = false): Section {
  return { id, title, kind, limit, required: true, ...(highlight ? { highlight } : {}) }
}
const summary = section('summary', '结论', 'summary', 180)
const files = section('files', '涉及文件', 'files', 2000)
const telemetry = section('telemetry', '执行概览', 'telemetry')
const points = section('points', '核心要点')
const metrics = section('metrics', '核心指标', 'metrics')
const boundary = (title: string) => section('boundary', title, 'items', 360, true)

const conclusion: CardNode = { id: 'conclusion', type: 'row', style: { align: 'center' }, children: [
  { id: 'answer', type: 'heading', bind: 'blocks.summary.text' },
  { id: 'state', type: 'badge', bind: 'blocks.summary.status', style: { tone: 'accent' } },
] }
const details = (id: string, title: string): CardNode => ({ id, type: 'list', title, bind: 'blocks.' + id })
const scope = (title: string): CardNode => ({ ...details('boundary', title), style: { tone: 'warning' } })
const measured: CardNode = { id: 'measured', type: 'group', title: '执行概览', children: [
  { id: 'time', type: 'phases', bind: 'blocks.telemetry', chart: 'ring', format: 'clock', showRatio: true, showTotal: true },
  { id: 'checks', type: 'checks', bind: 'blocks.telemetry' },
] }
const workTitle: CardNode = { id: 'overview', type: 'row', style: { align: 'center' }, children: [
  { id: 'title', type: 'heading', bind: 'title' }, { id: 'status', type: 'badge', bind: 'status' },
] }
const description: CardNode = { id: 'summary', type: 'text', bind: 'summary' }
const stats: CardNode = { id: 'stats', type: 'metrics', bind: 'metrics' }
const bar: CardNode = { id: 'progress', type: 'progress', bind: 'progress' }
const tasks: CardNode = { id: 'tasks', type: 'tasks', bind: 'tasks', title: '协作任务' }
const agents: CardNode = { id: 'agents', type: 'agents', bind: 'agents', title: '代理' }

export const builtins: Template[] = [
  { id: defaultTemplateId, name: '开发交付', mode: 'display', sections: [summary, section('changes', '关键改动与技术要点'),
    files, boundary('边界设计与自主判断'), telemetry], ui: [conclusion, bar, stats, details('changes', '关键改动与技术要点'),
    { id: 'files', type: 'files', title: '涉及文件', bind: 'blocks.files' }, scope('边界设计与自主判断'), measured,
    { id: 'team', type: 'fold', title: '协作任务', when: { bind: 'tasks', op: 'present' }, children: [tasks, agents] },
  ] },
  { id: 'research', name: '调研选型', mode: 'display', sections: [summary, section('options', '方案对比', 'comparison', 600),
    boundary('前提假设与边界条件'), { ...metrics, title: '调研覆盖' }, telemetry], ui: [conclusion,
    { id: 'options', type: 'table', title: '方案对比', bind: 'blocks.options' }, scope('前提假设与边界条件'),
    { id: 'metrics', type: 'chart', title: '调研覆盖', bind: 'blocks.metrics' }, measured,
  ] },
  { id: 'diagnosis', name: '故障排查', mode: 'display', sections: [{ ...summary, title: '根因结论' }, section('evidence', '证据与定位'),
    boundary('影响范围与边界'), section('fix', '修复方案'), telemetry], ui: [conclusion, details('evidence', '证据与定位'),
    scope('影响范围与边界'), details('fix', '修复方案'), measured,
  ] },
  { id: 'data', name: '数据与文档', mode: 'display', sections: [summary, metrics, { ...points, title: '分项要点' }, boundary('前提说明'), telemetry],
    ui: [conclusion, { id: 'metrics', type: 'metrics', bind: 'blocks.metrics', title: '核心指标' },
      details('points', '分项要点'), scope('前提说明'), measured] },
  { id: 'brief', name: '通用简洁', mode: 'display', sections: [summary, { ...points, limit: 220 }, { ...boundary('关键前提'), limit: 140 }],
    ui: [conclusion, details('points', '核心要点'), scope('关键前提')] },
  { id: 'decision', name: '方案选择', mode: 'interactive', sections: [], ui: [
    { id: 'question', type: 'heading', bind: 'question' }, { id: 'context', type: 'text', bind: 'context' },
    { id: 'options', type: 'choices', bind: 'options', title: '处理方案', event: 'select', required: true },
    { id: 'note', type: 'input', bind: 'note', event: 'note' }, { id: 'confirm', type: 'submit', event: 'confirm' },
  ] },
  { id: 'progress', name: '任务进度', mode: 'display', sections: [], ui: [workTitle, bar, description, stats,
    { id: 'phases', type: 'phases', bind: 'phases', chart: 'ring', hideEmpty: true }, tasks, agents] },
  { id: 'round', name: '轮次小结', mode: 'display', sections: [], ui: [workTitle, description, stats,
    { id: 'rounds', type: 'rounds', bind: 'rounds' }, { id: 'checks', type: 'checks', bind: 'phases' }] },
  { id: 'change', name: '任务变更', mode: 'display', sections: [], ui: [workTitle, description, tasks,
    { id: 'files', type: 'files', title: '涉及文件', bind: 'files' }] },
  { id: 'alert', name: '异常提醒', mode: 'display', sections: [], ui: [
    { ...workTitle, style: { tone: 'warning' } }, description, stats, { id: 'reason', type: 'text', bind: 'reason' }] },
]

export function getTemplate(id?: string, custom: Template[] = []): Template {
  return builtins.find(t => t.id === id) ?? custom.find(t => t.id === id) ?? builtins[0]
}

export function supportsMoment(template: Template, moment: CardMoment) {
  if (moment === 'decision') return template.mode === 'interactive'
  return template.mode === 'display' && (moment === 'final') === (template.sections.length > 0)
}

export function templateFor(moment: CardMoment, bindings?: Partial<Record<CardMoment, string>>, custom?: Template[]): Template {
  const id = bindings?.[moment]
  if (id) {
    const selected = getTemplate(id, custom)
    if (selected.id === id && supportsMoment(selected, moment)) return selected
  }
  return getTemplate(moment === 'final' ? defaultTemplateId : moment)
}
