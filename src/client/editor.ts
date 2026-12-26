import type { ComponentType, ReactNode } from 'react'
import type { Template } from '../reply.ts'
import { matchesConfig, profileById, usesTemplate } from '../shared.ts'
import type { Snapshot } from '../shared.ts'
import { builtins, cardMoments, getTemplate, supportsMoment, templateFor } from '../templates.ts'
import type { CardMoment } from '../templates.ts'
import { createWorkCard, displayTemplate, sampleData } from './cards.ts'
import { assignment, bindingsOf, editBindings, moments, newTemplate, previewCard } from './editor-data.ts'
import { createPresetMenu } from './menu.ts'
import { createModal } from './modal.ts'
import { errorLabel } from './models.ts'
import type { Translate } from './models.ts'
import type { SessionSettings } from './store.ts'
import { createStudio } from './studio.ts'
import { studioKit } from './studio-kit.ts'
export { en, zh } from './studio-locale.ts'
export { css } from './studio-style.ts'

type Props = { t: Translate; store: SessionSettings; Portal?: ComponentType<{ children?: ReactNode }> }
const isBuiltin = (row: Template) => builtins.some(item => item.id === row.id)
function bound(data: Snapshot) {
  const profile = data.library && profileById(data.library, data.profileId)
  return !!profile && matchesConfig(profile, data)
}

export function createEditor(React: typeof import('react')) {
  const h = React.createElement
  const Menu = createPresetMenu(React)
  const Modal = createModal(React)
  const Card = createWorkCard(React)
  const Studio = createStudio(React)
  const { icon, tool } = studioKit(React)
  function options(t: Translate, custom: Template[], moment: CardMoment) {
    return [...builtins, ...custom].filter(row => supportsMoment(row, moment)).map(row => ({
      id: row.id, name: displayTemplate(row, t).name, badges: [{ label: t(isBuiltin(row) ? 'tplBuiltIn' : 'custom') }],
    }))
  }
  function sessionPicker({ t, store, Portal }: Props, data: Snapshot, busy: boolean) {
    const custom = data.library?.templates ?? []
    const base = displayTemplate(getTemplate(data.templateBindings?.final ?? data.templateId, custom), t)
    const current = data.templateOverride ? displayTemplate(getTemplate(data.templateOverride, custom), t) : base
    const label = t('tplSession') + ' ' + current.name
    return h(Menu, { items: [{ id: '', name: t(bound(data) ? 'tplFollow' : 'tplReset'), description: base.name },
      ...options(t, custom, 'final')], label, current: data.templateOverride ?? '', busy, Portal,
      choose: id => void store.load({ templateOverride: id || null }) },
    icon('row'), h('span', { className: 'nexus-truncate', title: label }, current.name))
  }
  function TemplateBar(props: Props) {
    const { store } = props
    const { data, busy } = React.useSyncExternalStore(store.subscribe, store.snapshot)
    if (!data?.library || !store.id) return null
    return h('span', { className: 'nexus-template-bar', 'data-override': !!data.templateOverride }, sessionPicker(props, data, busy))
  }

  function TemplateSettings(props: Props) {
    const { store, t } = props
    const { data, busy, error } = React.useSyncExternalStore(store.subscribe, store.snapshot)
    const [editing, open] = React.useState<{ template: Template; moment?: CardMoment }>()
    const [saved, setSaved] = React.useState<{ id: string; moment?: CardMoment }>()
    const [restored, setRestored] = React.useState<CardMoment[]>([])
    const [deleting, remove] = React.useState<Template>()
    const [preview, show] = React.useState<Template>()
    const [expanded, expand] = React.useState(false)
    const [notice, report] = React.useState<string>()
    const fallbackFocus = React.useRef<HTMLDivElement>(null)
    const savedRow = React.useRef<HTMLDivElement>(null)
    React.useLayoutEffect(() => {
      if (!saved) return
      savedRow.current?.focus({ preventScroll: true })
      savedRow.current?.scrollIntoView({ block: 'nearest' })
    }, [saved])
    if (!data?.library) return null
    if (!bound(data)) return h('div', { className: 'nxs-trigger' }, t('tplSession'), sessionPicker(props, data, busy))
    const { library } = data
    const custom = library.templates ?? []
    const bindings = bindingsOf(data)
    const visible = cardMoments.filter(moment => moment === 'decision' || moment === 'final' || bindings[moment] || restored.includes(moment))
    const hidden = cardMoments.filter(moment => !visible.includes(moment))
    const current = (moment: CardMoment) => displayTemplate(templateFor(moment, bindings, custom), t)
    const used = new Set(visible.map(moment => current(moment).id))
    const featured = visible.map(current).filter((row, i, all) => isBuiltin(row) && all.findIndex(item => item.id === row.id) === i)
    const others = builtins.filter(row => !used.has(row.id)).map(row => displayTemplate(row, t))
    const templates = [...custom, ...featured, ...(expanded ? others : [])]
    const title = (row: Template) => t(row.mode === 'interactive' ? 'tplInteractive' : 'tplDisplay')
    function setBinding(moment: CardMoment, id?: string) {
      const templateBindings = editBindings({ templateBindings: bindings }, moment, id)
      // Keep the reset row visible so the user can see the default resolved from the refreshed preset.
      if (!id && !restored.includes(moment)) setRestored([...restored, moment])
      report(undefined)
      void store.load({ templateBindings })
    }
    function start(row?: Template, moment?: CardMoment) {
      const draft = newTemplate(t, row, moment)
      const original = draft.name
      let suffix = 1
      while (custom.some(item => item.name.toLowerCase() === draft.name.toLowerCase())) draft.name = original.slice(0, 56) + ' ' + ++suffix
      const source = row && cardMoments.find(key => templateFor(key).id === row.id || bindings[key] === row.id)
      open({ template: draft, moment: moment ?? source })
    }
    const edit = (row: Template, moment?: CardMoment) => isBuiltin(row) ? start(row, moment) : open({ template: row, moment })
    const inUse = (id: string) => usesTemplate(data, id) || library.profiles.some(profile => usesTemplate(profile, id))
    async function save(template: Template) {
      if (store.snapshot().busy) return t('saving')
      await store.load({ saveTemplate: template })
      const { data, error } = store.snapshot()
      if (error) return t(error === 'duplicate' ? 'tplDuplicate' : errorLabel[error])
      if (!data?.library?.templates?.some(row => row.id === template.id)) return t('unconfirmed')
      setSaved({ id: template.id, moment: editing?.moment })
      open(undefined)
      report(t('tplSaved'))
    }
    async function confirmDelete(row: Template) {
      if (store.snapshot().busy || inUse(row.id)) return
      await store.load({ deleteTemplate: row.id })
      const state = store.snapshot()
      if (!state.error && state.data?.library && !state.data.library.templates?.some(item => item.id === row.id)) {
        remove(undefined)
        report(t('tplDeleted'))
      }
    }
    function trigger(moment: CardMoment) {
      const row = current(moment)
      const name = t(moments[moment])
      const builtin = displayTemplate(templateFor(moment), t)
      return h('div', { className: 'nxs-trigger', key: moment, 'data-moment': moment },
        h('strong', null, name), h(Menu, { label: name + ' ' + row.name, current: row.id, items: options(t, custom, moment), busy,
          choose: id => setBinding(moment, id) }, icon('row'), h('span', { className: 'nexus-truncate' }, row.name)),
        h(Menu, { label: t('tplManage') + ' · ' + name, actions: true, busy, items: [
          { id: 'preview', name: t('tplPreview'), dialog: true }, { id: 'edit', name: t(isBuiltin(row) ? 'tplEditCopy' : 'tplEdit'), dialog: true },
          { id: 'reset', name: t('tplRestoreBuiltin'), description: builtin.name, disabled: !bindings[moment] },
        ], choose: id => id === 'reset' ? setBinding(moment) : id === 'preview' ? show(row) : edit(row, moment) }, icon('more')))
    }
    function usageRow(row: Template) {
      const recent = saved?.id === row.id
      const { usage, preview, targets } = assignment(row, bindings, recent ? saved?.moment : undefined)
      const target = preview && targets.includes(preview) ? preview : targets.length === 1 ? targets[0] : undefined
      const status = usage.length ? usage.map(moment => t(moments[moment])).join(' / ') : t('tplUnused')
      return h('div', { className: 'nxs-assign', tabIndex: -1, ref: recent ? savedRow : undefined, 'aria-label': row.name },
        h('span', { role: 'status' }, status),
        target ? h('button', { type: 'button', className: 'nexus-action', disabled: busy, onClick: () => setBinding(target, row.id) },
          t('tplApplyTo').replace('{moment}', t(moments[target])))
          : !!targets.length && h(Menu, { label: t('tplApply') + ' ' + row.name, busy,
            items: targets.map(id => ({ id, name: t(moments[id]) })), choose: id => {
              const moment = targets.find(key => key === id)
              if (moment) setBinding(moment, row.id)
            } }, t('tplApply')))
    }
    const card = (template: Template) => h(Card, { t, template, data: { ...sampleData(t), blocks: previewCard(t, template).blocks } })
    function tile(row: Template) {
      const readonly = isBuiltin(row)
      const locked = inUse(row.id)
      return h('article', { key: row.id, className: 'nxs-tile' },
        h('div', { className: 'nxs-thumb' }, h('div', { inert: true, 'aria-hidden': true }, card(row)),
          h('button', { type: 'button', 'aria-label': t('tplPreview') + ' · ' + row.name, 'aria-haspopup': 'dialog', onClick: () => show(row) })),
        h('div', { className: 'nxs-tile-title' }, h('strong', { className: 'nexus-truncate', title: row.name }, row.name),
          h('span', { className: 'nexus-tag' }, title(row)),
          tool(t(readonly ? 'tplEditCopy' : 'tplEdit') + ' · ' + row.name, 'edit', () => edit(row), busy),
          h(Menu, { label: t('tplManage') + ' · ' + row.name, actions: true, busy, items: [
            { id: 'preview', name: t('tplPreview'), dialog: true }, { id: 'copy', name: t('tplCopy'), dialog: true },
            ...(!readonly ? [{ id: 'delete', name: t('tplDelete'), description: locked ? t('tplInUse') : undefined, disabled: locked, dialog: true }] : []),
          ], choose: id => id === 'preview' ? show(row) : id === 'copy' ? start(row) : remove(row) }, icon('more'))),
        !readonly && usageRow(row))
    }
    const unused = hidden.map(moment => ({ id: moment, name: t(moments[moment]) }))
    return h('div', { className: 'nexus-template-settings', ref: fallbackFocus, tabIndex: -1 },
      h('div', { className: 'nxs-heading' }, h('h4', null, t('tplWhen')),
        !!unused.length && h(Menu, { items: unused, busy, label: t('tplAddWhen'), choose: id => {
          const moment = hidden.find(key => key === id)
          if (moment) setBinding(moment, templateFor(moment).id)
        } }, icon('add', 14), t('tplAddWhen'))),
      visible.map(trigger),
      h('div', { className: 'nxs-heading nxs-library' }, h('h4', null, t('tplLibrary')),
        h('span', { className: 'nexus-caption' }, templates.length),
        !busy && !error && notice && h('span', { role: 'status', className: 'nxs-notice' }, notice),
        h(Menu, { label: t('tplNew'), busy, items: [
          { id: 'final', name: t('tplNewFinal'), dialog: true }, { id: 'progress', name: t('tplNewTask'), dialog: true },
          { id: 'decision', name: t('tplNewInteractive'), dialog: true },
        ], choose: id => start(undefined, cardMoments.find(key => key === id)) }, icon('add', 14), t('tplNew'))),
      h('div', { className: 'nxs-tiles' }, templates.map(tile)),
      !!others.length && h('button', { type: 'button', className: 'nexus-action nxs-more', 'aria-expanded': expanded,
        onClick: () => expand(!expanded) }, t(expanded ? 'tplLess' : 'tplMore'), icon(expanded ? 'up' : 'down', 14)),
      preview && h(Modal, { title: preview.name, wide: true, closeLabel: t('close'), onClose: () => show(undefined), fallbackFocus }, card(preview)),
      editing && h(Studio, { key: editing.template.id, initial: editing.template, t, busy, custom, save, close: () => open(undefined),
        bindings, preferred: editing.moment, fallbackFocus }),
      deleting && h(Modal, { title: t('tplDelete'), busy, onClose: () => remove(undefined), closeLabel: t('close'), fallbackFocus,
        footer: h(React.Fragment, null,
          h('button', { className: 'nexus-action', type: 'button', disabled: busy, 'data-modal-autofocus': true,
            onClick: () => remove(undefined) }, t('cancel')),
          h('button', { className: 'nexus-action nexus-danger', type: 'button', disabled: busy || inUse(deleting.id),
            onClick: () => void confirmDelete(deleting) }, t('remove'))) },
      t('tplDeleteText').replace('{name}', () => deleting.name),
      (error || inUse(deleting.id)) && h('div', { role: 'alert', className: 'nexus-field-error' },
        t(error ? errorLabel[error] : 'tplInUse'))))
  }
  return { TemplateBar, TemplateSettings }
}
