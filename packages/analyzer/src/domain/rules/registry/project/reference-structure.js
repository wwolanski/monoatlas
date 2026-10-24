import { defineMessage } from "#src/domain/rules/registry/define-message.js";

export const referenceStructure = defineMessage({
  code: "STRUCTURE-002",
  summary: "Feature-layered source folders must follow their declared ownership.",
  reason:
    "A stable feature template keeps application composition, reusable code, feature behavior, and public entrypoints easy to find. Unlisted folders in closed boundaries make ownership unclear and weaken predictable checks.",
  fix:
    "Move production code into the declared folder that owns its responsibility. Add one configured ARCH-007 public entrypoint to each feature; keep optional layers absent until their responsibilities exist.",
  capability: "repository.structure.reference",
  certainty: "deterministic",
  provider: "repoatlas",
  tags: ["repository-structure", "architecture", "feature-boundaries"],
  defaultSeverity: "error",
  configuration: {
    architecture: { status: "declared", effects: ["ui-hook-structure", "ui-model-structure"], reason: "This rule enforces the declared feature structure, including UI hook and model boundaries." },
    optionsSchema: { type: "object", additionalProperties: false },
    inputs: [
      { path: "architecture", role: "architecture-profile", description: "Enables feature-layered: v1 variants or v2 scoped decisions, optional capabilities and feature overrides; layer names retain their architectural roles." },
      { path: "paths.source", role: "source-root", description: "Repository-relative production source root used by the structural model." },
      { path: "paths.features", role: "feature-root", description: "Immediate child of the source root whose directories are feature modules." },
      { path: "paths.packages", role: "package-root", description: "Optional package tree scanned for symlinks and honored ignores." },
      { path: "paths.tests", role: "test-root", description: "Optional test tree scanned for symlinks and honored ignores." },
      { path: "testing", role: "test-classification", description: "Existing test file patterns determine which files are exempt from production placement checks." },
      { path: "ignores", role: "scan-scope", description: "Repository-relative ignore patterns skip matching structural paths." },
      { path: "rules.ARCH-007.options.entrypoints", role: "public-api", description: "Configured feature entrypoint paths; defaults to the supported index source files." },
    ],
  },
  executors: [
    {
      provider: "repoatlas",
      integration: "native",
      rule: "reference-structure",
      file: "src/infrastructure/repository/checks/reference-structure.js",
    },
  ],
});
