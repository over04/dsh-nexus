import type { ChangeEvent, FormEvent, ReactNode } from 'react'
import { isDispatchValue, matchesConfig, profileById, settingFor } from '../shared.ts'
import type { Route, Snapshot } from '../shared.ts'
import { effortOptions, errorLabel, modelOf, targetFor } from './models.ts'
import type { Directory, DirectoryState, Translate } from './models.ts'
import type { Change, SessionSettings } from './store.ts'
import { createModelPicker } from './model-picker.ts'

type ReactApi = typeof import('react')
type Common = { store: SessionSettings; data: Snapshot; t: Translate; busy: boolean }
type CanvasProps = Common & { directory: Directory; state: DirectoryState; pending?: Change; issue?: string; reportFailure(text: string): void }
type Icon = (id: string, size: number, className?: string) => ReactNode

// Stable provider accents shared by preset layers and model nodes.
const tones = ['business', 'success', 'warn']
function tone(provider: string) {
  let hash = 0
  for (const ch of provider) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0
  return `var(--dsw-alias-state-${tones[hash % tones.length]}-primary)`
}

export function profileMark(React: ReactApi, models: Route[]) {
  const h = React.createElement
  return h('svg', { width: 40, height: 40, viewBox: '0 0 44 44', 'aria-hidden': true, className: 'nexus-layers' },
    [2, 1, 0].map(i => h('path', { key: i, d: 'M2 13 22 2 42 13 22 24Z', transform: `translate(0 ${9 * i})`,
      stroke: 'var(--dsw-alias-bg-layer-1)', strokeWidth: 1.4, strokeLinejoin: 'round', opacity: 1 - i * .2,
      fill: models[i] ? tone(models[i].provider) : i ? 'var(--dsw-alias-border-l4)' : 'var(--dsw-alias-brand-primary)' })))
}

export function limitFromInput(text: string): number | null | undefined {
  if (!text.trim()) return null
  const value = Number(text)
  return /^[0-9]+$/.test(text.trim()) && isDispatchValue(value) ? value : undefined
}

export function createCanvas(React: ReactApi, resolve: (text: string | Record<string, string>) => string,
  modelText: (key: string) => string, icon: Icon) {
  const h = React.createElement
  const ModelDialog = createModelPicker(React, resolve, modelText, icon)
  function Limit({ store, data, t, busy }: Common) {
    const [draft, setDraft] = React.useState<string>()
    const [failure, setFailure] = React.useState<string>()
    const profile = data.library && profileById(data.library, data.profileId)
    const field = React.useId()
    const value = draft ?? String(data.dispatchLimit ?? '')
    const limit = limitFromInput(value)
    const dirty = limit !== (data.dispatchLimit ?? null)
    const feedback = limit === undefined ? t('invalidLimit')
      : dirty && store.id && t(profile && matchesConfig(profile, data) ? 'sharedScope' : 'sessionOnly')
    const save = async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault()
      if (limit === undefined || !dirty || busy) return
      await store.load({ dispatchLimit: limit })
      const { error } = store.snapshot()
      setFailure(error && t(errorLabel[error]))
      if (!error) setDraft(undefined)
    }
    return h('form', { className: 'nexus-limit', onSubmit: save },
      h('label', { htmlFor: field }, t('sessionLimit')),
      h('div', { className: 'nexus-limit-field' },
        h('input', { id: field, type: 'text', inputMode: 'numeric', autoComplete: 'off', value, readOnly: busy,
          placeholder: t('unlimited'), 'aria-invalid': limit === undefined, 'aria-describedby': feedback ? field + '-hint' : undefined,
          onChange: (event: ChangeEvent<HTMLInputElement>) => { setDraft(event.target.value); setFailure(undefined) },
          onKeyDown: event => { if (event.key === 'Escape') { event.stopPropagation(); setDraft(undefined); setFailure(undefined) } } }),
        value && h('button', { type: 'button', className: 'nexus-action nexus-icon', disabled: busy,
          'aria-label': t('clearLimit'), title: t('clearLimit'), onClick: () => { setDraft(''); setFailure(undefined) } }, icon('dsw-icon-close-fill-regular', 13))),
      dirty && h('button', { type: 'submit', className: 'nexus-action nexus-save', disabled: busy || limit === undefined }, t('save')),
      feedback && h('span', { id: field + '-hint', className: limit === undefined ? 'nexus-field-error' : 'nexus-caption' }, feedback),
      failure && h('span', { className: 'nexus-field-error', role: 'alert' }, failure))
  }

  function Coordinator({ data, t }: Pick<Common, 'data' | 't'>) {
    const { dispatchCount: used, dispatchLimit: limit } = data
    const left = used !== undefined && limit !== undefined ? Math.max(0, limit - used) : undefined
    return h('div', { className: 'nexus-lead' },
      h('svg', { viewBox: '0 0 32 32', width: 30, height: 30, fill: 'none', stroke: 'currentColor', strokeWidth: 2, 'aria-hidden': true },
        h('path', { d: 'M8 16H16V7H23M16 16V25H23', strokeLinejoin: 'round' }),
        [[6, 16], [25, 7], [25, 25]].map(([cx, cy]) => h('circle', { key: cy, cx, cy, r: 3.6, fill: 'var(--dsw-alias-bg-layer-1)' }))),
      h('strong', null, t('coordinator')),
      used !== undefined && h('span', { className: 'nexus-caption' }, t('used').replace('{count}', String(used))),
      left !== undefined && h('span', { className: 'nexus-balance', 'data-empty': left === 0 }, t('remaining').replace('{count}', String(left))))
  }

  return function Canvas({ store, data, state, t, directory, busy, pending, reportFailure, issue }: CanvasProps) {
    const [dialog, open] = React.useState<'add' | Route>()
    const addButton = React.useRef<HTMLButtonElement>(null)
    const target = targetFor(store, data, state, t, !!pending)
    const [chosen, setChosen] = React.useState<'parent' | 'default'>()
    const reset = data.models.length ? target.resets.find(row => row.id === chosen) : undefined
    async function switchSource(kind: 'parent' | 'default') {
      const error = await target.change({ kind })
      if (error) reportFailure(error)
      else setChosen(undefined)
    }
    const show = (value: 'add' | Route) => { if (!busy) { setChosen(undefined); open(value) } }
    const add = () => show('add')
    const nodes = data.models.map((route, pos) => {
      const group = state.groups.find(g => g.id === route.provider)
      const provider = group?.id === 'deepseek-account' ? modelText('provider.account') : group?.name ?? route.provider
      const model = modelOf(state, route)
      const unavailable = !model && state.status === 'ready' && !state.failures?.some(row => row.id === route.provider)
      const name = model?.name ?? route.model
      const effort = effortOptions(data, state, t, route).find(option => option.selected)?.name
      const scenario = settingFor(data, route)?.scenario
      return h('div', { className: 'nexus-branch', key: JSON.stringify([route.provider, route.model]) },
        h('button', { type: 'button', className: 'nexus-node', 'data-primary': pos === 0, 'aria-haspopup': 'dialog',
          'aria-label': [t('editModel'), name, provider, !pos && t('primary'), unavailable && t('removed')].filter(Boolean).join(' · '),
          'aria-disabled': busy, onClick: () => show(route) },
        h('span', { className: 'nexus-monogram', style: { color: tone(route.provider) }, 'aria-hidden': true }, Array.from(provider)[0]?.toUpperCase()),
        h('span', { className: 'nexus-node-copy' },
          h('span', { className: 'nexus-node-title' }, h('strong', { className: 'nexus-truncate', title: name }, name),
            pos === 0 && h('span', { className: 'nexus-primary' }, t('primary'))),
          h('span', { className: 'nexus-caption nexus-truncate' }, [provider, effort].filter(Boolean).join(' · ')),
          unavailable ? h('span', { className: 'nexus-field-error' }, t('removed'))
            : scenario && h('span', { className: 'nexus-scenario-preview', title: scenario }, scenario)),
        h('svg', { width: 18, height: 18, viewBox: '0 0 20 20', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, 'aria-hidden': true },
          h('path', { d: 'M2 6h3m4 0h9M2 14h9m4 0h3' }), h('circle', { cx: 7, cy: 6, r: 2 }), h('circle', { cx: 13, cy: 14, r: 2 }))))
    })
    const source = target.resets.find(r => r.selected)
    const native = source?.id === 'default' && data.defaultModel
    return h(React.Fragment, null,
      h('div', { className: 'nexus-canvas-head' }, h('h4', null, t('canvas')),
        h('div', { className: 'nexus-strategy', role: 'group', 'aria-label': t('models') },
          target.resets.map(row => h('button', { key: row.id, type: 'button', className: 'nexus-action', disabled: busy,
            'aria-pressed': row.selected, onClick: () => {
              if (row.selected) return
              if (nodes.length) setChosen(row.id)
              else void switchSource(row.id)
            } }, row.label)),
          h('button', { type: 'button', className: 'nexus-action', disabled: busy, 'aria-pressed': nodes.length > 0,
            onClick: add, 'aria-haspopup': 'dialog' }, t('specify')))),
      reset && h('div', { className: 'nexus-reset-confirm' },
        h('span', { role: 'status' }, t('clearSelection').replace('{count}', String(nodes.length)).replace('{source}', () => reset.label)),
        h('button', { type: 'button', className: 'nexus-action', disabled: busy, onClick: () => setChosen(undefined) }, t('cancel')),
        h('button', { type: 'button', className: 'nexus-action nexus-save', disabled: busy, onClick: () => void switchSource(reset.id) }, t('confirmSwitch'))),
      h('div', { className: 'nexus-map' }, h(Coordinator, { data, t }),
        h('div', { className: 'nexus-tree' }, nodes,
          source && h('div', { className: 'nexus-branch' }, h('div', { className: 'nexus-node nexus-inherit' },
            h('span', { className: 'nexus-node-copy' }, h('strong', null, source.label),
              native && h('span', { className: 'nexus-caption nexus-truncate' }, modelOf(state, native)?.name ?? native.model)))),
          h('div', { className: 'nexus-branch' }, h('button', { type: 'button', className: 'nexus-action nexus-add', ref: addButton,
            onClick: add, 'aria-haspopup': 'dialog', 'aria-disabled': busy }, icon('dsw-icon-plus-outline-regular', 16), t('addModel'))))),
      h(Limit, { data, store, t, busy }),
      dialog && h(ModelDialog, { dialog, store, directory, state, data, target, t, busy, pending, issue, reportFailure,
        close: () => open(undefined), fallback: addButton }))
  }
}
