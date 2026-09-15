import { defineMessage } from "#src/registry/define-message.js";

export const crossModulePrivateImport = defineMessage({
  code: "TEST-001",
  summary: "A module-owned test must not deep-import another module's private implementation.",
  reason:
    "Tests may use private implementation details of their owning module, but cross-module private imports bypass the target module's contract and couple tests to internals.",
  fix:
    "Import from the target module's public or testing entrypoint, or move and reclassify the test under the module that owns the private implementation.",
  capability: "tests.boundaries.owned-module-only",
  certainty: "deterministic",
  provider: "repoatlas",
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
      provider: "repoatlas",
      integration: "custom-eslint-rule",
      rule: "local/test-module-boundary",
      file: "src/eslint-rules/test-module-boundary.js",
    },
  ],
});
