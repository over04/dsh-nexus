import type { ChangeEvent, DragEvent, KeyboardEvent, MouseEvent, ReactNode, RefObject } from 'react'
import type { PhaseDefinition } from '../phases.ts'
import { cardTypes } from '../reply.ts'
import type { CardNode, CardType, Template } from '../reply.ts'
import { builtins, isContainer, isControl, maxNodes } from '../templates.ts'
import { createWorkCard } from './cards.ts'
import { canInsert, components, duplicateNode, newNode, previewData, templateIssue } from './editor-data.ts'
import { createModal } from './modal.ts'
import type { Translate } from './models.ts'
import { createInspector } from './studio-inspector.ts'
import { studioKit } from './studio-kit.ts'
import { dropSlot, insertSlot, outline, parseSource, placeNode, recordEdit, replaceNode, startHistory, stepHistory } from './studio-model.ts'
import type { Entry, Slot } from './studio-model.ts'

interface Props {
  initial: Template; custom: Template[]; phases?: PhaseDefinition[]; t: Translate; busy: boolean
  save(template: Template): Promise<string | undefined>; close(): void; fallbackFocus: RefObject<HTMLElement | null>
}
type Source = { type: CardType } | { id: string }
type Panel = 'tplComponent' | 'tplCanvas' | 'tplProperty'
const groups = ['tplLayout', 'tplDisplay', 'tplWork', 'tplActions'] as const
function group(type: CardType) {
  if (isContainer(type) || type === 'divider') return 'tplLayout'
  if (isControl(type)) return 'tplActions'
  return ['files', 'phases', 'rounds', 'tasks', 'agents', 'checks', 'progress'].includes(type) ? 'tplWork' : 'tplDisplay'
}

// A pointer over a child chooses before/after; gaps in a container choose the nearest child slot.
function targetSlot(event: DragEvent<HTMLElement>, entries: Entry[], over?: Entry) {
  const { clientX, clientY, currentTarget } = event
  if (over) {
    const rect = currentTarget.getBoundingClientRect()
    const row = entries.find(item => item.node.id === over.parent)?.node.type === 'row'
    const slot = dropSlot(over, row ? (clientX - rect.left) / rect.width : (clientY - rect.top) / rect.height)
    if (slot.parent !== over.node.id) return slot
  }
  const parent = over?.node.id ?? ''
  const children = [...currentTarget.querySelectorAll<HTMLElement>('[data-nxs-parent]')].filter(el => el.dataset.nxsParent === parent)
  const index = children.findIndex(child => {
    const rect = child.getBoundingClientRect()
    if (over?.node.type === 'grid') return clientY < rect.top || (clientY < rect.bottom && clientX < rect.left + rect.width / 2)
    return over?.node.type === 'row' ? clientX < rect.left + rect.width / 2 : clientY < rect.top + rect.height / 2
  })
  return { parent, index: index < 0 ? children.length : index }
}

export function createStudio(React: typeof import('react')) {
  const h = React.createElement
  const { icon, tool, tabs } = studioKit(React)
  const Card = createWorkCard(React)
  const Modal = createModal(React)
  const Inspector = createInspector(React)
  return function Studio({ t, initial, custom, phases, busy, save, close, fallbackFocus }: Props) {
    const [history, setHistory] = React.useState(() => {
      const history = startHistory(initial)
      const focus = outline(initial.ui).find(e => e.node.type === (initial.mode === 'interactive' ? 'choices' : 'phases'))
      if (focus) history.current.selected = focus.node.id
      return history
    })
    const { template, selected } = history.current
    const [preview, showPreview] = React.useState(false)
    const [schema, showSchema] = React.useState(false)
    const [source, setSource] = React.useState<string>()
    const [parseError, setParseError] = React.useState<string>()
    const [filter, search] = React.useState('')
    const [palette, choosePalette] = React.useState<'tplComponent' | 'tplOutline'>('tplComponent')
    const [panel, setPanel] = React.useState<Panel>('tplCanvas')
    const [phone, setPhone] = React.useState(false)
    const [zoom, setZoom] = React.useState(100)
    const [discard, confirmDiscard] = React.useState(false)
    const [failure, setFailure] = React.useState<string>()
    const [hover, setHover] = React.useState<Slot>()
    const drag = React.useRef<Source | null>(null)
    const reveal = React.useRef(false)
    const canvas = React.useRef<HTMLDivElement>(null)
    const previewButton = React.useRef<HTMLButtonElement>(null)
    const searchBox = React.useRef<HTMLInputElement>(null)
    const entries = React.useMemo(() => outline(template.ui), [template.ui])
    const byId = (id: string) => entries.find(item => item.node.id === id)
    const active = byId(selected)
    const interactive = template.mode === 'interactive'
    const designing = !preview && !schema
    const data = React.useMemo(() => previewData(t, template, phases), [t, template, phases])
    const stored = custom.find(item => item.id === initial.id)
    const original = React.useRef(stored)
    const stale = original.current !== stored && JSON.stringify(stored) !== JSON.stringify(original.current)
    const prepared = { ...template, name: template.name.trim(), description: template.description.trim() }
    const problem = templateIssue(prepared)
    const duplicate = [...builtins, ...custom].some(row => row.id !== initial.id && row.name.toLowerCase() === prepared.name.toLowerCase())
    const issue = parseError ?? (stale ? t('stale') : duplicate ? t('tplDuplicate') : problem ? t(problem) : undefined)
    const dirty = !!parseError || (template !== initial && JSON.stringify(template) !== JSON.stringify(initial))
    const [checkDescription, setCheckDescription] = React.useState(!!initial.description)
    const missing = problem === 'tplMissingDescription' && !checkDescription && designing
    const warning = failure || (missing && !duplicate && !stale ? undefined : issue)
    React.useLayoutEffect(() => {
      if (panel === 'tplComponent' && !entries.length && designing) searchBox.current?.focus()
      if (!reveal.current || !designing) return
      reveal.current = false
      const item = canvas.current?.querySelector<HTMLElement>('[data-nxs-selected=true]') ?? canvas.current
      item?.focus({ preventScroll: true })
      item?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }, [history, designing, panel, palette, entries.length])

    function select(id: string, focus = false) {
      reveal.current = focus
      setHistory(state => ({ ...state, group: undefined, current: { template: state.current.template, selected: id } }))
      setPanel('tplCanvas')
      setFailure(undefined)
    }
    function resetSource() { setSource(undefined); setParseError(undefined) }
    function edit(next: Template, id = selected, group?: string) {
      if (busy) return
      setFailure(undefined)
      setHistory(state => recordEdit(state, { template: next, selected: id }, group))
      resetSource()
    }
    function changeSource(value: string) {
      const parsed = parseSource(value, initial.id)
      if (typeof parsed === 'string') setParseError(t(parsed))
      else edit(parsed, outline(parsed.ui).some(e => e.node.id === selected) ? selected : '', 'json')
      setSource(value)
    }
    function step(redo: boolean) {
      if (!parseError) setHistory(state => stepHistory(state, redo))
      resetSource()
      setFailure(undefined)
    }
    function leave() {
      if (dirty) confirmDiscard(true)
      else close()
    }
    function dismiss() {
      if (!preview) return leave()
      previewButton.current?.focus({ preventScroll: true })
      showPreview(false)
    }
    async function persist() {
      if (busy || issue) return
      setFailure(undefined)
      const error = await save(prepared)
      if (error) setFailure(error)
    }
    function keyDown(e: KeyboardEvent) {
      if (busy || e.nativeEvent.isComposing || e.defaultPrevented || !(e.metaKey || e.ctrlKey)) return
      const key = e.key.toLowerCase()
      if (key === 's') { e.preventDefault(); void persist(); return }
      if (preview || (e.target instanceof HTMLElement && e.target.closest('input,textarea,select'))) return
      if (key === 'z' || key === 'y') { e.preventDefault(); step(key === 'y' || e.shiftKey) }
    }

    function put(item: string | CardNode, slot: Slot) {
      const ui = placeNode(template.ui, item, slot)
      if (ui === template.ui) {
        const old = typeof item === 'string' && byId(item)
        if (!old || slot.parent !== old.parent || (slot.index !== old.index && slot.index !== old.index + 1)) setFailure(t('tplNoDrop'))
        return
      }
      reveal.current = true
      setPanel('tplCanvas')
      edit({ ...template, ui }, typeof item === 'string' ? item : item.id)
    }
    function add(type: CardType, slot = insertSlot(template.ui, active)) {
      if (canInsert(template, type)) put(newNode(t, template, type), slot)
    }
    function move(parent: string) {
      const siblings = byId(parent)?.node.children ?? template.ui
      put(selected, { parent, index: siblings.length })
    }
    function actions(entry: Entry) {
      const { node, parent, index } = entry
      const siblings = byId(parent)?.node.children ?? template.ui
      const up = () => put(node.id, { parent, index: index - 1 })
      const down = () => put(node.id, { parent, index: index + 2 })
      const remove = () => {
        reveal.current = true
        edit({ ...template, ui: replaceNode(template.ui, node.id) }, siblings[index + 1]?.id ?? siblings[index - 1]?.id ?? parent)
      }
      const clone = () => put(duplicateNode(template, node), { parent, index: index + 1 })
      const canCopy = entries.length < maxNodes && !outline([node]).some(e => e.node.type === 'submit')
      function onKeyDown(e: KeyboardEvent<HTMLElement>) {
        if (e.target !== e.currentTarget || e.nativeEvent.isComposing || busy) return
        const key = e.key
        if (key === 'Enter' || key === ' ') select(node.id, true)
        else if (e.altKey && key === 'ArrowUp' && index > 0) up()
        else if (e.altKey && key === 'ArrowDown' && index < siblings.length - 1) down()
        else if ((e.metaKey || e.ctrlKey) && key.toLowerCase() === 'd' && canCopy) clone()
        else if (key === 'Delete' || key === 'Backspace') remove()
        else return
        e.preventDefault(); e.stopPropagation()
      }
      const tools = node.id === selected && h('div', { className: 'nxs-node-tools', onClick: (e: MouseEvent) => e.stopPropagation() },
        h('span', { title: t('tplDrag') }, icon('grip', 13), t(components[node.type])),
        tool(t('tplUp'), 'up', up, index === 0), tool(t('tplDown'), 'down', down, index === siblings.length - 1),
        tool(t('tplClone'), 'copy', clone, !canCopy), tool(t('tplRemove'), 'remove', remove))
      return { onKeyDown, tools }
    }
    function stopDrag() { drag.current = null; setHover(undefined) }
    function draggable(source: Source) {
      return { draggable: !busy, onDragEnd: stopDrag, onDragStart: (e: DragEvent) => {
        e.stopPropagation()
        drag.current = source
        e.dataTransfer.effectAllowed = 'type' in source ? 'copy' : 'move'
        e.dataTransfer.setData('application/x-nexus-card', 'type' in source ? source.type : source.id)
      } }
    }
    function droppable(entry?: Entry) {
      function accept(e: DragEvent<HTMLElement>, drop: boolean) {
        const source = drag.current
        if (!source || busy) return
        e.preventDefault(); e.stopPropagation()
        const slot = targetSlot(e, entries, entry)
        if (!drop) {
          e.dataTransfer.dropEffect = 'type' in source ? 'copy' : 'move'
          if (!hover || slot.parent !== hover.parent || slot.index !== hover.index) setHover(slot)
          return
        }
        stopDrag()
        if ('type' in source) add(source.type, slot)
        else put(source.id, slot)
      }
      const siblings = entry && (byId(entry.parent)?.node.children ?? template.ui)
      const marker = hover && entry && (hover.parent === entry.node.id && !entry.node.children?.length ? 'inside'
        : hover.parent !== entry.parent ? undefined : hover.index === entry.index ? 'before'
          : siblings?.length === hover.index && hover.index === entry.index + 1 ? 'after' : undefined)
      return { 'data-nxs-drop': marker, onDragOver: (e: DragEvent<HTMLElement>) => accept(e, false),
        onDrop: (e: DragEvent<HTMLElement>) => accept(e, true) }
    }
    function wrapNode(node: CardNode, content: ReactNode) {
      const entry = byId(node.id)
      if (!entry) return content
      const { tools, onKeyDown } = actions(entry)
      const label = t(components[node.type])
      return h('div', { className: 'nxs-node', key: node.id, 'data-nxs-selected': node.id === selected,
        'data-nxs-node': node.id, 'data-nxs-parent': entry.parent, 'data-nxs-container': isContainer(node.type),
        'data-nxs-horizontal': byId(entry.parent)?.node.type === 'row', role: 'group', tabIndex: 0, 'aria-label': label,
        'aria-keyshortcuts': 'Alt+ArrowUp Alt+ArrowDown Delete', onKeyDown, ...draggable({ id: node.id }), ...droppable(entry),
        onClick: (e: MouseEvent<HTMLElement>) => { e.stopPropagation(); e.preventDefault(); select(node.id, true) } },
      tools, content, (!content || node.children?.length === 0) && h('div', { className: 'nxs-empty' }, icon(node.type, 14), label))
    }
    function palettePanel() {
      const query = filter.trim().toLowerCase()
      const visible = cardTypes.filter(type => (!isControl(type) || interactive)
        && (!query || type.includes(query) || t(components[type]).toLowerCase().includes(query)))
      return h('aside', { className: 'nxs-palette', 'aria-label': t('tplComponent') },
        tabs(['tplComponent', 'tplOutline'] as const, palette, id => t(id), choosePalette),
        palette === 'tplOutline' ? h('div', { className: 'nxs-outline scrollable' },
          h('button', { type: 'button', className: 'nexus-action', 'aria-pressed': !active, onClick: () => select('', true) }, t('tplCard')),
          entries.map(entry => {
            const { node, depth } = entry
            return h('button', { type: 'button', key: node.id, 'aria-pressed': selected === node.id, className: 'nexus-action',
              style: { paddingInlineStart: 6 + depth * 12 }, ...draggable({ id: node.id }), ...droppable(entry),
              onKeyDown: actions(entry).onKeyDown, onClick: () => select(node.id, true) }, icon(node.type),
            h('span', { className: 'nexus-truncate' }, node.title || node.text || t(components[node.type])))
          })) : h('div', { className: 'nxs-catalog scrollable' },
          h('label', { className: 'nxs-search' }, icon('search', 14), h('input', { ref: searchBox, type: 'search', value: filter,
            'aria-label': t('tplFind'), placeholder: t('tplFind'), onChange: (e: ChangeEvent<HTMLInputElement>) => search(e.currentTarget.value) })),
          !visible.length && h('span', { className: 'nexus-caption' }, t('tplEmptySearch')),
          groups.map(key => {
            const types = visible.filter(type => group(type) === key)
            if (!types.length) return null
            return h('details', { key: key + !!query, open: true }, h('summary', null, t(key)), h('div', { className: 'nxs-components' },
              types.map(type => {
                const disabled = entries.length >= maxNodes || !canInsert(template, type)
                return h('button', { type: 'button', key: type, className: 'nexus-action', 'data-nxs-type': type,
                  title: t(components[type]), 'aria-pressed': active?.node.type === type, ...(!disabled && draggable({ type })),
                  disabled, onClick: () => add(type) }, icon(type, 15), h('span', null, t(components[type])), icon('grip', 13))
              })))
          })))
    }

    function breadcrumb() {
      const path: Entry[] = []
      for (let entry = active; entry; entry = byId(entry.parent)) path.unshift(entry)
      return h('div', { className: 'nxs-breadcrumb' },
        h('button', { className: 'nexus-action', type: 'button', onClick: () => select('') }, t('tplCard')),
        path.map(({ node }) => h('button', { className: 'nexus-action', type: 'button', key: node.id,
          'aria-current': node.id === selected ? 'true' : undefined, onClick: () => select(node.id, true) }, t(components[node.type]))),
        h('button', { className: 'nexus-action', type: 'button', onClick: () => {
          select(''); setPanel('tplProperty')
        } }, t('tplSections')),
        h('span', { className: 'nexus-caption' }, t('tplSample')))
    }
    function undoTools() {
      return h('div', { className: 'nxs-tool-group' }, tool(t('tplUndo'), 'undo', () => step(false), !history.past.length && !parseError),
        tool(t('tplRedo'), 'redo', () => step(true), !history.future.length || !!parseError))
    }
    function previewPanel() {
      return h('div', { className: 'nxs-preview', 'aria-label': t('tplLive') },
        h('div', { className: 'nxs-tools' }, designing ? undoTools() : h('strong', null, t('tplLive')),
          h('div', { className: 'nxs-tool-group' },
            tool(t('tplDesktop'), 'desktop', () => setPhone(false), false, !phone), tool(t('tplPhone'), 'phone', () => setPhone(true), false, phone)),
          h('div', { className: 'nxs-tool-group' }, tool(t('tplMinus'), 'minus', () => setZoom(zoom - 10), zoom <= 50),
            h('button', { className: 'nexus-action', type: 'button', title: t('tplResetZoom'), onClick: () => setZoom(100) }, zoom + '%'),
            tool(t('tplPlus'), 'add', () => setZoom(zoom + 10), zoom >= 150))),
        h('div', { className: 'nxs-surface scrollable', ref: canvas, tabIndex: 0, role: 'region', 'aria-label': t('tplCanvas'),
          ...(designing && droppable()), onClick: designing ? () => select('') : undefined,
          onDragLeave: (e: DragEvent) => { if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) setHover(undefined) } },
          h('div', { className: 'nxs-sheet', 'data-phone': phone, style: { zoom: zoom / 100 } },
            designing && !entries.length ? h('button', { type: 'button', className: 'nxs-empty nxs-blank',
              onClick: (e: MouseEvent) => {
                e.stopPropagation(); choosePalette('tplComponent'); setPanel('tplComponent')
                searchBox.current?.focus()
              } }, icon('add'), t('tplEmpty'))
              : h(Card, { key: designing ? 'design' : 'preview', t, template: prepared, data, wrapNode: designing ? wrapNode : undefined }))),
        designing && breadcrumb())
    }
    function sourcePanel() {
      return h('div', { className: 'nxs-schema' },
        h('div', { className: 'nxs-tools' }, h('strong', null, t('tplUi')), undoTools(),
          h('button', { type: 'button', className: 'nexus-action', onClick: resetSource }, t(parseError ? 'tplRestore' : 'tplFormat'))),
        h('textarea', { value: source ?? JSON.stringify(template, null, 2), spellCheck: false, autoCapitalize: 'off', autoComplete: 'off',
          wrap: 'off', 'aria-label': t('tplUi') + ' JSON', 'aria-invalid': !!parseError,
          onChange: (e: ChangeEvent<HTMLTextAreaElement>) => changeSource(e.currentTarget.value) }))
    }
    const title = t(stored ? 'tplEdit' : 'tplNew')
    const header = h('div', { className: 'nxs-header' },
      h('div', { className: 'nxs-title' }, h('h2', { className: 'nexus-truncate' }, preview ? prepared.name : title),
        h('span', { className: 'nexus-tag' }, t(interactive ? 'tplInteractive' : 'tplDisplay'))),
      !preview && tabs(['visual', 'schema'] as const, schema ? 'schema' : 'visual', id => id === 'schema' ? 'Schema' : t('tplVisual'),
        id => { if (!parseError) { showSchema(id === 'schema'); resetSource() } }, 'nxs-segments'),
      h('div', { className: 'nxs-operations' },
        h('button', { ref: previewButton, className: 'nexus-action nexus-new', type: 'button', 'aria-pressed': preview,
          disabled: busy || !!parseError || !!problem,
          onClick: () => showPreview(!preview) }, icon('preview'), t(preview ? 'tplReturn' : 'tplPreview')),
        h('button', { className: 'nexus-action nexus-save', type: 'button', disabled: busy || !!issue, onClick: () => void persist() },
          busy && h('span', { role: 'progressbar', className: 'nexus-model-loader', 'aria-label': t('saving') }), t(busy ? 'saving' : 'save')),
        tool(t('close'), 'close', leave, busy)))
    const identity = designing && h('div', { className: 'nxs-identity' },
      h('label', null, t('tplName'), h('input', { type: 'text', value: template.name, autoComplete: 'off', maxLength: 64,
        'aria-label': t('tplName'), required: true, 'data-modal-autofocus': stored ? true : 'select', readOnly: busy,
        'aria-invalid': !prepared.name || duplicate, onChange: (e: ChangeEvent<HTMLInputElement>) =>
          edit({ ...template, name: e.currentTarget.value }, selected, 'name') })),
      h('label', null, t('tplDescription'), h('textarea', { value: template.description, rows: 2, maxLength: 1000,
        'aria-label': t('tplDescription'), required: true, placeholder: t('tplDescriptionHint'), readOnly: busy,
        'aria-invalid': checkDescription && !prepared.description, onBlur: () => setCheckDescription(true),
        onChange: (e: ChangeEvent<HTMLTextAreaElement>) => edit({ ...template, description: e.currentTarget.value }, selected, 'description') })))
    return h(Modal, { title, frameless: true, className: 'nexus-template-manager', onClose: dismiss, busy, fallbackFocus },
      h('div', { className: 'nxs-studio', onKeyDown: keyDown, onBlurCapture: () => {
        if (history.group) setHistory(state => ({ ...state, group: undefined }))
      } }, header, identity,
      warning && h('div', { role: 'alert', className: 'nxs-error' }, warning),
      designing && tabs(['tplComponent', 'tplCanvas', 'tplProperty'] as const, panel, id => t(id), setPanel, 'nxs-mobile'),
      h('div', { className: 'nxs-body', inert: busy, 'data-mode': preview ? 'preview' : schema ? 'schema' : 'design', 'data-panel': panel },
        designing ? palettePanel() : !preview && sourcePanel(), previewPanel(),
        designing && h(Inspector, { key: selected, template, t, edit, selected: active, move }))),
      discard && h(Modal, { title: t('tplDiscard'), onClose: () => confirmDiscard(false), closeLabel: t('close'),
        footer: h(React.Fragment, null, h('button', { type: 'button', className: 'nexus-action', 'data-modal-autofocus': true,
          onClick: () => confirmDiscard(false) }, t('cancel')),
        h('button', { type: 'button', className: 'nexus-action nexus-danger', onClick: close }, t('tplDiscard'))) }, t('tplConfirmDiscard')))
  }
}
