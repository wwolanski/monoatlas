import { defineMessage } from "#src/domain/rules/registry/define-message.js";

export const libraryImport = defineMessage({
  code: "ARCH-027",
  summary:
    "Library imports must follow the selected integration and its declared architecture roles.",
  reason:
    "Each managed library declares its owning decision, permitted modules and roles, and application bootstrap locations. Importing it elsewhere bypasses those boundaries.",
  fix:
    "Use the library selected for this feature and place its imports in the modules and roles named by the diagnostic. Keep library-specific bindings behind the declared composition or adapter boundary.",
  capability: "architecture.integrations.imports",
  certainty: "deterministic",
  tags: ["architecture", "imports", "libraries"],
  executors: [
    {
      provider: "repoatlas",
      integration: "custom-eslint-rule",
      rule: "local/library-boundaries",
      file: "src/infrastructure/eslint/rules/architecture/library-boundaries.js",
    },
  ],
});
