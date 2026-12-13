import type { AnalysisOptions, AnalysisReport } from "#src/features/analysis/domain/run-options.types.js";

/** Load analysis adapters only when the asynchronous use case is invoked. */
export async function analyzeRepository(options: AnalysisOptions = {}): Promise<AnalysisReport> {
  const implementation = await import("#src/features/analysis/composition/analysis.js");
  return implementation.analyzeRepository(options);
}
