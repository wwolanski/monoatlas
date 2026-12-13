import type { getAgentContext as query } from "#src/features/inspection/composition/agent-context.js";

/** Load source observers only for a live context query. */
export async function getAgentContext(options: Parameters<typeof query>[0] = {}): ReturnType<typeof query> {
  const implementation = await import("#src/features/inspection/composition/agent-context.js");
  return implementation.getAgentContext(options);
}
