import { realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { isAbsolute, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Agent, Dispatch, Host, PresetContext } from './host.ts'
import { registerDispatch } from './dispatch.ts'
import { coordinatorTools, coreCoordinatorTools } from './policy.ts'

export interface PresetBindings {
  key(agent: Agent): object
  acquire(key: object, dispatch: Dispatch): () => void
}

interface ScopeApi {
  scopeOf(ctx: Agent['ctx']): object | undefined
  scopeParentOf(key: object): object | undefined
  createScope(ctx: Host, key: object): {
    ctx: Omit<PresetContext, 'nexusDispatch'> & { tools: PresetTools }
    rawDispose(): void | Promise<void>
  }
}

interface Definition { name: string }
interface ToolSet { view(scope: unknown): ReadonlyMap<string, Definition> }
interface Batch { agent?: Agent; toolSet?: ToolSet }
interface Registry {
  register(...args: unknown[]): unknown
  include(...args: unknown[]): unknown
  get(name: string, scope: unknown): Definition | undefined
  getAll(scope: unknown): Definition[]
}
interface PresetTools {
  setRoot?(registry: Registry): void
  setExecutor?(executor: { describe(tools: Definition[]): { schemas: unknown[] }; execute(input: Batch): unknown }): void
  executable?(name: string, scope: unknown, toolSet?: ToolSet): Definition | undefined
}
interface Modules {
  NativeToolRegistry?: new () => Registry
  ToolExecutionPipeline?: new (ctx: unknown, source: {
    get(name: string, scope: unknown, toolSet?: ToolSet): Definition | undefined
    reject(name: string): Error | undefined
  }) => unknown
  executeToolBatch?(input: unknown, pipeline: unknown, maxParallel: () => number): unknown
}

function isAgent(scope: unknown): scope is Agent {
  return !!scope && typeof scope === 'object' && 'id' in scope && 'session' in scope && 'ctx' in scope
}

// Resolve the active Host package rather than a copy installed into the plugin or profile.
async function hostModules(tools: Host['tools']) {
  const anchors = [process.argv[1], process.env.DSH_INSTALL_DIR && join(process.env.DSH_INSTALL_DIR, 'package.json')]
  for (const anchor of anchors) {
    if (!anchor || !isAbsolute(anchor)) continue
    let services: string
    let resolve: NodeJS.RequireResolve
    try {
      resolve = createRequire(realpathSync(anchor)).resolve
      services = resolve('@deepseek-ai/dsh-tools')
    } catch { continue }
    const api = await import(pathToFileURL(services).href)
    if (typeof api.ToolsService !== 'function' || !(tools instanceof api.ToolsService)) continue
    const pipeline: Modules = await import(pathToFileURL(resolve('@deepseek-ai/dsh-tools/pipeline')).href)
    const scope: ScopeApi = await import(pathToFileURL(resolve('@deepseek-ai/dsh-scope')).href)
    return { api, pipeline, scope }
  }
  throw new Error('Nexus could not resolve the active DSH tool service')
}

function installRoot(ctx: { tools: PresetTools }, dispatch: Dispatch, { api, pipeline }: Awaited<ReturnType<typeof hostModules>>) {
  const tools = ctx.tools
  const allowed = (name: string, scope: unknown) => coordinatorTools.includes(name) && (isAgent(scope)
    ? dispatch.allowedTools?.(scope).includes(name) === true
    : (coreCoordinatorTools as readonly string[]).includes(name))
  if (typeof tools.setRoot === 'function' && typeof pipeline.NativeToolRegistry === 'function') {
    const native = new pipeline.NativeToolRegistry()
    tools.setRoot({
      register: native.register.bind(native),
      include: native.include.bind(native),
      get: (name, scope) => allowed(name, scope) ? native.get(name, scope) : undefined,
      getAll: scope => native.getAll(scope).filter(entry => allowed(entry.name, scope)),
    })
    return
  }
  if (typeof tools.setExecutor === 'function' && typeof tools.executable === 'function'
    && typeof api.projectToolSchema === 'function' && typeof pipeline.ToolExecutionPipeline === 'function'
    && typeof pipeline.executeToolBatch === 'function' && typeof api.ToolNotFoundError === 'function') {
    const { executeToolBatch, ToolExecutionPipeline } = pipeline
    tools.setExecutor({
      describe: definitions => ({ schemas: definitions.filter(entry => coordinatorTools.includes(entry.name))
        .map(entry => api.projectToolSchema(entry, false)) }),
      execute: input => {
        const { agent, toolSet } = input
        // Resolve against the native captured view (including revocation). An inert entry
        // lets the legacy pipeline reject before invoking policy or requesting approval.
        const excluded = (name: string) => ({ name })
        const resolve = (name: string) => allowed(name, agent) ? tools.executable!(name, agent, toolSet) : undefined
        const native = new ToolExecutionPipeline(ctx, {
          get: (name, scope, view) => scope === agent && view === toolSet ? resolve(name) ?? excluded(name) : undefined,
          reject: name => resolve(name) ? undefined : new api.ToolNotFoundError(name),
        })
        return executeToolBatch(input, native, () => 10)
      },
    })
    return
  }
  throw new Error('Nexus requires a supported scoped DSH tool registry or executor')
}

// Keep the tool root on the preset key, not on the Agent: an unloaded Agent root
// would still shadow the next preset. Only the Host owns the registrations.
export async function preparePresets(host: Host): Promise<PresetBindings> {
  const modules = await hostModules(host.tools)
  const { scope } = modules
  const mounted = new Map<object, { users: number; dispose(): void }>()
  return {
    key(agent) {
      const self = scope.scopeOf(agent.ctx)
      const key = self && scope.scopeParentOf(self)
      if (!key) throw new Error('Nexus coordinator has no preset scope')
      return key
    },
    acquire(key, dispatch) {
      let binding = mounted.get(key)
      if (!binding) {
        const { ctx, rawDispose } = scope.createScope(host, key)
        try {
          installRoot(ctx, dispatch, modules)
          registerDispatch({ tools: ctx.tools, systemPrompt: ctx.systemPrompt, nexusDispatch: dispatch })
        } catch (error) {
          void rawDispose()
          throw error
        }
        binding = { users: 0, dispose: rawDispose }
        mounted.set(key, binding)
      }
      binding.users++
      return () => {
        if (--binding.users === 0) {
          mounted.delete(key)
          binding.dispose()
        }
      }
    },
  }
}
