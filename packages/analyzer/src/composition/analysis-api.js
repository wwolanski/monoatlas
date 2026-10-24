/** Load analysis adapters only when the asynchronous use case is invoked. */
export async function analyzeRepository(options = {}) {
  const implementation = await import("#src/analysis/analyze-repository.js");
  return implementation.analyzeRepository(options);
}

/** Applying a plan needs the analysis composition for post-write verification. */
export async function applyRepositoryChangePlan(options = {}) {
  const implementation = await import("#src/analysis/apply-repository-change.js");
  return implementation.applyRepositoryChangePlan(options);
}
