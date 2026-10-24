import { defineMessage } from "#src/domain/rules/registry/define-message.js";

export const packageLayerDependency = defineMessage({
  code: "ARCH-023",
  summary: "{{packageName}} {{fromLayer}} layer imports its {{toLayer}} layer.",
  reason: "The package uses a layered layout and inner layers must not depend on outer layers.",
  fix: "Move the shared contract into the inner layer or pass the outer implementation through the package composition layer.",
  tags: ["packages", "architecture", "layers"],
  executors: [{ provider: "repoatlas", integration: "custom-eslint-rule", rule: "local/package-layer-boundaries", file: "src/infrastructure/eslint/rules/architecture/package-boundaries.js" }],
});
