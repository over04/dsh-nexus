import type { ChangeEvent } from 'react'
import type { DocumentPortal } from './index.ts'
import { maxDecisionNote } from '../decision-types.ts'
import type { Decision, DecisionAnswer } from '../decision-types.ts'
import type { Translate } from './models.ts'
import { createModal } from './modal.ts'

export const zh = {
  decisionReopen: '重新打开确认窗', decisionLater: '稍后决定', decisionConfirm: '确认并继续',
  decisionRecommended: '推荐', decisionExcluded: '已排除', decisionNote: '补充说明（可选）',
  decisionFailed: '未能提交选择，请重试。', decisionExpired: '此问题已处理或已失效。',
}
export const en: Record<keyof typeof zh, string> = {
  decisionReopen: 'Reopen decision', decisionLater: 'Decide later', decisionConfirm: 'Confirm and continue',
  decisionRecommended: 'Recommended', decisionExcluded: 'Excluded', decisionNote: 'Additional details (optional)',
  decisionFailed: 'Could not submit your choice. Try again.', decisionExpired: 'This decision was answered or is no longer available.',
}

type Props = { t: Translate; Portal: DocumentPortal; decision: Decision; answer(input: unknown): Promise<void> }

export function createDecision(React: typeof import('react')) {
  const h = React.createElement
  const Modal = createModal(React)

  function Prompt({ t, decision, answer, Portal }: Props) {
    const group = React.useId()
    const [mode, setMode] = React.useState<'open' | 'later' | 'saving' | 'done'>('open')
    const [index, choose] = React.useState<number>()
    const [note, setNote] = React.useState('')
    const [error, setError] = React.useState<'decisionFailed' | 'decisionExpired'>()
    const posting = React.useRef(false)
    const trigger = React.useRef<HTMLButtonElement>(null)
    const failure = React.useRef<HTMLSpanElement>(null)
    const busy = mode === 'saving'
    const expired = error === 'decisionExpired'
    const selected = index === undefined ? undefined : decision.options[index]
    const close = () => { if (!posting.current) setMode(expired ? 'done' : 'later') }
    React.useLayoutEffect(() => {
      if (mode === 'later') trigger.current?.focus({ preventScroll: true })
      else if (error) failure.current?.focus({ preventScroll: true })
    }, [mode, error])

    async function confirmChoice() {
      if (posting.current || expired || index === undefined || !selected || selected.excluded) return
      posting.current = true
      setMode('saving')
      setError(undefined)
      try {
        await answer({ id: decision.id, index, note: note.trim() || undefined } satisfies DecisionAnswer)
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

    const footer = h(React.Fragment, null,
      error && h('span', { ref: failure, className: 'nexus-field-error', role: 'alert', tabIndex: -1 }, t(error)),
      h('button', { type: 'button', className: 'nexus-action', onClick: close, disabled: busy }, t(expired ? 'close' : 'decisionLater')),
      !expired && h('button', { type: 'button', className: 'nexus-action nexus-save', disabled: busy || !selected || !!selected.excluded,
        onClick: () => void confirmChoice(), 'aria-live': 'polite' }, t(busy ? 'saving' : 'decisionConfirm')))
    return h(Portal, null, h(Modal, { title: decision.question, closeLabel: t('close'), onClose: close, className: 'nexus-decision', busy, footer },
      h('p', { className: 'nexus-decision-context', tabIndex: -1, 'data-modal-autofocus': true }, decision.context),
      h('fieldset', { className: 'nexus-decision-list', 'aria-label': decision.question, disabled: busy || expired },
        decision.options.map((option, i) => {
          const id = `${group}-${i}`
          return h('label', { key: id, className: 'nexus-decision-option', 'data-selected': index === i, 'data-excluded': !!option.excluded },
            h('input', { type: 'radio', name: group, checked: index === i, value: i, disabled: !!option.excluded,
              'aria-labelledby': id, 'aria-describedby': `${id}-detail`, onChange: () => choose(i) }),
            h('span', { className: 'nexus-decision-copy' },
              h('span', { className: 'nexus-decision-heading', id }, h('strong', null, option.label),
                option.recommended && h('span', { className: 'nexus-decision-recommended' }, t('decisionRecommended')),
                option.excluded && h('span', { className: 'nexus-decision-excluded' }, t('decisionExcluded'))),
              h('span', { className: 'nexus-decision-detail', id: `${id}-detail` }, option.description,
                h('span', { className: 'nexus-decision-tags' }, option.impact.map((text, key) => h('span', { key }, text))),
                option.excluded && h('span', { className: 'nexus-decision-reason' }, option.excluded))))
        })),
      h('input', { type: 'text', className: 'nexus-decision-note', 'aria-label': t('decisionNote'), placeholder: t('decisionNote'),
        value: note, autoComplete: 'off', maxLength: maxDecisionNote, disabled: busy || expired,
        onChange: (event: ChangeEvent<HTMLInputElement>) => setNote(event.target.value) })))
  }

  // A refresh of the same question keeps the draft; another question owns new state and callbacks.
  return function DecisionView(props: Props) {
    return h(Prompt, { ...props, key: props.decision.id })
  }
}

export const css = [
  '.nexus-dialog.nexus-decision{width:min(536px,calc(100vw - 28px));white-space:normal;overflow-wrap:anywhere}',
  '.nexus-action.nexus-decision-reopen{color:var(--dsw-alias-state-business-primary);border:1px solid var(--dsw-alias-border-l3);padding:4px 10px;white-space:normal}',
  '.nexus-decision-context{margin:0 0 12px;color:var(--dsw-alias-label-secondary);outline:none}',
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
  '.nexus-decision-note{box-sizing:border-box;width:100%;min-width:0;margin-top:12px;padding:8px 10px;font:inherit;border-radius:10px;border:1px solid var(--dsw-alias-border-l4);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);user-select:text;-webkit-user-select:text}',
  '.nexus-decision-note::placeholder{color:var(--dsw-alias-label-caption)}',
  '.nexus-decision .nexus-dialog-actions .nexus-action{white-space:normal;max-width:100%}',
  '@media(hover:hover){.nexus-decision-list:enabled .nexus-decision-option[data-excluded=false][data-selected=false]:hover{background:var(--dsw-alias-interactive-bg-hover)}}',
  '@media(max-width:480px){.nexus-decision-option{padding:10px;gap:8px}}',
  '@media(pointer:coarse){.nexus-decision-note{font-size:16px;min-height:44px}.nexus-action.nexus-decision-reopen,.nexus-decision .nexus-dialog-actions .nexus-action{min-height:44px}}',
].join('')
