import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

export const noRestDestructuring = defineMessage({
  code: "QUERY-002",
  summary: "Select query result properties explicitly instead of using rest destructuring.",
  reason:
    "Rest destructuring observes every query result property, which can trigger renders when unrelated tracked properties change.",
  fix:
    "Destructure only the result properties this module uses. Use the query's select option when the data shape itself should be transformed.",
  capability: "code.quality.tanstack-query.tracked-query-properties",
  certainty: "deterministic",
  provider: "@tanstack/eslint-plugin-query",
  tags: ["quality", "tanstack-query", "reactivity"],
  defaultSeverity: "warning",
  executors: [
    {
      provider: "@tanstack/eslint-plugin-query",
      integration: "eslint-plugin",
      rule: "@tanstack/query/no-rest-destructuring",
      file: "src/features/analysis/infrastructure/adapters/out/eslint/query-eslint-config.js",
    },
  ],
});
