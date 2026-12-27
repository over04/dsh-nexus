import type { MouseEvent, PointerEvent, ReactNode } from 'react'
import type { TaskStatus } from '../tasks.ts'
import { atlasTree } from './board-atlas.ts'
import type { AtlasSource } from './board-atlas.ts'
import { atlasPath, layoutAtlas } from './board-atlas-layout.ts'
import type { AtlasBox } from './board-atlas-layout.ts'
import { elapsed, workerLabel } from './board-data.ts'
import type { SessionView, TaskRow } from './board-data.ts'
import type { BoardTarget } from './board-records.ts'
import type { Translate } from './models.ts'
export { css } from './board-atlas-style.ts'

export const zh = {
  atlasTitle: '代理与任务树', atlasWorker: '子代理 {n}', atlasGroup: '任务组', atlasDirect: '直属任务',
  atlasUnassigned: '未分配', atlasCount: '{done}/{total} 项', atlasExpand: '展开分支', atlasCollapse: '折叠分支',
}
export const en: Record<keyof typeof zh, string> = {
  atlasTitle: 'Agents and tasks', atlasWorker: 'Agent {n}', atlasGroup: 'Task group', atlasDirect: 'Direct task',
  atlasUnassigned: 'Unassigned', atlasCount: '{done}/{total} tasks', atlasExpand: 'Expand branch', atlasCollapse: 'Collapse branch',
}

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

interface TreeProps extends AtlasSource {
  t: Translate; collapsed: ReadonlySet<string>; toggle(key: string): void; selected?: BoardTarget
  openTask(id: string, trigger?: HTMLElement): void; openAgent(id: string, trigger?: HTMLElement): void
}

const workerStates = { running: 'boardRunning', completed: 'boardCompleted', aborted: 'boardAborted', error: 'boardError',
  'max-tokens': 'boardLimit', refusal: 'boardRefusal' } as const
const icons = {
  agent: 'M5.4 5a2.6 2.6 0 1 0 5.2 0 2.6 2.6 0 1 0-5.2 0M2.7 14a5.3 4.5 0 0 1 10.6 0',
  group: 'M1.5 4V3a1 1 0 0 1 1-1h4l2 2h5a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1zM2 6.5h12',
  arrow: 'M3 6l5 5 5-5', completed: 'M2.7 8.1 6.4 11.6 13.4 4', running: 'M8 2.2A5.8 5.8 0 0 1 13.8 8',
  pending: 'M8 4v4l2 1', blocked: 'M8 4v4m0 2.5v.5', cancelled: 'm5.5 5.5 5 5m0-5-5 5', merged: 'M5 4v5a2 2 0 0 0 2 2h4m-2-2 2 2-2 2',
}

export function createTaskTree(React: typeof import('react')) {
  const h = React.createElement
  function icon(name: keyof typeof icons) {
    return h('svg', { width: 13, height: 13, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor',
      strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
    (name === 'pending' || name === 'blocked' || name === 'running') && h('circle', { cx: 8, cy: 8, r: 5.8, opacity: name === 'running' ? .25 : 1 }),
    h('path', { d: icons[name] }))
  }
  function line(...items: ReactNode[]) { return h('span', { className: 'nx-atlas-line' }, ...items) }
  function heading(mark: ReactNode, role: string, state: string) {
    return line(h('strong', null, mark, h('span', { className: 'nexus-truncate' }, role)), h('small', null, state))
  }

  function Tree({ t, view, now, sort, collapsed, toggle, fullRows, openTask, openAgent, phase, selected }: TreeProps) {
    const host = React.useRef<HTMLDivElement>(null)
    const [width, setWidth] = React.useState(0)
    const [hover, setHover] = React.useState<string>()
    const [focus, setFocus] = React.useState<string>()
    React.useLayoutEffect(() => {
      const element = host.current
      if (!element) return
      const measure = () => setWidth(element.clientWidth)
      measure()
      const observer = new ResizeObserver(measure)
      observer.observe(element)
      return () => observer.disconnect()
    }, [])
    const root = React.useMemo(() => atlasTree({ view, fullRows, now, sort, phase }), [view, fullRows, now, sort, phase])
    const { boxes, height } = React.useMemo(() => layoutAtlas(root, width, collapsed), [root, width, collapsed])
    const path = new Set<string>()
    for (let box = boxes.find(item => item.node.key === (hover ?? focus)); box; box = box.parent) path.add(box.node.key)

    function wire({ node, wire, x, y }: AtlasBox) {
      const d = atlasPath(wire)
      return h('g', { key: node.key, 'data-edge': node.key, 'data-active': node.active, 'data-hot': path.has(node.key) },
        h('path', { d }), node.active && h('path', { className: 'nx-atlas-flow', d }),
        h('polygon', { points: `${x - 3.25},${y - 6} ${x + 3.25},${y - 6} ${x},${y}` }))
    }
    function card({ node, parent, x, y, width, height, paired }: AtlasBox) {
      const { title, key, id, kind } = node
      const agent = kind === 'main' || kind === 'worker'
      const picked = selected?.id === id && selected.kind === (agent ? 'agent' : 'task')
      const expandable = node.children.length > 0 && kind !== 'main'
      const expanded = !collapsed.has(key)
      const name = h('span', { className: 'nx-atlas-name' }, title)
      let status: string, label: string, body: ReactNode
      if (node.kind === 'main') {
        const count = t('atlasCount').replace('{done}', String(node.done)).replace('{total}', String(node.total))
        status = node.active ? 'running' : 'idle'
        label = [t('coordinator'), title, count].join(' · ')
        body = h(React.Fragment, null, heading(icon('agent'), t('coordinator'), count), line(name))
      } else if (node.kind === 'worker') {
        status = node.worker.status
        const role = workerLabel(t('atlasWorker'), node.ordinal)
        const state = t(workerStates[node.worker.status]), time = elapsed(node.time)
        label = [role, title, state, phase, time].filter(Boolean).join(' · ')
        body = h(React.Fragment, null, heading(icon('agent'), role, state), line(name, h('time', null, time)))
      } else {
        const { row } = node, { task } = row
        status = task.status
        const state = t(task.status === 'running' ? 'boardRunning' : taskStates[task.status])
        const owners = task.owners.map(view.name).join(' · ') || t('atlasUnassigned')
        if (node.kind === 'group') {
          const count = row.children.length ? `${row.done}/${row.total}` : state
          label = [t('atlasGroup'), title, owners, state, row.children.length ? count : ''].filter(Boolean).join(' · ')
          body = line(icon('group'), name, h('small', null, count))
        } else {
          const mark = icon(task.status), time = h('time', null, elapsed(node.time))
          const role = node.direct ? t('atlasDirect') : owners
          label = [role, title, state, phase, elapsed(node.time)].filter(Boolean).join(' · ')
          body = node.direct || node.showOwners ? h(React.Fragment, null, heading(mark, role, state), line(name, time))
            : paired ? h(React.Fragment, null, name, line(mark, time)) : line(mark, name, time)
        }
      }
      return h('div', { key, className: 'nx-atlas-hub', 'data-key': key, 'data-parent': parent?.node.key,
        'data-expandable': expandable, style: { left: x - width / 2, top: y, width, height },
        onPointerEnter: (event: PointerEvent<HTMLDivElement>) => { if (event.pointerType !== 'touch') setHover(key) },
        onPointerLeave: () => setHover(undefined), onFocus: () => setFocus(key), onBlur: () => setFocus(undefined) },
      h('button', { type: 'button', className: 'nx-atlas-node', title, 'aria-label': label, 'aria-haspopup': 'dialog',
        'data-agent-id': agent ? id : undefined, 'data-task-id': agent ? undefined : id, 'data-kind': kind,
        'data-paired': paired, 'data-status': status, 'data-active': node.active, 'data-hot': path.has(key), 'aria-current': picked,
        onClick: (event: MouseEvent<HTMLButtonElement>) => (agent ? openAgent : openTask)(id, event.currentTarget) }, body),
      expandable && h('button', { type: 'button', className: 'nx-atlas-toggle', 'aria-expanded': expanded,
        'aria-label': t(expanded ? 'atlasCollapse' : 'atlasExpand') + ' · ' + title, onClick: () => toggle(key) }, icon('arrow')))
    }
    const priority = ({ node }: AtlasBox) => Number(node.active) + 2 * Number(path.has(node.key))
    return h('div', { className: 'nx-atlas', role: 'group', 'aria-label': t('atlasTitle'), ref: host, style: { height } },
      h('svg', { className: 'nx-atlas-wires', 'aria-hidden': true, width: '100%', height: '100%' },
        boxes.filter(box => box.parent).sort((a, b) => priority(a) - priority(b)).map(wire)), boxes.map(card))
  }
  return { Tree }
}
