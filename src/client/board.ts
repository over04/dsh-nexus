import type { ChangeEvent, ReactNode } from 'react'
import type { BoardSession } from '../dashboard.ts'
import { activePhases, boardSources, projectSession } from './board-data.ts'
import type { SessionView } from './board-data.ts'
import { createCharts, phaseOrder, phaseTone, tones, css as chartCss, zh as chartZh, en as chartEn } from './board-charts.ts'
import { createNodeDetail, css as detailCss, zh as detailZh, en as detailEn } from './board-detail.ts'
import { createBoardWindow, css as windowCss, zh as windowZh, en as windowEn } from './board-window.ts'
import { createDrafts, type BoardTarget } from './board-records.ts'
import { css as explorerCss, zh as explorerZh, en as explorerEn } from './board-explorer.ts'
import { createTaskTree, findTask, css as treeCss, zh as treeZh, en as treeEn } from './board-tree.ts'
import { css as historyCss, zh as historyZh, en as historyEn } from './task-activity-view.ts'
import { css as layoutCss } from './board-style.ts'
import { zh as layoutZh, en as layoutEn } from './board-copy.ts'
import type { Translate } from './models.ts'

export const zh = { ...layoutZh, ...explorerZh, ...historyZh, ...detailZh, ...windowZh, ...treeZh, ...chartZh }
export const en: Record<keyof typeof zh, string> = { ...layoutEn, ...explorerEn, ...historyEn, ...detailEn, ...windowEn, ...treeEn, ...chartEn }
export const css = [layoutCss, explorerCss, historyCss, detailCss, windowCss, treeCss, chartCss].join('\n')

export interface BoardControls {
  sendMessage(id: string, text: string): Promise<void>
  stop(id: string): Promise<void>
  visit(id: string): void
  visitSession(): void
  openFile(path: string, line?: number): void
}

export interface BoardProps extends Omit<BoardSession, 'id' | 'title'>, BoardControls {
  t: Translate; sessionId?: string; title?: string; sessions?: BoardSession[]
  frame?(body: ReactNode): ReactNode
  open(): void; visitMain(id: string): void
}

function hasRunning(row: SessionView['rows'][number]): boolean {
  return !!row.task.runs?.some(run => run.endedAt === undefined) || row.children.some(hasRunning)
}

export function createBoard(React: typeof import('react')) {
  const h = React.createElement
  const { ring, Donut, Timeline } = createCharts(React)
  const { Tree } = createTaskTree(React)
  const Window = createBoardWindow(React)
  const Detail = createNodeDetail(React)

  function icon(path: string) {
    return h('svg', { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor',
      strokeWidth: 1.3, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, h('path', { d: path }))
  }
  function Trigger({ activity, config, t, open }: BoardProps) {
    const running = activity.workers.filter(worker => worker.status === 'running').length
    const active = running || activity.events.some(event => event.end === undefined)
    const title = `${t('boardOpen')} · ${t('boardActiveCount').replace('{n}', String(running))}`
    return h('button', { type: 'button', className: 'nexus-action nexus-board-trigger', onClick: open, 'aria-label': title, title },
      ring(phaseOrder(activity, config), activity, config), h('i', { className: 'nx-dot', style: { backgroundColor: active ? tones.done : tones.muted } }), running)
  }

  function Anchor({ activity, config, t, open, tasks }: BoardProps) {
    const running = activity.workers.filter(worker => worker.status === 'running')
    const reports = activePhases(activity.events)
    if (!reports.length && !running.length) return null
    return h('button', { type: 'button', className: 'nexus-board-anchor', onClick: open, title: t('boardOpen') },
      ring(phaseOrder(activity, config), activity, config), h('strong', { className: 'nexus-truncate nx-anchor-title' }, t('boardTitle')),
      running.length > 0 && h('span', { className: 'nexus-truncate nx-anchor-count' }, t('boardActiveCount').replace('{n}', String(running.length))),
      reports.length ? h('span', { className: 'nx-anchor-phases' }, reports.map(({ agentId, taskId, phase, label, start }) => {
        const agent = activity.workers.find(worker => worker.id === agentId)?.name ?? t('coordinator')
        const title = tasks?.tasks.find(task => task.id === taskId)?.title || label
        return h('span', { key: `${agentId}:${taskId}:${start}`, className: 'nexus-truncate', title: `${agent} · ${phase} · ${title}` },
          h('span', { className: 'nx-phase-label' }, h('i', { className: 'nx-dot', style: { backgroundColor: phaseTone(phase, activity, config) } }), phase), ' · ', reports.length > 1 && `${agent} · `, title)
      })) : h('span', { className: 'nexus-truncate nx-anchor-task', title: running[0].label }, running[0].label),
      icon('M4 12L12 4M5 4H12V11'))
  }

  function Board(props: BoardProps) {
    const { t, activity, tasks, config, cards, pendingDecision, cwd, sessionId, title, sessions, frame, messages, messageTargets } = props
    const sources = React.useMemo(() => boardSources({ activity, tasks, config, cards, pendingDecision, cwd, sessionId, sessions, messages, messageTargets }, title || t('boardCurrent')),
      [activity, tasks, config, cards, pendingDecision, cwd, sessionId, sessions, title, t, messages, messageTargets])
    const [peer, selectPeer] = React.useState('')
    const session = sources.find(s => s.id === peer) ?? sources[0]
    const current = session === sources[0]
    const body = h(SessionBoard, { key: session.id, t, session, current, controls: current ? props : undefined,
      sources, selectPeer, visitDecision: session.pendingDecision ? () => props.visitMain(session.id) : undefined })
    return frame ? frame(body) : body
  }

  function SessionBoard({ t, session, current, controls, sources, selectPeer, visitDecision }: {
    t: Translate; session: BoardSession; current: boolean; controls?: BoardControls; sources: BoardSession[]
    selectPeer(id: string): void; visitDecision?(): void
  }) {
    const [stack, navigate] = React.useState<BoardTarget[]>([])
    const [query, search] = React.useState('')
    const [phase, choosePhase] = React.useState('')
    const [status, chooseStatus] = React.useState('')
    const [sort, chooseSort] = React.useState('')
    const [filterOpen, setFilterOpen] = React.useState(false)
    const [closed, setClosed] = React.useState<ReadonlySet<string>>(() => new Set())
    const [now, setNow] = React.useState(Date.now)
    const uid = React.useId()
    const input = React.useRef<HTMLInputElement>(null)
    const origin = React.useRef<HTMLElement | null>(null)
    const [drafts] = React.useState(createDrafts)
    const full = React.useMemo(() => projectSession(session, { query: '', phase: '', status: '' }, t('coordinator')), [session, t])
    const view = React.useMemo(() => query || status ? projectSession(session, {
      query, status, phase: '', labels: { worker: t('atlasWorker'), direct: t('atlasDirect') },
    }, t('coordinator')) : full, [session, full, t, query, status])
    const live = full.active || full.rows.some(hasRunning)
    React.useEffect(() => {
      if (!live) return
      setNow(Date.now())
      const timer = window.setInterval(() => setNow(Date.now()), 1000)
      return () => window.clearInterval(timer)
    }, [live])
    const target = stack.at(-1)
    const row = target?.kind === 'task' ? findTask(full.rows, target.id) : undefined
    const selectedPhase = phaseOrder(session.activity, session.config).includes(phase) ? phase : ''
    function show(kind: BoardTarget['kind'], id: string, trigger?: HTMLElement) {
      const active = input.current?.ownerDocument.activeElement
      origin.current = trigger ?? (active && 'focus' in active ? active as HTMLElement : input.current)
      navigate([{ kind, id }])
    }
    function drill(next: BoardTarget) {
      if (target?.kind !== next.kind || target.id !== next.id) navigate(old => [...old, next])
    }
    function toggle(key: string) {
      setClosed(old => { const next = new Set(old); if (!next.delete(key)) next.add(key); return next })
    }
    function resetFilters() {
      search(''); choosePhase(''); chooseStatus(''); chooseSort(''); setClosed(new Set())
    }
    const openTask = (id: string, trigger?: HTMLElement) => show('task', id, trigger)
    const openAgent = (id: string, trigger?: HTMLElement) => show('agent', id, trigger)
    function select(label: Parameters<Translate>[0], value: string, onChange: (value: string) => void, options: { id: string; name: string }[]) {
      return h('label', { className: 'nx-filter-item' }, h('span', null, t(label)), h('select', { value,
        onChange: (e: ChangeEvent<HTMLSelectElement>) => onChange(e.currentTarget.value) }, options.map(entry => h('option', { key: entry.id, value: entry.id }, entry.name))))
    }
    const filters = h(React.Fragment, null,
      h('div', { className: 'nx-toolbar' }, h('label', { className: 'nx-search' },
        icon('M11 11l3 3M12 7A5 5 0 1 1 2 7a5 5 0 0 1 10 0'),
        h('input', { ref: input, type: 'search', 'aria-label': t('boardSearch'), placeholder: t('boardSearch'), value: query,
          onChange: (e: ChangeEvent<HTMLInputElement>) => { search(e.currentTarget.value); setClosed(new Set()) } })),
        h('button', { type: 'button', className: 'nx-plain nx-filter-toggle', 'aria-expanded': filterOpen, 'aria-controls': uid,
          onClick: () => setFilterOpen(!filterOpen) }, icon('M1 3h14M4 8h8m-5 5h2'), t('boardFilters'))),
      h('div', { id: uid, className: 'nx-board-filters', hidden: !filterOpen },
        sources.length > 1 && select('boardSession', session.id, selectPeer, sources.map(s => ({ id: s.id, name: s.title }))),
        select('boardStatus', status, value => { chooseStatus(value); setClosed(new Set()) }, [{ id: '', name: t('boardAll') },
          { id: 'unfinished', name: t('boardUnfinished') }, { id: 'running', name: t('boardOngoing') },
          { id: 'blocked', name: t('boardBlocked') }, { id: 'completed', name: t('boardCompleted') }]),
        select('boardSort', sort, chooseSort, [{ id: '', name: t('boardOrder') }, { id: 'updated', name: t('boardRecent') }, { id: 'time', name: t('boardLongest') }]),
        (query || status || sort || phase) && h('button', { type: 'button', className: 'nx-plain nx-filter-reset', onClick: resetFilters }, t('boardReset'))))
    const title = !target ? '' : target.kind === 'agent' ? full.name(target.id)
      : t(row?.children.length || row?.task.kind === 'goal' ? 'nodeGroup' : 'nodeTask')
    return h('div', { className: 'nexus-board' },
      h('div', { className: 'nx-board-scroll scrollable' }, filters,
        h('section', { className: 'nx-session', 'data-session-id': session.id, 'data-current': current, 'aria-label': session.title },
          !current && h('button', { type: 'button', className: 'nx-plain nx-peer-back', onClick: () => selectPeer('') }, '← ', t('boardCurrent')),
          visitDecision && h('button', { type: 'button', className: 'nx-plain nx-decision-link', onClick: visitDecision }, t('boardPendingDecision'), ' · ', t('boardMainChat')),
          view.match ? h(Tree, { t, view, now, sort, collapsed: closed, fullRows: full.rows, toggle, openTask, openAgent, phase: selectedPhase, selected: target })
            : h('p', { className: 'nx-empty', role: 'status' }, t('boardNoMatches'), ' ',
              h('button', { type: 'button', className: 'nx-plain nx-filter-reset', onClick: resetFilters }, t('boardReset'))),
          h(Donut, { t, view: full, events: session.activity.events, now, global: true, phase: selectedPhase, onPhase: choosePhase }),
          h(Timeline, { t, view: full, now, phase: selectedPhase, openAgent, openTask }),
          session.activity.truncated && h('p', { className: 'nx-empty' }, t('boardTruncated')))),
      target && h(Window, { t, title, routeKey: JSON.stringify([target.kind, target.id]),
        onBack: stack.length > 1 ? () => navigate(list => list.slice(0, -1)) : undefined,
        onClose: () => { navigate([]); (origin.current?.isConnected ? origin.current : input.current)?.focus({ preventScroll: true }) } },
        h(Detail, { t, view: full, now, controls, drafts, target, row, drill, visitDecision })))
  }

  return { Trigger, Anchor, Board }
}
