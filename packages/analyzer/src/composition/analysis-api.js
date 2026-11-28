/** Load analysis adapters only when the asynchronous use case is invoked. */
export async function analyzeRepository(options = {}) {
  const implementation = await import("#src/composition/analysis.js");
  return implementation.analyzeRepository(options);
}

/** Load source observers only for a live context query. */
export async function getAgentContext(options = {}) {
  const implementation = await import("#src/composition/agent-context.js");
  return implementation.getAgentContext(options);
}

/** Applying a plan needs the analysis composition for post-write verification. */
export async function applyRepositoryChangePlan(options = {}) {
  const implementation = await import("#src/composition/apply-repository-change.js");
  return implementation.applyRepositoryChangePlan(options);
}
