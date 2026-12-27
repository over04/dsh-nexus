import type { CardNode, Primitive, Section, Template } from './reply.ts'
export { bindingsFor, controls, eventFor, isContainer, isControl, isTemplate, maxDepth, maxNodes, record, requiresCheck,
  requiresNote, sectionLimits, validateFields } from './card-schema.ts'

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
  { id: 'development', name: '开发交付', description: '完成开发后汇总关键改动、涉及文件、边界判断和验证结果。',
    mode: 'display', sections: [summary, section('changes', '关键改动与技术要点'),
    files, boundary('边界设计与自主判断'), telemetry], ui: [conclusion, bar, stats, details('changes', '关键改动与技术要点'),
    { id: 'files', type: 'files', title: '涉及文件', bind: 'blocks.files' }, scope('边界设计与自主判断'), measured,
    { id: 'team', type: 'fold', title: '协作任务', when: { bind: 'tasks', op: 'present' }, children: [tasks, agents] },
  ] },
  { id: 'research', name: '调研选型', description: '比较多个可行方案，说明取舍、适用条件和调研覆盖范围。',
    mode: 'display', sections: [summary, section('options', '方案对比', 'comparison', 600),
    boundary('前提假设与边界条件'), { ...metrics, title: '调研覆盖' }, telemetry], ui: [conclusion,
    { id: 'options', type: 'table', title: '方案对比', bind: 'blocks.options' }, scope('前提假设与边界条件'),
    { id: 'metrics', type: 'chart', title: '调研覆盖', bind: 'blocks.metrics' }, measured,
  ] },
  { id: 'diagnosis', name: '故障排查', description: '定位故障后，列出根因、关键证据、影响范围和修复方案。',
    mode: 'display', sections: [{ ...summary, title: '根因结论' }, section('evidence', '证据与定位'),
    boundary('影响范围与边界'), section('fix', '修复方案'), telemetry], ui: [conclusion, details('evidence', '证据与定位'),
    scope('影响范围与边界'), details('fix', '修复方案'), measured,
  ] },
  { id: 'data', name: '数据与文档', description: '交付数据分析或文档成果，突出指标、分项要点和前提。',
    mode: 'display', sections: [summary, metrics, { ...points, title: '分项要点' }, boundary('前提说明'), telemetry],
    ui: [conclusion, { id: 'metrics', type: 'metrics', bind: 'blocks.metrics', title: '核心指标' },
      details('points', '分项要点'), scope('前提说明'), measured] },
  { id: 'brief', name: '通用简洁', description: '用简短结论、要点和关键前提回答不需要展开的问题。',
    mode: 'display', sections: [summary, { ...points, limit: 220 }, { ...boundary('关键前提'), limit: 140 }],
    ui: [conclusion, details('points', '核心要点'), scope('关键前提')] },
  { id: 'decision', name: '方案选择', description: '需求或方案存在尚未确定的取舍时，请用户选择并确认。',
    mode: 'interactive', sections: [], ui: [
    { id: 'question', type: 'heading', bind: 'question' }, { id: 'context', type: 'text', bind: 'context' },
    { id: 'options', type: 'choices', bind: 'options', title: '处理方案', event: 'select', required: true },
    { id: 'note', type: 'input', bind: 'note', event: 'note' }, { id: 'confirm', type: 'submit', event: 'confirm' },
  ] },
  { id: 'progress', name: '任务进度', description: '阶段性汇报任务进度、参与者和已完成的工作。',
    mode: 'display', sections: [], ui: [workTitle, bar, description, stats,
    { id: 'phases', type: 'phases', bind: 'phases', chart: 'ring', hideEmpty: true }, tasks, agents] },
  { id: 'round', name: '轮次小结', description: '概括本轮工作、历次进展和验证结果。',
    mode: 'display', sections: [], ui: [workTitle, description, stats,
    { id: 'rounds', type: 'rounds', bind: 'rounds' }, { id: 'checks', type: 'checks', bind: 'phases' }] },
  { id: 'change', name: '任务变更', description: '说明任务拆分、合并、重开或移交带来的变化。',
    mode: 'display', sections: [], ui: [workTitle, description, tasks,
    { id: 'files', type: 'files', title: '涉及文件', bind: 'files' }] },
  { id: 'alert', name: '异常提醒', description: '说明阻碍工作的问题、影响及需要关注的原因。',
    mode: 'display', sections: [], ui: [
    { ...workTitle, style: { tone: 'warning' } }, description, stats, { id: 'reason', type: 'text', bind: 'reason' }] },
]

export function getTemplate(id: string, custom: Template[] = []): Template {
  const card = builtins.find(t => t.id === id) ?? custom.find(t => t.id === id)
  if (!card) throw new Error('Unknown card. Read the current catalog with nexus_card list.')
  return card
}
