import { createHash } from 'node:crypto'
import { activityLimits } from './activity.ts'
import type { ActivityCheck, ActivityEvent, ActivityFile, ActivityHint } from './activity.ts'
import type { BoardConfig } from './phases.ts'

export interface OpenCall {
  event: ActivityEvent
  masked?: boolean
  scope: string
  key?: string
  changed?: boolean
}

interface History {
  checks: Map<string, ActivityCheck>
  open: Map<symbol | string, OpenCall>
  events: ActivityEvent[]
}

function digest(...parts: string[]) {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex')
}

// The only wildcard is '*'. Never evaluate user patterns as regular expressions.
function matches(value: string, pattern: string): boolean {
  const parts = pattern.split('*')
  if (parts.length === 1) return value === pattern
  const last = parts[parts.length - 1]
  if (!value.startsWith(parts[0]) || !value.endsWith(last)) return false
  let offset = parts[0].length
  for (let index = 1; index < parts.length - 1; index++) {
    const found = value.indexOf(parts[index], offset)
    if (found < 0) return false
    offset = found + parts[index].length
  }
  return offset <= value.length - last.length
}

export function commandMatches(value: string, pattern: string): boolean {
  const prefix = pattern.trim()
  return matches(value, prefix) || matches(value, prefix + ' *')
}

function stability(command: string, description: string, board: BoardConfig) {
  if (board.stabilityPatterns.some(pattern => commandMatches(command, pattern) || commandMatches(description, pattern))) return true
  if (/稳定性|排查偶现|\b(?:flaky|flakiness|stability)\b/i.test(description)) return true
  if (/(?:^|\s)--(?:stress|stability)(?:\s|$)/i.test(command)) return true
  // In particular, go test -count=1 disables caching; it is not a stability run.
  const repeat = /(?:^|\s)(?:--?count|--repeat(?:-each)?|--runs-per-test)(?:=|\s+)(\d+)(?=\s|$)/g
  return Array.from(command.matchAll(repeat)).some(match => Number(match[1]) > 1)
}

/** Labels intentionally omit arguments; they cannot distinguish different test targets. */
export function beginCall(history: History, event: ActivityEvent, masked: boolean | undefined, board: BoardConfig,
  args: Record<string, unknown>, host: string, cwd: string): OpenCall {
  const call: OpenCall = { event, masked, scope: digest(host, cwd) }
  if (!event.verification || typeof args.command !== 'string') return call
  const command = args.command.trim().replace(/;$/, '').replace(/'[^']*'|"[^"]*"|[ \t]+/g, part => part.trim() ? part : ' ')
  const description = typeof args.description === 'string' ? args.description : ''
  if (stability(command, description, board)) {
    event.attempt = 'stability'
    return call
  }
  call.key = digest(call.scope, event.tool, typeof args.workdir === 'string' ? args.workdir : '', command)
  const prior = history.checks.get(call.key)
  if (!prior) event.attempt = 'first'
  else if (prior.changed) event.attempt = 'changed'
  else if (prior.outcome === 'failed') event.attempt = 'retry'
  else {
    event.attempt = 'repeat'
    event.repeatCount = prior.repeatCount + 1
  }
  return call
}

const projectFile = /(?:^|[\\/])(?:package(?:-lock)?\.json|(?:ts|js)config(?:\.[^.]+)?\.json|[^/\\]+\.config\.[^/\\]+|pyproject\.toml|requirements[^/\\]*\.txt|go\.(?:mod|sum)|cargo\.toml|(?:make|docker)file|pom\.xml|build\.gradle(?:\.kts)?|[^/\\]+\.lock|pnpm-lock\.yaml)$/i

/** Only committed effects invalidate a pass. A different worktree has independent inputs. */
export function changedFile(history: History, call: OpenCall, path: string, kind: ActivityFile['kind']) {
  if (call.changed || (kind === 'other' && !projectFile.test(path))) return
  call.changed = true
  for (const prior of history.checks.values()) if (prior.scope === call.scope) prior.changed = true
  for (const active of history.open.values()) if (active.key && active.scope === call.scope) active.changed = true
}

export function finishCheck(history: History, call: OpenCall) {
  const { event, scope, key } = call
  if (!key || !event.outcome || (history.checks.get(key)?.startedAt ?? -1) > event.start) return
  history.checks.delete(key)
  if (event.outcome === 'unknown') return
  if (history.checks.size >= activityLimits.checks) {
    const oldest = history.checks.keys().next().value
    if (oldest !== undefined) history.checks.delete(oldest)
  }
  history.checks.set(key, { key, scope, agentId: event.agentId, startedAt: event.start, outcome: event.outcome,
    repeatCount: event.repeatCount ?? 0, changed: !!call.changed })
}

/** Show at most one current hint of each kind, never a transcript of tool results. */
export function activityHints(history: History, usage: { toolMs: number; verificationMs: number }, board: BoardConfig) {
  const hints: ActivityHint[] = []
  if (board.repeatEnabled) {
    let highest: ActivityHint | undefined
    function consider(agentId: string, count: number) {
      if (count >= board.repeatLimit && count >= (highest?.count ?? 0)) {
        highest = { kind: 'repeat', agentId, count, limit: board.repeatLimit }
      }
    }
    for (const check of history.checks.values()) {
      if (!check.changed && check.outcome === 'passed') consider(check.agentId, check.repeatCount)
    }
    for (const { event, changed } of history.open.values()) {
      if (!changed && event.repeatCount) consider(event.agentId, event.repeatCount)
    }
    if (highest) hints.push(highest)
  }
  if (board.streakEnabled) {
    const streaks = new Map<string, number>()
    for (const { agentId, phase, verification } of history.events) {
      if (phase) continue
      if (verification) streaks.set(agentId, (streaks.get(agentId) ?? 0) + 1)
      else streaks.delete(agentId)
    }
    const count = Math.max(0, ...streaks.values())
    const agentId = [...streaks].find(([, n]) => n === count)?.[0]
    if (agentId && count >= board.streakLimit) hints.push({ kind: 'streak', agentId, count, limit: board.streakLimit })
  }
  if (board.testShareEnabled) {
    const share = usage.toolMs ? usage.verificationMs / usage.toolMs : 0
    if (share > board.testShareLimit) hints.push({ kind: 'share', count: share, limit: board.testShareLimit })
  }
  return hints
}
