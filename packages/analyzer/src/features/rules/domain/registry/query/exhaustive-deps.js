import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

export const exhaustiveDeps = defineMessage({
  code: "QUERY-001",
  summary: "Query functions must include every input value in the query key.",
  reason:
    "TanStack Query uses the query key to identify cached data. If the query function reads a value that is absent from the key, different inputs can reuse the same cache entry.",
  fix:
    "Add each value read by queryFn to queryKey, using a stable, serializable key segment that represents that input.",
  capability: "code.quality.tanstack-query.exhaustive-deps",
  certainty: "deterministic",
  provider: "@tanstack/eslint-plugin-query",
  tags: ["quality", "tanstack-query", "query-cache"],
  defaultSeverity: "error",
  configuration: {
    optionsSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
    providerOptions: {
      exposed: false,
      reason:
        "MonoAtlas does not expose provider-specific allowlists for query-key dependencies.",
    },
  },
  executors: [
    {
      provider: "@tanstack/eslint-plugin-query",
      integration: "eslint-plugin",
      rule: "@tanstack/query/exhaustive-deps",
      file: "src/features/analysis/infrastructure/adapters/out/eslint/query-eslint-config.js",
    },
  ],
});
