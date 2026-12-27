import type { ActivityEvent } from '../activity.ts'
import { agentTime, taskTime } from './board-data.ts'
import type { SessionView, TaskRow } from './board-data.ts'

interface Branch {
  key: string; id: string; title: string; active: boolean; children: AtlasNode[]
}
type Worker = Branch & { kind: 'worker'; status: ReturnType<SessionView['agentStatus']>; ordinal: number; time: number }
export type AtlasNode = Worker | Branch & (
  { kind: 'main'; done: number; total: number } |
  { kind: 'task' | 'group'; row: TaskRow; direct: boolean; showOwners: boolean; time: number }
)

export interface AtlasSource {
  view: SessionView; fullRows: TaskRow[]; now: number; sort: string; phase: string
}

interface Assignment {
  row: TaskRow; owner?: string; children: Assignment[]; time: number
}

export function atlasTree({ view, fullRows, now, sort, phase }: AtlasSource): AtlasNode {
  const { session } = view
  const isMain = (id: string) => id === session.id || id === session.activity.coordinatorId
  function phaseTime(events: ActivityEvent[], agent?: string) {
    return events.reduce((sum, event) => event.phase === phase && (!agent || event.agentId === agent)
      ? sum + Math.max(0, (event.end ?? now) - event.start) : sum, 0)
  }
  const workers = new Map<string, Worker>()
  for (const worker of view.workers) {
    const { id, status } = worker
    if (isMain(id)) continue
    const active = status === 'running'
    workers.set(id, { kind: 'worker', id, key: `agent:${id}`, title: view.name(id), active, children: [],
      status: view.agentStatus(id, status), ordinal: view.ordinals.get(id)!,
      time: phase ? phaseTime(session.activity.events, id) : agentTime(view, id, now) })
  }

  const full = new Map<string, TaskRow>()
  function index(rows: TaskRow[]) {
    for (const row of rows) { full.set(row.task.id, row); index(row.children) }
  }
  index(fullRows)

  // Projected row.owners includes previous runs and descendants. Only current owners
  // determine placement, except when a search isolates a previous participant.
  function assign(rows: TaskRow[]): Assignment[] {
    const result = rows.map(visible => {
      const row = full.get(visible.task.id) ?? visible
      const { task } = row, children = assign(visible.children)
      const current = view.filtered ? task.owners.filter(id => visible.owners.includes(id)) : task.owners
      let owner = current.find(id => workers.has(id))
      if (!current.length && view.filtered && task.kind !== 'goal') {
        owner = visible.owners.find(id => workers.has(id) && visible.rounds.some(round =>
          round.versions.some(version => version.task.owners.includes(id)) || round.events.some(event => event.agentId === id)))
      }
      // A goal belongs to the coordinator even when its entire branch is delegated.
      // Mixed groups stay above their workers so each original parent remains unique.
      if (!owner && children.length && children.every(child => child.owner === children[0].owner)) owner = children[0].owner
      const time = sort === 'time' || !row.children.length ? taskTime(row, now) : 0
      return { row, owner, children, time }
    })
    if (sort === 'updated') result.sort((a, b) => b.row.task.updatedAt - a.row.task.updatedAt)
    if (sort === 'time') result.sort((a, b) => b.time - a.time)
    return result
  }

  function branches(rows: Assignment[], parentAgent: string): AtlasNode[] {
    // Reserve sibling hubs before descending. If a worker also owns tasks elsewhere,
    // those tasks retain their original parent and print the owner's name instead.
    const hubs = new Map<string, Worker>()
    for (const { owner } of rows) {
      const hub = owner && workers.get(owner)
      if (hub) { hubs.set(hub.id, hub); workers.delete(hub.id) }
    }
    const result: AtlasNode[] = []
    for (const item of rows) {
      const { row, owner } = item, { task } = row
      const hub = owner ? hubs.get(owner) : undefined
      if (hub && !hub.children.length) result.push(hub)
      const scope = hub?.id ?? parentAgent
      const children = branches(item.children, scope)
      const group = task.kind === 'goal' || row.children.length > 0
      const direct = task.owners.length === 1 && isMain(task.owners[0])
      const node: AtlasNode = { kind: group ? 'group' : 'task', key: `task:${task.id}`, id: task.id, title: task.title,
        active: task.status === 'running' || children.some(child => child.active), row, direct, children,
        showOwners: !direct && (task.owners.length !== 1 || task.owners[0] !== scope),
        time: phase ? phaseTime(row.events) : item.time }
      if (hub) hub.children.push(node)
      else result.push(node)
    }
    return result
  }

  const rows = assign(view.rows)
  if (!sort) rows.sort((a, b) => Number(!!a.owner) - Number(!!b.owner))
  const children = branches(rows, session.id)
  children.push(...workers.values())
  return { kind: 'main', key: `agent:${session.id}`, id: session.id, title: session.title, active: view.active, children,
    done: fullRows.reduce((sum, row) => sum + row.done, 0), total: fullRows.reduce((sum, row) => sum + row.total, 0) }
}
