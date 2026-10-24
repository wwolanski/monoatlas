import { defineMessage } from "#src/domain/rules/registry/define-message.js";

export const uiModelPurity = defineMessage({
  code: "ARCH-033",
  summary: "Declared presentation models must not depend on React or shared state runtime values.",
  reason: "Models transform input data without owning React state or store lifecycle. The check covers resolved model directories and declared colocated model files, including static ESM re-exports; it cannot prove arbitrary helper purity or infer the responsibility of every colocated file.",
  configuration: { architecture: { status: "declared", effects: ["ui-model-purity"], reason: "This rule enforces the selected boundary for presentation model code." } },
  fix: "Pass snapshots and presentation data into model functions. Keep React hooks and state access in their selected UI boundaries; use type-only imports for shared contracts.",
  capability: "architecture.ui.model-purity",
  certainty: "static-approximation",
  tags: ["architecture", "ui", "state"],
  executors: [{ provider: "repoatlas", integration: "custom-eslint-rule", rule: "local/ui-model-purity", file: "src/infrastructure/eslint/rules/architecture/ui-model-purity.js" }],
});
