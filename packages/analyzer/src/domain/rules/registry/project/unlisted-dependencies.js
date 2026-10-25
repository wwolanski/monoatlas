import { defineMessage } from "#src/domain/rules/registry/define-message.js";

export const unlistedDependencies = defineMessage({
  code: "DEPS-003",
  summary: "Knip reports an unlisted dependency.",
  reason:
    "Knip found a package import that is not declared in the manifest for the importing project. The package may be available only through an undeclared workspace or hoisted dependency.",
  fix: "Declare the imported package in the importing project's dependencies or devDependencies according to how it is used; do not rely on a transitive or hoisted installation.",
  capability: "project.dependencies.unlisted",
  certainty: "static-approximation",
  provider: "knip",
  tags: ["knip"],
  defaultSeverity: "error",
  executors: [
    {
      provider: "knip",
      integration: "cli",
      rule: "unlisted",
    },
  ],
});
