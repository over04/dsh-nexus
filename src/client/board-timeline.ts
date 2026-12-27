import type { ActivityEvent } from '../activity.ts'
import type { BoardSession } from '../dashboard.ts'
import { runHistory, sessionRange } from './board-data.ts'

interface Peak {
  at: number; count: number; phases: Map<string, number>
}
type Interval = Pick<ActivityEvent, 'agentId' | 'start' | 'end' | 'phase'>

// The chart measures only explicit phase intervals, never inferred activity from overlapping tool calls.
export function concurrency(events: ActivityEvent[], now: number, columns = 36) {
  return measure(events.filter(event => event.phase), now, columns)
}

function measure(intervals: Interval[], now: number, columns: number) {
  let start = intervals[0]?.start ?? now, end = start
  for (const event of intervals) {
    start = Math.min(start, event.start)
    end = Math.max(end, event.start, event.end ?? now)
  }
  const span = end - start
  const size = span > 0 ? columns : 1
  const bars = Array<Peak | undefined>(size).fill(undefined)
  const index = (time: number) => span > 0 ? (time - start) * size / span : 0
  const timestamp = (position: number) => start + span * position
  const times = new Map<number, { start: Interval[]; end: Interval[] }>()
  function point(at: number) {
    const entry = times.get(at) ?? { start: new Array<Interval>(), end: new Array<Interval>() }
    times.set(at, entry)
    return entry
  }
  for (const event of intervals) {
    point(event.start).start.push(event)
    point(Math.max(event.start, event.end ?? now)).end.push(event)
  }
  const order = [...times.keys()].sort((a, b) => a - b)
  const active = new Set<Interval>()
  let peak = 0
  function sample(at: number, next: number) {
    if (!active.size) return
    const agents = new Map<string, string | undefined>()
    for (const event of active) if (event.phase || !agents.has(event.agentId)) agents.set(event.agentId, event.phase)
    const phases = new Map<string, number>()
    for (const phase of agents.values()) if (phase) phases.set(phase, (phases.get(phase) ?? 0) + 1)
    const count = agents.size
    peak = Math.max(peak, count)
    const from = Math.min(size - 1, Math.floor(index(at)))
    const to = Math.min(size, Math.max(from + 1, Math.ceil(index(next))))
    for (let col = from; col < to; col++) {
      if ((bars[col]?.count ?? 0) < count) bars[col] = { at: Math.max(at, timestamp(col / size)), count, phases }
    }
  }
  for (const [i, at] of order.entries()) {
    const current = times.get(at)!
    for (const event of current.end) active.delete(event)
    for (const event of current.start) active.add(event)
    const instant = current.end.filter(event => event.start === at)
    if (instant.length) {
      sample(at, at)
      for (const event of instant) active.delete(event)
    }
    sample(at, order[i + 1] ?? at)
  }
  const ticks = (span >= 4000 ? [0, .25, .5, .75, 1] : [0, 1]).map(timestamp)
  return { bars, ticks, start, end, peak }
}

type Bar = Interval & { end: number; taskId?: string; label: string }
interface Lane { id: string; live: boolean; bars: Bar[] }

// Reported phases take precedence. Leave any other part of a real run unclassified;
// gaps between runs remain empty, never stretched to the next activation.
function segments(bars: Bar[]) {
  bars.sort((a, b) => a.start - b.start || Number(!!b.taskId) - Number(!!a.taskId))
  const phases = bars.filter(bar => bar.phase)
  const result = [...phases]
  let until = -1, cursor = 0
  for (const bar of bars) {
    if (bar.phase || bar.end <= until) continue
    let start = Math.max(until, bar.start)
    until = bar.end
    while (cursor < phases.length && phases[cursor].end < start) cursor++
    if (start === bar.end && (!phases[cursor] || phases[cursor].start > start)) result.push(bar)
    for (let i = cursor; i < phases.length && start < bar.end; i++) {
      const phase = phases[i]
      if (phase.start >= bar.end) break
      if (phase.end <= start || phase.start === phase.end) continue
      if (phase.start > start) result.push({ ...bar, start, end: phase.start })
      start = phase.end
    }
    if (start < bar.end) result.push({ ...bar, start })
  }
  return result.sort((a, b) => a.start - b.start)
}

// Minute marks at the usual session length; shorter and multi-day sessions keep a
// readable, bounded number of ticks. Coordinates always retain actual idle time.
function timeAxis(start: number, end: number) {
  const span = end - start
  const steps = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 15000, 30000, 60000]
  const step = steps.find(ms => ms >= span / 8) ?? Math.ceil(span / 120 / 60000) * 60000
  const ticks = Array.from({ length: Math.floor(span / step) + 1 }, (_, i) => start + i * step)
  const width = Math.max(540, Math.ceil(span / step) * (step < 1000 ? 90 : 78))
  return { step, ticks, width }
}

export function agentTimeline(session: BoardSession, now: number, runs = runHistory(session).runs) {
  const { id, activity, tasks, config } = session
  const root = activity.coordinatorId ?? id
  const lanes = new Map<string, Lane>()
  function lane(agentId: string): Lane {
    const row = lanes.get(agentId) ?? { id: agentId, live: false, bars: [] }
    lanes.set(agentId, row)
    return row
  }
  function add(agentId: string, start: number, end: number | undefined, label: string, taskId?: string, phase?: string) {
    const row = lane(agentId)
    row.live ||= end === undefined
    row.bars.push({ agentId, start, end: Math.max(start, end ?? now), label, taskId, phase })
  }
  if (root) lane(root)
  for (const agent of runs.values()) {
    for (const run of agent) add(run.agentId, run.startedAt, run.endedAt, run.title, run.taskId)
  }
  const names = new Map(tasks?.tasks.map(task => [task.id, task.title]))
  if (config?.phases.length !== 0) for (const event of activity.events) {
    if (!event.phase) continue
    const taskId = event.taskId && names.has(event.taskId) ? event.taskId : undefined
    add(event.agentId, event.start, event.end, taskId ? names.get(taskId)! : event.label, taskId, event.phase)
  }
  const rows = [...lanes.values()]
  for (const row of rows) row.bars = segments(row.bars)
  const { peak } = measure(rows.flatMap(row => row.bars), now, 1)
  if (!peak) return
  const { start, end } = sessionRange(session, now, runs)
  return { root, rows, start, end, peak, ...timeAxis(start, end) }
}
