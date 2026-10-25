import { defineMessage } from "#src/domain/rules/registry/define-message.js";

export const selfPublicEntrypointImport = defineMessage({
  code: "BOUNDARY-016",
  subject: "dependency-edge",
  summary: "Module code must not import through its own public entrypoint.",
  reason:
    "Public entrypoints are boundaries for external consumers; internal self-imports add indirection and increase cycle risk.",
  fix:
    "Import the symbol directly from its internal source using the active canonical import-path policy.",
  capability: "code.architecture.no-self-public-entrypoint-import",
  certainty: "deterministic",
  provider: "repoatlas",
  tags: ["architecture", "boundaries", "imports", "public-api"],
  defaultSeverity: "error",
  executors: [
    {
      provider: "repoatlas",
      integration: "custom-eslint-rule",
      rule: "local/no-self-public-entrypoint-import",
      file: "src/infrastructure/eslint/rules/architecture/no-self-public-entrypoint-import.js",
    },
  ],
});
