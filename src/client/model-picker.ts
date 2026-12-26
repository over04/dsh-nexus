import type { ChangeEvent, KeyboardEvent, ReactNode, RefObject, SyntheticEvent } from 'react'
import { contains, maxScenarioLength, sameRoute, settingFor } from '../shared.ts'
import type { Route, Snapshot } from '../shared.ts'
import type { Change, SessionSettings } from './store.ts'
import { effortOptions, modelGroups, modelOf } from './models.ts'
import type { CatalogModel, Directory, DirectoryState, Edit, PreferenceTarget, Translate } from './models.ts'
import { nextRow } from './menu.ts'

type Icon = (id: string, size: number, className: string) => ReactNode
type Resolve = (text: NonNullable<CatalogModel['badge']>['text']) => string
interface DialogProps {
  store: SessionSettings; directory: Directory; state: DirectoryState; data: Snapshot
  target: PreferenceTarget; t: Translate; busy: boolean; pending?: Change; issue?: string; reportFailure(text: string): void
  dialog: 'add' | Route; close(): void; fallback: RefObject<HTMLButtonElement | null>
}
type BodyProps = DialogProps & { commit(edit: Edit): Promise<boolean>; dismiss(): void }

export function createModelPicker(React: typeof import('react'), resolve: Resolve, modelText: (key: string) => string, icon: Icon) {
  const h = React.createElement
  const check = () => icon('dsw-icon-check-outline-regular', 15, 'nexus-model-check')
  const spinner = () => h('span', { className: 'nexus-model-loader', 'aria-hidden': true })

  function Catalog({ store, state, directory, t, target, busy, pending, commit, dismiss }: BodyProps) {
    const [query, setQuery] = React.useState('')
    const [provider, setProvider] = React.useState<string>()
    const [images, setImages] = React.useState<{ groups: DirectoryState['groups']; routes: Route[] }>()
    const input = React.useRef<HTMLInputElement>(null)
    const list = React.useRef<HTMLDivElement>(null)
    const searchId = React.useId()
    const [cursor, setCursor] = React.useState(0)
    React.useEffect(() => {
      const groups = state.groups
      if (!store.id || !groups.length || groups.every(g => g.models.every(m => m.inputModalities))) return
      let active = true
      void store.imageRoutes(groups).then(routes => { if (active) setImages({ groups, routes }) })
      return () => { active = false }
    }, [state.groups, store])
    const account = modelText('provider.account')
    const groups = React.useMemo(() => modelGroups(state, query, resolve, account), [state, query, account])
    const activeProvider = !query && groups.find(g => g.id === provider)
    const shown = activeProvider ? [activeProvider] : groups
    const count = shown.reduce((total, group) => total + group.models.length, 0)
    const selected = Math.max(0, Math.min(cursor, count - 1))
    function search(text: string) {
      setQuery(text); setCursor(0)
      if (list.current) list.current.scrollTop = 0
    }
    function keyDown(event: KeyboardEvent<HTMLDivElement>) {
      if (event.nativeEvent.isComposing || event.metaKey || event.ctrlKey || event.altKey) return
      const editing = event.target === input.current
      if (event.key === 'Escape' && query) { event.preventDefault(); search(''); input.current?.focus(); return }
      if (editing && (event.key === 'Home' || event.key === 'End')) return
      const item = (index: number) => list.current?.querySelector<HTMLButtonElement>(`button[data-row="${index}"]`)
      if (editing && event.key === 'Enter') { event.preventDefault(); item(selected)?.click(); return }
      const next = nextRow(event.key, selected, count)
      if (next === undefined) return
      event.preventDefault(); setCursor(next)
      const row = item(next)
      if (!editing) row?.focus({ preventScroll: true })
      row?.scrollIntoView({ block: 'nearest' })
    }
    const failed = state.status === 'error' || !!state.failures?.length
    const loading = state.status === 'loading' || state.status === 'idle'
    let position = 0
    function renderGroup(group: typeof groups[number]) {
      return h('div', { key: group.id, role: 'group', 'aria-label': group.name },
        h('div', { className: 'nexus-group-heading' }, group.name),
        group.models.map(({ model, route, badge }) => {
          const index = position++
          const enabled = contains(target.models, route)
          const saving = pending?.models && enabled !== contains(pending.models, route)
          const image = model.inputModalities?.includes('image') ?? (images?.groups === state.groups && contains(images.routes, route))
          const hints = [image && t('vision'), !!model.reasoning?.efforts.length && t('reasoning')].filter(Boolean).join(' · ')
          const disabled = busy || (state.status !== 'ready' && !enabled)
          return h('button', { key: model.id, type: 'button', id: `${searchId}-${index}`, tabIndex: selected === index ? 0 : -1,
            className: 'nexus-option', role: 'option', 'aria-selected': enabled, 'aria-disabled': disabled, 'aria-description': hints,
            'data-row': index, 'data-highlighted': selected === index, title: [model.name, hints].filter(Boolean).join(' · '),
            onFocus: () => setCursor(index), onClick: () => { if (!disabled) void commit({ kind: 'toggle', route }) } },
            h('span', { className: 'nexus-truncate' }, model.name), badge && h('span', { className: 'nexus-caption' }, badge),
            h('span', { className: 'nexus-pick' }, saving ? spinner() : enabled ? check() : icon('dsw-icon-plus-outline-regular', 14, '')))
        }))
    }
    return h(React.Fragment, null,
      h('div', { className: 'nexus-search', onKeyDown: keyDown },
        h('input', { role: 'searchbox', ref: input, value: query, 'data-initial': true, autoComplete: 'off', spellCheck: false,
          'aria-label': modelText('search.placeholder'), placeholder: modelText('search.placeholder'), 'aria-controls': searchId,
          'aria-activedescendant': count ? `${searchId}-${selected}` : undefined,
          onChange: (event: ChangeEvent<HTMLInputElement>) => search(event.target.value) }),
        query && h('button', { type: 'button', className: 'nexus-action nexus-icon', 'aria-label': modelText('search.clear'),
          onClick: () => { search(''); input.current?.focus() } }, icon('dsw-icon-close-fill-regular', 14, ''))),
      failed && h('div', { className: 'nexus-model-error', role: 'alert' }, t('unavailable'),
        h('button', { type: 'button', onClick: () => void directory.load().catch(() => {}) }, t('retry'))),
      h('div', { className: 'nexus-browser' },
        !query && groups.length > 1 && h('div', { className: 'nexus-providers scrollable' },
          [{ id: undefined, name: t('allProviders') }, ...groups].map(group => h('button', { type: 'button', key: group.id ?? '',
            className: 'nexus-action', 'aria-pressed': group.id === (activeProvider ? activeProvider.id : undefined),
            onClick: () => { setProvider(group.id); search('') } }, h('span', { className: 'nexus-truncate' }, group.name)))),
        h('div', { id: searchId, className: 'nexus-options scrollable', ref: list, role: 'listbox', 'aria-multiselectable': true,
          'aria-label': t('models'), onKeyDown: keyDown }, shown.map(renderGroup),
          !count && !failed && h('span', { className: 'nexus-caption', role: 'status' },
            modelText(loading ? 'status.loading' : query ? 'search.empty' : 'empty.models')))),
      h('div', { className: 'nexus-dialog-actions' },
        h('span', { role: 'status', className: 'nexus-caption' }, t('selectedCount').replace('{count}', String(target.models.length))),
        h('button', { type: 'button', className: 'nexus-action nexus-save', onClick: dismiss, disabled: !!pending }, t('done'))))
  }

  function Editor({ store, data, state, directory, t, target, busy, commit, dismiss, route }: BodyProps & { route: Route }) {
    const model = modelOf(state, route)
    const group = state.groups.find(g => g.id === route.provider)
    const provider = group?.id === 'deepseek-account' ? modelText('provider.account') : group?.name ?? route.provider
    const options = effortOptions(data, state, t, route)
    const failed = state.status === 'error' || state.failures?.some(row => row.id === route.provider)
    const loading = state.status === 'idle' || state.status === 'loading'
    const original = settingFor(data, route)?.scenario ?? ''
    const [draft, setDraft] = React.useState(() => store.scenarioDraft(route))
    const [effort, setEffort] = React.useState<string>()
    const [primary, setPrimary] = React.useState(false)
    const isPrimary = !!target.models[0] && sameRoute(target.models[0], route)
    const enabled = contains(target.models, route)
    const dirty = draft !== undefined && draft.trim() !== original
    const save = async () => {
      if (busy || failed || loading || !model || !enabled) return
      if (await commit({ kind: 'configure', route, primary, effort, scenario: dirty ? draft : undefined })) dismiss()
    }
    return h(React.Fragment, null,
      h('div', { className: 'nexus-editor scrollable' },
        h('div', { className: 'nexus-node-title' }, h('strong', null, model?.name ?? route.model),
          isPrimary && h('span', { className: 'nexus-primary' }, t('primary'))),
        h('span', { className: 'nexus-caption' }, provider),
        failed && h('div', { className: 'nexus-model-error', role: 'alert' }, t('unavailable'),
          h('button', { type: 'button', onClick: () => void directory.load().catch(() => {}) }, t('retry'))),
        !failed && !model && h('div', { className: 'nexus-field-error' }, t(loading ? 'loading' : 'removed')),
        !!options.length && h('fieldset', { className: 'nexus-effort', disabled: busy }, h('legend', null, t('effort')),
          options.map(option => h('button', { key: option.id ?? '', type: 'button', className: 'nexus-action',
            'aria-pressed': effort === undefined ? option.selected : (option.id ?? '') === effort,
            onClick: () => setEffort(option.selected ? undefined : option.id ?? '') }, option.name))),
        model && h('label', { className: 'nexus-scenario' }, t('scenario'),
          h('textarea', { rows: 4, maxLength: maxScenarioLength, value: draft ?? original, readOnly: busy,
            onChange: (event: ChangeEvent<HTMLTextAreaElement>) => {
              const text = event.target.value
              setDraft(text)
              store.setScenarioDraft(route, text.trim() === original ? undefined : text)
            }, onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => {
              if (!event.nativeEvent.isComposing && event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                event.preventDefault(); void save()
              }
            } })),
        model && !isPrimary && enabled && h('button', { type: 'button', className: 'nexus-action nexus-make-primary',
          'aria-pressed': primary, disabled: busy, onClick: () => setPrimary(!primary) }, primary && check(), t('makePrimary'))),
      h('div', { className: 'nexus-dialog-actions' },
        h('button', { type: 'button', className: 'nexus-action nexus-danger', disabled: busy || !enabled,
          onClick: async () => { if (await commit({ kind: 'toggle', route })) dismiss() } }, t('removeModel')),
        h('button', { type: 'button', className: 'nexus-action', disabled: !!store.snapshot().pending, onClick: dismiss }, t('cancel')),
        h('button', { type: 'button', className: 'nexus-action nexus-save', disabled: busy || failed || loading || !model || !enabled,
          onClick: () => void save() }, t('save'))))
  }

  return function ModelDialog(props: DialogProps) {
    const { dialog, t, target, close, busy, store, issue, reportFailure, fallback, pending } = props
    const root = React.useRef<HTMLDialogElement>(null)
    const title = React.useId()
    const outside = React.useRef(false)
    const [failure, setFailure] = React.useState<string>()
    const adding = dialog === 'add'
    React.useLayoutEffect(() => {
      const modal = root.current!
      const trigger = document.activeElement
      const alternate = fallback.current
      modal.showModal()
      modal.querySelector<HTMLElement>('[data-initial]')?.focus({ preventScroll: true })
      return () => {
        modal.close()
        const back = trigger instanceof HTMLButtonElement && trigger.isConnected ? trigger : alternate
        back?.focus({ preventScroll: true })
      }
    }, [fallback])
    const dismiss = () => {
      if (store.snapshot().pending) return
      if (!adding) store.setScenarioDraft(dialog, undefined)
      close()
    }
    const commit = async (edit: Edit) => {
      if (store.snapshot().busy) return false
      setFailure(undefined)
      const error = await target.change(edit)
      if (error) { setFailure(error); reportFailure(error) }
      return !error
    }
    const body = { ...props, commit, dismiss }
    return h('dialog', { className: 'nexus-dialog', ref: root, role: 'dialog', 'aria-modal': true, 'aria-labelledby': title,
      'aria-busy': busy, 'data-add': adding, onCancel: (event: SyntheticEvent<HTMLDialogElement>) => { event.preventDefault(); dismiss() },
      onKeyDown: event => event.stopPropagation(),
      onPointerDown: event => { outside.current = event.target === event.currentTarget },
      onClick: event => { if (outside.current && event.target === event.currentTarget) dismiss(); outside.current = false } },
    h('div', { className: 'nexus-dialog-panel' },
      h('div', { className: 'nexus-dialog-heading' }, h('strong', { id: title }, t(adding ? 'addModel' : 'editModel')),
        pending && h('span', { className: 'nexus-saving', role: 'status' }, spinner(), t('saving')),
        h('button', { type: 'button', className: 'nexus-action nexus-icon', disabled: !!pending, 'aria-label': t('close'),
          onClick: dismiss }, icon('dsw-icon-close-fill-regular', 17, ''))),
      (failure || issue) && h('div', { className: 'nexus-model-error', role: 'alert' }, failure || issue),
      adding ? h(Catalog, body) : h(Editor, { ...body, route: dialog })))
  }
}
