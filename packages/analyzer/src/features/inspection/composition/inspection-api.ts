import type { getAgentContext } from "#src/features/inspection/composition/agent-context.js";

/** Load source observers only for a live context query. */
async function composeAgentContext(options: Parameters<typeof getAgentContext>[0] = {}): ReturnType<typeof getAgentContext> {
  const implementation = await import("#src/features/inspection/composition/agent-context.js");
  return implementation.getAgentContext(options);
}

export { composeAgentContext as getAgentContext };
