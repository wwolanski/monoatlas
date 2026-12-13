import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

export const crossModulePrivateImport = defineMessage({
  code: "TEST-001",
  family: "TEST",
  subject: "dependency-edge",
  summary: "A module-owned test must not deep-import another module's private implementation.",
  reason:
    "Tests may use private implementation details of their owning module, but cross-module private imports bypass the target module's contract and couple tests to internals.",
  fix:
    "Do not publish the private symbol merely to satisfy this rule. Test through the target module's existing public behavior, or move the white-box test under the module that owns the implementation. If neither is appropriate, stop and request a separate API-design decision; do not change the public API as a lint fix.",
  capability: "tests.boundaries.owned-module-only",
  certainty: "deterministic",
  provider: "monoatlas",
  tags: ["tests", "boundaries", "imports"],
  defaultSeverity: "error",
  configuration: {
    optionsSchema: {
      type: "object",
      additionalProperties: false,
      properties: {},
    },
  },
  executors: [
    {
      provider: "monoatlas",
      integration: "custom-eslint-rule",
      rule: "local/test-module-boundary",
      file: "src/features/analysis/infrastructure/adapters/out/eslint/rules/tests/test-module-boundary.js",
    },
  ],
});
