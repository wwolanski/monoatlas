import { drainRuleObservations } from "#src/features/analysis/infrastructure/eslint/execution-observation.js";

import type { ESLint } from "eslint";

/** Preserve ESLint's ordinary JSON results and append execution observations. */
export default function evidenceFormatter(results: ESLint.LintResult[]): string {
  return JSON.stringify({
    results: results ?? [],
    execution: drainRuleObservations(),
  });
}
