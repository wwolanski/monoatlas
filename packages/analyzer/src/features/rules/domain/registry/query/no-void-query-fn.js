import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

export const noVoidQueryFn = defineMessage({
  code: "QUERY-006",
  summary: "A query function must resolve to a defined value.",
  reason:
    "TanStack Query stores the resolved query function value as query data and cannot represent undefined as a successful result.",
  fix:
    "Return the fetched or computed data from queryFn. Use mutations for writes; queries should represent readable data. If a read has no value, return an explicit value such as null and model that result in its type.",
  capability: "code.quality.tanstack-query.defined-query-data",
  certainty: "deterministic",
  provider: "@tanstack/eslint-plugin-query",
  tags: ["quality", "tanstack-query", "query-data"],
  defaultSeverity: "error",
  executors: [
    {
      provider: "@tanstack/eslint-plugin-query",
      integration: "eslint-plugin",
      rule: "@tanstack/query/no-void-query-fn",
      file: "src/features/analysis/infrastructure/adapters/out/eslint/query-eslint-config.js",
    },
  ],
});
