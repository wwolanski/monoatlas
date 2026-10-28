import { drainRuleObservations } from "#src/infrastructure/eslint/execution-observation.js";

/** Preserve ESLint's ordinary JSON results and append execution observations. */
export default function evidenceFormatter(results) {
  return JSON.stringify({
    results: results ?? [],
    execution: drainRuleObservations(),
  });
}
