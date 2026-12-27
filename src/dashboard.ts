import type { Activity } from './activity.ts'
import type { BoardConfig } from './phases.ts'
import type { ReplyCard } from './reply.ts'
import type { TaskBook } from './tasks.ts'

export interface PublishedCard {
  id: string; taskId: string; authorId: string; turn: number; card: ReplyCard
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
}
