import type { Activity } from './activity.ts'
import type { BoardConfig } from './phases.ts'
import type { ReplyCard } from './reply.ts'
import type { TaskBook } from './tasks.ts'
import { record } from './templates.ts'

export interface PublishedCard {
  id: string; taskId: string; authorId: string; turn: number; card: ReplyCard
}

export interface BoardMessage {
  id: string; from: string | null; to: string; at: number; text: string
}

export const maxMessageLength = 4096
export const messageLimits = { count: 128, chars: 64 * 1024 } as const

export function isMessageId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 256 && !/[\x00-\x20\x7f]/.test(value)
}

export function isBoardMessages(value: unknown): value is BoardMessage[] {
  if (!Array.isArray(value) || value.length > messageLimits.count) return false
  const ids = new Set<string>()
  let chars = 0
  for (const item of value) {
    if (!record(item) || Object.keys(item).length !== 5 || !isMessageId(item.id) || ids.has(item.id)
      || !isMessageId(item.to) || (item.from !== null && !isMessageId(item.from)) || item.to === item.from
      || typeof item.at !== 'number' || !Number.isSafeInteger(item.at) || item.at < 0 || item.at > 8.64e15
      || typeof item.text !== 'string' || item.text.length > maxMessageLength || !item.text.trim()) return false
    chars += item.text.length
    ids.add(item.id)
  }
  return chars <= messageLimits.chars
}

export interface BoardSession {
  id: string
  title: string
  cwd?: string
  pendingDecision?: boolean
  activity: Activity
  tasks?: TaskBook
  config?: BoardConfig
  cards?: PublishedCard[]
  messages?: BoardMessage[]
  messageTargets?: string[]
}
