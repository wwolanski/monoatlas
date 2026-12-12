import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

export const noUnstableDeps = defineMessage({
  code: "QUERY-004",
  summary: "Do not pass a query hook result object directly into a React Hook dependency array.",
  reason:
    "Query and mutation result objects are not referentially stable. Using the whole object as a dependency can rerun effects and callbacks on every render.",
  fix:
    "Destructure the specific result values or methods the React Hook uses, then list those values in its dependency array.",
  capability: "code.quality.tanstack-query.stable-hook-dependencies",
  certainty: "deterministic",
  provider: "@tanstack/eslint-plugin-query",
  tags: ["quality", "tanstack-query", "react-hooks"],
  defaultSeverity: "error",
  executors: [
    {
      provider: "@tanstack/eslint-plugin-query",
      integration: "eslint-plugin",
      rule: "@tanstack/query/no-unstable-deps",
      file: "src/features/analysis/infrastructure/adapters/out/eslint/query-eslint-config.js",
    },
  ],
});
