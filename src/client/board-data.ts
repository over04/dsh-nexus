import { phases, testStreakLimit } from '../activity.ts'
import type { Activity, ActivityEvent, ActivityFile, ActivityWorker, Telemetry } from '../activity.ts'

export function duration(value: number) {
  const ms = Math.max(0, Math.floor(value))
  if (!ms) return '0s'
  if (ms < 1000) return ms + 'ms'
  if (ms < 60000) return Math.floor(ms / 100) / 10 + 's'
  const minutes = Math.floor(ms / 60000)
  if (minutes < 60) return `${minutes}m ${Math.floor(ms / 1000) % 60}s`
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`
}

export function share(count: number, total: number) {
  if (!total) return '—'
  const percent = Math.round(1000 * count / total) / 10
  if (count && !percent) return '<0.1%'
  if (count < total && percent === 100) return '>99.9%'
  return percent + '%'
}

export function eventCount({ counts }: Telemetry) {
  return phases.reduce((total, phase) => total + counts[phase], 0)
}

export interface Lane {
  id: string; coordinator: boolean; worker?: ActivityWorker; events: ActivityEvent[]; current?: ActivityEvent
}

// The coordinator appears in events but is not a stoppable worker.
export function indexActivity({ workers, events, files, coordinatorId }: Activity) {
  const byId = new Map<string, Lane>()
  for (const worker of workers) byId.set(worker.id, { id: worker.id, coordinator: false, worker, events: [] })
  const ordered = [...events].sort((a, b) => a.start - b.start)
  const streaks = new Set<ActivityEvent>()
  const live: ActivityEvent[] = []
  for (const event of ordered) {
    const id = event.agentId
    let lane = byId.get(id)
    if (!lane) { lane = { id, coordinator: id === coordinatorId, events: [] }; byId.set(id, lane) }
    lane.events.push(event)
    if (event.end === undefined) {
      if (!lane.worker || lane.worker.status === 'running') lane.current = event
      live.push(event)
    }
    if (event.phase === 'test' && lane.events.length >= testStreakLimit
      && lane.events.slice(-testStreakLimit).every(item => item.phase === 'test')) streaks.add(event)
  }
  const groups: Record<ActivityFile['kind'], ActivityFile[]> = { source: [], test: [], other: [] }
  for (const file of files) groups[file.kind].push(file)
  const lanes = [...byId.values()]
  const active = lanes.filter(lane => lane.worker ? lane.worker.status === 'running' : lane.current)
  return { byId, lanes, ordered, streaks, groups, live, active }
}

export type BoardData = ReturnType<typeof indexActivity>

// The host totals already include elapsed time up to the sample, even for open calls.
export function durationsAt(activity: Activity, live: ActivityEvent[], now: number) {
  const { durations, sampledAt } = activity
  if (sampledAt === undefined || !live.length) return durations
  const result = { ...durations }
  for (const event of live) result[event.phase] += Math.max(0, now - Math.max(sampledAt, event.start))
  return result
}

export function timelineRange(lanes: Lane[], now: number) {
  let start = Infinity, end = -Infinity
  for (const { worker, events } of lanes) {
    if (worker) {
      start = Math.min(start, worker.startedAt)
      end = Math.max(end, worker.status === 'running' ? now : worker.endedAt ?? worker.startedAt)
    }
    for (const event of events) {
      start = Math.min(start, event.start)
      end = Math.max(end, event.end ?? now)
    }
  }
  if (!Number.isFinite(start)) return
  const span = Math.max(0, end - start)
  const position = (time: number) => span ? Math.min(100, Math.max(0, 100 * (time - start) / span)) : 0
  return { span, position }
}
