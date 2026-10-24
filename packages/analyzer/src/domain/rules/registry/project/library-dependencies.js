import { defineMessage } from "#src/domain/rules/registry/define-message.js";

export const libraryDependencies = defineMessage({
  code: "DEPS-006",
  summary:
    "An active library integration requires declared and installed supported packages.",
  reason:
    "Selected library integrations declare runtime packages and supported versions in the shared integration catalog. Each owning package must declare and resolve those requirements.",
  fix:
    "Declare the packages named by the diagnostic in the owning runtime manifest using the supported version ranges, install them, and keep installed versions within their declared ranges.",
  capability: "project.dependencies.runtime-integration",
  certainty: "deterministic",
  tags: ["dependencies", "libraries"],
  executors: [
    {
      provider: "repoatlas",
      integration: "native",
      rule: "library-dependencies",
      file: "src/infrastructure/repository/checks/library-dependencies.js",
    },
  ],
});
