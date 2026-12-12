import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

export const stableQueryClient = defineMessage({
  code: "QUERY-003",
  summary: "A QueryClient instance must remain stable across renders.",
  reason:
    "Creating a client during each render replaces the cache and its observers, so queries cannot retain their state reliably.",
  fix:
    "Initialize the owning application QueryClient once with React.useState, or supply an explicitly owned stable instance. Keep separate clients for independent application or request scopes.",
  capability: "code.quality.tanstack-query.stable-client",
  certainty: "deterministic",
  provider: "@tanstack/eslint-plugin-query",
  tags: ["quality", "tanstack-query", "cache-lifecycle"],
  defaultSeverity: "error",
  executors: [
    {
      provider: "@tanstack/eslint-plugin-query",
      integration: "eslint-plugin",
      rule: "@tanstack/query/stable-query-client",
      file: "src/features/analysis/infrastructure/adapters/out/eslint/query-eslint-config.js",
    },
  ],
});
