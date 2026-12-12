/** Load analysis adapters only when the asynchronous use case is invoked. */
export async function analyzeRepository(options = {}) {
  const implementation = await import("#src/features/analysis/composition/analysis.js");
  return implementation.analyzeRepository(options);
}
