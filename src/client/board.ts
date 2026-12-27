import type { ChangeEvent, KeyboardEvent, ReactNode } from 'react'
import type { BoardSession } from '../dashboard.ts'
import { phaseColor } from '../phases.ts'
import { activePhases, boardSources, projectSession } from './board-data.ts'
import type { SessionView } from './board-data.ts'
import { createCharts, phaseOrder, tones } from './board-charts.ts'
import { createTaskDetail } from './board-detail.ts'
import { createBoardExplorer, explorerAgents, explorerFiles, css as explorerCss, zh as explorerZh, en as explorerEn } from './board-explorer.ts'
import { countTasks, createTaskTree, findTask } from './board-tree.ts'
import { createBoardHistory, css as historyCss, zh as historyZh, en as historyEn } from './task-activity-view.ts'
import { css as layoutCss } from './board-style.ts'
import { zh as layoutZh, en as layoutEn } from './board-copy.ts'
import type { Translate } from './models.ts'

export const zh = { ...layoutZh, ...explorerZh, ...historyZh }
export const en: Record<keyof typeof zh, string> = { ...layoutEn, ...explorerEn, ...historyEn }
export const css = [layoutCss, explorerCss, historyCss].join('\n')

export interface BoardControls {
  stop(id: string): Promise<void>
  visit(id: string): void
  visitSession(): void
  openFile(path: string, line?: number): void
}

export interface BoardProps extends Omit<BoardSession, 'id' | 'title'>, BoardControls {
  t: Translate; sessionId?: string; title?: string; sessions?: BoardSession[]
  expand?(): void; expanded?: boolean; frame?(body: ReactNode): ReactNode
  open(): void; visitMain(id: string): void
}

const tabs = ['tasks', 'agents', 'files'] as const
type Tab = typeof tabs[number]
const tabLabels = { tasks: 'boardTasks', agents: 'boardAgentsTab', files: 'boardFilesTab' } as const
type Address = { sessionId: string; taskId: string }
const taskKey = (session: string, task: string) => JSON.stringify([session, task])

export function createBoard(React: typeof import('react')) {
  const h = React.createElement
  const { ring, Timeline } = createCharts(React)
  const { Tree } = createTaskTree(React)
  const { Agents, Files } = createBoardExplorer(React)
  const { SessionHistory } = createBoardHistory(React)
  const Detail = createTaskDetail(React)

  function icon(path: string) {
    return h('svg', { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor',
      strokeWidth: 1.3, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, h('path', { d: path }))
  }
  function Trigger({ activity, config, t, open }: BoardProps) {
    const running = activity.workers.filter(worker => worker.status === 'running').length
    const active = running || activity.events.some(event => event.end === undefined)
    const title = `${t('boardOpen')} · ${t('boardActiveCount').replace('{n}', String(running))}`
    return h('button', { type: 'button', className: 'nexus-action nexus-board-trigger', onClick: open, 'aria-label': title, title },
      ring(phaseOrder(activity, config), activity), h('i', { className: 'nx-dot', style: { backgroundColor: active ? tones.done : tones.muted } }), running)
  }

  function Anchor({ activity, config, t, open, tasks }: BoardProps) {
    const running = activity.workers.filter(worker => worker.status === 'running')
    const reports = activePhases(activity.events)
    if (!reports.length && !running.length) return null
    return h('button', { type: 'button', className: 'nexus-board-anchor', onClick: open, title: t('boardOpen') },
      ring(phaseOrder(activity, config), activity), h('strong', { className: 'nexus-truncate nx-anchor-title' }, t('boardTitle')),
      running.length > 0 && h('span', { className: 'nexus-truncate nx-anchor-count' }, t('boardActiveCount').replace('{n}', String(running.length))),
      reports.length ? h('span', { className: 'nx-anchor-phases' }, reports.map(({ agentId, taskId, phase, label, start }) => {
        const agent = activity.workers.find(worker => worker.id === agentId)?.name ?? t('coordinator')
        const title = tasks?.tasks.find(task => task.id === taskId)?.title || label
        return h('span', { key: `${agentId}:${taskId}:${start}`, className: 'nexus-truncate', title: `${agent} · ${phase} · ${title}` },
          h('span', { className: 'nx-phase-label' }, h('i', { className: 'nx-dot', style: { backgroundColor: phaseColor(phase) } }), phase), ' · ', reports.length > 1 && `${agent} · `, title)
      })) : h('span', { className: 'nexus-truncate nx-anchor-task', title: running[0].label }, running[0].label),
      icon('M4 12L12 4M5 4H12V11'))
  }

  function Board(props: BoardProps) {
    const { t, activity, tasks, config, cards, pendingDecision, cwd, sessionId, title, sessions, expand, expanded, frame } = props
    const sources = React.useMemo(() => boardSources({ activity, tasks, config, cards, pendingDecision, cwd, sessionId, sessions }, title || t('boardCurrent')),
      [activity, tasks, config, cards, pendingDecision, cwd, sessionId, title, sessions, t])
    const [tab, setTab] = React.useState<Tab>('tasks')
    const [route, navigate] = React.useState<Address>()
    const [ids, selectIds] = React.useState<string[]>([])
    const [query, search] = React.useState('')
    const [phase, choosePhase] = React.useState('')
    const [status, chooseStatus] = React.useState('')
    const [sort, chooseSort] = React.useState('')
    const [filterOpen, setFilterOpen] = React.useState(false)
    const [closed, setClosed] = React.useState<ReadonlySet<string>>(() => new Set())
    const [openedSessions, setOpenedSessions] = React.useState<ReadonlyMap<string, boolean>>(() => new Map())
    const uid = React.useId()
    const tabRefs = React.useRef(new Map<Tab, HTMLButtonElement>())
    const list = React.useRef<HTMLDivElement>(null)
    const detail = React.useRef<HTMLDivElement>(null)
    const backButton = React.useRef<HTMLButtonElement>(null)
    const origin = React.useRef<{ trigger?: HTMLElement; scroll: number; tab: Tab } | undefined>(undefined)
    const tabScroll = React.useRef<Record<Tab, number>>({ tasks: 0, agents: 0, files: 0 })
    const restoreTab = React.useRef(false)
    const all = React.useMemo(() => sources.map(session => projectSession(session, { query: '', phase: '', status: '' }, t('coordinator'))), [sources, t])
    const applicable = React.useMemo(() => all.filter(view => !ids.length || ids.includes(view.session.id)), [all, ids])
    const counts = React.useMemo(() => ({ tasks: applicable.reduce((sum, view) => sum + countTasks(view.rows), 0),
      agents: applicable.reduce((sum, view) => sum + explorerAgents(view, 0).length, 0),
      files: applicable.reduce((sum, view) => sum + explorerFiles(view.files, view.session.cwd).length, 0) }), [applicable])
    const phases = [...new Set(applicable.flatMap(({ session }) => session.config?.phases.map(item => item.name) ?? []))]
    const selectedPhase = phases.includes(phase) ? phase : ''
    const filtered = !!(query || selectedPhase || status)
    const shown = React.useMemo(() => filtered ? sources.filter(session => !ids.length || ids.includes(session.id))
      .map(session => projectSession(session, { query, phase: selectedPhase, status }, t('coordinator'))) : all,
    [sources, ids, filtered, query, selectedPhase, status, t, all])
    const listViews = shown.filter(view => view.match && (!ids.length || ids.includes(view.session.id)))
    const selectedView = route && all.find(view => view.session.id === route.sessionId)
    const selectedTask = route && selectedView && findTask(selectedView.rows, route.taskId)
    const [now, setNow] = React.useState(Date.now)
    const live = all.some(view => view.active || view.rows.some(row => hasRunning(row)))
    React.useEffect(() => {
      if (!live) return
      const tick = () => setNow(Date.now())
      tick()
      const timer = window.setInterval(tick, 1000)
      return () => window.clearInterval(timer)
    }, [live])
    React.useLayoutEffect(() => {
      if (route) {
        if (detail.current) detail.current.scrollTop = 0
        backButton.current?.focus({ preventScroll: true })
      } else if (origin.current && list.current) {
        const { trigger, scroll, tab: from } = origin.current
        list.current.scrollTop = scroll
        if (trigger?.isConnected && trigger.getClientRects().length) {
          trigger.focus({ preventScroll: true })
          const viewport = list.current.getBoundingClientRect(), item = trigger.getBoundingClientRect()
          if (item.top < viewport.top) list.current.scrollTop += item.top - viewport.top
          else if (item.bottom > viewport.bottom) list.current.scrollTop += item.bottom - viewport.bottom
        } else tabRefs.current.get(from)?.focus({ preventScroll: true })
        origin.current = undefined
      } else if (restoreTab.current && list.current) {
        list.current.scrollTop = tabScroll.current[tab]
        restoreTab.current = false
      }
    }, [route, tab])

    function hasRunning(row: SessionView['rows'][number]): boolean {
      return !!row.task.runs?.some(run => run.endedAt === undefined) || row.children.some(hasRunning)
    }
    function activate(next: Tab) {
      if (next !== tab && list.current) {
        tabScroll.current[tab] = list.current.scrollTop
        restoreTab.current = true
      }
      setTab(next)
    }
    function tabKey(event: KeyboardEvent<HTMLButtonElement>, current: Tab) {
      const index = tabs.indexOf(current)
      const rtl = event.currentTarget.ownerDocument.defaultView?.getComputedStyle(event.currentTarget).direction === 'rtl'
      const step = event.key === 'ArrowRight' ? (rtl ? -1 : 1) : event.key === 'ArrowLeft' ? (rtl ? 1 : -1) : 0
      const next = event.key === 'Home' ? tabs[0] : event.key === 'End' ? tabs[2] : step ? tabs[(index + step + tabs.length) % tabs.length] : undefined
      if (!next) return
      event.preventDefault()
      event.stopPropagation()
      activate(next)
      tabRefs.current.get(next)?.focus()
    }
    function openTask(sessionId: string, taskId: string, trigger?: HTMLElement) {
      if (route?.sessionId === sessionId && route.taskId === taskId) return
      if (!route && list.current) {
        const active = list.current.ownerDocument.activeElement
        origin.current = { trigger: trigger ?? (active && list.current.contains(active) ? active as HTMLElement : undefined), scroll: list.current.scrollTop, tab }
      }
      navigate({ sessionId, taskId })
    }
    function toggleBranch(session: string, task: string) {
      const key = taskKey(session, task)
      setClosed(current => { const next = new Set(current); if (next.has(key)) next.delete(key); else next.add(key); return next })
    }
    function chooseSessions(next: string[]) { selectIds(next) }
    const controls = (view: SessionView) => view.session.id === sources[0].id ? props : undefined
    function select(label: Parameters<Translate>[0], value: string, onChange: (value: string) => void, options: { id: string; name: string }[]) {
      return h('label', { className: 'nx-filter-item' }, h('span', null, t(label)), h('select', { value,
        onChange: (e: ChangeEvent<HTMLSelectElement>) => onChange(e.currentTarget.value) }, options.map(entry => h('option', { key: entry.id, value: entry.id }, entry.name))))
    }
    const showFilters = filterOpen
    const filters = h(React.Fragment, null,
      h('div', { className: 'nx-toolbar' }, tab === 'tasks' && h('label', { className: 'nx-search' },
        icon('M11 11l3 3M12 7A5 5 0 1 1 2 7a5 5 0 0 1 10 0'),
        h('input', { type: 'search', 'aria-label': t('boardSearch'), placeholder: t('boardSearch'), value: query,
          onChange: (e: ChangeEvent<HTMLInputElement>) => search(e.currentTarget.value) })),
      (tab === 'tasks' || sources.length > 1) && h('button', { type: 'button', className: 'nx-plain nx-filter-toggle', 'aria-expanded': showFilters,
        'aria-controls': `${uid}-filters`, onClick: () => setFilterOpen(!showFilters) }, t('boardFilters')),
      !expanded && expand && h('button', { type: 'button', className: 'nx-plain nx-zoom', onClick: expand,
        title: t('boardExpand'), 'aria-haspopup': 'dialog' }, icon('M6 2H2V6M10 2h4v4M2 10v4h4M10 14h4v-4'), t('boardPanorama'))),
      (tab === 'tasks' || sources.length > 1) && h('div', { id: `${uid}-filters`, className: 'nx-board-filters', hidden: !showFilters },
        sources.length > 1 && h('div', { className: 'nx-sessions', role: 'group', 'aria-label': t('boardAllSessions') },
          h('button', { type: 'button', className: 'nx-plain', 'aria-pressed': !ids.length, onClick: () => chooseSessions([]) }, t('boardAllSessions')),
          sources.map(({ id, title }) => h('button', { type: 'button', className: 'nx-plain nexus-truncate', key: id, title,
            'aria-pressed': ids.includes(id), onClick: () => chooseSessions(ids.includes(id) ? ids.filter(item => item !== id) : [...ids, id]) }, title))),
        tab === 'tasks' && h('div', { className: 'nx-filter-fields' },
          phases.length > 0 && select('boardPhase', selectedPhase, choosePhase, [{ id: '', name: t('boardAllPhases') }, ...phases.map(name => ({ id: name, name }))]),
          select('boardStatus', status, chooseStatus, [{ id: '', name: t('boardAll') }, { id: 'unfinished', name: t('boardUnfinished') },
            { id: 'running', name: t('boardOngoing') }, { id: 'blocked', name: t('boardBlocked') }, { id: 'completed', name: t('boardCompleted') }]),
          select('boardSort', sort, chooseSort, [{ id: '', name: t('boardOrder') }, { id: 'updated', name: t('boardRecent') }, { id: 'time', name: t('boardLongest') }])),
        (ids.length > 0 || tab === 'tasks' && (filtered || !!sort)) && h('button', { type: 'button', className: 'nx-plain nx-filter-reset', onClick: () => {
          chooseSessions([]); search(''); choosePhase(''); chooseStatus(''); chooseSort('')
        } }, t('boardReset'))))
    function session(view: SessionView) {
      const { session } = view
      const id = session.id
      const current = id === sources[0].id
      const showSession = applicable.length > 1
      const open = !showSession || (openedSessions.get(id) ?? (current || filtered))
      const full = all.find(item => item.session.id === id) ?? view
      const collapsed = new Set<string>()
      function collect(rows: SessionView['rows']) { for (const row of rows) { if (closed.has(taskKey(id, row.task.id))) collapsed.add(row.task.id); collect(row.children) } }
      collect(view.rows)
      return h('section', { className: 'nx-session', key: id, 'aria-label': session.title, 'data-session-id': id, 'data-current': current },
        showSession && h('button', { type: 'button', className: 'nx-plain nx-session-head', title: session.title, 'aria-expanded': open,
          onClick: () => setOpenedSessions(rows => new Map(rows).set(id, !open)) },
          h('i', { className: 'nx-angle', 'data-down': open, 'aria-hidden': true }),
          h('span', { className: 'nexus-truncate' }, session.title)),
        open && h(React.Fragment, null, session.pendingDecision && h('button', { type: 'button', className: 'nx-plain nx-decision-link', onClick: () => props.visitMain(id) },
          t('boardPendingDecision'), ' · ', t('boardMainChat')),
        view.rows.length > 0 ? h(Tree, { t, view, now, sort, collapsed, fullRows: full.rows,
          toggle: task => toggleBranch(id, task), openTask: (task, trigger) => openTask(id, task, trigger) })
          : h('p', { className: 'nx-empty' }, t(filtered ? 'boardNoMatches' : 'boardEmpty')),
        h(SessionHistory, { t, view, now, openTask: task => openTask(id, task) }),
        h(Timeline, { t, events: view.events, now }),
        session.activity.truncated && h('p', { className: 'nx-empty' }, t('boardTruncated'))))
    }
    const explorer = { t, views: applicable, now, controls, openTask }
    const screen = tab === 'tasks' ? listViews.length ? listViews.map(session) : h('p', { className: 'nx-empty' }, t('boardNoMatches'))
      : tab === 'agents' ? h(Agents, explorer) : h(Files, explorer)
    const body = h('div', { className: 'nexus-board', 'data-expanded': expanded },
      h('div', { className: 'nx-nav', role: 'tablist', 'aria-label': t('boardTitle'), hidden: !!route }, tabs.map(id => h('button', {
        key: id, type: 'button', role: 'tab', id: `${uid}-${id}`, 'aria-selected': tab === id, 'aria-controls': `${uid}-panel-${id}`,
        'aria-describedby': `${uid}-count-${id}`,
        tabIndex: tab === id ? 0 : -1, 'data-modal-autofocus': id === 'tasks' ? true : undefined,
        ref: (el: HTMLButtonElement | null) => { if (el) tabRefs.current.set(id, el); else tabRefs.current.delete(id) },
        onClick: () => activate(id), onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => tabKey(event, id),
      }, t(tabLabels[id]), h('span', { className: 'nx-tab-count', 'aria-hidden': true, id: `${uid}-count-${id}` }, counts[id])))),
      h('div', { ref: list, className: 'nx-board-scroll scrollable', hidden: !!route }, tabs.map(id => h('div', {
        key: id, id: `${uid}-panel-${id}`, role: 'tabpanel', 'aria-labelledby': `${uid}-${id}`, hidden: id !== tab,
      }, id === tab && h(React.Fragment, null, filters, screen)))),
      route && h('div', { className: 'nx-board-screen' },
        h('div', { className: 'nx-detail-nav' }, h('button', { ref: backButton, type: 'button', className: 'nx-plain nx-detail-back', onClick: () => navigate(undefined) },
          icon('m10 3-5 5 5 5'), t('boardTasksBack'))),
        h('div', { ref: detail, className: 'nx-board-scroll scrollable' }, selectedView && selectedTask
          ? h(Detail, { key: taskKey(route.sessionId, route.taskId), t, view: selectedView, row: selectedTask, now, controls: controls(selectedView),
            openTask: task => openTask(route.sessionId, task), visitDecision: selectedView.session.pendingDecision ? () => props.visitMain(route.sessionId) : undefined })
          : h('p', { className: 'nx-empty', role: 'status' }, t('boardTaskMissing')))))
    return frame ? frame(body) : body
  }

  return { Trigger, Anchor, Board }
}
