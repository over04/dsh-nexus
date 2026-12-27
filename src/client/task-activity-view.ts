import type { SyntheticEvent } from 'react'
import type { TaskNode, TaskStatus } from '../tasks.ts'
import { elapsed } from './board-data.ts'
import type { SessionView, TaskRow, TaskVersion } from './board-data.ts'
import type { Label } from './locale.ts'
import type { Translate } from './models.ts'
import { taskActivity } from './task-activity.ts'
import type { TaskActivityRow, TaskChange } from './task-activity.ts'

export const zh = {
  historyTask: '任务动态', historySession: '会话活动', historyEmpty: '暂无任务动态',
  historyCreated: '创建了任务', historyRecorded: '记录了任务状态', historyDispatch: '指派给{names}并开始执行',
  historyRunStarted: '启动了{names}的执行',
  historyStarted: '开始{phase}', historyPhase: '阶段从{from}切换到{phase}', historyPhaseRecorded: '记录了阶段：{phase}',
  historyOwners: '新增负责人：{names}', historyTransfer: '从{from}转交给{names}', historyUnassign: '移除负责人：{names}',
  historyPending: '设为待处理', historyRunning: '开始执行', historyBlocked: '标记为阻塞', historyCompleted: '完成了任务',
  historyCancelled: '取消了任务', historyMerged: '将任务合并', historyReopened: '重新打开了任务', historyResumed: '恢复执行',
  historyTitle: '改为「{title}」', historyNote: '更新了说明', historyProgress: '进度更新为 {n}%', historyProgressCleared: '清除了进度',
  historyDependencies: '更新了依赖', historyParent: '调整了所属任务', historyScope: '更新了任务范围', historyBlockers: '更新了阻塞记录',
  historySplit: '拆分出 {n} 个子任务', historyChild: '新增 {n} 个子任务', historyMerge: '合入 {n} 个任务',
  historyPartDone: '完成了分工', historyPartDoneBy: '{names}完成了分工', historyRunEnded: '结束了本次执行',
  historyRunEndedBy: '{names}结束了本次执行', historyRevision: '修订 {n}', historyActor: '操作者', historyOwnerLabel: '负责人',
  historyOperation: '操作', historyTaskTitle: '任务名称', historyState: '状态', historyUnknown: '未记录', historyRaw: '原始变更',
  historyCreateOp: '创建', historyDispatchOp: '派发', historyUpdateOp: '更新', historyAssignOp: '指派', historySplitOp: '拆分',
  historyMergeOp: '合并', historyReopenOp: '重开', historySettleOp: '结算', historyEventTask: '查看相关任务',
  historyEventsCount: '{n} 条活动',
}
export const en: Record<keyof typeof zh, string> = {
  historyTask: 'Task activity', historySession: 'Session activity', historyEmpty: 'No task activity yet',
  historyCreated: 'Created the task', historyRecorded: 'Recorded the task state', historyDispatch: 'Assigned to {names} and started work',
  historyRunStarted: 'Started a run for {names}',
  historyStarted: 'Started {phase}', historyPhase: 'Changed phase from {from} to {phase}', historyPhaseRecorded: 'Recorded phase: {phase}',
  historyOwners: 'Added owners: {names}', historyTransfer: 'Transferred from {from} to {names}', historyUnassign: 'Removed owners: {names}',
  historyPending: 'Marked as pending', historyRunning: 'Started work', historyBlocked: 'Marked as blocked', historyCompleted: 'Completed the task',
  historyCancelled: 'Cancelled the task', historyMerged: 'Merged the task', historyReopened: 'Reopened the task', historyResumed: 'Resumed work',
  historyTitle: 'Renamed to “{title}”', historyNote: 'Updated the note', historyProgress: 'Updated progress to {n}%', historyProgressCleared: 'Cleared progress',
  historyDependencies: 'Updated dependencies', historyParent: 'Changed the parent task', historyScope: 'Updated the task scope', historyBlockers: 'Updated blockers',
  historySplit: 'Split into {n} subtasks', historyChild: 'Added {n} subtasks', historyMerge: 'Merged in {n} tasks',
  historyPartDone: 'Finished assigned work', historyPartDoneBy: '{names} finished assigned work', historyRunEnded: 'Ended the run',
  historyRunEndedBy: '{names} ended the run', historyRevision: 'Revision {n}', historyActor: 'By', historyOwnerLabel: 'Owners',
  historyOperation: 'Action', historyTaskTitle: 'Task name', historyState: 'Status', historyUnknown: 'Not recorded', historyRaw: 'Original changes',
  historyCreateOp: 'Create', historyDispatchOp: 'Dispatch', historyUpdateOp: 'Update', historyAssignOp: 'Assign', historySplitOp: 'Split',
  historyMergeOp: 'Merge', historyReopenOp: 'Reopen', historySettleOp: 'Settle', historyEventTask: 'View related task',
  historyEventsCount: '{n} activity records',
}

const statuses = {
  pending: 'historyPending', running: 'historyRunning', blocked: 'historyBlocked', completed: 'historyCompleted',
  cancelled: 'historyCancelled', merged: 'historyMerged',
} as const satisfies Record<TaskStatus, Label>
const stateLabels = {
  pending: 'boardPending', running: 'boardOngoing', blocked: 'boardBlocked', completed: 'boardCompleted',
  cancelled: 'boardCancelled', merged: 'boardMerged',
} as const satisfies Record<TaskStatus, Label>
const operations = {
  create: 'historyCreateOp', dispatch: 'historyDispatchOp', update: 'historyUpdateOp', assign: 'historyAssignOp', split: 'historySplitOp',
  merge: 'historyMergeOp', reopen: 'historyReopenOp', settle: 'historySettleOp',
} as const
const outcomes = { passed: 'boardPassed', failed: 'boardFailed', unknown: 'boardUnknown' } as const
const format = (t: Translate, key: Label, values: Record<string, string | number>) =>
  t(key).replace(/\{(\w+)\}/g, (match, name: string) => Object.hasOwn(values, name) ? String(values[name]) : match)

function historicalName(view: SessionView, t: Translate, id: string) {
  if (id === view.session.id) return t('coordinator')
  // Stored dispatch identities are stable. Do not substitute live state or the current task title.
  const names = view.session.tasks?.agentNames
  return names && Object.hasOwn(names, id) ? names[id] : id
}

function changeText(change: TaskChange, actor: string | undefined, name: (id: string) => string, t: Translate) {
  const names = (ids: string[]) => ids.map(name).join(', ')
  switch (change.kind) {
    case 'created': return t('historyCreated')
    case 'recorded': return t('historyRecorded')
    case 'dispatch': return format(t, 'historyDispatch', { names: names(change.ids) })
    case 'startedRun': return format(t, 'historyRunStarted', { names: names(change.ids) })
    case 'owners': return change.added.length && change.removed.length
      ? format(t, 'historyTransfer', { from: names(change.removed), names: names(change.added) })
      : format(t, change.added.length ? 'historyOwners' : 'historyUnassign', { names: names(change.added.length ? change.added : change.removed) })
    case 'phase': return change.from === undefined ? format(t, 'historyStarted', { phase: change.to })
      : format(t, 'historyPhase', { from: change.from, phase: change.to })
    case 'phaseRecorded': return format(t, 'historyPhaseRecorded', { phase: change.to })
    case 'status': return t(statuses[change.status])
    case 'reopened': return t('historyReopened')
    case 'resumed': return t('historyResumed')
    case 'title': return format(t, 'historyTitle', { title: change.title })
    case 'note': return t('historyNote')
    case 'progress': return change.progress === undefined ? t('historyProgressCleared') : format(t, 'historyProgress', { n: change.progress })
    case 'dependencies': return t('historyDependencies')
    case 'parent': return t('historyParent')
    case 'scope': return t('historyScope')
    case 'blockers': return t('historyBlockers')
    case 'split': return format(t, 'historySplit', { n: change.count })
    case 'child': return format(t, 'historyChild', { n: change.count })
    case 'merge': return format(t, 'historyMerge', { n: change.count })
    case 'completedBy': return change.ids.length === 1 && change.ids[0] === actor ? t('historyPartDone')
      : format(t, 'historyPartDoneBy', { names: names(change.ids) })
    case 'settled': return change.ids.length === 1 && change.ids[0] === actor ? t('historyRunEnded')
      : format(t, 'historyRunEndedBy', { names: names(change.ids) })
  }
}

function displayTime(timestamp: number) {
  const d = new Date(timestamp)
  if (!Number.isFinite(d.getTime())) return undefined
  const pad = (value: number) => String(value).padStart(2, '0')
  const clock = [d.getHours(), d.getMinutes(), d.getSeconds()].map(pad).join(':')
  const date = [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(pad).join('-')
  return { clock, full: date + ' ' + clock, iso: d.toISOString() }
}

const snapshotKeys = [
  'kind', 'title', 'parentId', 'status', 'owners', 'dependsOn', 'note', 'phase', 'phaseBy', 'progress', 'mergedInto', 'runs', 'doneBy', 'blockedBy', 'scopeVersion',
] as const satisfies readonly (keyof TaskNode)[]

function originalChanges({ task, previous, action, reportedPhase, related }: TaskVersion) {
  const fields = Object.fromEntries(snapshotKeys.flatMap(key => {
    const before = previous?.[key], after = task[key]
    return JSON.stringify(before) === JSON.stringify(after) ? [] : [[key, { before, after }]]
  }))
  return { taskId: task.id, action, reportedPhase, fields, related: related?.filter(node => node.id !== task.id).map(({ id, title, version }) => ({ id, title, version })) }
}

interface SessionHistoryProps {
  t: Translate; view: SessionView; now: number; openTask(id: string): void
}
interface TaskHistoryProps extends SessionHistoryProps { row: TaskRow }

export function createBoardHistory(React: typeof import('react')) {
  const h = React.createElement
  const useExpand = () => {
    const [open, setOpen] = React.useState(false)
    return { open, onToggle: (event: SyntheticEvent<HTMLDetailsElement>) => setOpen(event.currentTarget.open) }
  }
  const time = (at: number, exact = false) => {
    const stamp = displayTime(at)
    return stamp && h('time', { className: 'nx-history-time', dateTime: stamp.iso, title: stamp.full }, exact ? stamp.full : stamp.clock)
  }

  function Revision({ version, name, t }: { version: TaskVersion; name(id: string): string; t: Translate }) {
    const { open, onToggle } = useExpand()
    const { task, at, revision, actorId, action, previous } = version
    const operation = action && Object.hasOwn(operations, action) ? t(operations[action as keyof typeof operations]) : action
    const changes = open ? originalChanges(version) : undefined
    return h('li', { className: 'nx-history-revision' },
      h('div', { className: 'nx-history-revision-head' },
        h('span', null, `v${task.version}`, ' · ', format(t, 'boardRound', { n: task.turn }), ' · ', format(t, 'historyRevision', { n: revision })), time(at, true)),
      h('dl', { className: 'nx-history-meta' },
        operation && h(React.Fragment, null, h('dt', null, t('historyOperation')), h('dd', null, operation)),
        h('dt', null, t('historyTaskTitle')), h('dd', null, task.title),
        h('dt', null, t('historyState')), h('dd', null, t(stateLabels[task.status])),
        h('dt', null, t('historyActor')), h('dd', { title: actorId }, actorId ? name(actorId) : t('historyUnknown')),
        h('dt', null, t('historyOwnerLabel')), h('dd', { title: task.owners.join(', ') }, task.owners.map(name).join(', '))),
      previous?.note !== task.note && task.note && h('p', { className: 'nx-history-note' }, task.note),
      h('details', { className: 'nx-history-raw', onToggle }, h('summary', null, t('historyRaw')),
        changes && h('pre', null, JSON.stringify(changes, null, 2))))
  }

  function Entry({ entry, name, t }: { entry: TaskActivityRow; name(id: string): string; t: Translate }) {
    const { open, onToggle } = useExpand()
    const { version, changes, revisions } = entry
    const actor = version.actorId
    return h('li', null, h('details', { className: 'nx-history-entry', onToggle },
      h('summary', { className: 'nx-history-line' },
        h('span', { className: 'nx-history-description' }, actor && h('b', { title: actor }, name(actor)), actor && ' ',
          changes.map(change => changeText(change, actor, name, t)).join(' · ')), time(version.at)),
      open && h('ol', { className: 'nx-history-revisions' }, revisions.map(item => h(Revision, { key: item.revision, version: item, name, t })))))
  }

  function TaskHistory({ t, view, row }: TaskHistoryProps) {
    const events = view.session.activity.events
    const entries = React.useMemo(() => taskActivity(row.rounds.flatMap(round => round.versions), events), [row.rounds, events])
    const name = (id: string) => historicalName(view, t, id)
    return h('section', { className: 'nx-history-task', 'aria-label': t('historyTask') }, h('h3', null, t('historyTask')),
      entries.length ? h('ol', { className: 'nx-history-list' }, entries.map(entry => h(Entry, { key: entry.version.revision, entry, name, t })))
        : h('p', { className: 'nx-history-muted' }, t('historyEmpty')))
  }

  function SessionHistory({ t, view, now, openTask }: SessionHistoryProps) {
    const { open, onToggle } = useExpand()
    const { events } = view
    if (!events.length) return null
    const visible = new Set<string>()
    function visit(rows: TaskRow[]) { for (const row of rows) { visible.add(row.task.id); visit(row.children) } }
    if (open) visit(view.rows)
    return h('details', { className: 'nx-history-session', onToggle },
      h('summary', null, t('historySession'), ' · ', format(t, 'historyEventsCount', { n: events.length })),
      open && h('ol', { className: 'nx-history-session-events' }, [...events].reverse().map((event, index) => {
        const outcome = event.end === undefined ? t('boardRunning') : event.outcome && (event.verification || event.outcome !== 'passed')
          ? t(outcomes[event.outcome]) : undefined
        const taskId = event.taskId && visible.has(event.taskId) ? event.taskId : undefined
        const details = [event.phase, outcome, elapsed(Math.max(0, (event.end ?? now) - event.start))].filter(Boolean).join(' · ')
        return h('li', { className: 'nx-history-line', key: `${event.start}:${event.agentId}:${index}` },
          h('div', { className: 'nx-history-description' }, h('b', null, historicalName(view, t, event.agentId)), ' ', event.label || event.tool,
            h('p', { className: 'nx-history-muted' }, details), taskId && h('button', { type: 'button', className: 'nx-history-link',
              onClick: () => openTask(taskId) }, t('historyEventTask'))), time(event.start))
      })))
  }

  return { TaskHistory, SessionHistory }
}

export const css = [
  '.nx-history-task,.nx-history-session{min-width:0}.nx-history-task h3{margin:0 0 8px;font-size:13px;font-weight:600}.nx-history-muted{margin:3px 0;color:var(--dsw-alias-label-secondary)}',
  '.nx-history-list,.nx-history-revisions,.nx-history-session-events{list-style:none;margin:0;padding:0}.nx-history-list>li{position:relative;padding-inline-start:16px}.nx-history-list>li::before{content:"";position:absolute;inset-block:0;inset-inline-start:3px;border-inline-start:1px solid var(--dsw-alias-border-l2)}.nx-history-list>li:first-child::before{inset-block-start:14px}.nx-history-list>li:last-child::before{inset-block-end:calc(100% - 14px)}',
  '.nx-history-list>li::after{content:"";position:absolute;inset-block-start:11px;inset-inline-start:0;width:7px;height:7px;border-radius:50%;background:var(--dsw-alias-label-secondary)}.nx-history-list>li:first-child::after{background:var(--dsw-alias-state-business-primary)}',
  '.nx-history-line{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:baseline;gap:3px 12px;padding:5px 0;min-width:0}.nx-history-entry>summary{cursor:pointer;list-style:none;border-radius:4px}.nx-history-entry>summary::-webkit-details-marker{display:none}.nx-history-entry>summary::marker{content:""}.nx-history-entry>summary:hover .nx-history-description{text-decoration:underline;text-underline-offset:3px}.nx-history-entry[open]>summary .nx-history-description{font-weight:500}',
  '.nx-history-description{overflow-wrap:anywhere;min-width:0}.nx-history-description b{font-weight:600}.nx-history-time{white-space:nowrap;color:var(--dsw-alias-label-secondary);font-size:11px;font-variant-numeric:tabular-nums;justify-self:end}.nx-history-entry>summary:focus-visible,.nx-history-raw>summary:focus-visible,.nx-history-session>summary:focus-visible,.nx-history-link:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}',
  '.nx-history-entry>summary .nx-history-description::after{content:"";display:inline-block;width:4px;height:4px;margin-inline-start:6px;border-inline-end:1px solid var(--dsw-alias-label-secondary);border-block-end:1px solid var(--dsw-alias-label-secondary);transform:rotate(-45deg);vertical-align:2px}.nx-history-entry[open]>summary .nx-history-description::after{transform:rotate(45deg);vertical-align:3px}',
  '.nx-history-revisions{padding:3px 0 6px}.nx-history-revision{border-inline-start:1px solid var(--dsw-alias-border-l2);padding:5px 8px;margin:2px 0 6px}.nx-history-revision-head{display:flex;justify-content:space-between;flex-wrap:wrap;gap:2px 10px;font-weight:500}.nx-history-meta{display:grid;grid-template-columns:auto minmax(0,1fr);gap:2px 7px;margin:4px 0}.nx-history-meta dt{color:var(--dsw-alias-label-secondary)}.nx-history-meta dd{margin:0;overflow-wrap:anywhere}.nx-history-note{white-space:pre-wrap;overflow-wrap:anywhere;margin:6px 0}',
  '.nx-history-raw>summary,.nx-history-session>summary{cursor:pointer;color:var(--dsw-alias-label-secondary);padding:3px 0}.nx-history-raw pre{box-sizing:border-box;max-height:180px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;margin:4px 0;padding:6px 8px;background:var(--dsw-alias-bg-module-platform);border-radius:4px;font-size:11px}',
  '.nx-history-session{margin:8px 0 1px}.nx-history-session-events>li+li{border-top:1px solid var(--dsw-alias-border-l2)}.nx-history-link{font:inherit;color:var(--dsw-alias-state-business-primary);background:none;border:0;cursor:pointer;padding:2px 0}.nx-history-link:hover{text-decoration:underline}',
].join('\n')
