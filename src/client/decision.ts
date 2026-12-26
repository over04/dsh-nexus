import type { DocumentPortal } from './index.ts'
import type { Decision, DecisionAnswer, DecisionSelection } from '../decision-types.ts'
import type { CardNode, Template } from '../reply.ts'
import { isTemplate, templateFor } from '../templates.ts'
import { displayTemplate } from './cards.ts'
import { createCardView } from './card-view.ts'
import { choice } from './card-controls.ts'
import type { Draft, Form } from './card-controls.ts'
import type { Translate } from './models.ts'
import { createModal } from './modal.ts'

export const zh = {
  decisionReopen: '重新打开确认窗', decisionLater: '稍后决定', decisionConfirm: '确认并继续',
  decisionRecommended: '推荐', decisionExcluded: '已排除', decisionNote: '补充说明（可选）',
  decisionFailed: '未能提交选择，请重试。', decisionExpired: '此问题已处理或已失效。',
  decisionNumber: '问题 {n} / {total}',
}
export const en: Record<keyof typeof zh, string> = {
  decisionReopen: 'Reopen decision', decisionLater: 'Decide later', decisionConfirm: 'Confirm and continue',
  decisionRecommended: 'Recommended', decisionExcluded: 'Excluded', decisionNote: 'Additional details (optional)',
  decisionFailed: 'Could not submit your choice. Try again.', decisionExpired: 'This decision was answered or is no longer available.',
  decisionNumber: 'Question {n} of {total}',
}

type Props = { t: Translate; Portal: DocumentPortal; decision: Decision; template?: Template; answer(input: unknown): Promise<void> }

export function collectAnswer(decision: Decision, template: Template, drafts: Draft[]): DecisionAnswer | undefined {
  const questions = [decision, ...decision.related ?? []]
  if (drafts.length !== questions.length) return
  const result: DecisionSelection[] = []
  for (const [i, question] of questions.entries()) {
    const selection = choice(template, question.options, drafts[i])
    if (!selection) return
    result.push(selection)
  }
  return { id: decision.id, ...result[0], ...(result.length > 1 ? { related: result.slice(1) } : {}) }
}

// Essential request text stays visible even if a custom layout only specifies its controls.
function includes(rows: CardNode[], key: string): boolean {
  return rows.some(n => !n.when && n.type !== 'fold' && (n.bind === key || (n.children && includes(n.children, key))))
}

export function createDecision(React: typeof import('react')) {
  const h = React.createElement
  const Modal = createModal(React)
  const { View } = createCardView(React)

  function Prompt({ t, decision, answer, Portal, template }: Props & { template: Template }) {
    const questions = [decision, ...decision.related ?? []]
    const [drafts, edit] = React.useState<Draft[]>(() => questions.map(() => ({})))
    const [mode, setMode] = React.useState<'open' | 'later' | 'saving' | 'done'>('open')
    const [error, setError] = React.useState<'decisionFailed' | 'decisionExpired'>()
    const posting = React.useRef(false)
    const trigger = React.useRef<HTMLButtonElement>(null)
    const failure = React.useRef<HTMLSpanElement>(null)
    const busy = mode === 'saving'
    const expired = error === 'decisionExpired'
    const result = collectAnswer(decision, template, drafts)
    const close = () => { if (!posting.current) setMode(expired ? 'done' : 'later') }
    React.useLayoutEffect(() => {
      if (mode === 'later') trigger.current?.focus({ preventScroll: true })
      else if (error) failure.current?.focus({ preventScroll: true })
    }, [mode, error])

    async function confirmChoice() {
      if (posting.current || expired || !result) return
      posting.current = true
      setMode('saving')
      setError(undefined)
      try {
        await answer(result)
        setMode('done')
      } catch (cause) {
        posting.current = false
        setMode('open')
        setError(cause instanceof Error && cause.message === 'stale' ? 'decisionExpired' : 'decisionFailed')
      }
    }

    if (mode === 'done') return null
    if (mode === 'later') return h('button', { type: 'button', className: 'nexus-action nexus-decision-reopen',
      ref: trigger, 'aria-haspopup': 'dialog', title: decision.question, onClick: () => setMode('open') }, t('decisionReopen'))

    const footer = error && h('span', { ref: failure, className: 'nexus-field-error', role: 'alert', tabIndex: -1 }, t(error))
    return h(Portal, null, h(Modal, { title: template.name, closeLabel: t('close'), onClose: close, className: 'nexus-decision', busy, footer },
      h('div', { className: 'nexus-decision-sheet', tabIndex: -1, 'data-modal-autofocus': true }, questions.map((q, i) => {
        const form: Form = {
          draft: drafts[i], options: q.options, busy, disabled: busy || expired, ready: !!result,
          hideActions: i < questions.length - 1 || expired, defer: close, submit: () => void confirmChoice(),
          update(next) { if (!posting.current && !expired) edit(rows => rows.map((row, j) => i === j ? next : row)) },
        }
        const { question, context, taskId, options } = q
        return h('section', { key: i, role: 'group', 'aria-label': question },
          questions.length > 1 && h('span', { className: 'nexus-card-muted' },
            t('decisionNumber').replace('{n}', String(i + 1)).replace('{total}', String(questions.length))),
          !includes(template.ui, 'question') && h('strong', { className: 'nexus-reply-summary' }, question),
          !includes(template.ui, 'context') && h('p', { className: 'nexus-decision-context' }, context),
          h(View, { t, template, data: { question, context, taskId, options }, form }))
      }))))
  }

  // A refresh of the same question keeps the draft; another question owns new state and callbacks.
  return function DecisionView(props: Props) {
    const template = props.decision.template ?? props.template ?? templateFor('decision')
    if (template.mode !== 'interactive' || !isTemplate(template)) return null
    return h(Prompt, { ...props, template: displayTemplate(template, props.t), key: props.decision.id })
  }
}

export const css = [
  '.nexus-dialog.nexus-decision{width:min(536px,calc(100vw - 28px));white-space:normal;overflow-wrap:anywhere}',
  '.nexus-action.nexus-decision-reopen{color:var(--dsw-alias-state-business-primary);border:1px solid var(--dsw-alias-border-l3);padding:4px 10px;white-space:normal}',
  '.nexus-decision-context{margin:0 0 12px;color:var(--dsw-alias-label-secondary);outline:none}',
  '.nexus-decision-sheet{outline:none}.nexus-decision-sheet>section{display:grid;gap:10px;container-type:inline-size}.nexus-decision-sheet>section+section{border-top:1px solid var(--dsw-alias-border-l2);margin-top:20px;padding-top:16px}',
  '.nexus-card-actions{display:flex;gap:10px;align-items:center;justify-content:flex-end;flex-wrap:wrap;padding-top:14px;border-top:1px solid var(--dsw-alias-border-l2)}.nexus-card-actions .nexus-action{white-space:normal;max-width:100%}',
  '.nexus-card-required{color:var(--dsw-alias-state-error-primary)}.nexus-decision-list legend{margin-bottom:9px}.nexus-card-field,.nexus-card-checkbox{min-width:0;font-size:13px}.nexus-card-checkbox{display:flex;align-items:center;gap:6px}.nexus-card-checkbox input{accent-color:var(--dsw-alias-state-business-primary)}.nexus-card-field textarea{resize:vertical}.nexus-card-field>span.nexus-decision-detail{margin-top:6px}',
  '.nexus-decision-list{display:grid;gap:8px;min-width:0;margin:0;padding:0;border:0}',
  '.nexus-decision-list:disabled .nexus-decision-option{cursor:default}',
  '.nexus-decision-option{display:flex;gap:10px;align-items:flex-start;padding:12px;min-width:0;cursor:pointer;border:1px solid var(--dsw-alias-border-l3);border-radius:12px;color:var(--dsw-alias-label-primary)}',
  '.nexus-decision-option input{margin:2px 0 0;flex:none;width:16px;height:16px;cursor:inherit;accent-color:var(--dsw-alias-state-business-primary)}',
  '.nexus-decision-option[data-selected=true]{border-color:var(--dsw-alias-state-business-primary);background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 6%,var(--dsw-alias-bg-layer-2))}',
  '.nexus-decision-option[data-excluded=true]{color:var(--dsw-alias-label-secondary);border-style:dashed;background:var(--dsw-alias-bg-layer-1);cursor:not-allowed}',
  '.nexus-decision-option:has(input:focus-visible),.nexus-decision-note:focus{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:-2px}',
  '.nexus-decision-copy,.nexus-decision-detail{display:grid;min-width:0;gap:4px}',
  '.nexus-decision-heading,.nexus-decision-tags{display:flex;align-items:center;gap:4px 6px;flex-wrap:wrap;min-width:0}',
  '.nexus-decision-heading strong{font-size:14px;font-weight:600}.nexus-decision-detail{color:var(--dsw-alias-label-secondary);gap:6px}',
  '.nexus-decision-heading>span,.nexus-decision-tags>span{font-size:12px;line-height:18px;background:var(--dsw-alias-bg-module-platform);border-radius:6px;padding:1px 6px}',
  '.nexus-decision-heading .nexus-decision-recommended{color:var(--dsw-alias-state-business-primary);background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 10%,var(--dsw-alias-bg-layer-2));font-weight:500}',
  '.nexus-decision-reason{font-size:12px;line-height:18px;border-inline-start:2px solid var(--dsw-alias-border-l4);padding-inline-start:8px}',
  '.nexus-decision-note{box-sizing:border-box;width:100%;min-width:0;margin-top:5px;padding:8px 10px;font:inherit;border-radius:10px;border:1px solid var(--dsw-alias-border-l4);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);user-select:text;-webkit-user-select:text}',
  '.nexus-decision-note::placeholder{color:var(--dsw-alias-label-caption)}',
  '@media(hover:hover){.nexus-decision-list:enabled .nexus-decision-option[data-excluded=false][data-selected=false]:hover{background:var(--dsw-alias-interactive-bg-hover)}}',
  '@media(max-width:480px){.nexus-decision-option{padding:10px;gap:8px}}',
  '@media(pointer:coarse){.nexus-decision-note{font-size:16px;min-height:44px}.nexus-action.nexus-decision-reopen,.nexus-card-actions .nexus-action{min-height:44px}}',
].join('')
