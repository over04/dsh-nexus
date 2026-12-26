import type { ChangeEvent } from 'react'
import { requiresCheck, requiresNote, validateFields } from '../templates.ts'
import { isDecisionSelection, maxDecisionNote } from '../decision-types.ts'
import type { DecisionOption, DecisionSelection } from '../decision-types.ts'
import type { CardNode, Template } from '../reply.ts'
import type { Translate } from './models.ts'

export type Draft = Partial<DecisionSelection>
export interface Form {
  draft: Draft
  options: DecisionOption[]
  update(draft: Draft): void
  disabled?: boolean
  busy?: boolean
  ready?: boolean
  hideActions?: boolean
  defer?(): void
  submit?(): void
}

// A recommendation is only a label: no implicit selection and no submission on change or Enter.
export function choice(template: Template, options: DecisionOption[], draft: Draft) {
  if (!isDecisionSelection(draft)) return
  const { index, checked, fields } = draft
  const note = draft.note?.trim() || undefined
  if (!options[index] || options[index].excluded || (requiresCheck(template) && !checked)
    || (requiresNote(template) && !note) || !validateFields(template, fields, options)) return
  return { index, ...(note ? { note } : {}), ...(checked !== undefined ? { checked } : {}), ...(fields ? { fields } : {}) }
}

export function createControls(React: typeof import('react')) {
  const h = React.createElement
  return function control(node: CardNode, form: Form, t: Translate, prefix: string) {
    const { draft, update, disabled } = form
    const { field } = node
    const group = prefix + '-' + node.id
    const extra = field && draft.fields?.[field]
    const set = (value: string | string[] | boolean) => {
      if (!field || disabled) return
      update({ ...draft, fields: { ...draft.fields, [field]: value } })
    }
    const star = node.required && h('span', { className: 'nexus-card-required', 'aria-hidden': true }, ' *')
    if (node.type === 'submit') {
      if (form.hideActions) return null
      return h('div', { className: 'nexus-card-actions' },
        h('button', { type: 'button', className: 'nexus-action', onClick: form.defer, disabled: disabled || !form.defer }, t('decisionLater')),
        h('button', { type: 'button', className: 'nexus-action nexus-save', disabled: disabled || !form.submit || !form.ready,
          onClick: form.submit, 'aria-live': 'polite' }, form.busy ? t('saving') : node.title ?? t('decisionConfirm')))
    }
    if (node.type === 'checkbox') {
      return h('label', { className: 'nexus-card-checkbox' }, h('input', { type: 'checkbox', required: node.required, disabled,
        checked: field ? extra === true : !!draft.checked, onChange: (e: ChangeEvent<HTMLInputElement>) => field
          ? set(e.target.checked) : update({ ...draft, checked: e.target.checked }) }), node.title ?? t('cardAcknowledge'), star)
    }
    if (node.type === 'input' || node.type === 'textarea') {
      const label = node.title ?? t(node.required ? 'cardNoteRequired' : 'decisionNote')
      const props = { className: 'nexus-decision-note', 'aria-label': label, placeholder: label, disabled, required: node.required,
        value: field ? typeof extra === 'string' ? extra : '' : draft.note ?? '', autoComplete: 'off',
        onChange: (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => field ? set(e.target.value) : update({ ...draft, note: e.target.value }) }
      return h('label', { className: 'nexus-card-field' }, node.title, star, node.type === 'input'
        ? h('input', { ...props, type: 'text', maxLength: maxDecisionNote }) : h('textarea', { ...props, rows: 3, maxLength: 2048 }))
    }
    const options: DecisionOption[] = node.options?.map(label => ({ label, description: '', impact: [] })) ?? form.options
    const label = node.title ?? t('cardChoose')
    const multiple = node.type === 'multi'
    const selected = Array.isArray(extra) ? extra : []
    function choose(index: number) {
      const option = options[index]
      if (disabled || !option || option.excluded) return
      if (!field) return update({ ...draft, index })
      if (!multiple) return set(option.label)
      set(selected.includes(option.label) ? selected.filter(s => s !== option.label) : [...selected, option.label])
    }
    if (node.type === 'select') {
      const index = field ? options.findIndex(o => o.label === extra) : draft.index ?? -1
      const chosen = options[index]
      return h('label', { className: 'nexus-card-field' }, label, star, h('select', { disabled, required: !!node.required || !field,
        className: 'nexus-decision-note', value: index < 0 ? '' : index, onChange: (e: ChangeEvent<HTMLSelectElement>) => {
          if (e.target.value !== '') choose(Number(e.target.value))
          else if (field) { const fields = { ...draft.fields }; delete fields[field]; update({ ...draft, fields }) }
        } }, h('option', { value: '', disabled: !field || node.required }, t('cardChoose')),
        options.map((o, i) => h('option', { key: i, disabled: !!o.excluded, value: i }, o.label,
          o.excluded ? ' · ' + o.excluded : o.recommended && node.showRecommendation !== false ? ' · ' + t('decisionRecommended') : ''))),
        chosen && node.showDescription !== false && h('span', { className: 'nexus-decision-detail' }, chosen.description))
    }
    return h('fieldset', { className: 'nexus-decision-list', 'aria-label': label, disabled },
      node.title && h('legend', null, label, star), options.map((o, i) => {
        const key = group + '-' + i
        const active = field ? multiple ? selected.includes(o.label) : o.label === extra : draft.index === i
        return h('label', { key, className: 'nexus-decision-option', 'data-selected': active, 'data-excluded': !!o.excluded },
          h('input', { type: multiple ? 'checkbox' : 'radio', name: group, checked: active, value: i, disabled: !!o.excluded || disabled,
            'aria-labelledby': key, 'aria-describedby': key + '-detail', required: !multiple && (!field || node.required), onChange: () => choose(i) }),
          h('span', { className: 'nexus-decision-copy' },
            h('span', { className: 'nexus-decision-heading', id: key }, h('strong', null, o.label),
              o.recommended && node.showRecommendation !== false && h('span', { className: 'nexus-decision-recommended' }, t('decisionRecommended')),
              o.excluded && h('span', { className: 'nexus-decision-excluded' }, t('decisionExcluded'))),
            h('span', { className: 'nexus-decision-detail', id: key + '-detail' }, node.showDescription !== false && o.description,
              o.impact.length > 0 && h('span', { className: 'nexus-decision-tags' }, o.impact.map((text, i) => h('span', { key: i }, text))),
              o.excluded && h('span', { className: 'nexus-decision-reason' }, o.excluded))))
      }))
  }
}
