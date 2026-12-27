// 由 npm run build 从 TypeScript 生成。


// src/tools.ts
import { realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { isAbsolute, join } from "node:path";
import { pathToFileURL } from "node:url";

// src/policy.ts
var templateManagementTool = "nexus_template";
var coreCoordinatorTools = [
  "subagent",
  "send_message",
  "interrupt_agent",
  "list_agents",
  "nexus_tasks",
  "nexus_card",
  templateManagementTool
];
var modelDiscoveryTool = "list_subagent_models";
var coordinatorTools = [...coreCoordinatorTools, modelDiscoveryTool];

// src/tools.ts
var name = "nexus-tools";
var inject = ["tools", "nexusDispatch"];
function isAgent(scope) {
  return !!scope && typeof scope === "object" && "id" in scope && "session" in scope && "ctx" in scope;
}
async function hostModules(tools) {
  const anchors = [process.argv[1], process.env.DSH_INSTALL_DIR && join(process.env.DSH_INSTALL_DIR, "package.json")];
  for (const anchor of anchors) {
    if (!anchor || !isAbsolute(anchor)) continue;
    let services;
    let resolve;
    try {
      resolve = createRequire(realpathSync(anchor)).resolve;
      services = resolve("@deepseek-ai/dsh-tools");
    } catch {
      continue;
    }
    const api = await import(pathToFileURL(services).href);
    if (typeof api.ToolsService !== "function" || !(tools instanceof api.ToolsService)) continue;
    const pipeline = await import(pathToFileURL(resolve("@deepseek-ai/dsh-tools/pipeline")).href);
    return { api, pipeline };
  }
  throw new Error("Nexus could not resolve the active DSH tool service");
}
async function apply(ctx) {
  const tools = ctx.tools;
  const allowed = (name2, scope) => coordinatorTools.includes(name2) && (isAgent(scope) ? ctx.nexusDispatch.allowedTools?.(scope).includes(name2) === true : coreCoordinatorTools.includes(name2));
  const { api, pipeline } = await hostModules(tools);
  if (typeof tools.setRoot === "function" && typeof pipeline.NativeToolRegistry === "function") {
    const native = new pipeline.NativeToolRegistry();
    tools.setRoot({
      register: native.register.bind(native),
      include: native.include.bind(native),
      get: (name2, scope) => allowed(name2, scope) ? native.get(name2, scope) : void 0,
      getAll: (scope) => native.getAll(scope).filter((entry) => allowed(entry.name, scope))
    });
    return;
  }
  if (typeof tools.setExecutor === "function" && typeof tools.executable === "function" && typeof api.projectToolSchema === "function" && typeof pipeline.ToolExecutionPipeline === "function" && typeof pipeline.executeToolBatch === "function" && typeof api.ToolNotFoundError === "function") {
    const { executeToolBatch, ToolExecutionPipeline } = pipeline;
    tools.setExecutor({
      describe: (definitions) => ({ schemas: definitions.filter((entry) => coordinatorTools.includes(entry.name)).map((entry) => api.projectToolSchema(entry, false)) }),
      execute: (input) => {
        const { agent, toolSet } = input;
        const excluded = (name2) => ({ name: name2 });
        const resolve = (name2) => allowed(name2, agent) ? tools.executable(name2, agent, toolSet) : void 0;
        const native = new ToolExecutionPipeline(ctx, {
          get: (name2, scope, view) => scope === agent && view === toolSet ? resolve(name2) ?? excluded(name2) : void 0,
          reject: (name2) => resolve(name2) ? void 0 : new api.ToolNotFoundError(name2)
        });
        return executeToolBatch(input, native, () => 10);
      }
    });
    return;
  }
  throw new Error("Nexus requires a supported scoped DSH tool registry or executor");
}
export {
  apply,
  inject,
  name
};
//# sourceMappingURL=tools.js.map
