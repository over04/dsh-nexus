import type { ReactNode } from 'react'
import type { BoardControls } from './board.ts'
import { createBoardExplorer, explorerAgents, statuses } from './board-explorer.ts'
import { createCharts, clock, phaseTone } from './board-charts.ts'
import { elapsed, finalTask, selectFiles, taskTime } from './board-data.ts'
import type { SessionView, TaskRow } from './board-data.ts'
import { assignedTasks, currentAssignment } from './board-records.ts'
import type { BoardTarget, createDrafts } from './board-records.ts'
import { createRecords, zh as recordZh, en as recordEn } from './board-discussion.ts'
import { findTask, taskStates } from './board-tree.ts'
import { createWorkCard } from './cards.ts'
import type { Translate } from './models.ts'
import { createBoardHistory } from './task-activity-view.ts'
export { css } from './board-detail-style.ts'

export const zh = { ...recordZh, nodeTask: '任务', nodeGroup: '任务组', nodeChildren: '下级任务', nodeDirect: '直属任务',
  nodeCurrent: '当前任务', nodePast: '历史任务', nodeRuns: '运行记录', nodeUpdated: '更新于',
  nodeShowTitle: '展开标题', nodeHideTitle: '收起标题', nodeHistory: '历史记录',
  nodeWorkers: '子代理', nodeAssigned: '分配任务', nodeDelegator: '派发方', nodeParent: '上级', boardSession: '会话' }
export const en: Record<keyof typeof zh, string> = { ...recordEn, nodeTask: 'Task', nodeGroup: 'Task group', nodeChildren: 'Subtasks', nodeDirect: 'Direct tasks',
  nodeCurrent: 'Current task', nodePast: 'Past tasks', nodeRuns: 'Run history', nodeUpdated: 'Updated',
  nodeShowTitle: 'Show full title', nodeHideTitle: 'Collapse title', nodeHistory: 'History',
  nodeWorkers: 'Subagents', nodeAssigned: 'Assigned tasks', nodeDelegator: 'Delegated by', nodeParent: 'Parent', boardSession: 'Session' }

interface DetailProps {
  t: Translate; view: SessionView; target: BoardTarget; row?: TaskRow; now: number; controls?: BoardControls
  drill(next: BoardTarget): void; visitDecision?(): void; drafts: ReturnType<typeof createDrafts>
}

export function createNodeDetail(React: typeof import('react')) {
  const h = React.createElement
  const Card = createWorkCard(React)
  const { RelatedFiles, Files } = createBoardExplorer(React)
  const { TaskHistory, SessionHistory } = createBoardHistory(React)
  const { Donut, FilePie } = createCharts(React)
  const { Notes, Discussion } = createRecords(React)

  function Stop({ id, controls, t }: { id: string; controls: BoardControls; t: Translate }) {
    const [state, setState] = React.useState<'busy' | 'failed'>()
    async function stop() {
      if (state === 'busy') return
      setState('busy')
      try { await controls.stop(id); setState(undefined) } catch { setState('failed') }
    }
    return h(React.Fragment, null, h('button', { type: 'button', className: 'nx-node-stop', disabled: state === 'busy', onClick: stop },
      t(state === 'busy' ? 'boardStopping' : 'boardStop')), state === 'failed' && h('span', { role: 'alert' }, t('boardStopError')))
  }

  function Title({ text, t, open }: { text: string; t: Translate; open?(): void }) {
    const ref = React.useRef<HTMLSpanElement>(null)
    const titleId = React.useId()
    const [expanded, setExpanded] = React.useState(false)
    const [clipped, setClipped] = React.useState(false)
    React.useLayoutEffect(() => {
      const el = ref.current!
      if (expanded) return
      const measure = () => setClipped(el.scrollHeight > el.clientHeight + 1)
      measure()
      const observer = new ResizeObserver(measure)
      observer.observe(el)
      return () => observer.disconnect()
    }, [text, expanded])
    const label = h('span', { className: 'nx-title-text', id: titleId, ref, 'data-expanded': expanded }, text)
    return h('div', { className: 'nx-node-title' },
      h('h2', null, open ? h('button', { type: 'button', onClick: open }, label, h('i', { className: 'nx-angle', 'aria-hidden': true })) : label),
      (clipped || expanded) && h('button', { type: 'button', className: 'nx-title-toggle', 'aria-controls': titleId,
        'aria-expanded': expanded, onClick: () => setExpanded(!expanded) }, t(expanded ? 'nodeHideTitle' : 'nodeShowTitle')))
  }

  function section(title: string, body: ReactNode, meta?: ReactNode) {
    return h('section', { className: 'nx-node-part' }, h('h3', { className: 'nx-node-heading' }, title, meta), body)
  }
  function dot(status: string) {
    return h('span', { className: 'nx-node-mark', 'data-state': status, 'aria-hidden': true }, status === 'completed' ? '✓' : '')
  }
  return function Detail({ t, view, target, row, now, controls, drill, visitDecision, drafts }: DetailProps) {
    const { session } = view
    const { id, kind } = target
    const main = kind === 'agent' && id === session.id
    const sub = kind === 'agent' && !main
    const worker = sub ? view.workers.find(w => w.id === id) : undefined
    const agents = React.useMemo(() => explorerAgents(view, now), [view, now])
    const agent = kind === 'agent' ? agents.find(a => a.id === id) : undefined
    const current = React.useMemo(() => sub ? currentAssignment(view, id) : undefined, [sub, view, id])
    const { items, past, runs } = React.useMemo(() => {
      const all = row ? row.children : assignedTasks(view.rows, id)
      if (!sub) return { items: all, past: [], runs: [] }
      const remaining = all.filter(item => item !== current?.row)
      return { items: remaining.filter(item => !finalTask(item.task)), past: remaining.filter(item => finalTask(item.task)),
        runs: (view.runs.get(id) ?? []).filter(run => run.endedAt !== undefined).reverse() }
    }, [view, id, row, sub, current])
    const events = React.useMemo(() => row?.events ?? view.events.filter(e => e.agentId === id), [row, view.events, id])
    const files = React.useMemo(() => row?.files ?? (main ? view.files : selectFiles(view.files, f => f.agentId === id)), [main, row, view.files, id])
    if (kind === 'task' && !row) return h('p', { className: 'nx-empty', role: 'status' }, t('boardTaskMissing'))
    const title = row?.task.title || (main ? session.title : view.name(id))
    const status = row?.task.status ?? agent?.status ?? 'idle'
    const from = row?.task.createdAt ?? worker?.startedAt ?? (main ? session.activity.startedAt : undefined)
    const to = status === 'running' ? now : row?.task.updatedAt ?? worker?.endedAt
    const openTask = (taskId: string) => drill({ kind: 'task', id: taskId })
    function link(kind: BoardTarget['kind'], id: string) {
      const text = kind === 'agent' ? view.name(id) : findTask(view.rows, id)?.task.title
      return text && h('button', { key: id, type: 'button', className: 'nx-node-link', onClick: () => drill({ kind, id }) }, text, ' ↗')
    }
    function links(label: string, kind: BoardTarget['kind'], ids: string[]) {
      return ids.length > 0 && h('span', { className: 'nx-node-links' }, label, ids.map(id => link(kind, id)))
    }
    function taskLink(item: TaskRow) {
      const { task } = item
      const time = elapsed(taskTime(item, now))
      return h('button', { key: task.id, className: 'nx-node-row', type: 'button', 'data-state': task.status,
        'aria-label': [task.title, t(taskStates[task.status]), time].join(' · '), onClick: () => openTask(task.id) },
        dot(task.status), h('span', null, task.title), h('time', null, time), '›')
    }
    const task = current?.row.task
    const parent = current?.parent?.task
    const value = current && (current.row.children.length || task?.status === 'completed' ? current.row.progress : task?.progress)
    const publications = session.cards?.filter(card => row ? card.taskId === id : card.authorId === id) ?? []
    const done = items.reduce((sum, item) => sum + item.done, 0)
    const total = items.reduce((sum, item) => sum + item.total, 0)
    const progress = total ? Math.round(items.reduce((sum, item) => sum + item.total * item.progress, 0) / total) : 0
    const children = agents.filter(a => !a.main)
    return h('article', { className: `nx-detail nx-${kind}-detail`, 'aria-label': title,
      'data-task-id': row?.task.id, 'data-agent-id': kind === 'agent' ? id : undefined },
      h('div', { className: 'nx-node-intro' },
        h('div', { className: 'nx-subject' }, !sub && h(Title, { text: title, t }),
          h('span', { className: 'nx-status-chip', 'data-state': status }, t(row ? taskStates[row.task.status] : statuses[agent?.status ?? 'idle'])),
          current?.phase && h('span', { className: 'nx-node-phase' }, h('i', { className: 'nx-dot',
            style: { backgroundColor: phaseTone(current.phase, session.activity, session.config) } }), current.phase),
          from !== undefined && h('time', { title: new Date(from).toLocaleString() }, clock(from), to !== undefined && to >= from &&
            (' – ' + clock(to) + (sub ? ' · ' + elapsed(to - from) : '')))),
        sub && h('nav', { className: 'nx-node-path', 'aria-label': t('nodeParent') },
          h('button', { type: 'button', title: t('nodeDelegator'), onClick: () => drill({ kind: 'agent', id: session.id }) }, view.name(session.id)),
          parent && h(React.Fragment, null, h('i', { className: 'nx-angle', 'aria-hidden': true }),
            h('button', { type: 'button', title: parent.title, onClick: () => openTask(parent.id) }, parent.title))),
        current && task && h('section', { className: 'nx-node-current', 'data-task-id': task.id },
          h('div', { className: 'nx-node-heading' }, t('nodeCurrent'),
            task.status !== 'running' && h('span', { className: 'nx-status-chip', 'data-state': task.status }, t(taskStates[task.status])),
            h('span', { className: 'nx-node-progress' }, h('progress', { max: 100, value, 'aria-label': t('boardProgress') }),
              value !== undefined && `${value}%`)),
          h(Title, { key: task.id, text: task.title, t, open: () => openTask(task.id) }),
          h('div', { className: 'nx-node-update' }, h('time', { title: new Date(task.updatedAt).toLocaleString() },
            t('nodeUpdated'), ' ', clock(task.updatedAt)), current.note && h('span', { title: current.note }, current.note))),
        row && h('div', { className: 'nx-node-meta' },
          links(t('boardOwners'), 'agent', row.task.owners),
          row.task.parentId && links(t('nodeParent'), 'task', [row.task.parentId]),
          links(t('boardDepends'), 'task', row.task.dependsOn),
          row.task.mergedInto && links(t('boardMergedInto'), 'task', [row.task.mergedInto])),
        (main || worker) && (controls || visitDecision) && h('div', { className: 'nx-node-actions' },
          controls && h('button', { type: 'button', className: 'nx-node-link',
            onClick: main ? controls.visitSession : () => controls.visit(id) }, t('boardVisit'), ' ↗'),
          controls && worker?.status === 'running' && h(Stop, { key: id, t, id, controls }),
          visitDecision && main && h('button', { type: 'button', className: 'nx-node-link', onClick: visitDecision }, t('boardPendingDecision')))),
      items.length > 0 && section(t(row ? 'nodeChildren' : main ? 'nodeDirect' : 'nodeAssigned'), items.map(taskLink),
        total > 0 && h('span', { className: 'nx-node-progress' }, `${done} / ${total}`, h('progress', { max: 100, value: progress, 'aria-label': t('boardProgress') }), `${progress}%`)),
      main && children.length > 0 && section(t('nodeWorkers'), children.map(a => h('button', { key: a.id, type: 'button', className: 'nx-node-row',
        'data-state': a.status, onClick: () => drill({ kind: 'agent', id: a.id }) }, dot(a.status), h('span', null, a.name), h('time', null, elapsed(a.time)), '›')), h('small', null, children.length)),
      sub ? h('details', { className: 'nx-node-part nx-agent-history' }, h('summary', null, t('nodeHistory')),
        past.length > 0 && section(t('nodePast'), past.map(taskLink)),
        runs.length > 0 && section(t('nodeRuns'), runs.map(({ taskId, runId, startedAt, endedAt, title, status }) =>
          h(taskId ? 'button' : 'div', { key: runId ?? `${taskId}:${startedAt}`, className: 'nx-node-row nx-node-run', 'data-state': status,
            ...(taskId && { type: 'button', onClick: () => openTask(taskId) }) },
            h('time', { title: new Date(startedAt).toLocaleString() }, clock(startedAt), ' – ', clock(endedAt!)),
            h('span', { title }, title), h('span', null, t(statuses[status])), h('time', null, elapsed(endedAt! - startedAt))))),
        h(Notes, { t, view, target, drill })) : h(Notes, { t, view, target, drill }),
      h(Donut, { key: `${kind}:${id}`, t, view, events, now }),
      kind === 'agent' && h(Discussion, { key: id, t, view, target, controls, drafts, drill }),
      publications.map(({ id, card }) => h('div', { className: 'nx-node-part', key: id },
        h(Card, { t, template: card.template, data: { ...card.work, blocks: card.blocks } }))),
      files.length > 0 && h(React.Fragment, null, h(FilePie, { t, files }),
        h('details', { className: 'nx-node-part nx-node-files', key: id }, h('summary', null, t('boardFiles')),
          main ? h(Files, { t, views: [view], controls: () => controls, now, openTask: (_, task) => openTask(task) })
            : h(RelatedFiles, { t, view, files, openFile: controls?.openFile, openTask: (_, task) => openTask(task) }))),
      row && h('details', { className: 'nx-node-part nx-node-history', key: 'history:' + id }, h('summary', null, t('historyTask')),
        h(TaskHistory, { t, view, row, now, openTask })),
      main && h(SessionHistory, { t, view, now, openTask }))
  }
}
