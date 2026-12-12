/** Load source observers only for a live context query. */
export async function getAgentContext(options = {}) {
  const implementation = await import("#src/features/inspection/composition/agent-context.js");
  return implementation.getAgentContext(options);
}
