import { defineMessage } from "#src/domain/rules/registry/define-message.js";

export const uiModelPurity = defineMessage({
  code: "ARCH-033",
  summary: "Presentation transformations must avoid recognized React, state and consumer runtime dependencies, external effects and direct input mutations.",
  reason: "Models transform input data without owning React state or store lifecycle. The check covers model, mapper and formatter directories and conventional files, including JSX rendering, static ESM re-exports, recognized effects and direct input mutations. Formatters do not depend on mappers. It cannot prove arbitrary helper purity or infer the responsibility of every colocated file.",
  configuration: { architecture: { status: "declared", effects: ["ui-model-purity"], reason: "This rule enforces the selected boundary for presentation model code." } },
  fix: "Pass snapshots and presentation data into model functions. Keep React hooks and state access in their selected UI boundaries; use type-only imports for shared contracts.",
  capability: "architecture.ui.model-purity",
  certainty: "static-approximation",
  tags: ["architecture", "ui", "state"],
  executors: [{ provider: "repoatlas", integration: "custom-eslint-rule", rule: "local/ui-model-purity", file: "src/infrastructure/eslint/rules/architecture/ui-model-purity.js" }],
});
