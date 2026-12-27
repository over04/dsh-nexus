import type { ChangeEvent, DragEvent, FormEvent } from 'react'
import { defaultBoard, isBoardConfig, phaseColor, phaseDescriptionLimit } from '../phases.ts'
import type { BoardConfig, PhaseDefinition } from '../phases.ts'
import { sameJson } from '../shared.ts'
import type { Snapshot } from '../shared.ts'
import { createPresetMenu } from './menu.ts'
import { createModal } from './modal.ts'
import { errorLabel } from './models.ts'
import type { Translate } from './models.ts'
import type { SessionSettings, SettingsError } from './store.ts'

export const zh = {
  cfgPhases: '执行阶段', cfgAdd: '添加阶段', cfgEdit: '编辑阶段', cfgDelete: '删除阶段', cfgRemove: '删除阶段「{name}」？',
  cfgManage: '管理阶段', cfgUp: '上移', cfgDown: '下移', cfgDrag: '拖动排序',
  cfgName: '阶段名称', cfgDescription: '介绍', cfgPhaseInvalid: '阶段名称或介绍无效',
  cfgDuplicate: '阶段名称已存在',
}
export const en: Record<keyof typeof zh, string> = {
  cfgPhases: 'Execution phases', cfgAdd: 'Add phase', cfgEdit: 'Edit phase', cfgDelete: 'Delete phase', cfgRemove: 'Delete “{name}”?',
  cfgManage: 'Manage phase', cfgUp: 'Move up', cfgDown: 'Move down', cfgDrag: 'Drag to reorder',
  cfgName: 'Phase name', cfgDescription: 'Description', cfgPhaseInvalid: 'Invalid phase name or description',
  cfgDuplicate: 'Phase name already exists',
}

type Action = { kind: 'create' | 'edit' | 'delete'; row: PhaseDefinition; revision: number }
type Props = { t: Translate; store: SessionSettings; data: Snapshot; busy: boolean }
type Panel = { t: Translate; board: BoardConfig; busy: boolean; save(board: BoardConfig): Promise<SettingsError | undefined> }

export function movePhase(board: BoardConfig, from: number, to: number): BoardConfig {
  if (from === to || !board.phases[from] || !board.phases[to]) return board
  const phases = board.phases.slice()
  phases.splice(to, 0, ...phases.splice(from, 1))
  return { ...board, phases }
}

export function createBoardSettings(React: typeof import('react')) {
  const h = React.createElement
  const Modal = createModal(React)
  const Menu = createPresetMenu(React)
  const glyph = (d: string) => h('svg', { width: 16, height: 16, viewBox: '0 0 16 16', 'aria-hidden': true },
    h('path', { d, stroke: 'currentColor', fill: 'none', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round' }))

  function PhaseDialog({ t, board, busy, action, save, close, revision }: Panel & { action: Action; close(): void; revision: number }) {
    const { row, kind } = action
    const deleting = kind === 'delete'
    const form = React.useId()
    const [name, setName] = React.useState(row.name)
    const [description, setDescription] = React.useState(row.description)
    const [error, setError] = React.useState<SettingsError>()
    const edited = { name: name.trim(), description: description.trim() }
    const duplicate = !deleting && edited.name !== row.name && board.phases.some(p => p.name === edited.name)
    const phases = kind === 'create' ? [...board.phases, edited] : deleting ? board.phases.filter(p => p.name !== row.name)
      : board.phases.map(p => p.name === row.name ? edited : p)
    const next = { ...board, phases }
    const valid = isBoardConfig(next)
    const issue = action.revision !== revision ? t('stale') : duplicate ? t('cfgDuplicate') : error ? t(errorLabel[error])
      : !valid && edited.name && edited.description ? t('cfgPhaseInvalid') : undefined
    const disabled = busy || action.revision !== revision || !valid || sameJson(board, next)
    async function submit(event: FormEvent<HTMLFormElement>) {
      event.preventDefault()
      if (disabled) return
      const failure = await save(next)
      if (failure) setError(failure)
      else close()
    }
    return h(Modal, { title: t(deleting ? 'cfgDelete' : kind === 'create' ? 'cfgAdd' : 'cfgEdit'), busy, onClose: close, closeLabel: t('close'),
      footer: h(React.Fragment, null,
        h('button', { type: 'button', className: 'nexus-action', disabled: busy, onClick: close, 'data-modal-autofocus': deleting || undefined }, t('cancel')),
        h('button', { type: 'submit', form, disabled, className: 'nexus-action ' + (deleting ? 'nexus-danger' : 'nexus-save') },
          t(deleting ? 'remove' : 'save'))),
    }, h('form', { id: form, className: 'nexus-config-form nexus-phase-form', onSubmit: submit },
      deleting ? h('span', { className: 'nexus-confirm' }, t('cfgRemove').replace('{name}', () => row.name)) : h(React.Fragment, null,
        h('label', null, t('cfgName'), h('input', { value: name, required: true, maxLength: 32, autoComplete: 'off', readOnly: busy,
          'aria-invalid': duplicate, 'aria-describedby': duplicate ? form + '-error' : undefined,
          'data-modal-autofocus': 'select', onChange: (e: ChangeEvent<HTMLInputElement>) => { setError(undefined); setName(e.target.value) } })),
        h('label', null, t('cfgDescription'), h('textarea', { rows: 4, required: true, maxLength: phaseDescriptionLimit, readOnly: busy,
          value: description, onChange: (e: ChangeEvent<HTMLTextAreaElement>) => { setError(undefined); setDescription(e.target.value) } }))),
      issue && h('span', { id: form + '-error', className: 'nexus-field-error', role: 'alert' }, issue)))
  }

  return function BoardSettings({ store, t, data, busy }: Props) {
    const board = data.board ?? defaultBoard
    const [action, setAction] = React.useState<Action>()
    const [drag, setDrag] = React.useState<{ from: number; to: number }>()
    async function save(next: BoardConfig): Promise<SettingsError | undefined> {
      const current = store.snapshot()
      if (current.busy || current.data?.revision !== data.revision || current.data.profileId !== data.profileId) return 'stale'
      if (!isBoardConfig(next)) return 'invalid'
      if (sameJson(board, next)) return
      await store.load({ board: next })
      return store.snapshot().error
    }
    const panel = { t, board, busy, save }
    const open = (kind: Action['kind'], row: PhaseDefinition) => setAction({ kind, row, revision: data.revision })
    function phase(row: PhaseDefinition, index: number) {
      const { name, description } = row
      const dropping = drag && drag.from !== index && drag.to === index
      return h('li', { key: name, className: 'nexus-phase-row', 'data-drop': dropping ? (drag.from < index ? 'after' : 'before') : undefined,
        onDragOver: (e: DragEvent) => {
          if (!drag || busy) return
          e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'move'
          if (drag.to !== index) setDrag({ ...drag, to: index })
        }, onDrop: (e: DragEvent) => {
          if (!drag || busy) return
          e.preventDefault(); e.stopPropagation(); setDrag(undefined); void save(movePhase(board, drag.from, index))
        } },
        h('span', { className: 'nexus-phase-grip', draggable: !busy, 'aria-hidden': true, title: t('cfgDrag'),
          onDragStart: (e: DragEvent) => {
            e.stopPropagation(); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('application/x-nexus-phase', name)
            setDrag({ from: index, to: index })
          }, onDragEnd: () => setDrag(undefined) }, glyph('M5 4h.4 M10 4h.4 M5 8h.4 M10 8h.4 M5 12h.4 M10 12h.4')),
        h('div', { className: 'nexus-phase-description' },
          h('strong', null, h('span', { className: 'nexus-phase-dot', style: { backgroundColor: phaseColor(name) } }), name),
          h('span', { className: 'nexus-truncate', title: description }, description)),
        h('button', { type: 'button', className: 'nexus-action nexus-rule-edit', disabled: busy, 'aria-haspopup': 'dialog',
          'aria-label': t('cfgEdit') + ' · ' + name, onClick: () => open('edit', row) }, t('cfgEdit'), glyph('M6 4L10 8 6 12')),
        h(Menu, { busy, actions: true, label: t('cfgManage') + ' · ' + name, items: [
          { id: 'up', name: t('cfgUp'), disabled: !index }, { id: 'down', name: t('cfgDown'), disabled: index === board.phases.length - 1 },
          { id: 'delete', name: t('remove'), dialog: true },
        ], choose: id => {
          if (id === 'delete') open('delete', row)
          else void save(movePhase(board, index, index + (id === 'up' ? -1 : 1)))
        } }, glyph('M3 8h.25 M8 8h.25 M13 8h.25')))
    }
    return h('div', { className: 'nexus-board-settings' },
      h('div', { className: 'nexus-phase-head' }, h('h4', null, t('cfgPhases')),
        h('button', { type: 'button', className: 'nexus-action nexus-new', disabled: busy || board.phases.length >= 16,
          'aria-haspopup': 'dialog', onClick: () => open('create', { name: '', description: '' }) }, glyph('M8 3v10 M3 8h10'), t('cfgAdd'))),
      h('ol', { className: 'nexus-phase-list' }, board.phases.map(phase)),
      action && h(PhaseDialog, { ...panel, revision: data.revision, action, close: () => setAction(undefined) }))
  }
}
