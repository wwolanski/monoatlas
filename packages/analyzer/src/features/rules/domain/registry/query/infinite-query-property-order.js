import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

export const infiniteQueryPropertyOrder = defineMessage({
  code: "QUERY-005",
  summary: "Declare the infinite query function before its page parameter callbacks.",
  reason:
    "The callback types depend on the query function's inferred page data, so declaring the query function first preserves correct type inference.",
  fix:
    "Move queryFn before getPreviousPageParam and getNextPageParam in the infinite query options object.",
  capability: "code.quality.tanstack-query.infinite-query-property-order",
  certainty: "deterministic",
  provider: "@tanstack/eslint-plugin-query",
  tags: ["quality", "tanstack-query", "type-inference"],
  defaultSeverity: "error",
  executors: [
    {
      provider: "@tanstack/eslint-plugin-query",
      integration: "eslint-plugin",
      rule: "@tanstack/query/infinite-query-property-order",
      file: "src/features/analysis/infrastructure/adapters/out/eslint/query-eslint-config.js",
    },
  ],
});
