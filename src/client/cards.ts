import type { ReactNode } from 'react'
import { phases } from '../activity.ts'
import { cardText, plainReply } from '../card-data.ts'
import type { Telemetry } from '../activity.ts'
import type { Content, Detail, ReplyCard, Template } from '../reply.ts'
import { builtins } from '../templates.ts'
import { duration as formatTime, eventCount, share } from './board-data.ts'
import { createModal } from './modal.ts'
import type { Translate } from './models.ts'

const builtinTitles = {
  tplDevelopment: '开发交付', tplResearch: '调研选型', tplDiagnosis: '故障排查', tplData: '数据与文档', tplBrief: '通用简洁',
  tplSummary: '结论', tplFiles: '涉及文件', tplTelemetry: '执行概览', tplPoints: '核心要点', tplMetrics: '核心指标',
  tplChanges: '关键改动与技术要点', tplBounds: '边界设计与自主判断', tplOptions: '方案对比', tplAssumptions: '前提假设与边界条件',
  tplCoverage: '调研覆盖', tplCause: '根因结论', tplEvidence: '证据与定位', tplImpact: '影响范围与边界', tplFix: '修复方案',
  tplHighlights: '分项要点', tplContext: '前提说明', tplPremises: '关键前提',
}

// Translate only recognized built-in labels. Never substitute today's template for a saved snapshot.
const titleKeys = Object.keys(builtinTitles) as (keyof typeof builtinTitles)[]
export function displayTemplate(template: Template, t: Translate): Template {
  if (!builtins.some(item => item.id === template.id)) return template
  const title = (text: string) => {
    const key = titleKeys.find(key => builtinTitles[key] === text)
    return key ? t(key) : text
  }
  return { ...template, name: title(template.name), sections: template.sections.map(row => ({ ...row, title: title(row.title) })) }
}

export const zh = {
  ...builtinTitles, ...cardText,
  cardCopy: '复制交付', cardCopied: '已复制', cardCopyFailed: '复制失败，可手动选择正文',
  cardExtra: '附加文字', cardDelivered: '已交付',
  cardChosen: '采用方案', cardAlternatives: '放弃的备选方案', cardReason: '判断依据', cardCode: '代码变更',
  cardOpen: '在右侧代码窗打开', cardSource: '源码', cardTestFiles: '测试', cardConfig: '配置',
  cardOption: '方案', cardStatus: '评价', cardComparison: '原因与取舍',
  cardResearch: '研究', cardExecute: '执行', cardTest: '测试', cardDuration: '阶段耗时', cardShare: '测试事件占比',
  cardVerification: '验证结果', cardNoEvents: '无工具记录',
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
  cardResearch: 'Research', cardExecute: 'Execution', cardTest: 'Testing', cardDuration: 'Phase durations', cardShare: 'Test event share',
  cardPassed: '{n} passed', cardFailed: '{n} failed', cardPending: '{n} unconfirmed', cardNoChecks: 'No checks recorded',
  cardVerification: 'Verification', cardNoEvents: 'No tool activity',
}

type Props = { t: Translate; card: ReplyCard; extra?: string } & (
  | { preview?: false; openFile(path: string, line?: number): void }
  | { preview: true; openFile?: never }
)
const fileLabels = { source: 'cardSource', test: 'cardTestFiles', config: 'cardConfig' } as const
const statusLabels = { recommended: 'cardRecommended', alternative: 'cardAlternative', excluded: 'cardExcluded' } as const
const phaseLabels = { research: 'cardResearch', execute: 'cardExecute', test: 'cardTest' } as const

export function createCard(React: typeof import('react')) {
  const h = React.createElement
  const Modal = createModal(React)
  const badge = (text: string, tone?: string) => h('span', { className: 'nexus-reply-badge', 'data-tone': tone }, text)
  const jump = h('svg', { width: 16, height: 16, viewBox: '0 0 16 16', 'aria-hidden': true, className: 'nexus-reply-jump' },
    h('path', { d: 'M4 12L12 4M5 4H12V11', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round', fill: 'none' }))

  function location(path: string, line?: number) {
    const split = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1
    return h('span', { className: 'nexus-reply-path', title: path },
      split > 0 && h('span', { className: 'nexus-truncate' }, path.slice(0, split)),
      h('span', null, path.slice(split), line && ':' + line))
  }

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

  function telemetry(t: Translate, data: Telemetry) {
    const { counts, durations, passed, failed, pending } = data
    const events = eventCount(data)
    const duration = phases.reduce((sum, key) => sum + durations[key], 0)
    return h('div', { className: 'nexus-reply-telemetry' },
      events ? h('div', { className: 'nexus-reply-share', 'data-warning': data.warning },
        h('strong', null, share(counts.test, events)), t('cardShare')) : h('span', null, t('cardNoEvents')),
      events > 0 && h('div', { className: 'nexus-reply-times', role: 'group', 'aria-label': t('cardDuration') },
        duration > 0 && h('div', { className: 'nexus-reply-strip', 'aria-hidden': true },
          phases.map(key => h('span', { key, 'data-phase': key, style: { flexGrow: durations[key] } }))),
        h('div', { className: 'nexus-reply-legend' }, phases.map(key => h('span', { key },
          h('i', { 'data-phase': key }), t(phaseLabels[key]), h('b', null, formatTime(durations[key])))))),
      h('div', { className: 'nexus-reply-checks', role: 'group', 'aria-label': t('cardVerification') },
        passed > 0 && badge(t('cardPassed').replace('{n}', String(passed)), 'passed'),
        failed > 0 && badge(t('cardFailed').replace('{n}', String(failed)), 'failed'),
        pending > 0 && badge(t('cardPending').replace('{n}', String(pending)), 'pending'),
        !passed && !failed && !pending && badge(t('cardNoChecks'))))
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
    function block(content: Content, title: string) {
      switch (content.kind) {
        case 'summary': return h('div', { className: 'nexus-reply-summary' }, content.text)
        case 'items': return h('ul', { className: 'nexus-reply-items' }, content.items.map((item, i) => {
          const copy = h('span', { className: 'nexus-reply-copy' }, h('strong', null, item.title),
            h('span', null, item.text), item.file && location(item.file, item.line))
          return h('li', { key: i }, openFile
            ? h('button', { type: 'button', className: 'nexus-reply-item', 'aria-haspopup': 'dialog', onClick: () => select(item) }, copy, jump)
            : h('div', { className: 'nexus-reply-item' }, copy))
        }))
        case 'files': return !content.files.length ? badge(t('cardNoFiles')) : h('dl', { className: 'nexus-reply-files' }, (['source', 'test', 'config'] as const).map(kind => {
          const files = content.files.filter(file => file.kind === kind)
          return files.length ? h('div', { key: kind },
            h('dt', null, h('i', { 'data-file': kind }), t(fileLabels[kind]), h('b', null, files.length)),
            h('dd', null, files.map(({ path, line }, i) => openFile
              ? h('button', { type: 'button', key: i, onClick: () => openFile(path, line) }, location(path, line))
              : h('span', { key: i }, location(path, line))))) : null
        }))
        case 'comparison': return h('table', { className: 'nexus-reply-compare', 'aria-label': title },
          h('thead', null, h('tr', null, h('th', { scope: 'col' }, t('cardOption')),
            h('th', { scope: 'col' }, t('cardStatus')), h('th', { scope: 'col' }, t('cardComparison')))),
          h('tbody', null, content.rows.map(({ title, text, status }, i) => h('tr', { key: i },
            h('th', { scope: 'row' }, title), h('td', null, badge(t(statusLabels[status]), status)), h('td', null, text)))))
        case 'metrics': return h('dl', { className: 'nexus-reply-metrics' }, content.metrics.map(({ label, value, unit }, i) =>
          h('div', { key: i }, h('dt', null, label), h('dd', null, value, unit && h('small', null, unit)))))
        case 'telemetry': return telemetry(t, content.data)
      }
    }
    return h(React.Fragment, null,
      h('article', { className: 'nexus-reply', 'data-turn-card': openFile ? '' : undefined, 'aria-label': template.name }, template.sections.map(section => {
        const content = card.blocks[section.id]
        if (!content || content.kind !== section.kind) return null
        return h('section', { key: section.id, 'data-kind': section.kind, 'data-highlight': section.highlight },
          h('h3', null, section.title, content.kind === 'summary' && badge(content.status ?? t('cardDelivered'), 'summary')),
          block(content, section.title))
      }),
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
  '.nexus-reply{container-type:inline-size;box-sizing:border-box;min-width:0;width:100%;overflow-wrap:anywhere;font:inherit;font-size:13px;line-height:20px;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l3);border-radius:14px;text-align:start}',
  '.nexus-reply,.nexus-reply-copy{user-select:text;-webkit-user-select:text}.nexus-reply>footer{display:flex;justify-content:flex-end;padding:0 8px 8px}.nexus-reply>footer .nexus-action{font-size:12px;color:var(--dsw-alias-label-secondary);white-space:normal}',
  '.nexus-reply>section{min-width:0;padding:14px 16px}.nexus-reply>section+section{border-top:1px solid var(--dsw-alias-border-l2)}',
  '.nexus-reply>section>h3{display:flex;flex-wrap:wrap;align-items:center;gap:6px;font-size:13px;font-weight:600;line-height:20px;margin:0 0 8px;color:var(--dsw-alias-label-primary)}',
  '.nexus-reply>section[data-kind=summary]>h3{justify-content:space-between;font-size:12px;color:var(--dsw-alias-label-secondary)}.nexus-reply-summary{font-size:15px;line-height:23px;font-weight:500}',
  '.nexus-reply :is(ul,dl,dd),.nexus-reply-detail,.nexus-reply-detail dd{padding:0;margin:0;list-style:none}.nexus-reply button{appearance:none;cursor:pointer;box-sizing:border-box;background:none;touch-action:manipulation;border:none;text-align:start;font:inherit;color:inherit}',
  '.nexus-reply button:focus-visible,.nexus-reply-detail pre:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:-2px}',
  '.nexus-reply-badge{display:inline-flex;box-sizing:border-box;max-width:100%;padding:2px 7px;border-radius:7px;font-size:12px;line-height:16px;vertical-align:middle;font-weight:500;background:color-mix(in srgb,currentColor 9%,transparent);color:var(--dsw-alias-label-secondary)}',
  '.nexus-reply-badge[data-tone=summary],.nexus-reply-badge[data-tone=alternative]{color:var(--dsw-alias-state-business-primary)}.nexus-reply-badge:is([data-tone=passed],[data-tone=recommended]){color:var(--dsw-alias-state-success-primary)}.nexus-reply-badge[data-tone=failed]{color:var(--dsw-alias-state-error-primary)}.nexus-reply-badge[data-tone=pending],.nexus-reply-share[data-warning=true] strong{color:var(--dsw-alias-state-warn-primary)}',

  '.nexus-reply-items{display:grid;gap:6px}.nexus-reply .nexus-reply-item{display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%;padding:9px 11px;box-sizing:border-box;border-radius:9px;background:var(--dsw-alias-bg-module-platform)}',
  '.nexus-reply [data-highlight=true] .nexus-reply-item{border-inline-start:3px solid var(--dsw-alias-state-warn-primary)}.nexus-reply-copy{min-width:0;display:grid;gap:3px;color:var(--dsw-alias-label-secondary)}.nexus-reply-copy strong{font-weight:600;color:var(--dsw-alias-label-primary)}',
  '.nexus-reply-jump{flex:none}.nexus-reply .nexus-reply-jump{color:var(--dsw-alias-label-secondary)}.nexus-reply-path{display:inline-flex;min-width:0;max-width:100%;font:12px/18px ui-monospace,monospace;overflow-wrap:anywhere;color:var(--dsw-alias-label-primary)}.nexus-reply-path>span:first-child:not(:only-child){color:var(--dsw-alias-label-secondary)}.nexus-reply-path>span:last-child{flex:none;max-width:100%}',
  '.nexus-reply-files>div{display:grid;grid-template-columns:6em minmax(0,1fr);gap:8px;align-items:start}.nexus-reply-files>div+div{margin-top:6px}.nexus-reply-files dt,.nexus-reply-files dd,.nexus-reply-legend>span{display:flex;align-items:center;gap:5px;flex-wrap:wrap}',
  '.nexus-reply-files dt{min-height:28px;font-size:12px;color:var(--dsw-alias-label-secondary)}.nexus-reply-files dd>*{display:inline-flex;max-width:100%;min-height:28px;align-items:center;padding:4px 7px;border-radius:7px;box-sizing:border-box;background:var(--dsw-alias-bg-module-platform)}',
  '@media(hover:hover){.nexus-reply button:hover{background:var(--dsw-alias-interactive-bg-hover)}}',

  '.nexus-reply-compare{width:100%;table-layout:fixed;border-collapse:collapse;font-size:13px;line-height:19px}.nexus-reply-compare :is(th,td){padding:7px 6px;vertical-align:top;text-align:start;white-space:normal;border-bottom:1px solid var(--dsw-alias-border-l2);font-weight:400}',
  '.nexus-reply-compare thead th{font-size:12px;color:var(--dsw-alias-label-secondary)}.nexus-reply-compare th:first-child{width:24%;padding-inline-start:0}.nexus-reply-compare thead th:nth-child(2){width:26%}.nexus-reply-compare tbody th{font-weight:550}.nexus-reply-compare tbody tr:last-child>*{border:0;padding-bottom:0}',
  '.nexus-reply-metrics{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(108px,100%),1fr));gap:8px}.nexus-reply-metrics>div{display:flex;flex-direction:column-reverse;align-items:start;justify-content:end;gap:3px;padding:12px;border-radius:10px;background:var(--dsw-alias-bg-module-platform)}',
  '.nexus-reply-metrics dt,.nexus-reply-metrics small{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);font-weight:400}.nexus-reply-metrics dd{font-size:22px;line-height:28px;font-weight:600}.nexus-reply-metrics small{margin-inline-start:3px}',

  '.nexus-reply-telemetry,.nexus-reply-legend,.nexus-reply-checks{display:flex;flex-wrap:wrap;align-items:center;gap:8px 14px;font-size:12px;color:var(--dsw-alias-label-secondary)}.nexus-reply b{font-weight:550;color:var(--dsw-alias-label-primary)}.nexus-reply-share{display:grid;gap:2px}.nexus-reply-share strong{font-size:20px;line-height:24px;color:var(--dsw-alias-label-primary)}',
  '.nexus-reply-times{flex:1 1 235px;min-width:0}.nexus-reply-strip{display:flex;overflow:hidden;border-radius:6px;height:6px;margin-bottom:5px}.nexus-reply-legend{gap:4px 12px}.nexus-reply-checks{gap:5px}.nexus-reply :is(.nexus-reply-legend,.nexus-reply-files) i{width:7px;height:7px;flex:none;border-radius:50%}',
  '.nexus-reply :is([data-phase=research],[data-file=source]){background:var(--dsw-alias-state-business-primary)}.nexus-reply :is([data-phase=execute],[data-file=config]){background:var(--dsw-alias-state-success-primary)}.nexus-reply :is([data-phase=test],[data-file=test]){background:var(--dsw-alias-state-warn-primary)}',

  '.nexus-reply-modal,.nexus-reply-detail{overflow-wrap:anywhere}.nexus-reply-detail>div+div,.nexus-reply-intro+.nexus-reply-detail>div:first-child{margin-top:16px}.nexus-reply-detail dt{font-weight:600;margin-bottom:5px}.nexus-reply-detail dd,.nexus-reply-intro{white-space:pre-wrap;user-select:text;-webkit-user-select:text}',
  '.nexus-reply-detail pre{margin:0;padding:12px;overflow:auto;overscroll-behavior:contain;border-radius:8px;max-height:40dvh;font:12px/18px ui-monospace,monospace;white-space:pre;background:var(--dsw-alias-bg-module-platform)}.nexus-reply-modal .nexus-dialog-actions .nexus-reply-path{margin-inline-end:auto}',
  '@container (max-width:400px){.nexus-reply>section{padding:12px}.nexus-reply-files>div{grid-template-columns:minmax(0,1fr);gap:1px}.nexus-reply-compare :is(th,td){font-size:12px;padding:6px 3px}.nexus-reply-share{display:flex;align-items:center;gap:6px}}',
  '@media(pointer:coarse){.nexus-reply-files dd button{min-height:38px}}',
].join('')
