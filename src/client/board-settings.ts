import type { ChangeEvent, DragEvent, FocusEvent, FormEvent, KeyboardEvent } from 'react'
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
  cfgName: '阶段名称', cfgDescription: '介绍', cfgPhaseInvalid: '阶段名称或介绍无效', cfgInvalid: '最多 32 条规则，每条最多 120 个字符',
  cfgDuplicate: '阶段名称已存在',
  cfgAlerts: '测试提醒', cfgRepeat: '重复运行已通过的测试', cfgRepeatHint: '相关代码未变更时，按同一条测试命令计数。',
  cfgShare: '测试用时占比', cfgShareHint: '按当前会话中所有代理的工具运行用时计算。',
  cfgStreak: '连续运行测试', cfgStreakHint: '按连续运行的测试次数计数。', cfgMore: '更多设置',
  cfgIdle: '空闲时段压缩', cfgIdleHint: '时间轴中较长的空闲时段显示为指定长度，设为 0 时不压缩。',
  cfgStability: '稳定性测试', cfgStabilityHint: '匹配的命令或说明不计入重复运行。每行一项，支持 * 通配符。',
  cfgAt: '达到', cfgOver: '超过', cfgTimes: '次', cfgSeconds: '秒', cfgCountRange: '请输入 1 至 100 的整数',
  cfgShareRange: '请输入大于 0 且不超过 100 的百分比', cfgIdleRange: '请输入 0 至 86400 秒，最多三位小数',
}
export const en: Record<keyof typeof zh, string> = {
  cfgPhases: 'Execution phases', cfgAdd: 'Add phase', cfgEdit: 'Edit phase', cfgDelete: 'Delete phase', cfgRemove: 'Delete “{name}”?',
  cfgManage: 'Manage phase', cfgUp: 'Move up', cfgDown: 'Move down', cfgDrag: 'Drag to reorder',
  cfgName: 'Phase name', cfgDescription: 'Description', cfgPhaseInvalid: 'Invalid phase name or description', cfgInvalid: 'Up to 32 rules, 120 characters each',
  cfgDuplicate: 'Phase name already exists',
  cfgAlerts: 'Test alerts', cfgRepeat: 'Rerunning passed tests', cfgRepeatHint: 'Counts runs of the same command before related code changes.',
  cfgShare: 'Share of time spent testing', cfgShareHint: 'Based on tool time across all agents in this session.',
  cfgStreak: 'Consecutive tests', cfgStreakHint: 'Counts tests run in succession.', cfgMore: 'More settings',
  cfgIdle: 'Compress idle gaps', cfgIdleHint: 'Show longer gaps at this length on the timeline. Set to 0 to keep actual durations.',
  cfgStability: 'Stability tests', cfgStabilityHint: 'Exclude matching commands or descriptions from repeats. One per line, * matches any text.',
  cfgAt: 'At', cfgOver: 'Over', cfgTimes: 'runs', cfgSeconds: 's', cfgCountRange: 'Enter a whole number from 1 to 100',
  cfgShareRange: 'Enter a percentage above 0 and up to 100', cfgIdleRange: 'Enter 0–86,400 seconds with up to three decimal places',
}

const limits = {
  repeatLimit: { name: 'cfgRepeat', hint: 'cfgRepeatHint', verb: 'cfgAt', enabled: 'repeatEnabled', error: 'cfgCountRange' },
  testShareLimit: { name: 'cfgShare', hint: 'cfgShareHint', verb: 'cfgOver', enabled: 'testShareEnabled', error: 'cfgShareRange' },
  streakLimit: { name: 'cfgStreak', hint: 'cfgStreakHint', verb: 'cfgAt', enabled: 'streakEnabled', error: 'cfgCountRange' },
  idleGapMs: { name: 'cfgIdle', hint: 'cfgIdleHint', verb: undefined, enabled: undefined, error: 'cfgIdleRange' },
} as const
type Limit = keyof typeof limits
type Action = { kind: 'create' | 'edit' | 'delete'; row: PhaseDefinition; revision: number }
type Props = { t: Translate; store: SessionSettings; data: Snapshot; busy: boolean }
type Panel = { t: Translate; board: BoardConfig; busy: boolean; save(board: BoardConfig): Promise<SettingsError | undefined> }

export function movePhase(board: BoardConfig, from: number, to: number): BoardConfig {
  if (from === to || !board.phases[from] || !board.phases[to]) return board
  const phases = board.phases.slice()
  phases.splice(to, 0, ...phases.splice(from, 1))
  return { ...board, phases }
}

export function splitPatterns(text: string) {
  return text.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
}

export function boardLimit(board: BoardConfig, key: Limit, input: string): BoardConfig | undefined {
  const value = input.trim()
  if (!/^\d+(?:\.\d+)?$/.test(value)) return
  if (key === 'idleGapMs' && !/^\d+(?:\.\d{1,3})?$/.test(value)) return
  const n = Number(value)
  const next = { ...board, [key]: key === 'testShareLimit' ? n / 100 : key === 'idleGapMs' ? Math.round(n * 1000) : n }
  return isBoardConfig(next) ? next : undefined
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

  function LimitRow({ t, board, busy, save, field }: Panel & { field: Limit }) {
    const descriptor = limits[field]
    const { enabled } = descriptor
    const [draft, setDraft] = React.useState<string>()
    const toggle = React.useRef<HTMLButtonElement>(null)
    const hint = React.useId()
    const shown = field === 'testShareLimit' ? Number((board[field] * 100).toPrecision(12))
      : field === 'idleGapMs' ? board[field] / 1000 : board[field]
    const next = draft === undefined ? board : boardLimit(board, field, draft)
    function commit(switching = false) {
      if (!next || busy) return
      setDraft(undefined)
      void save(switching && enabled ? { ...next, [enabled]: !board[enabled] } : next)
    }
    const unit = field === 'testShareLimit' ? '%' : t(field === 'idleGapMs' ? 'cfgSeconds' : 'cfgTimes')
    return h('div', { className: 'nexus-alert-row' },
      h('div', { className: 'nexus-alert-label' }, h('strong', null, t(descriptor.name)),
        h('span', { id: hint, className: next ? 'nexus-rule-hint' : 'nexus-field-error' }, t(next ? descriptor.hint : descriptor.error))),
      h('div', { className: 'nexus-alert-input' }, descriptor.verb && t(descriptor.verb),
        h('input', { type: 'text', inputMode: descriptor.error === 'cfgCountRange' ? 'numeric' : 'decimal', readOnly: busy,
          value: draft ?? String(shown), 'aria-label': t(descriptor.name), 'aria-invalid': !next, 'aria-describedby': hint,
          onChange: (e: ChangeEvent<HTMLInputElement>) => setDraft(e.target.value),
          onBlur: (e: FocusEvent<HTMLInputElement>) => { if (draft !== undefined && (!enabled || e.relatedTarget !== toggle.current)) commit() },
          onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => {
            if (e.nativeEvent.isComposing) return
            if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur() }
            else if (e.key === 'Escape') { e.stopPropagation(); setDraft(undefined) }
          } }), unit,
        enabled && h('button', { type: 'button', ref: toggle, className: 'nexus-alert-switch', role: 'switch',
          'aria-label': t(descriptor.name), 'aria-checked': board[enabled], disabled: busy || !next, onClick: () => commit(true),
          onBlur: () => { if (draft !== undefined) commit() } })))
  }

  function Stability({ t, board, busy, save }: Panel) {
    const [draft, setDraft] = React.useState<string>()
    const next = draft === undefined ? board : { ...board, stabilityPatterns: splitPatterns(draft) }
    const valid = isBoardConfig(next)
    return h('label', { className: 'nexus-stability' }, h('strong', null, t('cfgStability')),
      h('span', { className: valid ? 'nexus-rule-hint' : 'nexus-field-error' }, t(valid ? 'cfgStabilityHint' : 'cfgInvalid')),
      h('textarea', { value: draft ?? board.stabilityPatterns.join('\n'), rows: 2, spellCheck: false, readOnly: busy,
        'aria-invalid': !valid, onChange: (e: ChangeEvent<HTMLTextAreaElement>) => setDraft(e.target.value),
        onBlur: () => { if (!busy && valid) { setDraft(undefined); void save(next) } } }))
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
      action && h(PhaseDialog, { ...panel, revision: data.revision, action, close: () => setAction(undefined) }),
      h('h4', null, t('cfgAlerts')), h(LimitRow, { ...panel, field: 'repeatLimit' }), h(LimitRow, { ...panel, field: 'testShareLimit' }),
      h('details', { className: 'nexus-alert-details' }, h('summary', null, t('cfgMore')),
        h(LimitRow, { ...panel, field: 'streakLimit' }), h(LimitRow, { ...panel, field: 'idleGapMs' }), h(Stability, panel)))
  }
}
