import { defineMessage } from "#src/registry/define-message.js";

export const sourceDirectory = defineMessage({
  code: "STRUCTURE-001",
  summary: "The configured source directory must exist.",
  reason:
    "A stable source root makes repository layout and tool scopes predictable.",
  fix: "Create the directory or configure rules.STRUCTURE-001.options.directory.",
  capability: "repository.structure.source-directory",
  certainty: "deterministic",
  provider: "repoatlas",
  tags: ["repository-structure"],
  defaultSeverity: "error",
  executors: [
    {
      provider: "repoatlas",
      integration: "native",
      rule: "source-directory",
      file: "src/providers/source-directory.js",
    },
  ],
});
