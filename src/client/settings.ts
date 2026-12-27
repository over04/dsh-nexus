import type { ChangeEvent, ComponentType, FormEvent, KeyboardEvent, ReactNode, RefObject } from 'react'
import { matchesConfig, maxProfileName, profileById } from '../shared.ts'
import type { Profile, ProfileAction, Snapshot } from '../shared.ts'
import { presetText } from './locale.ts'
import { createPresetMenu, noSystemMenu } from './menu.ts'
import type { MenuBadge } from './menu.ts'
import { createModal } from './modal.ts'
import { errorLabel } from './models.ts'
import type { Directory, Translate } from './models.ts'
import { createCanvas, profileMark } from './canvas.ts'
import { createBoardSettings } from './board-settings.ts'
import type { Change, SessionSettings } from './store.ts'

type Localize = (key: string) => string
type Portal = ComponentType<{ children?: ReactNode }>
type Props = { t: Translate; store: SessionSettings; children?: ReactNode }
type PanelProps = Props & { data: Snapshot; busy: boolean }
type EditorAction = 'create' | 'rename' | 'delete'
const pages = ['configDispatch', 'configBoard', 'configCards'] as const

export function profileName(row: Profile | undefined, t: Translate) {
  return row ? row.name || t('base') : t('custom')
}

export function profileOptions(data: Snapshot, t: Translate, localize: Localize) {
  const active = data.library && profileById(data.library, data.profileId)
  const current = active && matchesConfig(active, data) ? active.id : undefined
  const items = data.library?.profiles.map(row => {
    const mode = data.presets.find(p => p.id === row.preset)
    const locked = data.locked && row.preset !== data.preset
    const description = mode ? presetText(mode, localize).name : t('missing')
    const badges: MenuBadge[] = []
    if (row.id === data.library?.defaultId) badges.push({ label: t('defaultProfile'), tone: 'default' })
    if (locked) badges.push({ label: t('lockedTag'), tone: 'locked' })
    return { id: row.id, name: profileName(row, t), description, badges, disabled: locked }
  }) ?? []
  return { items, current, name: profileName(current ? active : undefined, t) }
}

export function createSettings(React: typeof import('react'), directory: Directory, localize: Localize,
  resolve: (text: string | Record<string, string>) => string, modelText: Localize) {
  const h = React.createElement
  const Menu = createPresetMenu(React)
  const Modal = createModal(React)
  function icon(id: string, size: number, className = '') {
    return h('svg', { width: size, height: size, className, 'data-icon': id, 'aria-hidden': true }, h('use', { href: '#' + id }))
  }
  const Canvas = createCanvas(React, resolve, modelText, icon)
  const BoardSettings = createBoardSettings(React)
  const label = (text: string) => h('span', { className: 'nexus-truncate' }, text)
  function useSettings(store: SessionSettings, started = false) {
    const state = React.useSyncExternalStore(store.subscribe, store.snapshot)
    React.useLayoutEffect(() => store.mount(started), [store, started])
    return state
  }

  function Picker({ store, t, data, busy, Portal }: Props & { data: Snapshot; busy: boolean; Portal?: Portal }) {
    const { items, current, name } = profileOptions(data, t, localize)
    return h(Menu, { items, current, label: `${t('profile')} ${name}`, busy, Portal, choose: id => {
      if (!store.id) store.browse(id)
      else void store.load({ profile: { kind: 'use', id } })
    } }, label(name))
  }

  function Bar({ t, store, started, open, Portal, children }: Props & { started: boolean; open?(): void; Portal: Portal }) {
    const { data, error, busy } = useSettings(store, started)
    const [showError, setShowError] = React.useState(false)
    React.useEffect(() => {
      setShowError(!!error)
      if (!error) return
      const timer = window.setTimeout(() => setShowError(false), 4000)
      return () => window.clearTimeout(timer)
    }, [error])
    return h('div', { className: 'nexus-header-group', onContextMenu: noSystemMenu },
      data?.library ? h(Picker, { t, store, data, busy, Portal }) : error
        ? h('button', { type: 'button', className: 'nexus-action', onClick: () => void store.refresh() }, t('retry'))
        : h('span', { className: 'nexus-model-loader', role: 'status', 'aria-label': t('loading') }),
      children,
      open && h('button', { type: 'button', className: 'nexus-action nexus-icon nexus-gear', 'aria-label': t('settings'),
        onClick: open }, icon('dsw-icon-settings-outline-medium', 16),
      h('span', { role: 'tooltip', className: 'nexus-tip' }, t('settings'))),
      error && showError && h(Portal, null, h('div', { className: 'nexus-model-toast', role: 'alert' }, t(errorLabel[error]))))
  }

  function ProfileDialog({ store, t, data, busy, active, action, close, fallbackFocus }: Props & {
    data: Snapshot; busy: boolean; active?: Profile; action: EditorAction; close(): void; fallbackFocus: RefObject<HTMLButtonElement | null>
  }) {
    const form = React.useId()
    const deleting = action === 'delete'
    const [value, setValue] = React.useState(() => action === 'rename' ? profileName(active, t) : '')
    const [failure, setFailure] = React.useState<string>()
    const duplicate = !deleting && data.library!.profiles.some(p => !(action === 'rename' && p.id === active?.id)
      && profileName(p, t).toLowerCase() === value.trim().toLowerCase())
    const invalid = action !== 'create' && !active
    const issue = invalid ? t('stale') : duplicate ? t('duplicate') : failure
    const disabled = busy || invalid || (deleting ? data.library!.profiles.length < 2 : !value.trim() || duplicate)
    async function save(event: FormEvent<HTMLFormElement>) {
      event.preventDefault()
      if (disabled || store.snapshot().busy) return
      const profile: ProfileAction = deleting ? { kind: 'delete' } : { kind: action, name: value.trim() }
      setFailure(undefined)
      await store.load({ profile })
      const { error } = store.snapshot()
      if (error) setFailure(t(errorLabel[error]))
      else close()
    }
    return h(Modal, {
      title: t(deleting ? 'presetDeleteTitle' : action === 'rename' ? 'presetRenameTitle' : 'create'),
      closeLabel: t('close'), onClose: close, busy, fallbackFocus,
      footer: h(React.Fragment, null,
        h('button', { type: 'button', className: 'nexus-action', disabled: busy, onClick: close,
          'data-modal-autofocus': deleting || undefined }, t('cancel')),
        h('button', { type: 'submit', form, disabled, className: 'nexus-action ' + (deleting ? 'nexus-danger' : 'nexus-save') },
          t(deleting ? 'remove' : 'save'))),
    }, h('form', { id: form, className: 'nexus-config-form', onSubmit: save },
      deleting ? h('span', { className: 'nexus-confirm' }, t('deleteProfile').replace('{name}', () => profileName(active, t)))
        : h('label', null, t('name'), h('input', { value, autoComplete: 'off', maxLength: maxProfileName,
          'data-modal-autofocus': 'select', readOnly: busy, 'aria-invalid': duplicate, 'aria-describedby': issue ? form + '-error' : undefined,
          onChange: (event: ChangeEvent<HTMLInputElement>) => { setValue(event.target.value); setFailure(undefined) } })),
      issue && h('span', { id: form + '-error', className: 'nexus-field-error', role: 'alert' }, issue)))
  }

  function Dispatch({ store, t, data, busy, pending, issue, reportFailure }: PanelProps & {
    pending?: Change; issue?: string; reportFailure(text: string): void
  }) {
    const state = React.useSyncExternalStore(directory.store.subscribe, directory.store.getSnapshot)
    const modes = data.presets.map(p => presetText(p, localize))
    const current = modes.find(p => p.id === data.preset)?.name ?? t('missing')
    const mode = h('div', { className: 'nexus-mode' }, h('span', { className: 'nexus-caption' }, t('preset')),
      data.locked ? h('span', { className: 'nexus-locked' }, label(current),
        h('span', { className: 'nexus-tag', 'data-tone': 'locked' }, t('lockedTag'))) : h(Menu, { label: `${t('preset')} ${current}`,
        busy, items: modes, current: data.preset, choose: preset => void store.load({ preset }) }, label(current)))
    return h(Canvas, { store, directory, data, state, t, busy, pending, issue, reportFailure, mode })
  }

  function Controls({ store, t, data, busy, back, dispatch, children }: PanelProps & { back?(): void; dispatch: ReactNode }) {
    const book = data.library!
    const linked = profileById(book, data.profileId)
    const active = linked && matchesConfig(linked, data) ? linked : undefined
    const group = React.useId()
    const [page, select] = React.useState<typeof pages[number]>(pages[0])
    function navigate(event: KeyboardEvent<HTMLButtonElement>) {
      const index = pages.indexOf(page)
      const next = event.key === 'ArrowLeft' ? (index + pages.length - 1) % pages.length
        : event.key === 'ArrowRight' ? (index + 1) % pages.length
          : event.key === 'Home' ? 0 : event.key === 'End' ? pages.length - 1 : undefined
      if (next === undefined || event.altKey || event.ctrlKey || event.metaKey) return
      event.stopPropagation(); event.preventDefault()
      select(pages[next])
      event.currentTarget.ownerDocument.getElementById(group + pages[next])?.focus()
    }
    const [editing, setEditing] = React.useState<EditorAction>()
    const create = React.useRef<HTMLButtonElement>(null)
    React.useLayoutEffect(() => { setEditing(undefined) }, [data.profileId])
    const actions = [
      { id: 'rename', name: t('rename'), dialog: true },
      ...(active?.id === book.defaultId ? [] : [{ id: 'default', name: t('makeDefault') }]),
      { id: 'delete', name: t('remove'), dialog: true, disabled: book.profiles.length < 2 },
    ]
    return h(React.Fragment, null,
      h('div', { className: 'nexus-config-heading nexus-profile' },
        back && h('button', { type: 'button', className: 'nexus-action nexus-icon', onClick: back, 'aria-label': t('previous') },
          icon('dsw-icon-chevron-left-outline-regular', 16)),
        profileMark(React, data.models),
        h('div', { className: 'nexus-profile-title' }, h('div', { className: 'nexus-status' },
          h('span', { className: 'nexus-caption' }, t(store.id ? 'sessionProfile' : 'library')),
          active?.id === book.defaultId && h('span', { className: 'nexus-tag', 'data-tone': 'default' }, t('defaultProfileTag'))),
          h(Picker, { store, t, data, busy })),
        h('button', { ref: create, type: 'button', className: 'nexus-action nexus-new', disabled: busy, 'aria-haspopup': 'dialog',
          onClick: () => setEditing('create') }, icon('dsw-icon-plus-outline-regular', 14), t('create')),
        active && h(Menu, { label: t('manage'), busy, actions: true, items: actions, choose: action => {
          if (action === 'default') void store.load({ profile: { kind: 'default' } })
          else if (action === 'rename' || action === 'delete') setEditing(action)
        } }, icon('dsw-icon-ellipsis-outline-regular', 16))),
      editing && h(ProfileDialog, { t, store, data, busy, active, action: editing, fallbackFocus: create, close: () => setEditing(undefined) }),
      h('div', { role: 'tablist', className: 'nexus-settings-tabs', 'aria-label': t('settings') },
        pages.map(key => h('button', { key, id: group + key, type: 'button', role: 'tab', className: 'nexus-action',
          'aria-selected': page === key, 'aria-controls': group + key + '-panel', tabIndex: page === key ? 0 : -1,
          onClick: () => select(key), onKeyDown: navigate }, t(key)))),
      pages.map(key => h('div', { key: key === 'configCards' ? key : key + data.profileId, className: 'nexus-catalog', role: 'tabpanel',
        id: group + key + '-panel', 'aria-labelledby': group + key, hidden: page !== key },
      page !== key ? null : key === 'configDispatch' ? dispatch
        : key === 'configBoard' ? h(BoardSettings, { store, t, data, busy }) : children)))
  }

  function Settings({ store, t, back, children }: Props & { back?: () => void }) {
    const { data, busy, pending, error } = useSettings(store)
    // A toolbar may keep the same store mounted across several dispatches.
    React.useEffect(() => {
      if (!store.id) return
      const refresh = () => { if (!store.snapshot().busy) void store.refresh() }
      if (store.subscribers > 1) refresh()
      window.addEventListener('focus', refresh)
      return () => window.removeEventListener('focus', refresh)
    }, [store])
    const root = React.useRef<HTMLDivElement>(null)
    const [message, setMessage] = React.useState<string>()
    React.useEffect(() => { if (busy) setMessage(undefined) }, [busy])
    React.useLayoutEffect(() => {
      const section = root.current
      if (!back || !section) return
      // The host loads its detail document above this section asynchronously. Anchor the
      // settings just while entering from a conversation, never when browsing Plugins.
      section.focus({ preventScroll: true })
      const reveal = () => section.scrollIntoView({ block: 'start' })
      const frame = requestAnimationFrame(reveal)
      const observer = new IntersectionObserver(([entry]) => { if (!entry.isIntersecting) reveal() })
      observer.observe(section)
      const stop = () => { cancelAnimationFrame(frame); observer.disconnect() }
      const timer = window.setTimeout(stop, 1800)
      const events = ['pointerdown', 'wheel', 'keydown', 'touchstart']
      events.forEach(type => window.addEventListener(type, stop, true))
      return () => { stop(); window.clearTimeout(timer); events.forEach(type => window.removeEventListener(type, stop, true)) }
    }, [back])
    const issue = error ? t(errorLabel[error]) : message
    const ready = data?.library && data.profileId
    return h('div', { ref: root, className: 'nexus-config', tabIndex: -1, role: 'region', 'aria-label': t('settings'),
      'aria-busy': busy, onContextMenu: noSystemMenu },
      !ready && back && h('button', { type: 'button', className: 'nexus-action nexus-icon', 'aria-label': t('previous'),
        onClick: back }, icon('dsw-icon-chevron-left-outline-regular', 16)),
      issue && h('div', { className: 'nexus-model-error', role: 'alert' }, issue,
        h('button', { type: 'button', onClick: () => void store.refresh() }, t('retry'))),
      ready ? h(Controls, { t, store, data, busy, back,
        dispatch: h(Dispatch, { t, store, data, busy, pending, issue, reportFailure: setMessage }) }, children)
        : !issue && h('span', { role: 'status' }, t(busy ? 'loading' : 'unavailable')))
  }
  return { Bar, Settings }
}
