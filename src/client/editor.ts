import type { ChangeEvent, ComponentType, DragEvent, KeyboardEvent, ReactNode } from 'react'
import { primitives } from '../reply.ts'
import type { Section, Template } from '../reply.ts'
import { matchesConfig, profileById, upsertTemplate, validTemplates } from '../shared.ts'
import type { Snapshot } from '../shared.ts'
import { builtins, getTemplate, isTemplate, sectionLimits } from '../templates.ts'
import { createCard, displayTemplate } from './cards.ts'
import { changeKind, labels, moveSection, newSection, newTemplate, previewCard } from './editor-data.ts'
import { createPresetMenu } from './menu.ts'
import { createModal } from './modal.ts'
import { errorLabel } from './models.ts'
import type { Translate } from './models.ts'
import type { SessionSettings } from './store.ts'

export const zh = {
  tplDefault: '默认回复模板', tplSession: '当前会话回复模板', tplFollow: '跟随预设', tplReset: '恢复默认',
  tplLibrary: '回复模板', tplManage: '管理模板', tplManager: '回复模板管理', tplBuiltIn: '内置', tplReadOnly: '只读',
  tplNew: '新建模板', tplCopy: '复制模板', tplEdit: '编辑模板', tplName: '模板名称', tplUntitled: '新模板', tplCopyName: '{name} 副本',
  tplSections: '板块', tplSectionTitle: '板块标题', tplKind: '展示方式', tplRequired: '必填', tplHighlight: '高亮', tplLimit: '字数上限',
  tplItems: '条目列表', tplFileGroup: '文件分组', tplComparison: '对比矩阵', tplMetricGroup: '指标块', tplActivity: '宿主遥测',
  tplAdd: '添加板块', tplRemove: '删除板块', tplUp: '上移板块', tplDown: '下移板块', tplDrag: '拖动排序',
  tplSaved: '模板已保存', tplPreview: '示例预览', tplDuplicate: '模板名称已存在', tplInvalid: '模板名称和板块标题不能为空',
  tplRange: '字数上限须为 {min} 至 {max} 的整数', tplExampleSummary: '导出列表已按日期排序。',
  tplExampleTitle: '排序规则', tplExampleText: '同一日期内按名称排列。', tplExampleRecords: '记录数', tplExampleGroups: '分组数',
  tplExampleDate: '按日期', tplExampleRecent: '优先查看最近记录', tplExampleName: '按名称', tplExampleLookup: '便于查找指定记录',
}
export const en: Record<keyof typeof zh, string> = {
  tplDefault: 'Default reply template', tplSession: 'Session reply template', tplFollow: 'Use preset template', tplReset: 'Reset to default',
  tplLibrary: 'Reply template', tplManage: 'Manage templates', tplManager: 'Reply templates', tplBuiltIn: 'Built-in', tplReadOnly: 'Read only',
  tplNew: 'New template', tplCopy: 'Duplicate', tplEdit: 'Edit template', tplName: 'Template name', tplUntitled: 'New template', tplCopyName: '{name} copy',
  tplSections: 'Sections', tplSectionTitle: 'Section title', tplKind: 'Display type', tplRequired: 'Required', tplHighlight: 'Highlight', tplLimit: 'Character limit',
  tplItems: 'Items', tplFileGroup: 'Files', tplComparison: 'Comparison', tplMetricGroup: 'Metrics', tplActivity: 'Host telemetry',
  tplAdd: 'Add section', tplRemove: 'Remove section', tplUp: 'Move up', tplDown: 'Move down', tplDrag: 'Drag to reorder',
  tplSaved: 'Template saved', tplPreview: 'Sample preview', tplDuplicate: 'Template name already exists', tplInvalid: 'Enter a template name and section titles',
  tplRange: 'Use a whole number from {min} to {max}', tplExampleSummary: 'The export is sorted by date.',
  tplExampleTitle: 'Sort order', tplExampleText: 'Records on the same date are sorted by name.', tplExampleRecords: 'Records', tplExampleGroups: 'Groups',
  tplExampleDate: 'By date', tplExampleRecent: 'Recent records first', tplExampleName: 'By name', tplExampleLookup: 'Easier to find a specific record',
}

type Props = { t: Translate; store: SessionSettings; Portal?: ComponentType<{ children?: ReactNode }> }
type ManagerProps = Props & { initial: string; custom: Template[]; busy: boolean; close(): void }
type SectionsProps = { t: Translate; rows: Section[]; editing: boolean; busy: boolean; change(rows: Section[]): void }

function bound(data: Snapshot) {
  const profile = data.library && profileById(data.library, data.profileId)
  return !!profile && matchesConfig(profile, data)
}

function invalidLimit(row: Section) {
  const { min, max } = sectionLimits(row.kind)
  return !Number.isInteger(row.limit) || row.limit < min || row.limit > max
}

function validation(t: Translate, template: Template, custom: Template[]) {
  const row = template.sections.find(invalidLimit)
  if (row) {
    const { min, max } = sectionLimits(row.kind)
    return t('tplRange').replace('{min}', String(min)).replace('{max}', String(max))
  }
  if (!isTemplate(template)) return t('tplInvalid')
  if (!validTemplates(upsertTemplate(template, custom))) return t('tplDuplicate')
}

export function createEditor(React: typeof import('react')) {
  const h = React.createElement
  const Modal = createModal(React)
  const Menu = createPresetMenu(React)
  const Preview = createCard(React)
  const icon = (path: string) => h('svg', { viewBox: '0 0 16 16', width: 16, height: 16, 'aria-hidden': true },
    h('path', { d: path, fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round' }))

  function templateOptions(t: Translate, custom: Template[]) {
    return [
      ...builtins.map(row => ({ id: row.id, name: displayTemplate(row, t).name, badges: [{ label: t('tplBuiltIn') }] })),
      ...custom.map(row => ({ id: row.id, name: row.name, badges: [{ label: t('custom') }] })),
    ]
  }

  function picker({ t, store, Portal }: Props, data: Snapshot, busy: boolean, temporary: boolean) {
    const custom = data.library?.templates ?? []
    const base = displayTemplate(getTemplate(data.templateId, custom), t)
    const override = temporary ? data.templateOverride : undefined
    const current = override ? displayTemplate(getTemplate(override, custom), t) : base
    const items = [
      ...(temporary ? [{ id: '', name: t(bound(data) ? 'tplFollow' : 'tplReset'), description: base.name }] : []),
      ...templateOptions(t, custom),
    ]
    const label = t(temporary ? 'tplSession' : 'tplDefault') + ' ' + current.name
    return h(Menu, { items, current: temporary ? override ?? '' : base.id, label, busy, Portal,
      choose: id => void store.load(temporary ? { templateOverride: id || null } : { templateId: id }) },
      icon('M3 2H13Q14 2 14 3V13Q14 14 13 14H3Q2 14 2 13V3Q2 2 3 2ZM2 6H14M6 6V14'),
      h('span', { className: 'nexus-truncate', title: label }, current.name))
  }

  function TemplateBar(props: Props) {
    const { store } = props
    const { data, busy } = React.useSyncExternalStore(store.subscribe, store.snapshot)
    if (!data?.library || !store.id) return null
    return h('span', { className: 'nexus-template-bar', 'data-override': !!data.templateOverride }, picker(props, data, busy, true))
  }

  function TemplateSettings(props: Props) {
    const { t, store } = props
    const { data, busy } = React.useSyncExternalStore(store.subscribe, store.snapshot)
    const [managing, setManaging] = React.useState(false)
    if (!data?.library) return null
    const linked = bound(data)
    return h('div', { className: 'nexus-template-settings' },
      h('h4', null, t(linked ? 'tplDefault' : 'tplSession')), picker(props, data, busy, !linked),
      linked && h('button', { type: 'button', className: 'nexus-action nexus-new', disabled: busy, 'aria-haspopup': 'dialog',
        onClick: () => setManaging(true) }, t('tplManage')),
      managing && linked && h(Manager, { store, t, busy, custom: data.library.templates ?? [],
        initial: getTemplate(data.templateId, data.library.templates).id,
        close: () => setManaging(false) }))
  }

  function Sections({ t, rows, editing, busy, change }: SectionsProps) {
    const panel = React.useRef<HTMLDivElement>(null)
    const focus = React.useRef<number | undefined>(undefined)
    const [drag, setDrag] = React.useState<{ from: number; to: number }>()
    const writable = editing && !busy
    const full = rows.length >= 12
    const hasTelemetry = rows.some(row => row.kind === 'telemetry')
    React.useLayoutEffect(() => {
      if (focus.current === undefined) return
      const target = panel.current?.querySelectorAll<HTMLInputElement>('.nexus-template-title')[focus.current]
      focus.current = undefined
      target?.focus()
      target?.setSelectionRange(0, target.value.length)
    }, [rows])
    function move(from: number, to: number) {
      const reordered = moveSection(rows, from, to)
      if (!writable || reordered === rows) return
      focus.current = to
      change(reordered)
    }
    function section(row: Section, index: number) {
      const summary = row.kind === 'summary'
      const { min, max } = sectionLimits(row.kind)
      const update = (next: Section) => change(rows.map(item => item.id === row.id ? next : item))
      function keyDown(event: KeyboardEvent<HTMLInputElement>) {
        if (!event.altKey || event.nativeEvent.isComposing || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return
        event.preventDefault()
        move(index, index + (event.key === 'ArrowUp' ? -1 : 1))
      }
      function action(label: string, path: string, disabled: boolean, onClick: () => void) {
        return h('button', { type: 'button', className: 'nexus-action nexus-icon', title: label, 'aria-label': label, disabled, onClick }, icon(path))
      }
      const dropping = drag && drag.to === index && drag.from !== index
      return h('fieldset', { key: row.id, className: 'nexus-template-section', disabled: !writable, 'aria-label': row.title,
        'data-drop': dropping ? (drag.from < index ? 'after' : 'before') : undefined,
        onDragOver: (event: DragEvent) => {
          if (!writable || !drag) return
          event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = 'move'
          if (drag.to !== index) setDrag({ ...drag, to: index })
        }, onDrop: (event: DragEvent) => {
          if (!writable || !drag) return
          event.preventDefault(); event.stopPropagation(); move(drag.from, index); setDrag(undefined)
        } },
        h('div', { className: 'nexus-template-line' },
          editing && h('span', { className: 'nexus-template-drag', draggable: writable, title: t('tplDrag'), 'aria-hidden': true,
            onDragStart: (event: DragEvent) => {
              event.stopPropagation(); event.dataTransfer.effectAllowed = 'move'
              event.dataTransfer.setData('application/x-nexus-section', row.id)
              setDrag({ from: index, to: index })
            }, onDragEnd: () => setDrag(undefined) }, icon('M6 4h.2M10 4h.2M6 8h.2M10 8h.2M6 12h.2M10 12h.2')),
          h('input', { type: 'text', className: 'nexus-template-title', value: row.title, maxLength: 64, autoComplete: 'off',
            'aria-label': t('tplSectionTitle'), 'aria-invalid': !row.title.trim(), 'aria-keyshortcuts': 'Alt+ArrowUp Alt+ArrowDown',
            placeholder: t('tplSectionTitle'), onKeyDown: keyDown, onChange: (e: ChangeEvent<HTMLInputElement>) => update({ ...row, title: e.target.value }) }),
          editing && action(t('tplUp'), 'M4 10L8 6L12 10', !index, () => move(index, index - 1)),
          editing && action(t('tplDown'), 'M4 6L8 10L12 6', index === rows.length - 1, () => move(index, index + 1)),
          editing && action(t('tplRemove'), 'M4 4L12 12M12 4L4 12', summary, () => {
            focus.current = Math.min(index, rows.length - 2)
            change(rows.filter(item => item.id !== row.id))
          })),
        h('div', { className: 'nexus-template-options' },
          !editing || summary ? h('span', { className: 'nexus-template-kind' }, t(labels[row.kind]))
            : h(Menu, { current: row.kind, busy, label: t('tplKind') + ' ' + t(labels[row.kind]),
              items: primitives.filter(kind => kind !== 'summary').map(kind => ({ id: kind, name: t(labels[kind]),
                disabled: kind === 'telemetry' && hasTelemetry && row.kind !== kind })),
              choose: id => {
                const kind = primitives.find(k => k === id)
                if (kind) update(changeKind(t, row, kind))
              } }, t(labels[row.kind])),
          h('label', null, h('input', { type: 'checkbox', checked: row.required, disabled: summary,
            onChange: (e: ChangeEvent<HTMLInputElement>) => update({ ...row, required: e.target.checked }) }), t('tplRequired')),
          row.kind === 'items' && h('label', null, h('input', { type: 'checkbox', checked: !!row.highlight,
            onChange: (e: ChangeEvent<HTMLInputElement>) => update({ ...row, highlight: e.target.checked }) }), t('tplHighlight')),
          h('label', null, t('tplLimit'), h('input', { type: 'number', inputMode: 'numeric', min, max, step: 1, value: row.limit || '',
            'aria-invalid': invalidLimit(row), onChange: (e: ChangeEvent<HTMLInputElement>) => update({ ...row, limit: e.target.valueAsNumber || 0 }) }))))
    }
    return h('div', { className: 'nexus-template-fields' },
      h('div', { className: 'nexus-template-line' }, h('h4', null, t('tplSections')),
        h('span', { className: 'nexus-caption' }, rows.length + ' / 12'),
        editing && h('button', { type: 'button', className: 'nexus-action', disabled: full || busy, onClick: () => {
          focus.current = rows.length
          change([...rows, newSection(t)])
        } }, icon('M3 8H13M8 3V13'), t('tplAdd'))),
      h('div', { ref: panel, className: 'nexus-template-scroll scrollable', role: 'group', 'aria-label': t('tplSections'),
        tabIndex: editing ? undefined : 0 }, rows.map(section)))
  }

  function Manager({ t, store, custom, initial, busy, close }: ManagerProps) {
    const [id, select] = React.useState(initial)
    const [draft, setDraft] = React.useState<Template>()
    const [failure, setFailure] = React.useState<string>()
    const [saved, setSaved] = React.useState(false)
    const [preview, setPreview] = React.useState(false)
    const name = React.useRef<HTMLInputElement>(null)
    const list = React.useRef<HTMLDivElement>(null)
    const editing = !!draft
    const readOnly = builtins.some(row => row.id === id)
    const current = draft ?? displayTemplate(getTemplate(id, custom), t)
    const prepared = { ...current, name: current.name.trim(), sections: current.sections.map(row => ({ ...row, title: row.title.trim() })) }
    const issue = editing && validation(t, prepared, custom)
    const error = issue || failure
    React.useLayoutEffect(() => {
      if (editing) { name.current?.focus(); name.current?.setSelectionRange(0, name.current.value.length) }
      else list.current?.querySelector<HTMLButtonElement>('.nexus-preset')?.focus({ preventScroll: true })
    }, [editing])
    function change(value?: Template) {
      setFailure(undefined)
      setSaved(false)
      setDraft(value)
    }
    function edit(value: Template) { setPreview(false); change(value) }
    async function save() {
      if (busy || !editing || issue) return
      setFailure(undefined)
      await store.load({ saveTemplate: prepared })
      const { error, data } = store.snapshot()
      if (error) return setFailure(t(error === 'duplicate' ? 'tplDuplicate' : errorLabel[error]))
      if (!data?.library?.templates?.some(row => row.id === prepared.id)) return setFailure(t('unconfirmed'))
      select(prepared.id)
      setDraft(undefined)
      setSaved(true)
    }
    const feedback = error ? h('span', { role: 'alert', className: 'nexus-template-error' }, error)
      : saved && h('span', { role: 'status', className: 'nexus-template-saved' }, t('tplSaved'))
    const footer = h(React.Fragment, null, feedback,
      editing && h('button', { type: 'button', className: 'nexus-action', disabled: busy, onClick: () => change() }, t('cancel')),
      h('button', { type: 'button', className: 'nexus-action nexus-save', disabled: busy || !!issue,
        onClick: editing ? () => void save() : close }, t(editing ? (busy ? 'saving' : 'save') : 'done')))
    // The dialog is in the top layer: keep both menus inside it instead of portalling to an inert document.
    const toolbar = draft ? h('label', { className: 'nexus-template-tools' }, t('tplName'),
      h('input', { ref: name, type: 'text', value: draft.name, maxLength: 64, autoComplete: 'off', readOnly: busy,
        'aria-invalid': !draft.name.trim(), onChange: (e: ChangeEvent<HTMLInputElement>) => change({ ...draft, name: e.target.value }) }))
      : h('div', { ref: list, className: 'nexus-template-tools' },
        h(Menu, { label: t('tplLibrary') + ' ' + current.name, current: id, items: templateOptions(t, custom), busy,
          choose: next => { select(next); setSaved(false) } }, h('span', { className: 'nexus-truncate' }, current.name)),
        readOnly && h('span', { className: 'nexus-tag' }, t('tplReadOnly')),
        h('button', { type: 'button', className: 'nexus-action', disabled: busy, onClick: () => edit(newTemplate(t)) }, t('tplNew')),
        h('button', { type: 'button', className: 'nexus-action', disabled: busy, onClick: () => edit(newTemplate(t, current)) }, t('tplCopy')),
        !readOnly && h('button', { type: 'button', className: 'nexus-action', disabled: busy, onClick: () => edit(current) }, t('tplEdit')))
    return h(Modal, { title: t('tplManager'), className: 'nexus-template-manager', wide: true, busy, onClose: close, closeLabel: t('close'), footer },
      h('div', { className: 'nexus-template-studio', 'data-preview': preview }, toolbar,
        h('div', { className: 'nexus-template-tabs' },
          h('button', { type: 'button', className: 'nexus-action', 'aria-pressed': !preview, onClick: () => setPreview(false) }, t('tplSections')),
          h('button', { type: 'button', className: 'nexus-action', 'aria-pressed': preview, onClick: () => setPreview(true) }, t('tplPreview'))),
        h('div', { className: 'nexus-template-grid' },
          h(Sections, { editing, busy, t, rows: current.sections, change: sections => change({ ...current, sections }) }),
          h('div', { className: 'nexus-template-preview' }, h('h4', null, t('tplPreview')),
            h('div', { className: 'nexus-template-scroll scrollable', role: 'region', 'aria-label': t('tplPreview'), tabIndex: 0 },
              h(Preview, { t, card: previewCard(t, current), preview: true }))))))
  }
  return { TemplateBar, TemplateSettings }
}

export const css = [
  '.nexus-template-bar{display:inline-flex;min-width:0;max-width:min(24vw,155px)}.nexus-header-group .nexus-template-bar .nexus-preset{max-width:100%}.nexus-template-bar[data-override=true] svg:first-child{color:var(--dsw-alias-state-business-primary)}',
  '@media(max-width:650px){.nexus-template-bar{flex:none}.nexus-template-bar .nexus-truncate,.nexus-template-bar .nexus-preset-chevron{display:none}}',
  '.nexus-template-settings{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:14px 0;border-bottom:1px solid var(--dsw-alias-border-l2)}.nexus-template-settings .nexus-preset{background:var(--dsw-alias-bg-module-platform)}.nexus-template-settings>.nexus-action{margin-inline-start:auto}',
  '.nexus-template-studio{min-width:0}.nexus-template-tools,.nexus-template-line,.nexus-template-options,.nexus-template-options label{display:flex;align-items:center;gap:4px;min-width:0}.nexus-template-tools,.nexus-template-options{flex-wrap:wrap;gap:8px}.nexus-template-tools{padding:2px;margin:0 0 10px}',
  '.nexus-template-tools>.nexus-preset,.nexus-template-tools>input{flex:1 1 160px;max-width:100%}.nexus-template-tools>.nexus-preset,.nexus-template-options>.nexus-preset{background:var(--dsw-alias-bg-module-platform);min-height:32px;justify-content:space-between}.nexus-template-kind{font-weight:500}.nexus-template-options>.nexus-preset{font-size:12px}.nexus-template-tabs{display:none}.nexus-template-grid{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,1fr);gap:16px}',
  '.nexus-template-preview,.nexus-template-fields{min-width:0;display:grid;align-content:start;grid-template-rows:auto minmax(0,1fr);gap:8px}.nexus-template-preview h4,.nexus-template-fields>.nexus-template-line{min-height:32px;display:flex;align-items:center;gap:8px}.nexus-template-fields>.nexus-template-line .nexus-action{margin-inline-start:auto;color:var(--dsw-alias-state-business-primary)}',
  '.nexus-template-scroll{min-width:0;height:min(480px,52dvh);overflow:auto;overscroll-behavior:contain;padding:2px;scroll-padding:12px}.nexus-template-scroll:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:-2px;border-radius:10px}',
  '.nexus-template-section{min-width:0;padding:9px;margin:0;border-radius:11px;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l3)}.nexus-template-section+.nexus-template-section{margin-top:8px}.nexus-template-title{flex:1;font-weight:500}',
  '.nexus-template-options{margin-top:8px;font-size:12px;line-height:18px}.nexus-template-options label{cursor:pointer}.nexus-template-options label:last-child{margin-inline-start:auto}.nexus-template-drag{flex:none;display:flex;align-items:center;min-height:30px;cursor:grab;user-select:none;color:var(--dsw-alias-label-secondary)}.nexus-template-drag:active{cursor:grabbing}',
  '.nexus-template-section[data-drop=before]{box-shadow:0 -2px var(--dsw-alias-state-business-primary)}.nexus-template-section[data-drop=after]{box-shadow:0 2px var(--dsw-alias-state-business-primary)}',
  '.nexus-template-studio input:not([type=checkbox]){box-sizing:border-box;min-width:0;max-width:100%;height:32px;font:inherit;color:inherit;outline:none;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l4);border-radius:8px;padding:0 7px;user-select:text;-webkit-user-select:text}',
  '.nexus-template-studio input[type=checkbox]{margin:0;width:15px;height:15px;accent-color:var(--dsw-alias-state-business-primary)}.nexus-template-studio input[type=number]{width:calc(5ch + 32px)}.nexus-template-studio input:focus{border-color:var(--dsw-alias-state-business-primary)}.nexus-template-studio input:disabled{opacity:.8;color:var(--dsw-alias-label-secondary);-webkit-text-fill-color:currentColor}',
  '.nexus-template-studio input[aria-invalid=true]{border-color:var(--dsw-alias-state-error-primary)}.nexus-template-error,.nexus-template-saved{margin-inline-end:auto;font-size:12px;overflow-wrap:anywhere;color:var(--dsw-alias-state-error-primary)}.nexus-template-saved{color:var(--dsw-alias-state-success-primary)}',
  '@media(max-width:795px){.nexus-template-tabs{display:flex;padding:3px;background:var(--dsw-alias-bg-module-platform);border-radius:10px}.nexus-template-tabs button{flex:1}.nexus-template-grid{grid-template-columns:minmax(0,1fr);margin-top:8px}.nexus-template-studio[data-preview=true] .nexus-template-fields,.nexus-template-studio[data-preview=false] .nexus-template-preview,.nexus-template-preview h4{display:none}.nexus-template-scroll{height:min(46dvh,440px)}}',
  '@media(pointer:coarse){.nexus-template-studio input:not([type=checkbox]){height:38px;font-size:16px}.nexus-template-options label,.nexus-template-options>.nexus-preset,.nexus-template-tools>.nexus-preset{min-height:38px}.nexus-template-studio input[type=checkbox]{height:18px;width:18px}}',
].join('')
