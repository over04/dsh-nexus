import type { ZodType } from 'zod'
import type { Choice, Preset, Route } from './shared'
import type { Admission, contextWindows } from './runtime-context'
import type { BoardMessage, PublishedCard } from './dashboard'
import type { MonitorHost } from './monitor'
import type { Activity } from './activity'
import type { TaskBook } from './tasks'

// Structural subset shared by the supported DSH distributions. No second copy of Cordis.
export interface Agent {
  readonly id: string
  readonly status: 'running' | 'idle'
  readonly runtimeContext?: unknown
  readonly inbox?: {
    readonly nextStep: readonly { source?: { kind?: string } }[]
    readonly nextTurn: readonly { source?: { kind?: string } }[]
  }
  readonly options?: { readonly provider?: string; readonly model?: string; readonly reasoningEffort?: string }
  readonly model?: { current?(): { readonly provider?: string; readonly model?: string; readonly reasoningEffort?: string } | undefined }
  readonly session: {
    readonly id?: string
    readonly header?: { readonly parentSession?: string; readonly origin?: string; readonly cwd?: string }
  }
  readonly ctx: {
    tools: {
      register: PresetContext['tools']['register']
      restrict(filter: { allow?: string[]; deny?: string[] }): () => void
      guard(check: (run: ToolRun & { name: string }) => string | undefined): () => void
    }
    systemPrompt: {
      section(entry: { name: string; order: number; text: string }): () => void
      context(entry: {
        name: string; order: number; text: string | (() => string)
        interpolate?: boolean; required?: boolean
      }): () => void
    }
  }
}

export interface Assignment {
  description: string
  prompt: string
  verification?: string
  persistentTests?: 'update' | 'none'
  name?: string
  taskId: string
  provider?: string
  model?: string
  reasoningEffort?: string
}

export interface Activation {
  kind: 'activation'
  name: string
  remaining?: number
}

export interface Dispatch {
  readonly skillDirectory: string
  catalog(sessionId: string): string
  card(agent: Agent, input: unknown, signal: AbortSignal): Promise<unknown>
  template(agent: Agent, input: unknown, signal: AbortSignal): Promise<unknown>
  canRender(sessionId: string): boolean
  budget(sessionId: string): { limit?: number; used: number }
  start(agent: Agent, job: Assignment, signal: AbortSignal): Promise<Activation>
  models(agent: Agent): Promise<(Route & { scenario?: string })[]>
  tasks(agent: Agent, input: unknown, signal: AbortSignal): Promise<unknown>
  allowedTools?(agent: Agent): string[]
}

export interface ToolRun {
  agent?: Agent
  concludeTurn?(): void
  signal: AbortSignal
  arguments?: unknown
}

export type StoredActivity = Activity & { messages?: BoardMessage[] }

interface Tables {
  sessions: Choice
  boards: TaskBook
  activities: StoredActivity
  decisions: string
  cards: PublishedCard[]
}

export interface Domain {
  global: { get(): string | null; set(value: string): Promise<void> }
  table<K extends keyof Tables>(name: K): {
    get(id: string): Tables[K] | undefined
    put(id: string, value: Tables[K]): Promise<void>
    entries?(): IterableIterator<[string, Tables[K]]>
    delete(id: string): Promise<boolean>
  }
  close(): Promise<void>
}

export type Serial = <T>(id: string, run: () => Promise<T>) => Promise<T>

export interface SubagentRunEvent {
  readonly runId: string
  readonly id: string
  readonly parentSessionId: string
  readonly local?: boolean
}

export interface SubagentEndEvent extends SubagentRunEvent {
  readonly stopReason: 'completed' | 'aborted' | 'error' | 'max-tokens' | 'refusal' | string
  readonly lastAssistantMessage?: readonly { readonly type: string; readonly text?: string }[]
}

export type Host = NexusHost & MonitorHost
interface NexusHost {
  agents: { get(id: string): Agent | undefined; list(): Agent[]; turnBoundaryOf(session: object): { lastTurn: number; openTurnStartSeq?: number | null } }
  agentPresets: { composedPreset(ctx: Agent['ctx']): string | undefined; list(): Promise<(Preset & { broken?: unknown })[]> }
  tools: {
    get(name: string, subject?: Agent): unknown
    getRegistration?(name: string, subject?: Agent): unknown
    setRoot?: unknown
  }
  subagents: {
    prompt?: unknown
    rootOf(agent: Agent): Agent
    namesOf(agent: Agent): { self: string; parent?: string }
    resolveName(agent: Agent, name: string, signal: AbortSignal): Promise<string>
    sendMessage(agent: Agent, target: string, content: { type: 'text'; text: string }[], options: { signal: AbortSignal }): Promise<string>
    resolveMaxDepth(): number | undefined
    startActivation(options: {
      provider: 'spawn'; parent: Agent; agentPreset: string; signal: AbortSignal; label: string; name?: string
      childId: string
      delivery: 'parent'; maxDepth?: number; agentOptions?: Partial<Route> & { reasoningEffort?: string }; prompt: { type: 'text'; text: string }[]
    }): Promise<{ childId: string; name: string }>
  }
  get(key: 'sessionController'): { prompt?: unknown; resolveAgent(id: string): Promise<{ agent?: Agent }> } | undefined
  get(key: 'workspaceRegistry'): {
    resolveBySession(sessionId: string): { id: string; sessionIds: readonly string[] } | undefined
    readonly archivedSessionIds: readonly string[]
  } | undefined
  get(key: 'sessionTitle'): { get(session: object): { title: string } | undefined } | undefined
  get(key: 'jobs'): ReturnType<NonNullable<MonitorHost['get']>>
  get(key: 'subagentModelSelection'): { defaultRoute?(): Route | undefined } | undefined
  get(key: 'llm'): {
    listProviders(): readonly { id: string }[]
    listModels(provider: string): Promise<readonly { id: string; inputModalities?: readonly string[] }[]>
    isModelInCatalog?(provider: string, model: string): Promise<boolean>
    resolveCallConfig(config: { provider: string; model: string; reasoningEffort?: string }, signal?: AbortSignal): Promise<unknown>
  } | undefined
  sessionProjections: {
    register(definition: typeof contextWindows): Promise<Admission>
    getProjections?(session: object, keys: ['subagentCatalog']): unknown
  }
  storageDomain: { open(spec: {
    name: string; version: number; compatibleVersions?: number[]; tables: { [K in keyof Tables]: { valueSchema: ZodType<Tables[K]> } }
    global: { schema: ZodType<string>; initial: string }
  }): Promise<Domain> }
  connection: { fetch: { register(route: {
    path: string; methods: string[]; requestBody: 'buffered'; fetch(request: Request): Promise<Response>
  }): () => Promise<void> } }
  provide(key: 'nexusDispatch', service: Dispatch): () => void
  effect(setup: () => () => void | Promise<void>): void
  on(key: 'agent/created' | 'agent/disposed', fn: (event: { agent: Agent }) => void): void
  on(key: 'agent/inbox/inserted', fn: (event: { agent: Agent; message: unknown }) => void): void
  on(key: 'agent/status', fn: (event: { agent: Agent; status: 'running' | 'idle' }) => void): void
  on(key: 'agent-preset/selected', fn: (id: string, preset: string) => void): void
  on(key: 'domain/changed', fn: (change: { domain: string }) => void): void
  on(key: 'workspace/session-deleted', fn: (request: { sessionIds: readonly string[] }) => void): void
  on(key: 'tools/change', fn: () => void): void
  on(key: 'tools/execute', fn: (run: ToolRun, next: () => Promise<unknown>) => Promise<unknown>): void
  on(key: 'subagent/start', fn: (info: SubagentRunEvent) => void): void
  on(key: 'subagent/end', fn: (info: SubagentEndEvent) => void): void
  on(key: 'agent/pre-step', fn: (event: { agent: Agent }, next: () => Promise<unknown>) => Promise<unknown>): void
}

export interface PresetContext {
  nexusDispatch: Dispatch
  systemPrompt: {
    context(entry: {
      name: string; order: number; required: boolean; interpolate: boolean
      text(context: { session?: { id: string }; agent?: Agent }): string
    }): () => void
  }
  tools: {
    register(tool: {
      name: string; description: string; host: 'independent'; parameters: Record<string, unknown>
      output: { schema: Record<string, unknown>; render(args: unknown, result: unknown): { type: 'text'; text: string }[]; presentationMeta?(args: unknown, value: unknown): unknown }
      isConcurrencySafe(): boolean; execute(input: unknown, run: ToolRun): Promise<unknown>
    }): () => void
    guard(check: (run: ToolRun & { name: string }) => string | { reason: string; info: { name: string; code: string } } | undefined): () => void
  }
}
