import type { CSSProperties, MouseEvent, ReactElement } from 'react'
import type { TaskStatus } from '../tasks.ts'
import { elapsed, finalTask, taskTime } from './board-data.ts'
import type { SessionView, TaskRow } from './board-data.ts'
import type { Translate } from './models.ts'

export const taskStates = { pending: 'boardPending', running: 'boardOngoing', blocked: 'boardBlocked', completed: 'boardCompleted',
  cancelled: 'boardCancelled', merged: 'boardMerged' } as const satisfies Record<TaskStatus, Parameters<Translate>[0]>

export function findTask(rows: readonly TaskRow[], id: string): TaskRow | undefined {
  for (const row of rows) {
    if (row.task.id === id) return row
    const nested = findTask(row.children, id)
    if (nested) return nested
  }
}

export function countTasks(rows: readonly TaskRow[]): number {
  return rows.reduce((total, row) => total + 1 + countTasks(row.children), 0)
}

export function taskPhases(row: TaskRow, view: SessionView) {
  const names = new Set(view.session.config?.phases.map(phase => phase.name))
  const current = [...new Set(row.runningPhases.map(report => report.phase).filter(name => names.has(name)))]
  const fallback = row.task.status === 'running' && row.task.phase
  return current.length ? current : fallback && names.has(fallback) ? [fallback] : []
}

interface TreeProps {
  t: Translate; view: SessionView; now: number; sort: string
  collapsed: ReadonlySet<string>; toggle(id: string): void
  openTask(id: string, trigger: HTMLButtonElement): void; fullRows: TaskRow[]
}

const statusIcons: Record<TaskStatus, string> = {
  pending: 'M8 4v4l2 1', running: 'M8 4v4l2 1', blocked: 'M8 4v4m0 2.5v.5',
  completed: 'm4.5 8 2.2 2.2 4.8-5', cancelled: 'm5.5 5.5 5 5m0-5-5 5', merged: 'M5 4v5a2 2 0 0 0 2 2h4m-2-2 2 2-2 2',
}

export function createTaskTree(React: typeof import('react')) {
  const h = React.createElement
  function Status({ status, t }: { status: TaskStatus; t: Translate }) {
    return h('span', { className: 'nx-task-status', 'data-status': status, title: t(taskStates[status]) },
      h('span', { className: 'nexus-sr-only' }, t(taskStates[status])),
      h('svg', { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor',
        strokeWidth: 1.3, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
      h('circle', { cx: 8, cy: 8, r: 6 }), h('path', { d: statusIcons[status] })))
  }
  function Tree({ t, view, now, sort, collapsed, toggle, openTask, fullRows }: TreeProps) {
    const unfiltered = new Map<string, TaskRow>()
    function index(rows: TaskRow[]) {
      for (const row of rows) { unfiltered.set(row.task.id, row); index(row.children) }
    }
    index(fullRows)
    const unfilteredTime = (row: TaskRow) => taskTime(unfiltered.get(row.task.id) ?? row, now)
    function branches(rows: TaskRow[], depth: number): ReactElement {
      const ordered = sort === 'updated' ? [...rows].sort((a, b) => b.task.updatedAt - a.task.updatedAt)
        : sort === 'time' ? [...rows].sort((a, b) => unfilteredTime(b) - unfilteredTime(a)) : rows
      return h('ol', { className: 'nx-tree', 'aria-label': depth ? undefined : t('boardTasks') }, ordered.map(row => {
        const { task, children } = row
        const goal = task.kind === 'goal'
        const full = unfiltered.get(task.id) ?? row
        const expanded = children.length > 0 && !collapsed.has(task.id)
        const goalStats = goal && full.children.length > 0 ? full : { done: 0, total: 0, progress: 0 }
        const owners = task.owners.map(view.name).join(' · ')
        const phases = taskPhases(full, view).join(' · ')
        const spent = elapsed(taskTime(full, now))
        return h('li', { key: task.id, className: 'nx-node' },
          h('div', { className: goal ? 'nx-task nx-goal' : 'nx-task', 'data-status': task.status, 'data-final': finalTask(task),
            style: { '--nx-depth': Math.min(depth, 4) } as CSSProperties },
            h('button', { type: 'button', className: 'nx-task-name', title: task.title, 'data-task-id': task.id,
              onClick: (event: MouseEvent<HTMLButtonElement>) => openTask(task.id, event.currentTarget) },
            h('span', { className: 'nx-task-primary' }, h(Status, { status: task.status, t }),
              h('span', { className: 'nexus-truncate nx-task-title' }, task.title)),
            goal ? h('span', { className: 'nx-goal-progress' },
              h('progress', { value: goalStats.progress, max: 100, 'aria-label': t('boardProgress') }),
              h('span', { className: 'nx-task-time', 'aria-label': t('boardTaskCompletion').replace('{done}', String(goalStats.done))
                .replace('{total}', String(goalStats.total)) }, `${goalStats.done}/${goalStats.total}`))
              : h('span', { className: 'nx-task-meta' },
                h('span', { className: 'nexus-truncate nx-task-assignee', title: owners }, owners),
                h('span', { className: 'nexus-truncate nx-task-phase', title: phases }, phases),
                h('span', { className: 'nx-task-time' }, spent))),
            children.length > 0 && h('button', { type: 'button', className: 'nx-branch-toggle', 'aria-expanded': expanded,
              'aria-label': t(expanded ? 'boardCollapseTask' : 'boardExpandTask') + ' · ' + task.title,
              onClick: () => toggle(task.id) },
              h('i', { className: 'nx-angle', 'data-down': expanded, 'aria-hidden': true }))),
          expanded && branches(children, depth + 1))
      }))
    }
    return branches(view.rows, 0)
  }
  return { Tree, Status }
}
