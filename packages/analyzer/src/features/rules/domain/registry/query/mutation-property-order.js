import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

export const mutationPropertyOrder = defineMessage({
  code: "QUERY-007",
  summary: "Declare onMutate before mutation error and settlement callbacks.",
  reason:
    "The context returned by onMutate supplies the inferred context type used by onError and onSettled.",
  fix:
    "Move onMutate before onError and onSettled in the useMutation options object so the later callbacks receive the correct context type.",
  capability: "code.quality.tanstack-query.mutation-property-order",
  certainty: "deterministic",
  provider: "@tanstack/eslint-plugin-query",
  tags: ["quality", "tanstack-query", "type-inference"],
  defaultSeverity: "error",
  executors: [
    {
      provider: "@tanstack/eslint-plugin-query",
      integration: "eslint-plugin",
      rule: "@tanstack/query/mutation-property-order",
      file: "src/features/analysis/infrastructure/adapters/out/eslint/query-eslint-config.js",
    },
  ],
});
