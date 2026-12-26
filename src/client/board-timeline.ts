import { compressTimeline } from '../activity.ts'
import type { ActivityEvent } from '../activity.ts'

interface Peak {
  at: number; count: number; phases: Map<string, number>
}

// Each column shows a real peak, not the number of people whose calls touched that bucket.
// If an agent has several concurrent tools, its newest active phase wins one stack position.
export function concurrency(events: ActivityEvent[], now: number, idleGapMs: number, columns = 36) {
  const range = compressTimeline(events, now, idleGapMs)
  const { start, end, span, offset, gaps } = range
  const size = span > 0 ? columns : 1
  const bars = Array<Peak | undefined>(size).fill(undefined)
  const index = (time: number) => span > 0 ? offset(time) * size / span : 0
  const breaks = gaps.map(gap => ({ ...gap, position: (index(gap.start) + index(gap.end)) * 50 / size }))
  function timestamp(position: number) {
    let time = start + span * position
    for (const gap of gaps) {
      if (time < gap.start) break
      const length = gap.end - gap.start
      if (time < gap.start + idleGapMs) return gap.start + length * (time - gap.start) / idleGapMs
      time += length - idleGapMs
    }
    return time
  }
  const times = new Map<number, { start: ActivityEvent[]; end: ActivityEvent[] }>()
  function point(at: number) {
    const entry = times.get(at) ?? { start: new Array<ActivityEvent>(), end: new Array<ActivityEvent>() }
    times.set(at, entry)
    return entry
  }
  for (const event of events) {
    point(event.start).start.push(event)
    point(Math.max(event.start, event.end ?? now)).end.push(event)
  }
  const order = [...times.keys()].sort((a, b) => a - b)
  const active = new Set<ActivityEvent>()
  let peak = 0
  function sample(at: number, next: number) {
    if (!active.size) return
    const agents = new Map<string, string>()
    for (const event of active) agents.set(event.agentId, event.phase)
    const phases = new Map<string, number>()
    for (const phase of agents.values()) phases.set(phase, (phases.get(phase) ?? 0) + 1)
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
  return { bars, breaks, ticks, start, end, peak, saved: end - start - span }
}
