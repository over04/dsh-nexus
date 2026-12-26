import type { ChangeEvent, ComponentType, KeyboardEvent, ReactNode } from 'react'
import { matchesConfig, maxProfileName, profileById } from '../shared.ts'
import type { Profile, ProfileAction, Snapshot } from '../shared.ts'
import { presetText } from './locale.ts'
import { createPresetMenu, noSystemMenu } from './menu.ts'
import { errorLabel } from './models.ts'
import type { Directory, Translate } from './models.ts'
import { createCanvas, profileMark } from './canvas.ts'
import type { SessionSettings } from './store.ts'

type Localize = (key: string) => string
type Portal = ComponentType<{ children?: ReactNode }>
type Props = { t: Translate; store: SessionSettings }
type EditorAction = 'create' | 'rename' | 'delete'

export function profileName(row: Profile | undefined, t: Translate) {
  return row ? row.name || t('base') : t('custom')
}

export function profileOptions(data: Snapshot, t: Translate, localize: Localize) {
  const active = data.library && profileById(data.library, data.profileId)
  const current = active && matchesConfig(active, data) ? active.id : undefined
  const items = data.library?.profiles.map(row => {
    const mode = data.presets.find(p => p.id === row.preset)
    const locked = data.locked && row.preset !== data.preset
    const description = [mode ? presetText(mode, localize).name : t('missing'),
      row.id === data.library?.defaultId && t('defaultProfile'), locked && t('lockedTag')].filter(Boolean).join(' · ')
    return { id: row.id, name: profileName(row, t), description, disabled: locked }
  }) ?? []
  return { items, current, name: profileName(current ? active : undefined, t) }
}

export function createSettings(React: typeof import('react'), directory: Directory, localize: Localize,
  resolve: (text: string | Record<string, string>) => string, modelText: Localize) {
  const h = React.createElement
  const Menu = createPresetMenu(React)
  function icon(id: string, size: number, className = '') {
    return h('svg', { width: size, height: size, className, 'data-icon': id, 'aria-hidden': true }, h('use', { href: '#' + id }))
  }
  const Canvas = createCanvas(React, resolve, modelText, icon)
  const label = (text: string) => h('span', { className: 'nexus-truncate' }, text)
  function useSettings(store: SessionSettings, started = false) {
    const state = React.useSyncExternalStore(store.subscribe, store.snapshot)
    React.useLayoutEffect(() => store.mount(started), [store, started])
    return state
  }

  function Picker({ store, t, data, busy, Portal }: Props & { data: Snapshot; busy: boolean; Portal?: Portal }) {
    const { items, current, name } = profileOptions(data, t, localize)
    return h(Menu, { items, current, label: `${t('profile')}: ${name}`, busy, Portal, choose: id => {
      if (!store.id) store.browse(id)
      else void store.load({ profile: { kind: 'use', id } })
    } }, label(name))
  }

  function Bar({ t, store, started, open, Portal }: Props & { started: boolean; open(): void; Portal: Portal }) {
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
      h('button', { type: 'button', className: 'nexus-action nexus-icon nexus-gear', 'aria-label': t('settings'),
        onClick: open }, icon('dsw-icon-settings-outline-medium', 16),
      h('span', { role: 'tooltip', className: 'nexus-tip' }, t('settings'))),
      error && showError && h(Portal, null, h('div', { className: 'nexus-model-toast', role: 'alert' }, t(errorLabel[error]))))
  }

  function Controls({ store, t, data, busy, back, children }: Props & { data: Snapshot; busy: boolean; back?: () => void; children?: ReactNode }) {
    const book = data.library!
    const linked = profileById(book, data.profileId)
    const active = linked && matchesConfig(linked, data) ? linked : undefined
    const modes = data.presets.map(p => presetText(p, localize))
    const mode = modes.find(p => p.id === data.preset)?.name ?? t('missing')
    const [editing, setEditing] = React.useState<EditorAction>()
    const [value, setValue] = React.useState('')
    const field = React.useRef<HTMLInputElement>(null)
    const create = React.useRef<HTMLButtonElement>(null)
    const duplicate = book.profiles.some(p => !(editing === 'rename' && p.id === active?.id)
      && profileName(p, t).toLowerCase() === value.trim().toLowerCase())
    const deleting = editing === 'delete'
    const disabled = busy || (!deleting && (!value.trim() || duplicate))
    React.useLayoutEffect(() => {
      if (editing && !deleting) {
        field.current?.focus()
        field.current?.setSelectionRange(0, field.current.value.length)
      }
    }, [editing])
    function start(action: EditorAction) {
      setValue(action === 'rename' ? profileName(active, t) : '')
      setEditing(action)
    }
    function cancel() { setEditing(undefined); create.current?.focus({ preventScroll: true }) }
    async function save() {
      if (disabled || !editing) return
      const profile: ProfileAction = deleting ? { kind: 'delete' } : { kind: editing, name: value.trim() }
      await store.load({ profile })
      if (!store.snapshot().error) cancel()
    }
    function editorKey(event: KeyboardEvent<HTMLDivElement>) {
      if (event.nativeEvent.isComposing || busy) return
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); cancel() }
      if (event.key === 'Enter' && event.target === field.current) { event.preventDefault(); void save() }
    }
    const actions = [
      { id: 'rename', name: t('rename') },
      ...(active?.id === book.defaultId ? [] : [{ id: 'default', name: t('makeDefault') }]),
      { id: 'delete', name: t('remove'), disabled: book.profiles.length < 2 },
    ]
    const form = editing && h('div', { className: 'nexus-config-form', onKeyDown: editorKey },
      deleting ? h('span', { className: 'nexus-confirm' }, t('deleteProfile').replace('{name}', () => profileName(active, t)))
        : h('input', { ref: field, value, autoComplete: 'off', maxLength: maxProfileName, 'aria-label': t('name'),
          readOnly: busy, placeholder: t('name'), 'aria-invalid': duplicate,
          onChange: (e: ChangeEvent<HTMLInputElement>) => setValue(e.target.value) }),
      h('button', { type: 'button', className: 'nexus-action', disabled: busy, onClick: cancel }, t('cancel')),
      h('button', { type: 'button', className: 'nexus-action ' + (deleting ? 'nexus-danger' : 'nexus-save'),
        disabled, onClick: () => void save() }, t(deleting ? 'remove' : 'save')),
      !deleting && duplicate && h('span', { className: 'nexus-field-error', role: 'alert' }, t('duplicate')))
    return h(React.Fragment, null,
      h('div', { className: 'nexus-config-heading' },
        back && h('button', { type: 'button', className: 'nexus-action nexus-icon', onClick: back, 'aria-label': t('previous') },
          icon('dsw-icon-chevron-left-outline-regular', 16)),
        h('h3', null, t('settings')),
        h('button', { type: 'button', ref: create, className: 'nexus-action nexus-new', disabled: busy || !!editing,
          onClick: () => start('create') }, icon('dsw-icon-plus-outline-regular', 14), t('create'))),
      h('div', { className: 'nexus-profile' }, profileMark(React, data.models),
        h('div', { className: 'nexus-profile-title' }, h('span', { className: 'nexus-caption' },
          [t(store.id ? 'sessionProfile' : 'library'), active?.id === book.defaultId && t('defaultProfileTag')].filter(Boolean).join(' · ')),
          h(Picker, { store, t, data, busy: busy || !!editing })),
        active && h(Menu, { label: t('manage'), busy: busy || !!editing, actions: true, items: actions, choose: action => {
          if (action === 'default') void store.load({ profile: { kind: 'default' } })
          else if (action === 'rename' || action === 'delete') start(action)
        } }, icon('dsw-icon-ellipsis-outline-regular', 16)),
        h('div', { className: 'nexus-mode' }, h('span', { className: 'nexus-caption' }, t('preset')),
        data.locked ? h('span', { className: 'nexus-locked', 'aria-label': `${mode} · ${t('lockedTag')}` }, label(mode),
          h('span', { className: 'nexus-caption' }, t('lockedTag'))) : h(Menu, { label: `${t('preset')}: ${mode}`,
          busy: busy || !!editing, items: modes, current: data.preset, choose: preset => void store.load({ preset }) }, label(mode)))),
      form,
      h('div', { inert: !!editing, className: 'nexus-catalog' }, children))
  }

  function Settings({ store, t, back }: Props & { back?: () => void }) {
    const { data, busy, pending, error } = useSettings(store)
    const state = React.useSyncExternalStore(directory.store.subscribe, directory.store.getSnapshot)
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
      ready ? h(Controls, { key: data.profileId, t, store, data, busy, back },
        h(Canvas, { store, directory, data, state, t, busy, pending, issue, reportFailure: setMessage }))
        : !issue && h('span', { role: 'status' }, t(busy ? 'loading' : 'unavailable')))
  }
  return { Bar, Settings }
}
