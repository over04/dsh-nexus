import type { Activity } from './activity.ts'
import type { BoardConfig } from './phases.ts'
import type { Template } from './reply.ts'
import type { TaskBook } from './tasks.ts'
import type { CardMoment } from './templates.ts'

export interface BoardSession {
  id: string
  title: string
  pendingDecision?: boolean
  activity: Activity
  tasks?: TaskBook
  config?: BoardConfig
  templates?: Partial<Record<CardMoment, Template>>
}
