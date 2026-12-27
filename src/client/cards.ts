import type { ReactNode } from 'react'
import { cardText, plainReply } from '../card-data.ts'
import type { CardNode, Detail, ReplyCard, Template } from '../reply.ts'
import { builtins, getTemplate, isTemplate, record } from '../templates.ts'
import type { DecisionOption } from '../decision-types.ts'
import type { Draft } from './card-controls.ts'
import { createCardView, viewCss } from './card-view.ts'
import type { ViewProps } from './card-view.ts'
import { createModal } from './modal.ts'
import type { Translate } from './models.ts'

const builtinTitles = {
  tplDevelopment: '开发交付', tplResearch: '调研选型', tplDiagnosis: '故障排查', tplData: '数据与文档', tplBrief: '通用简洁',
  tplSummary: '结论', tplFiles: '涉及文件', tplTelemetry: '执行概览', tplPoints: '核心要点', tplMetrics: '核心指标',
  tplChanges: '关键改动与技术要点', tplBounds: '边界设计与自主判断', tplOptions: '方案对比', tplAssumptions: '前提假设与边界条件',
  tplCoverage: '调研覆盖', tplCause: '根因结论', tplEvidence: '证据与定位', tplImpact: '影响范围与边界', tplFix: '修复方案',
  tplHighlights: '分项要点', tplContext: '前提说明', tplPremises: '关键前提',
  cardDecision: '方案选择', cardProgress: '任务进度', cardRoundSummary: '轮次小结', cardChange: '任务变更', cardAlert: '异常提醒',
  cardPlan: '处理方案', cardTeam: '协作任务', cardAgent: '代理',
  cardDevIntro: getTemplate('development').description, cardResearchIntro: getTemplate('research').description,
  cardDiagnosisIntro: getTemplate('diagnosis').description, cardDataIntro: getTemplate('data').description,
  cardBriefIntro: getTemplate('brief').description, cardDecisionIntro: getTemplate('decision').description,
  cardProgressIntro: getTemplate('progress').description, cardRoundIntro: getTemplate('round').description,
  cardChangeIntro: getTemplate('change').description, cardAlertIntro: getTemplate('alert').description,
}

// Translate only recognized built-in labels. Never substitute today's template for a saved snapshot.
const titleKeys = Object.keys(builtinTitles) as (keyof typeof builtinTitles)[]
export function displayTemplate(template: Template, t: Translate): Template {
  if (!builtins.some(item => item.id === template.id)) return template
  const title = (text: string) => {
    const key = titleKeys.find(key => builtinTitles[key] === text)
    return key ? t(key) : text
  }
  const translate = (node: CardNode): CardNode => ({ ...node, ...(node.title ? { title: title(node.title) } : {}),
    ...(node.children ? { children: node.children.map(translate) } : {}) })
  return { ...template, name: title(template.name), description: title(template.description), ui: template.ui.map(translate),
    sections: template.sections.map(row => ({ ...row, title: title(row.title) })) }
}

export const zh = {
  ...builtinTitles, ...cardText,
  cardCopy: '复制交付', cardCopied: '已复制', cardCopyFailed: '复制失败，可手动选择正文',
  cardExtra: '附加文字', cardDelivered: '已交付',
  cardChosen: '采用方案', cardAlternatives: '放弃的备选方案', cardReason: '判断依据', cardCode: '代码变更',
  cardOpen: '在右侧代码窗打开', cardSource: '源码', cardTestFiles: '测试', cardConfig: '配置',
  cardOption: '方案', cardStatus: '评价', cardComparison: '原因与取舍',
  cardDuration: '阶段耗时', cardToolTime: '阶段用时', cardVerification: '验证结果',
  cardLabel: '名称', cardValue: '数值', cardUnit: '单位', cardVersion: '版本', cardRound: '轮次', cardTurn: '第 {n} 轮',
  cardDurationLabel: '耗时', cardDescription: '说明', cardLine: '行号', cardOther: '其他', cardDetails: '详情',
  cardRunning: '进行中', cardCompleted: '已完成', cardAborted: '已取消', cardError: '出错', cardWaiting: '等待中', cardBlocked: '受阻',
  cardMerged: '已合并', cardRefusal: '已拒绝', cardTokenLimit: '已达输出上限',
  cardChoose: '请选择', cardNoteRequired: '补充说明', cardAcknowledge: '确认上述信息',
  cardSampleQuestion: '预设删除后，如何处理旧会话？', cardSampleContext: '旧会话仍在使用已删除的预设。',
  cardSamplePause: '暂停派遣，重新选择预设', cardSamplePauseDetail: '保留会话，选定可用预设后再派遣子代理。',
  cardSampleDefault: '改用默认预设', cardSampleDefaultDetail: '继续使用当前默认预设，模型配置可能发生变化。',
  cardSampleTitle: '会话预设修复', cardSampleTask: '验证配置恢复', cardSampleAgent: '验证代理',
}
export const en: Record<keyof typeof zh, string> = {
  cardCopy: 'Copy reply', cardCopied: 'Copied', cardCopyFailed: 'Copy failed. Select the text to copy it.',
  cardExtra: 'Additional text', cardDelivered: 'Delivered',
  cardNoFiles: 'No files involved',
  tplDevelopment: 'Development', tplResearch: 'Research', tplDiagnosis: 'Troubleshooting', tplData: 'Data and documents', tplBrief: 'Brief',
  tplSummary: 'Summary', tplFiles: 'Files', tplTelemetry: 'Execution overview', tplPoints: 'Key points', tplMetrics: 'Key metrics',
  tplChanges: 'Key changes and technical details', tplBounds: 'Scope and design decisions', tplOptions: 'Options',
  tplAssumptions: 'Assumptions and constraints', tplCoverage: 'Research coverage', tplCause: 'Root cause', tplEvidence: 'Evidence and location',
  tplImpact: 'Impact and scope', tplFix: 'Resolution', tplHighlights: 'Highlights', tplContext: 'Assumptions', tplPremises: 'Key assumptions',
  cardChosen: 'Chosen approach', cardAlternatives: 'Alternatives set aside', cardReason: 'Rationale', cardCode: 'Code changes',
  cardOpen: 'Open in code pane', cardSource: 'Source', cardTestFiles: 'Tests', cardConfig: 'Config',
  cardOption: 'Option', cardStatus: 'Assessment', cardComparison: 'Reasons and trade-offs',
  cardRecommended: 'Recommended', cardAlternative: 'Alternative', cardExcluded: 'Excluded',
  cardDuration: 'Phase durations', cardToolTime: 'Phase time', cardVerification: 'Verification',
  cardPassed: '{n} passed', cardFailed: '{n} failed', cardPending: '{n} unconfirmed', cardNoChecks: 'No checks recorded',
  cardDecision: 'Choose a plan', cardProgress: 'Task progress', cardRoundSummary: 'Round summary', cardChange: 'Task changes',
  cardAlert: 'Alert', cardPlan: 'Options', cardTeam: 'Shared tasks', cardAgent: 'Agent',
  cardDevIntro: 'Summarize completed changes, affected files, design decisions and verification results.',
  cardResearchIntro: 'Compare viable options, trade-offs, constraints and the scope of the research.',
  cardDiagnosisIntro: 'Explain the root cause, evidence, impact and resolution of an issue.',
  cardDataIntro: 'Present analysis or documentation with key metrics, findings and assumptions.',
  cardBriefIntro: 'Give a concise answer with the main points and key assumptions.',
  cardDecisionIntro: 'Ask the user to resolve a choice about requirements or a proposed approach.',
  cardProgressIntro: 'Report progress, contributors and completed work at a milestone.',
  cardRoundIntro: 'Summarize the current round, past progress and verification results.',
  cardChangeIntro: 'Explain changes caused by splitting, merging, reopening or reassigning a task.',
  cardAlertIntro: 'Describe an obstacle, its impact and why it needs attention.',
  cardLabel: 'Name', cardValue: 'Value', cardUnit: 'Unit', cardVersion: 'Version', cardRound: 'Round', cardTurn: 'Round {n}',
  cardDurationLabel: 'Duration', cardDescription: 'Description', cardLine: 'Line', cardOther: 'Other', cardDetails: 'Details',
  cardRunning: 'In progress', cardCompleted: 'Completed', cardAborted: 'Cancelled', cardError: 'Error', cardWaiting: 'Waiting', cardBlocked: 'Blocked',
  cardMerged: 'Merged', cardRefusal: 'Declined', cardTokenLimit: 'Output limit reached',
  cardChoose: 'Select an option', cardNoteRequired: 'Additional details', cardAcknowledge: 'I confirm the information above',
  cardSampleQuestion: 'What happens to existing sessions when a preset is removed?', cardSampleContext: 'A session still uses the removed preset.',
  cardSamplePause: 'Pause and select another preset', cardSamplePauseDetail: 'Keep the session and choose a preset before dispatching workers.',
  cardSampleDefault: 'Use the default preset', cardSampleDefaultDetail: 'Continue with the default preset. Model settings may change.',
  cardSampleTitle: 'Session preset fix', cardSampleTask: 'Check restored settings', cardSampleAgent: 'Verification agent',
}

type Props = { t: Translate; card: ReplyCard; extra?: string } & (
  | { preview?: false; openFile(path: string, line?: number): void }
  | { preview: true; openFile?: never }
)

type WorkProps = Pick<ViewProps, 'template' | 'data' | 't' | 'wrapNode'>
export function createWorkCard(React: typeof import('react')) {
  const h = React.createElement
  const { View } = createCardView(React)
  return function WorkCard({ template, data, t, wrapNode }: WorkProps) {
    const [draft, update] = React.useState<Draft>({})
    if (!wrapNode && !isTemplate(template)) return null
    const options: DecisionOption[] = []
    if (template.mode === 'interactive' && Array.isArray(data.options)) {
      for (const o of data.options) {
        if (!record(o) || typeof o.label !== 'string') continue
        options.push({ label: o.label, description: typeof o.description === 'string' ? o.description : '',
          impact: Array.isArray(o.impact) ? o.impact.filter((s): s is string => typeof s === 'string') : [],
          excluded: typeof o.excluded === 'string' ? o.excluded : undefined, recommended: o.recommended === true })
      }
    }
    const display = displayTemplate(template, t)
    const form = template.mode === 'interactive' ? { draft, update, options, disabled: !!wrapNode } : undefined
    return h('article', { className: 'nexus-reply', 'aria-label': display.name }, h(View, { template: display, data, t, wrapNode, form }))
  }
}

export function createCard(React: typeof import('react')) {
  const h = React.createElement
  const Modal = createModal(React)
  const { View, jump, location } = createCardView(React)

  function details(t: Translate, item: Detail, close: () => void, openFile: NonNullable<Props['openFile']>) {
    const { file, line } = item
    const entry = (label: string, content: ReactNode) => content && h('div', null, h('dt', null, label), h('dd', null, content))
    const footer = file && h(React.Fragment, null, location(file, line),
      h('button', { type: 'button', className: 'nexus-action nexus-save', onClick() { close(); openFile(file, line) } }, t('cardOpen'), jump))
    return h(Modal, { title: item.title, onClose: close, closeLabel: t('close'), footer, wide: !!item.code, className: 'nexus-reply-modal' },
      item.text !== item.chosen && h('div', { className: 'nexus-reply-intro' }, item.text),
      h('dl', { className: 'nexus-reply-detail' },
        entry(t('cardChosen'), item.chosen), entry(t('cardAlternatives'), item.alternatives), entry(t('cardReason'), item.reason),
        entry(t('cardCode'), item.code && h('pre', { tabIndex: 0 }, h('code', null, item.code)))))
  }

  return function Card({ t, card, openFile, extra }: Props) {
    const [selected, select] = React.useState<Detail>()
    const [showExtra, setShowExtra] = React.useState(false)
    const template = displayTemplate(card.template, t)
    const [copyStatus, setCopyStatus] = React.useState<'cardCopied' | 'cardCopyFailed'>()
    React.useEffect(() => {
      if (!copyStatus) return
      const timer = setTimeout(() => setCopyStatus(undefined), 2500)
      return () => clearTimeout(timer)
    }, [copyStatus])
    async function copyCard() {
      try {
        await navigator.clipboard.writeText(plainReply({ ...card, template }, t))
        setCopyStatus('cardCopied')
      } catch { setCopyStatus('cardCopyFailed') }
    }
    return h(React.Fragment, null,
      h('article', { className: 'nexus-reply', 'data-turn-card': openFile ? '' : undefined, 'aria-label': template.name },
        h(View, { template, t, data: { ...card.work, blocks: card.blocks }, openFile, selectItem: openFile ? select : undefined }),
        openFile && h('footer', null,
          extra && h('button', { type: 'button', className: 'nexus-action', 'aria-haspopup': 'dialog',
            onClick: () => setShowExtra(true) }, t('cardExtra')),
          h('button', { type: 'button', className: 'nexus-action', onClick: copyCard, 'aria-live': 'polite' }, t(copyStatus ?? 'cardCopy')))),
      showExtra && extra && h(Modal, { title: t('cardExtra'), closeLabel: t('close'), onClose: () => setShowExtra(false) },
        h('div', { className: 'nexus-reply-intro' }, extra)),
      selected && openFile && details(t, selected, () => select(undefined), openFile))
  }
}

export const css = [
  viewCss,
  '.nexus-reply{container-type:inline-size;box-sizing:border-box;min-width:0;width:100%;overflow-wrap:anywhere;font:inherit;font-size:13px;line-height:20px;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l3);border-radius:14px;text-align:start}',
  '.nexus-reply,.nexus-reply-copy{user-select:text;-webkit-user-select:text}.nexus-reply>footer{display:flex;justify-content:flex-end;padding:0 8px 8px}.nexus-reply>footer .nexus-action{font-size:12px;color:var(--dsw-alias-label-secondary);white-space:normal}',
  '.nexus-reply-summary{font-size:16px;line-height:24px;font-weight:600}',
  '.nexus-reply :is(ul,dl,dd),.nexus-reply-detail,.nexus-reply-detail dd{padding:0;margin:0;list-style:none}.nexus-reply button{appearance:none;cursor:pointer;box-sizing:border-box;background:none;touch-action:manipulation;border:none;text-align:start;font:inherit;color:inherit}',
  '.nexus-reply button:focus-visible,.nexus-reply-detail pre:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:-2px}',
  '.nexus-reply-badge{display:inline-flex;box-sizing:border-box;max-width:100%;padding:2px 7px;border-radius:7px;font-size:12px;line-height:16px;vertical-align:middle;font-weight:500;background:color-mix(in srgb,currentColor 9%,transparent);color:var(--dsw-alias-label-secondary)}',
  '.nexus-reply-badge[data-tone=summary],.nexus-reply-badge[data-tone=alternative]{color:var(--dsw-alias-state-business-primary)}.nexus-reply-badge:is([data-tone=passed],[data-tone=recommended]){color:var(--dsw-alias-state-success-primary)}.nexus-reply-badge[data-tone=failed]{color:var(--dsw-alias-state-error-primary)}.nexus-reply-badge[data-tone=pending],.nexus-reply-share[data-warning=true] strong{color:var(--dsw-alias-state-warn-primary)}',

  '.nexus-reply-items{display:grid;gap:6px}.nexus-reply .nexus-reply-item{display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%;padding:9px 11px;box-sizing:border-box;border-radius:9px;background:var(--dsw-alias-bg-module-platform)}',
  '.nexus-reply-copy{min-width:0;width:100%;display:grid;gap:3px;color:var(--dsw-alias-label-secondary)}.nexus-reply-copy strong{font-weight:600;color:var(--dsw-alias-label-primary)}',
  '.nexus-reply-jump{flex:none}.nexus-reply .nexus-reply-jump{color:var(--dsw-alias-label-secondary)}.nexus-reply-path{display:inline-flex;min-width:0;max-width:100%;font:12px/18px ui-monospace,monospace;overflow-wrap:anywhere;color:var(--dsw-alias-label-primary)}.nexus-reply-path>span:first-child:not(:only-child){color:var(--dsw-alias-label-secondary)}.nexus-reply-path>span:last-child{flex:none;max-width:100%}',
  '.nexus-reply-files>div{display:grid;grid-template-columns:6em minmax(0,1fr);gap:8px;align-items:start}.nexus-reply-files>div+div{margin-top:6px}.nexus-reply-files dt,.nexus-reply-files dd,.nexus-reply-legend>span{display:flex;align-items:center;gap:5px;flex-wrap:wrap}',
  '.nexus-reply-files dt{min-height:28px;font-size:12px;color:var(--dsw-alias-label-secondary)}.nexus-reply-files dd>*{display:inline-flex;max-width:100%;min-height:28px;align-items:center;padding:4px 7px;border-radius:7px;box-sizing:border-box;background:var(--dsw-alias-bg-module-platform)}',
  '@media(hover:hover){.nexus-reply button:hover{background:var(--dsw-alias-interactive-bg-hover)}}',

  '.nexus-reply-compare{width:100%;table-layout:fixed;border-collapse:collapse;font-size:13px;line-height:19px}.nexus-reply-compare :is(th,td){padding:7px 6px;vertical-align:top;text-align:start;white-space:normal;border-bottom:1px solid var(--dsw-alias-border-l2);font-weight:400}',
  '.nexus-reply-compare thead th{font-size:12px;color:var(--dsw-alias-label-secondary)}.nexus-reply-compare th:first-child{width:24%;padding-inline-start:0}.nexus-reply-compare thead th:nth-child(2){width:26%}.nexus-reply-compare tbody th{font-weight:550}.nexus-reply-compare tbody tr:last-child>*{border:0;padding-bottom:0}',
  '.nexus-reply-metrics{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(108px,100%),1fr));gap:8px}.nexus-reply-metrics>div{display:flex;flex-direction:column-reverse;align-items:start;justify-content:end;gap:3px;padding:12px;border-radius:10px;background:var(--dsw-alias-bg-module-platform)}',
  '.nexus-reply-metrics dt,.nexus-reply-metrics small{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);font-weight:400}.nexus-reply-metrics dd{font-size:22px;line-height:28px;font-weight:600}.nexus-reply-metrics small{margin-inline-start:3px}',

  '.nexus-reply b{font-weight:550;color:var(--dsw-alias-label-primary)}.nexus-reply-files i{width:7px;height:7px;flex:none;border-radius:50%}',
  '.nexus-reply [data-file=source]{background:var(--dsw-alias-state-business-primary)}.nexus-reply [data-file=config]{background:var(--dsw-alias-state-success-primary)}.nexus-reply [data-file=test]{background:var(--dsw-alias-state-warn-primary)}',

  '.nexus-reply-modal,.nexus-reply-detail{overflow-wrap:anywhere}.nexus-reply-detail>div+div,.nexus-reply-intro+.nexus-reply-detail>div:first-child{margin-top:16px}.nexus-reply-detail dt{font-weight:600;margin-bottom:5px}.nexus-reply-detail dd,.nexus-reply-intro{white-space:pre-wrap;user-select:text;-webkit-user-select:text}',
  '.nexus-reply-detail pre{margin:0;padding:12px;overflow:auto;overscroll-behavior:contain;border-radius:8px;max-height:40dvh;font:12px/18px ui-monospace,monospace;white-space:pre;background:var(--dsw-alias-bg-module-platform)}.nexus-reply-modal .nexus-dialog-actions .nexus-reply-path{margin-inline-end:auto}',
  '@container (max-width:400px){.nexus-reply-files>div{grid-template-columns:minmax(0,1fr);gap:1px}.nexus-reply-compare :is(th,td){font-size:12px;padding:6px 3px}}',
  '@media(pointer:coarse){.nexus-reply-files dd button{min-height:38px}}',
].join('')
