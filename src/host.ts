import type { ZodType } from 'zod'
import type { Choice, Preset, Route, WorkerIsolation, WorkerMode } from './shared'
import type { Admission, contextWindows } from './runtime-context'
import type { Template, ReplyCard } from './reply'
import type { MonitorHost } from './monitor'

// Structural subset shared by the supported DSH distributions. No second copy of Cordis.
export interface Agent {
  readonly id: string
  inject(message: { role: 'user'; id: string; source: { kind: string; form: 'notice'; summary: string }; content: { type: 'text'; text: string }[] }): void
  readonly status: 'running' | 'idle'
  readonly runtimeContext?: unknown
  readonly options?: { readonly provider?: string; readonly model?: string; readonly reasoningEffort?: string }
  readonly model?: { current?(): { readonly provider?: string; readonly model?: string; readonly reasoningEffort?: string } | undefined }
  readonly session: {
    readonly id?: string
    readonly header?: { readonly cwd?: string; readonly parentSession?: string }
    append?(type: string, data: unknown): void
  }
  readonly ctx: {
    tools: {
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
  mode?: WorkerMode
  isolation?: WorkerIsolation
  provider?: string
  model?: string
  reasoningEffort?: string
}

export interface Activation {
  kind: 'activation'
  name: string
  remaining?: number
  mode: WorkerMode
  isolation: WorkerIsolation
  branch?: string
  cwd?: string
}

export interface Dispatch {
  ask(agent: Agent, input: unknown, signal: AbortSignal): Promise<string>
  template(sessionId: string): Template
  canRender(sessionId: string): boolean
  deliver(agent: Agent, input: unknown): ReplyCard
  budget(sessionId: string): { limit?: number; used: number }
  start(agent: Agent, job: Assignment, signal: AbortSignal): Promise<Activation>
  models(agent: Agent): Promise<(Route & { scenario?: string })[]>
  result(agent: Agent, name?: string): Promise<unknown>
  allowedTools?(agent: Agent): string[]
  checkToolCall?(run: ToolRun & { name: string }): string | undefined
}

export interface ToolRun {
  agent?: Agent
  concludeTurn?(): void
  signal: AbortSignal
  arguments?: unknown
}

interface Domain {
  global: { get(): string | null; set(value: string): Promise<void> }
  table(name: 'sessions'): {
    get(id: string): Choice | undefined
    put(id: string, value: Choice): Promise<void>
    entries?(): IterableIterator<[string, Choice]>
  }
  close(): Promise<void>
}

export interface SubagentRunEvent {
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
  agents: { get(id: string): Agent | undefined; turnBoundaryOf(session: object): { lastTurn: number; openTurnStartSeq?: number | null } }
  agentPresets: { composedPreset(ctx: Agent['ctx']): string | undefined; list(): Promise<(Preset & { broken?: unknown })[]> }
  tools: {
    get(name: string, subject?: Agent): unknown
    getRegistration?(name: string, subject?: Agent): unknown
    setRoot?: unknown
  }
  subagents: {
    rootOf(agent: Agent): Agent
    namesOf(agent: Agent): { self: string; parent?: string }
    resolveMaxDepth(): number | undefined
    startActivation(options: {
      provider: 'spawn'; parent: Agent; agentPreset: string; signal: AbortSignal; label: string; name?: string
      childId?: string; cwd?: string
      delivery: 'parent'; maxDepth?: number; agentOptions?: Partial<Route> & { reasoningEffort?: string }; prompt: { type: 'text'; text: string }[]
    }): Promise<{ childId?: string; name: string }>
  }
  get(key: 'sessionController'): { resolveAgent(id: string): Promise<{ agent?: Agent }> } | undefined
  get(key: 'jobs'): ReturnType<NonNullable<MonitorHost['get']>>
  get(key: 'subagentModelSelection'): { defaultRoute?(): Route | undefined } | undefined
  get(key: 'workingDirectory'): {
    get(session: object): string
    host?(session: object): { readonly id: string; readonly cwd: string } | undefined
  } | undefined
  get(key: 'llm'): {
    listProviders(): readonly { id: string }[]
    listModels(provider: string): Promise<readonly { id: string; inputModalities?: readonly string[] }[]>
    isModelInCatalog?(provider: string, model: string): Promise<boolean>
    resolveCallConfig(config: { provider: string; model: string; reasoningEffort?: string }, signal?: AbortSignal): Promise<unknown>
  } | undefined
  get(key: 'sandboxPolicy'): {
    resolve?(request?: { session?: object }): { readonly mode: string }
    overrideOf?(session: object): string | undefined
  } | undefined
  sessionProjections: { register(definition: typeof contextWindows): Promise<Admission> }
  storageDomain: { open(spec: {
    name: string; version: number; tables: { sessions: { valueSchema: ZodType<Choice> } }
    global: { schema: ZodType<string>; initial: string }
  }): Promise<Domain> }
  connection: { fetch: { register(route: {
    path: string; methods: string[]; requestBody: 'buffered'; fetch(request: Request): Promise<Response>
  }): () => Promise<void> } }
  provide(key: 'nexusDispatch', service: Dispatch): () => void
  effect(setup: () => () => void | Promise<void>): void
  on(key: 'agent/created' | 'agent/disposed', fn: (event: { agent: Agent }) => void): void
  on(key: 'agent/turn-stopping', fn: (event: { agent: Agent; turn: number; signal: AbortSignal }) => void): void
  on(key: 'agent/status', fn: (event: { agent: Agent; status: 'running' | 'idle' }) => void): void
  on(key: 'agent-preset/selected', fn: (id: string, preset: string) => void): void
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
