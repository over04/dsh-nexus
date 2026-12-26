// 由 npm run build 从 TypeScript 生成。


// src/policy.ts
var coreCoordinatorTools = [
  "subagent",
  "send_message",
  "interrupt_agent",
  "list_agents",
  "get_subagent_result"
];
var modelDiscoveryTool = "list_subagent_models";
var coordinatorTools = [...coreCoordinatorTools, modelDiscoveryTool];

// src/shared.ts
var workerNamePattern = /^[a-z][a-z0-9-]{0,31}$/;
function validWorkerName(name2) {
  return name2 !== "lead" && workerNamePattern.test(name2);
}

// src/dispatch.ts
var name = "nexus-dispatch";
var inject = ["tools", "nexusDispatch", "systemPrompt"];
var maxDescriptionLength = 1024;
var fields = {
  description: {
    type: "string",
    description: "Short task label in the user\u2019s language (max 1024 chars)."
  },
  prompt: {
    type: "string",
    description: "Goal, constraints, known findings and acceptance criteria."
  },
  name: {
    type: "string",
    description: 'Optional unique lowercase name (1-32 chars: [a-z][a-z0-9-]*, not "lead").'
  },
  mode: {
    type: "string",
    enum: ["readonly", "write"]
  },
  isolation: {
    type: "string",
    enum: ["shared", "worktree"]
  },
  provider: {
    type: "string",
    description: "Required with model."
  },
  model: {
    type: "string",
    description: "Required with provider."
  },
  reasoning_effort: {
    type: "string",
    description: "Requires provider and model."
  }
};
function assignment(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Expected assignment");
  const args = {};
  for (const [key, v] of Object.entries(value)) {
    if (!Object.hasOwn(fields, key) || typeof v !== "string" || !v.trim()) throw new Error("Invalid field: " + key);
    args[key] = v.trim();
  }
  if (!args.description || !args.prompt) throw new Error("Provide description and prompt");
  if (args.description.length > maxDescriptionLength) {
    throw new Error(`description must be at most ${maxDescriptionLength} characters`);
  }
  if (args.name !== void 0 && !validWorkerName(args.name)) {
    throw new Error('Invalid worker name: use 1-32 lowercase letters, digits, or hyphens starting with a letter, and not "lead"');
  }
  if (args.mode !== void 0 && args.mode !== "readonly" && args.mode !== "write") {
    throw new Error('Invalid mode: expected "readonly" or "write"');
  }
  if (args.isolation !== void 0 && args.isolation !== "shared" && args.isolation !== "worktree") {
    throw new Error('Invalid isolation: expected "shared" or "worktree"');
  }
  if (!!args.provider !== !!args.model) throw new Error("Select provider and model together");
  if (args.reasoning_effort && !args.provider) throw new Error("reasoning_effort requires provider and model");
  if (args.reasoning_effort !== void 0 && args.reasoning_effort.length > 64) {
    throw new Error("Invalid reasoning_effort");
  }
  const mode = args.mode ?? "readonly";
  const isolation = mode === "readonly" ? "shared" : args.isolation;
  return {
    description: args.description,
    prompt: args.prompt,
    ...args.name ? { name: args.name } : {},
    mode,
    ...isolation ? { isolation } : {},
    ...args.provider ? { provider: args.provider, model: args.model } : {},
    ...args.reasoning_effort ? { reasoningEffort: args.reasoning_effort } : {}
  };
}
function caller(run) {
  run.signal.throwIfAborted();
  if (!run.agent) throw new Error("A live parent agent is required");
  return run.agent;
}
function apply(ctx) {
  ctx.systemPrompt.context({
    name: "nexus:dispatch-limit",
    order: 123,
    required: true,
    interpolate: false,
    text: ({ session, agent }) => {
      const id = session?.id ?? agent?.session.id;
      if (!id) return "";
      const { limit } = ctx.nexusDispatch.budget(id);
      return `Session subagent limit: ${limit ?? "unlimited"}.`;
    }
  });
  ctx.systemPrompt.context({
    name: "nexus:dispatch-balance",
    order: 124,
    required: true,
    interpolate: false,
    text: ({ session, agent }) => {
      const id = session?.id ?? agent?.session.id;
      if (!id) return "";
      const { limit, used } = ctx.nexusDispatch.budget(id);
      if (limit === void 0) return "";
      return `Used: ${used}; remaining: ${Math.max(0, limit - used)}.`;
    }
  });
  ctx.tools.guard((run) => {
    const allowed = run.agent && ctx.nexusDispatch.allowedTools ? ctx.nexusDispatch.allowedTools(run.agent) : coordinatorTools;
    if (!allowed.includes(run.name)) return {
      reason: "Delegate this work to a subagent.",
      info: { name: "ToolNotFoundError", code: "UNKNOWN_TOOL" }
    };
    return ctx.nexusDispatch.checkToolCall?.(run);
  });
  ctx.tools.register({
    name: "subagent",
    host: "independent",
    description: "Delegate a task to a new subagent.",
    parameters: { type: "object", properties: fields, required: ["description", "prompt"], additionalProperties: false },
    isConcurrencySafe: () => true,
    output: {
      schema: {
        type: "object",
        additionalProperties: false,
        required: ["kind", "name", "mode", "isolation"],
        properties: {
          kind: { type: "string", const: "activation" },
          name: { type: "string" },
          remaining: { type: "integer" },
          mode: { type: "string", enum: ["readonly", "write"] },
          isolation: { type: "string", enum: ["shared", "worktree"] },
          branch: { type: "string" },
          cwd: { type: "string" }
        }
      },
      render: (_, value) => {
        if (!value || typeof value !== "object") return [{ type: "text", text: "started subagent" }];
        const v = value;
        const parts = [`started subagent ${v.name ?? ""}`.trim()];
        if (v.mode) parts.push(`[${v.mode}${v.isolation === "worktree" ? `, worktree${v.branch ? `:${v.branch}` : ""}` : ""}]`);
        if (v.remaining !== void 0) parts.push(`Session dispatch slots remaining: ${v.remaining}.`);
        return [{ type: "text", text: parts.join(" ") }];
      },
      presentationMeta: (_, value) => value
    },
    execute: (input, run) => ctx.nexusDispatch.start(caller(run), assignment(input), run.signal)
  });
  ctx.tools.register({
    name: "get_subagent_result",
    host: "independent",
    description: "Get a subagent\u2019s result or list results if no name is given.",
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: { name: { type: "string", description: "Direct worker name." } }
    },
    isConcurrencySafe: () => true,
    output: { schema: { type: "string" }, render: (_, value) => [{ type: "text", text: String(value) }] },
    async execute(input, run) {
      if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).some((key) => key !== "name")) {
        throw new Error("Expected an optional worker name");
      }
      const name2 = "name" in input ? input.name : void 0;
      if (name2 !== void 0 && (typeof name2 !== "string" || !validWorkerName(name2))) throw new Error("Invalid worker name");
      return JSON.stringify(await ctx.nexusDispatch.result(caller(run), name2));
    }
  });
  ctx.tools.register({
    name: "list_subagent_models",
    host: "independent",
    description: "List available subagent models.",
    parameters: { type: "object", properties: {}, additionalProperties: false },
    isConcurrencySafe: () => true,
    output: { schema: { type: "string" }, render: (_, value) => [{ type: "text", text: String(value) }] },
    async execute(_, run) {
      const routes = await ctx.nexusDispatch.models(caller(run));
      return routes.length ? JSON.stringify(routes) : "No explicit choice. Omit provider and model to use the session default.";
    }
  });
}
export {
  apply,
  inject,
  name
};
//# sourceMappingURL=dispatch.js.map
