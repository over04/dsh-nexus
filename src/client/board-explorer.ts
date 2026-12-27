import type { ChangeEvent, ReactNode } from 'react'
import type { ActivityFile, ActivityFileChange, FileStatus } from '../activity.ts'
import { fileLocation } from '../file-path.ts'
import { phaseColor } from '../phases.ts'
import { elapsed } from './board-data.ts'
import type { SessionView } from './board-data.ts'
import type { BoardControls } from './board.ts'
import type { Translate } from './models.ts'
export { css } from './board-explorer-style.ts'

export const zh = { explorerAgentEmpty: '暂无代理', explorerFilesEmpty: '暂无变更文件', explorerFilesNoMatches: '没有匹配的文件',
  explorerSearch: '搜索文件', explorerFolders: '按目录', explorerList: '平铺', explorerRoot: '项目根目录', explorerOther: '其他位置',
  explorerOpen: '打开文件：{name}', explorerMore: '更多操作：{name}', explorerChanges: '变更记录 ({n})', explorerTasks: '负责任务',
  explorerIdle: '空闲', explorerAdded: '新增', explorerModified: '修改', explorerDeleted: '删除', explorerUnknown: '变更类型未记录' }
export const en: Record<keyof typeof zh, string> = { explorerAgentEmpty: 'No agents', explorerFilesEmpty: 'No changed files', explorerFilesNoMatches: 'No matching files',
  explorerSearch: 'Search files', explorerFolders: 'Folders', explorerList: 'List', explorerRoot: 'Project root', explorerOther: 'Other locations',
  explorerOpen: 'Open file: {name}', explorerMore: 'More actions: {name}', explorerChanges: 'Changes ({n})', explorerTasks: 'Assigned tasks',
  explorerIdle: 'Idle', explorerAdded: 'Added', explorerModified: 'Modified', explorerDeleted: 'Deleted', explorerUnknown: 'Change type not recorded' }

const statuses = { running: 'boardRunning', completed: 'boardDelivered', aborted: 'boardAborted', error: 'boardError',
  'max-tokens': 'boardLimit', refusal: 'boardRefusal', blocked: 'boardBlocked', idle: 'explorerIdle' } as const
const fileStates = { A: 'explorerAdded', M: 'explorerModified', D: 'explorerDeleted' } as const
interface ExplorerProps {
  t: Translate; views: SessionView[]; now: number; controls?(view: SessionView): BoardControls | undefined
  openTask(sessionId: string, taskId: string): void
}
interface RelatedProps { t: Translate; view: SessionView; files: ActivityFile[]; openFile?: BoardControls['openFile']; openTask?: ExplorerProps['openTask'] }

function activeTime(events: SessionView['events'], now: number) {
  let until = 0, total = 0
  for (const event of [...events].sort((a, b) => a.start - b.start)) {
    const from = Math.max(until, event.start)
    const to = Math.max(from, event.end ?? now)
    total += to - from; until = to
  }
  return total
}

export function explorerAgents(view: SessionView, now: number) {
  const { session } = view
  const root = session.activity.coordinatorId ?? session.id
  const assigned = new Map<string, NonNullable<typeof session.tasks>['tasks']>()
  for (const task of session.tasks?.tasks ?? []) {
    if (task.status === 'cancelled' || task.status === 'merged') continue
    for (const id of task.owners) {
      const existing = assigned.get(id) ?? []
      existing.push(task); assigned.set(id, existing)
    }
  }
  const live = new Map<string, SessionView['events'][number]>()
  for (const event of view.events) if (event.end === undefined) {
    const previous = live.get(event.agentId)
    if (!previous?.phase || event.phase) live.set(event.agentId, event)
  }
  const rootEvents = view.events.filter(event => event.agentId === root)
  const leader = root && (!view.filtered || rootEvents.length || assigned.has(root)) ? [{ id: root, name: view.name(root), main: true,
    status: live.has(root) ? 'running' as const : 'idle' as const, time: activeTime(rootEvents, now) }] : []
  return [...leader, ...view.workers.filter(worker => worker.id !== root).map(worker => ({ id: worker.id, name: worker.name, main: false,
    status: worker.status, time: Math.max(0, (worker.endedAt ?? (worker.status === 'running' ? now : worker.startedAt)) - worker.startedAt) }))].map(row => {
    const tasks = assigned.get(row.id) ?? []
    const waiting = (row.status === 'idle' || row.status === 'completed') && tasks.some(task => task.status === 'blocked'
      && (!task.blockedBy?.length || task.blockedBy.includes(row.id)))
    const status = waiting ? 'blocked' as const : row.status
    return { ...row, status, tasks, phase: status === 'running' ? live.get(row.id)?.phase : undefined }
  })
}

interface FileRow { key: string; name: string; directory: string; relative?: string; path: string; status?: FileStatus; agents: string[]; changes: ActivityFileChange[] }
export function explorerFiles(files: ActivityFile[], cwd?: string): FileRow[] {
  const rows = new Map<string, FileRow>()
  for (const file of files) {
    const { key, name, directory, relative } = fileLocation(file.path, cwd)
    const tail = key.split('/').filter(Boolean).slice(-3, -1).join('/')
    const row = rows.get(key) ?? { key, name, directory: relative === undefined && tail ? '…/' + tail : directory, relative,
      path: file.path, agents: [], changes: [] }
    if (file.changes?.length) {
      for (const change of file.changes) if (!row.changes.includes(change)) row.changes.push(change)
      row.agents.push(...file.changes.map(change => change.agentId))
    } else row.agents.push(file.agentId)
    if (file.created) row.status = 'A'
    rows.set(key, row)
  }
  for (const row of rows.values()) {
    row.changes.sort((a, b) => a.at - b.at)
    row.agents = [...new Set(row.agents)].reverse()
    const latest = row.changes.at(-1)?.status
    const added = row.changes[0]?.status === 'A' || (row.changes[0]?.status !== 'D' && row.status === 'A')
    if (row.changes.length) row.status = latest === 'D' || !latest ? latest : added ? 'A' : latest
  }
  return [...rows.values()].sort((a, b) => (a.relative ?? a.key).localeCompare(b.relative ?? b.key))
}

interface Group { name: string; key: string; rows: FileRow[]; children: Map<string, Group>; count: number }
function groups(rows: FileRow[], t: Translate): Group[] {
  const root = new Map<string, Group>()
  for (const row of rows) {
    const parts = row.directory.split('/')
    const names = parts.length > 4 ? [...parts.slice(0, 3), parts.slice(3).join('/')] : parts
    const folders = row.relative === undefined ? [['!', t('explorerOther')]] : row.directory
      ? names.map(name => ['/' + name, name]) : [['.', t('explorerRoot')]]
    let children = root, key = '', target: Group | undefined
    for (const [part, name] of folders) {
      key += part
      target = children.get(part) ?? { key, name, rows: [], children: new Map(), count: 0 }
      target.count++; children.set(part, target); children = target.children
    }
    target?.rows.push(row)
  }
  return [...root.values()]
}

export function createBoardExplorer(React: typeof import('react')) {
  const h = React.createElement
  function glyph(path: string) {
    return h('svg', { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.35,
      strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, h('path', { d: path }))
  }
  const openGlyph = () => glyph('M9 3h4v4m0-4L7 9m4 0v4H3V5h4')
  const moreGlyph = () => glyph('M3 8h.1M8 8h.1M13 8h.1')
  function stateGlyph(status: keyof typeof statuses) {
    return glyph(status === 'running' ? 'M8 2.5a5.5 5.5 0 1 0 5.5 5.5M8 5v3l2 1.5'
      : status === 'completed' ? 'M3 8l3 3 7-7' : status === 'idle' ? 'M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11Z'
        : status === 'blocked' ? 'M8 5v3m0 3h.1M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11Z' : 'M5 5l6 6m0-6-6 6')
  }
  function section(view: SessionView, multiple: boolean, body: ReactNode) {
    return h('section', { className: 'nx-explorer-session', key: view.session.id, 'aria-label': view.session.title },
      multiple && h('h3', { className: 'nx-explorer-title', title: view.session.title }, view.session.title), body)
  }

  function Agent({ row, view, t, controls, openTask }: { row: ReturnType<typeof explorerAgents>[number]; view: SessionView; t: Translate;
    controls?: BoardControls; openTask: ExplorerProps['openTask'] }) {
    const [stopState, setStopState] = React.useState<'busy' | 'failed'>()
    const details = React.useRef<HTMLDetailsElement>(null)
    const trigger = React.useRef<HTMLElement>(null)
    const status = t(statuses[row.status])
    const label = row.phase || status
    const visit = controls && (row.main ? controls.visitSession : () => controls.visit(row.id))
    const canStop = !!controls && !row.main && row.status === 'running'
    const time = elapsed(row.time)
    const contents = [h('span', { key: 'icon', className: 'nx-explorer-state-icon', 'data-status': row.status, title: status }, stateGlyph(row.status)),
      h('strong', { key: 'name', title: row.name }, row.name),
      h('span', { key: 'status', className: 'nx-explorer-status', title: row.phase ? `${row.phase} · ${status}` : status },
        row.phase && h('i', { style: { backgroundColor: phaseColor(row.phase) }, 'aria-hidden': true }), label),
      h('span', { key: 'time', className: 'nx-explorer-time', title: time }, time)]
    function closeMenu(focus: boolean) {
      if (details.current) details.current.open = false
      if (focus) trigger.current?.focus()
    }
    async function stop() {
      if (!canStop || !controls || stopState === 'busy') return
      setStopState('busy')
      try { await controls.stop(row.id); setStopState(undefined); closeMenu(true) } catch { setStopState('failed') }
    }
    return h('li', { className: 'nx-explorer-agent-row' },
      visit ? h('button', { type: 'button', className: 'nx-explorer-agent', onClick: visit }, contents)
        : h('div', { className: 'nx-explorer-agent' }, contents),
      (canStop || row.tasks.length > 0 || stopState === 'failed') && h('details', { className: 'nx-explorer-menu', ref: details,
        onKeyDown(event: React.KeyboardEvent) { if (event.key === 'Escape' && details.current?.open) { event.stopPropagation(); closeMenu(true) } },
        onBlur(event: React.FocusEvent) { if (!event.currentTarget.contains(event.relatedTarget)) closeMenu(false) },
      }, h('summary', { ref: trigger, className: 'nx-explorer-menu-trigger', title: t('explorerMore').replace('{name}', () => row.name),
        'aria-label': t('explorerMore').replace('{name}', () => row.name) }, moreGlyph()),
      h('div', { className: 'nx-explorer-menu-body' }, canStop && h('button', { type: 'button', disabled: stopState === 'busy',
        onClick: () => void stop(), className: 'nx-explorer-stop' }, t(stopState === 'busy' ? 'boardStopping' : 'boardStop')),
      stopState === 'failed' && h('span', { role: 'alert' }, t('boardStopError')),
      row.tasks.length > 0 && h('span', { className: 'nx-explorer-caption' }, t('explorerTasks')),
      row.tasks.map(task => h('button', { type: 'button', key: task.id, title: task.title, onClick() { closeMenu(true); openTask(view.session.id, task.id) } }, task.title)))))
  }

  function Agents({ t, views, now, controls, openTask }: ExplorerProps) {
    const all = views.map(view => ({ view, rows: explorerAgents(view, now) })).filter(entry => entry.rows.length)
    const sessions = all.map(({ view, rows }) => {
      const actorControls = controls?.(view)
      return section(view, all.length > 1, h('ul', { className: 'nx-explorer-agent-list' }, rows.map(row =>
        h(Agent, { key: row.id, row, view, t, controls: actorControls, openTask }))))
    })
    return h('div', { className: 'nx-explorer nx-explorer-agents' }, sessions.length ? sessions
      : h('div', { className: 'nx-explorer-empty' }, t('explorerAgentEmpty')))
  }

  function mark(status: FileStatus | undefined, t: Translate) {
    const title = t(status ? fileStates[status] : 'explorerUnknown')
    return h('span', { className: 'nx-explorer-file-mark', 'data-status': status, title, 'aria-label': title }, status ?? '—')
  }
  function File({ row, t, view, openFile, openTask, flat }: { row: FileRow; flat: boolean } & Omit<RelatedProps, 'files'>) {
    const contributors = row.agents.map(id => view.name(id)).join(' · ')
    const chars = Array.from(row.name)
    const shorten = chars.length > 34
    const basename = shorten ? h(React.Fragment, null,
      h('span', { className: 'nx-explorer-file-head' }, chars.slice(0, -12).join('') + '…'),
      h('span', { className: 'nx-explorer-file-tail' }, chars.slice(-12).join(''))) : row.name
    return h('li', { className: 'nx-explorer-file', 'data-path': row.relative ?? row.name },
      h('div', { className: 'nx-explorer-file-line' }, mark(row.status, t),
        h('div', { className: 'nx-explorer-file-name', title: row.path }, h('strong', { title: row.path, 'aria-label': row.name, 'data-long': shorten }, basename),
          (flat || row.relative === undefined) && row.directory && h('span', { className: 'nx-explorer-file-dir' }, row.directory)),
        h('span', { className: 'nx-explorer-file-agents', title: contributors }, contributors),
        openFile && row.status !== 'D' && h('button', { type: 'button', className: 'nx-explorer-file-open', title: row.path,
          'aria-label': t('explorerOpen').replace('{name}', () => row.name), onClick: () => openFile(row.path) }, openGlyph())),
      row.changes.length > 0 && h('details', { className: 'nx-explorer-file-history' },
        h('summary', null, t('explorerChanges').replace('{n}', String(row.changes.length))),
        h('ol', null, row.changes.map((change, index) => {
          const task = view.session.tasks?.tasks.find(item => item.id === change.taskId)
          const who = view.name(change.agentId)
          const attribution = task ? `${who} · ${task.title}` : who
          const date = new Date(change.at)
          return h('li', { key: `${change.at}:${index}` }, mark(change.status, t),
            task && openTask ? h('button', { type: 'button', className: 'nx-explorer-file-attribution nx-explorer-file-task', title: attribution,
              onClick(event: React.MouseEvent<HTMLButtonElement>) { event.currentTarget.focus(); openTask(view.session.id, task.id) } }, attribution)
              : h('span', { className: 'nx-explorer-file-attribution', title: attribution }, attribution),
            h('time', { dateTime: date.toISOString() }, date.toLocaleString()))
        }))))
  }

  function fileList(rows: FileRow[], props: Omit<RelatedProps, 'files'>, flat: boolean) {
    return h('ul', { className: 'nx-explorer-file-list' }, rows.map(row => h(File, { ...props, row, flat, key: row.key })))
  }
  function folder(group: Group, props: Omit<RelatedProps, 'files'>, level = 0): ReactNode {
    return h('details', { className: 'nx-explorer-group', key: group.key, open: true, 'data-depth': level },
      h('summary', null, h('span', { title: group.name }, group.name), h('span', { className: 'nx-explorer-count' }, group.count)),
      group.rows.length > 0 && fileList(group.rows, props, false),
      group.children.size > 0 && h('div', { className: 'nx-explorer-subfolders' }, [...group.children.values()].map(child => folder(child, props, level + 1))))
  }
  function RelatedFiles({ files, ...props }: RelatedProps) {
    const rows = explorerFiles(files, props.view.session.cwd)
    return rows.length ? h('div', { className: 'nx-explorer nx-explorer-related' }, fileList(rows, props, true)) : null
  }
  function Files({ t, views, controls, openTask }: ExplorerProps) {
    const [query, setQuery] = React.useState('')
    const [flat, setFlat] = React.useState(false)
    const search = query.trim().toLowerCase()
    const all = views.map(view => ({ view, rows: explorerFiles(view.files, view.session.cwd) })).filter(entry => entry.rows.length)
    const visible = all.map(({ view, rows }) => ({ view, rows: rows.filter(row => !search ||
      [row.relative ?? row.key, ...row.agents.map(id => view.name(id))].some(value => value.toLowerCase().includes(search))) })).filter(entry => entry.rows.length)
    return h('div', { className: 'nx-explorer nx-explorer-files' },
      h('div', { className: 'nx-explorer-tools' }, h('input', { type: 'search', value: query, placeholder: t('explorerSearch'), 'aria-label': t('explorerSearch'),
        onChange: (event: ChangeEvent<HTMLInputElement>) => setQuery(event.target.value) }),
      h('button', { type: 'button', 'aria-pressed': !flat, onClick: () => setFlat(false) }, t('explorerFolders')),
      h('button', { type: 'button', 'aria-pressed': flat, onClick: () => setFlat(true) }, t('explorerList'))),
      visible.length ? visible.map(({ view, rows }) => {
        const props = { view, t, openTask, openFile: controls?.(view)?.openFile }
        return section(view, all.length > 1, flat ? fileList(rows, props, true)
          : h('div', { className: 'nx-explorer-folders', key: String(!!search) }, groups(rows, t).map(group => folder(group, props))))
      }) : h('div', { className: 'nx-explorer-empty', role: 'status' }, t(search && all.length ? 'explorerFilesNoMatches' : 'explorerFilesEmpty')))
  }

  return { Agents, Files, RelatedFiles }
}
