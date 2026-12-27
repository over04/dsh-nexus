import type { Template } from '../reply.ts'
import { builtins } from '../templates.ts'
import { createWorkCard, displayTemplate } from './cards.ts'
import { newTemplate, previewData } from './editor-data.ts'
import { createPresetMenu } from './menu.ts'
import { createModal } from './modal.ts'
import { errorLabel } from './models.ts'
import type { Translate } from './models.ts'
import type { SessionSettings } from './store.ts'
import { createStudio } from './studio.ts'
import { studioKit } from './studio-kit.ts'
export { en, zh } from './studio-locale.ts'
export { css } from './studio-style.ts'

type Props = { t: Translate; store: SessionSettings }

export function createEditor(React: typeof import('react')) {
  const h = React.createElement
  const Menu = createPresetMenu(React)
  const Modal = createModal(React)
  const Card = createWorkCard(React)
  const Studio = createStudio(React)
  const { icon, tool } = studioKit(React)

  return function CardSettings({ store, t }: Props) {
    const { data, busy, error } = React.useSyncExternalStore(store.subscribe, store.snapshot)
    const [editing, open] = React.useState<Template>()
    const [saved, setSaved] = React.useState<string>()
    const [deleting, remove] = React.useState<Template>()
    const [preview, show] = React.useState<Template>()
    const [notice, report] = React.useState<string>()
    const fallbackFocus = React.useRef<HTMLDivElement>(null)
    const savedRow = React.useRef<HTMLElement>(null)
    React.useLayoutEffect(() => {
      if (!saved) return
      savedRow.current?.focus({ preventScroll: true })
      savedRow.current?.scrollIntoView({ block: 'nearest' })
    }, [saved])
    if (!data?.library) return null
    const custom = data.library.templates ?? []
    const builtinCards = builtins.map(row => displayTemplate(row, t))
    function start(row?: Template, mode?: Template['mode']) {
      const draft = newTemplate(t, row, mode)
      const original = draft.name
      let suffix = 1
      while (custom.some(item => item.name.toLowerCase() === draft.name.toLowerCase())) draft.name = original.slice(0, 56) + ' ' + ++suffix
      open(draft)
    }
    async function save(template: Template) {
      if (store.snapshot().busy) return t('saving')
      await store.load({ saveTemplate: template })
      const { data, error } = store.snapshot()
      if (error) return t(error === 'duplicate' ? 'tplDuplicate' : errorLabel[error])
      if (!data?.library?.templates?.some(row => row.id === template.id)) return t('unconfirmed')
      setSaved(template.id)
      open(undefined)
      report(t('tplSaved'))
    }
    async function confirmDelete(row: Template) {
      if (store.snapshot().busy) return
      await store.load({ deleteTemplate: row.id })
      const state = store.snapshot()
      if (!state.error && state.data?.library && !state.data.library.templates?.some(item => item.id === row.id)) {
        remove(undefined)
        report(t('tplDeleted'))
      }
    }
    const phases = data.board?.phases
    const card = (template: Template) => h(Card, { t, template, data: previewData(t, template, phases) })
    function tile(row: Template, builtin: boolean) {
      return h('article', { key: row.id, className: 'nxs-tile', ref: row.id === saved ? savedRow : undefined,
        tabIndex: -1, 'aria-label': row.name },
        h('div', { className: 'nxs-thumb' }, h('div', { inert: true, 'aria-hidden': true }, card(row)),
          h('button', { type: 'button', 'aria-label': t('tplPreview') + ' · ' + row.name, 'aria-haspopup': 'dialog', onClick: () => show(row) })),
        h('div', { className: 'nxs-tile-title' }, h('strong', { className: 'nexus-truncate', title: row.name }, row.name),
          h('span', { className: 'nexus-tag' }, t(row.mode === 'interactive' ? 'tplInteractive' : 'tplDisplay')),
          tool(t(builtin ? 'tplEditCopy' : 'tplEdit') + ' · ' + row.name, 'edit', () => builtin ? start(row) : open(row), busy),
          h(Menu, { label: t('tplManage') + ' · ' + row.name, actions: true, busy, items: [
            { id: 'preview', name: t('tplPreview'), dialog: true }, { id: 'copy', name: t('tplCopy'), dialog: true },
            ...(!builtin ? [{ id: 'delete', name: t('tplDelete'), dialog: true }] : []),
          ], choose: id => id === 'preview' ? show(row) : id === 'copy' ? start(row) : remove(row) }, icon('more'))),
        h('p', { className: 'nxs-summary', title: row.description }, row.description))
    }
    return h('div', { className: 'nexus-template-settings', ref: fallbackFocus, tabIndex: -1 },
      h('div', { className: 'nxs-heading' }, h('h4', null, t('configCards')),
        h('span', { className: 'nexus-caption' }, custom.length + builtinCards.length),
        !busy && !error && notice && h('span', { role: 'status', className: 'nxs-notice' }, notice),
        h(Menu, { label: t('tplNew'), busy, actions: true, items: [
          { id: 'display', name: t('tplNewDisplay'), dialog: true }, { id: 'interactive', name: t('tplNewInteractive'), dialog: true },
        ], choose: id => start(undefined, id === 'interactive' ? 'interactive' : 'display') }, icon('add', 14), t('tplNew'))),
      h('div', { className: 'nxs-tiles' }, custom.map(row => tile(row, false)), builtinCards.map(row => tile(row, true))),
      preview && h(Modal, { title: preview.name, wide: true, closeLabel: t('close'), onClose: () => show(undefined), fallbackFocus },
        h('p', { className: 'nxs-description' }, preview.description), card(preview)),
      editing && h(Studio, { key: editing.id, initial: editing, t, busy, custom, phases, save, close: () => open(undefined), fallbackFocus }),
      deleting && h(Modal, { title: t('tplDelete'), busy, onClose: () => remove(undefined), closeLabel: t('close'), fallbackFocus,
        footer: h(React.Fragment, null,
          h('button', { className: 'nexus-action', type: 'button', disabled: busy, 'data-modal-autofocus': true,
            onClick: () => remove(undefined) }, t('cancel')),
          h('button', { className: 'nexus-action nexus-danger', type: 'button', disabled: busy,
            onClick: () => void confirmDelete(deleting) }, t('remove'))) },
      t('tplDeleteText').replace('{name}', () => deleting.name),
      error && h('div', { role: 'alert', className: 'nexus-field-error' }, t(errorLabel[error]))))
  }
}
