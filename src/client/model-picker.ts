import type { ChangeEvent, ComponentType, KeyboardEvent, ReactNode } from 'react'
import { contains, maxScenarioLength, sameRoute, settingFor } from '../shared.ts'
import type { Route, Snapshot } from '../shared.ts'
import type { Change, SessionSettings } from './store.ts'
import { effortOptions, modelGroups, modelOf } from './models.ts'
import type { CatalogModel, Directory, DirectoryState, Edit, PreferenceTarget, Translate } from './models.ts'
import { nextRow, noSystemMenu, useFloatingMenu } from './menu.ts'

type Icon = (id: string, size: number, className: string) => ReactNode
type Resolve = (text: NonNullable<CatalogModel['badge']>['text']) => string
interface PanelProps {
  store: SessionSettings; directory: Directory; state: DirectoryState; data?: Snapshot
  target: PreferenceTarget; t: Translate; mobile: boolean; busy: boolean; pending?: Change; loadError?: string
  close(): void; embedded?: boolean; reportFailure?(text: string): void
}
interface TriggerProps extends Omit<PanelProps, 'close'> {
  caption: string; effort?: string; saving: boolean; useDocumentPortal(): ComponentType<{ children?: ReactNode }>
}

export function createModelPicker(React: typeof import('react'), resolve: Resolve, modelText: (key: string) => string, icon: Icon) {
  const h = React.createElement
  const check = () => icon('dsw-icon-check-outline-regular', 14, 'nexus-model-check')
  const chevron = () => icon('dsw-icon-chevron-right-outline-regular', 12, 'nexus-model-chevron')
  const spinner = () => h('span', { className: 'nexus-model-loader', 'aria-hidden': true })
  const tick = (checked: boolean, saving = false) => h('span', { className: 'nexus-model-tick' }, saving ? spinner() : checked && check())
  type DetailsProps = Pick<PanelProps, 'store' | 'target' | 'state' | 't' | 'busy' | 'pending' | 'reportFailure'> & {
    data: Snapshot; route: Route; back(): void
  }

  function ModelDetails({ store, data, route, target, state, t, busy, pending, reportFailure, back }: DetailsProps) {
    const root = React.useRef<HTMLDivElement>(null)
    const editor = React.useRef<HTMLTextAreaElement>(null)
    const [effortPane, setEffortPane] = React.useState(false)
    const [draft, setDraft] = React.useState(() => store.scenarioDraft(route))
    const model = modelOf(state, route)
    const name = model?.name ?? t('removed')
    const enabled = contains(target.models, route)
    const options = effortOptions(data, state, t, route)
    const inEffort = effortPane && !!options.length
    const scenario = settingFor(data, route)?.scenario ?? ''
    const value = draft ?? scenario
    const dirty = value.trim() !== scenario
    const saving = pending?.setting && sameRoute(pending.setting, route) ? pending.setting : undefined
    const returnToEffort = React.useRef(false)
    React.useLayoutEffect(() => {
      if (effortPane && !inEffort) setEffortPane(false)
      const selector = inEffort ? '[role=menuitemradio][aria-checked=true]' : returnToEffort.current ? '[data-effort]' : '[role=switch]'
      const item = root.current?.querySelector<HTMLElement>(selector) ?? root.current?.querySelector('button')
      item?.focus({ preventScroll: true })
      item?.scrollIntoView({ block: 'nearest' })
      returnToEffort.current = inEffort
    }, [inEffort, effortPane])

    async function commit(edit: Edit) {
      if (target.locked) return false
      const error = await target.change(edit)
      if (error) reportFailure?.(error)
      return !error
    }
    async function saveScenario() {
      if (!dirty) return true
      if (!await commit({ kind: 'scenario', route, scenario: value })) return false
      if (store.scenarioDraft(route) === value) store.setScenarioDraft(route, undefined)
      setDraft(undefined)
      return true
    }
    async function leave() {
      if (inEffort) setEffortPane(false)
      else if (!model || !dirty || await saveScenario()) back()
    }
    function keyDown(event: KeyboardEvent<HTMLDivElement>) {
      // The composer also handles Tab, Escape and arrows. Never let it take over text editing.
      event.stopPropagation()
      if (event.nativeEvent.isComposing) return
      const editing = event.target instanceof HTMLTextAreaElement
      if (event.key === 'Escape' || (!editing && event.key === 'ArrowLeft')) {
        event.preventDefault(); void leave(); return
      }
      if (editing && event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
        event.preventDefault(); void saveScenario(); return
      }
      if (event.metaKey || event.ctrlKey || event.altKey || (editing && event.key !== 'Tab')) return
      const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), textarea'))
      const index = items.findIndex(item => item === document.activeElement)
      const key = event.key === 'Tab' ? event.shiftKey ? 'ArrowUp' : 'ArrowDown' : event.key
      const next = nextRow(key, index, items.length)
      if (next !== undefined) { event.preventDefault(); items[next].focus() }
    }
    const header = h('button', { type: 'button', className: 'nexus-model-cell nexus-details-back',
      'aria-label': inEffort ? t('backSettings') : t('back'), onClick: () => void leave(), title: name },
    icon('dsw-icon-chevron-left-outline-regular', 12, 'nexus-model-chevron'),
    h('span', { className: 'nexus-truncate' }, inEffort ? t('effort') : name))
    const effortList = () => h('div', { className: 'nexus-model-list scrollable', role: 'menu', 'aria-label': t('effort') },
      options.map(row => h('button', { type: 'button', key: row.id ?? '', className: 'nexus-model-row',
        role: 'menuitemradio', 'aria-checked': row.selected, 'aria-disabled': target.locked,
        onClick: async () => {
          if (row.selected || await commit({ kind: 'effort', route, effort: row.id })) setEffortPane(false)
        } }, h('span', { className: 'nexus-truncate nexus-model-copy' }, row.name),
      tick(row.selected, saving?.reasoningEffort === (row.id ?? '')))))
    return h('div', { ref: root, className: 'nexus-model-panel nexus-model-details', role: 'group',
      'aria-label': name, 'aria-busy': busy, onKeyDown: keyDown, onContextMenu: noSystemMenu },
    header, inEffort ? effortList() : h('div', { className: 'nexus-model-list scrollable' },
      h('button', { type: 'button', className: 'nexus-model-cell', role: 'switch', 'aria-checked': enabled,
        'aria-disabled': target.locked, onClick: async () => {
          if (await commit({ kind: 'toggle', route }) && !model) back()
        } }, h('span', { className: 'nexus-model-copy' }, t('enable')),
      pending?.models && spinner(), h('span', { className: 'nexus-model-switch', 'aria-hidden': true })),
      !!options.length && h('button', { type: 'button', className: 'nexus-model-cell', 'data-effort': '',
        onClick: () => setEffortPane(true) }, h('span', { className: 'nexus-model-label' }, t('effort')),
      h('span', { className: 'nexus-model-value' }, options.find(row => row.selected)?.name), chevron()),
      model && h('div', { className: 'nexus-scenario' },
        h('div', { className: 'nexus-scenario-heading' }, t('scenario'),
          dirty && h('button', { type: 'button', disabled: target.locked, onClick: () => {
            editor.current?.focus({ preventScroll: true })
            void saveScenario()
          } },
            saving?.scenario !== undefined ? t('saving') : t('save'))),
        h('textarea', { ref: editor, rows: 3, 'aria-label': t('scenario'), value, maxLength: maxScenarioLength,
          readOnly: target.locked, onChange: (e: ChangeEvent<HTMLTextAreaElement>) => {
            const text = e.target.value
            setDraft(text)
            store.setScenarioDraft(route, text.trim() === scenario ? undefined : text)
          } }))))
  }

  function Panel({ store, directory, state, data, target, t, mobile, busy, pending, loadError, close, embedded, reportFailure }: PanelProps) {
    const id = React.useId()
    const root = React.useRef<HTMLDivElement>(null)
    const list = React.useRef<HTMLDivElement>(null)
    const input = React.useRef<HTMLInputElement>(null)
    const [query, setQuery] = React.useState('')
    const [cursor, setCursor] = React.useState<number>()
    const [detail, setDetail] = React.useState<Route>()
    const scrollTop = React.useRef(0)
    React.useEffect(() => {
      if (!store.snapshot().busy) void store.load()
      void directory.load().catch(() => { /* The directory publishes its load state. */ })
    }, [store, directory])
    const [images, setImages] = React.useState<{ groups: DirectoryState['groups']; routes: Route[] }>()
    React.useEffect(() => {
      const groups = state.groups
      if (!groups.length || groups.every(group => group.models.every(m => m.inputModalities))) return
      let live = true
      void store.imageRoutes(groups).then(routes => { if (live) setImages({ groups, routes }) })
      return () => { live = false }
    }, [state.groups, store])
    const search = state.groups.reduce((n, group) => n + group.models.length, 0) > 4
    const account = modelText('provider.account')
    const groups = React.useMemo(() => modelGroups(state, search ? query : '', resolve, account), [state, search, query, account])
    const models = groups.flatMap(group => group.models)
    const unavailable = state.status === 'ready' && !query ? target.models.filter(route => !modelOf(state, route)) : []
    const selected = models.findIndex(row => contains(target.models, row.route))
    const length = models.length + unavailable.length + target.resets.length
    const active = Math.min(cursor ?? Math.max(selected, 0), length - 1)
    const disabled = target.locked
    const rowAt = (n: number) => root.current?.querySelector<HTMLButtonElement>(`button[data-row="${n}"]`)
    const focus = (n: number) => {
      const item = rowAt(n)
      if (!item) return
      if (search && !mobile && n < models.length) input.current?.focus({ preventScroll: true })
      else item.focus({ preventScroll: true })
      item.scrollIntoView({ block: 'nearest' })
    }
    React.useEffect(() => {
      if (!search) setQuery('')
    }, [search])
    React.useLayoutEffect(() => {
      if (detail) return
      if (list.current) list.current.scrollTop = scrollTop.current
      if (search && !mobile) input.current?.focus({ preventScroll: true })
      else if (length > 0) rowAt(active)?.focus({ preventScroll: true })
      else root.current?.focus({ preventScroll: true })
      rowAt(active)?.scrollIntoView({ block: 'nearest' })
    }, [detail, search, mobile, length > 0, !!data])
    React.useLayoutEffect(() => {
      if (active >= 0) rowAt(active)?.scrollIntoView({ block: 'nearest' })
    }, [active, query])
    React.useEffect(() => {
      const host = list.current
      if (!host || !window.IntersectionObserver) return
      const observer = new IntersectionObserver(entries => {
        for (const entry of entries) {
          const stuck = !!entry.rootBounds && entry.boundingClientRect.top < entry.rootBounds.top
          entry.target.parentElement?.toggleAttribute('data-stuck', stuck)
        }
      }, { root: host })
      host.querySelectorAll('.nexus-group-start').forEach(el => observer.observe(el))
      return () => observer.disconnect()
    }, [groups, detail, !!data])

    if (detail && data) return h(ModelDetails, { store, data, route: detail, target, state, t, busy, pending, reportFailure,
      back: () => setDetail(undefined) })
    function openModel(route: Route, index: number) {
      if (disabled) return
      scrollTop.current = list.current?.scrollTop ?? 0
      setCursor(index)
      setDetail(route)
    }
    async function choose(edit: Edit) {
      if (disabled) return
      const problem = await target.change(edit)
      if (problem) { reportFailure?.(problem); return }
      close()
    }
    function keyDown(event: KeyboardEvent<HTMLElement>) {
      if (event.nativeEvent.isComposing || event.metaKey || event.ctrlKey || event.altKey) return
      if (event.key === 'Escape' || (event.key === 'Tab' && event.shiftKey)) {
        if (embedded && event.key === 'Escape') return
        event.preventDefault(); event.stopPropagation()
        close()
        return
      }
      const editing = event.target === input.current
      if ((editing && event.key === 'Enter') || event.key === 'Tab') {
        event.preventDefault(); event.stopPropagation()
        if (editing && active >= 0 && active < models.length) rowAt(active)?.click()
        else if (editing && event.key === 'Tab' && length) focus(active)
        else if (event.target instanceof HTMLButtonElement) event.target.click()
        else if (!length) close()
        return
      }
      if (editing && (event.key === 'Home' || event.key === 'End')) return
      const next = nextRow(event.key, active, length)
      if (next !== undefined) {
        event.preventDefault(); event.stopPropagation(); setCursor(next); focus(next)
      }
    }
    const rowProps = (index: number) => ({
      type: 'button' as const, id: `${id}-r${index}`, 'data-row': index, 'aria-disabled': disabled,
      className: 'nexus-model-row', 'data-highlighted': active === index ? '' : undefined,
      tabIndex: search && !mobile ? -1 : 0, onFocus: () => setCursor(index),
      onMouseMove: () => { if (!disabled && active !== index) { if (search) setCursor(index); else rowAt(index)?.focus() } },
    })
    const title = (name: string, badge?: string, tone?: string) => h('span', { className: 'nexus-model-copy' },
      h('span', { className: 'nexus-model-name' }, !badge ? name : h('span', { className: 'nexus-model-badged' },
        h('span', { className: 'nexus-truncate' }, name), h('span', { className: 'nexus-model-tag', 'data-tone': tone }, badge))))
    let index = 0
    function modelRow(route: Route, model?: CatalogModel, badge?: string) {
      const position = index++
      const name = model?.name ?? t('removed')
      const checked = contains(target.models, route)
      const saving = !!pending?.models && checked !== contains(pending.models, route)
      const image = model?.inputModalities?.includes('image') ?? (images?.groups === state.groups && contains(images.routes, route))
      const description = [t(checked ? 'enabled' : 'disabled'), image && t('vision'), !!model?.reasoning?.efforts.length && t('reasoning')]
      return h('button', {
        ...rowProps(position), key: JSON.stringify(route), role: 'menuitem', title: name,
        'aria-description': description.filter(Boolean).join(' · '), 'data-provider-id': route.provider, 'data-model-id': route.model,
        onClick: () => openModel(route, position),
      }, title(name, badge, model?.badge?.tone), saving ? spinner() : h('span', {
        className: 'nexus-model-state', 'aria-hidden': true, 'data-enabled': checked,
      }, checked && check()), chevron())
    }
    const rows = groups.map(group => h('div', { key: group.id, className: 'nexus-model-group', role: 'group', 'aria-label': group.name },
      h('span', { className: 'nexus-group-start', 'aria-hidden': true }),
      h('div', { className: 'nexus-group-heading', 'aria-hidden': true }, group.name),
      group.models.map(({ model, route, badge }) => modelRow(route, model, badge))))
    const unavailableRows = unavailable.map(route => modelRow(route))
    const reset = target.resets.map(row => h('button', {
      ...rowProps(index++), key: row.id, role: 'menuitemradio', 'aria-checked': row.selected,
      onClick: () => void choose({ kind: row.id }),
    }, title(row.label), tick(row.selected, pending?.followParent === (row.id === 'parent'))))
    const failed = state.status === 'error' && !models.length
    const problem = loadError ?? (failed ? t('unavailable') : undefined)
    const refresh = () => {
      if (loadError) void store.refresh()
      if (failed) void directory.load().catch(() => {})
    }
    return h('div', { ref: root, className: 'nexus-model-panel', tabIndex: -1, role: 'group',
      'aria-label': t('models'), 'aria-busy': busy, onKeyDown: keyDown, onContextMenu: noSystemMenu },
      !data && !loadError && h('div', { className: 'nexus-model-empty', role: 'status' }, t('loading')),
      search && data && h('div', { className: 'nexus-model-search' },
        h('input', { ref: input, type: 'text', role: 'searchbox', autoComplete: 'off', spellCheck: false, value: query,
          placeholder: modelText('search.placeholder'), 'aria-label': modelText('search.placeholder'),
          'aria-controls': id, 'aria-activedescendant': active >= 0 && active < models.length ? `${id}-r${active}` : undefined,
          onChange: (e: ChangeEvent<HTMLInputElement>) => { setQuery(e.target.value); setCursor(0) } }),
        query && h('button', { type: 'button', 'aria-label': modelText('search.clear'), className: 'nexus-model-clear',
          onClick: () => { setQuery(''); setCursor(0); input.current?.focus() } }, icon('dsw-icon-close-fill-regular', 14, ''))),
      problem && h('div', { className: 'nexus-model-error', role: 'alert' },
        h('span', null, problem), h('button', { type: 'button', onClick: refresh }, modelText('action.reload'))),
      data && h('div', { ref: list, className: 'nexus-model-list scrollable', id, role: 'menu', 'aria-label': t('models') },
        rows, unavailableRows,
        !models.length && !unavailable.length && !failed && h('div', { className: 'nexus-model-empty', role: 'status' },
          modelText(state.status === 'loading' || state.status === 'idle' ? 'status.loading' : query ? 'search.empty' : 'empty.models'))),
      data && h('div', { className: 'nexus-model-controls', role: 'menu' }, reset))
  }

  function Header({ caption, effort, saving, useDocumentPortal, ...props }: TriggerProps) {
    const Portal = useDocumentPortal()
    const trigger = React.useRef<HTMLButtonElement>(null)
    const panel = React.useRef<HTMLDivElement>(null)
    const [open, setOpen] = React.useState(false)
    const [toast, setToast] = React.useState<{ text: string }>()
    const id = React.useId()
    React.useEffect(() => { if (saving) setToast(undefined) }, [saving])
    React.useEffect(() => {
      if (!toast) return
      const timer = window.setTimeout(() => setToast(undefined), 4000)
      return () => window.clearTimeout(timer)
    }, [toast])
    const close = () => { setOpen(false); trigger.current?.focus({ preventScroll: true }) }
    useFloatingMenu(React, open, false, setOpen, trigger, panel, true)
    return h(React.Fragment, null,
      h('button', { ref: trigger, type: 'button', className: 'nexus-preset nexus-model-trigger',
        'aria-label': `${props.t('models')}: ${caption}${effort ? ` · ${effort}` : ''}`, 'aria-haspopup': 'menu', 'aria-expanded': open,
        'aria-controls': open ? id : undefined, 'aria-busy': saving, onContextMenu: noSystemMenu,
        onClick: () => open ? close() : setOpen(true), onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => {
          if (event.key === 'Escape') close()
          else if (!open && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) { event.preventDefault(); setOpen(true) }
        } }, h('span', { className: 'nexus-truncate' }, caption),
      effort && h('span', { className: 'nexus-truncate nexus-model-effort' }, effort),
      saving ? spinner() : icon('dsw-icon-chevron-down-outline-regular', 12, 'nexus-preset-chevron')),
      open && h(Portal, null, h('div', { ref: panel, id, className: 'nexus-menu nexus-model-surface',
        'data-menu-material': 'translucent' }, h(Panel, { ...props, close, reportFailure: text => setToast({ text }) }))),
      toast && h(Portal, null, h('div', { role: 'alert', className: 'nexus-model-toast' },
        icon('dsw-icon-warning-outline-regular', 16, 'nexus-model-warning'), toast.text)))
  }
  return { Header, Panel }
}
