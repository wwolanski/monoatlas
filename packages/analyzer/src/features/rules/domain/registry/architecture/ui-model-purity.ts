import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";
import type { RuleDefinitionInput } from "#src/features/rules/domain/registry/model.js";
import { decisionParameters } from "#src/features/rules/domain/registry/parameter-schemas.js";

const inputs = [
  { path: "architecture.features.<feature>.decisions.ui-model", role: "ui-model-decision", description: "Selects the feature presentation model location and its structural boundaries." },
  { path: "resolved node.uiRole", role: "resolved-role", description: "Identifies model, mapper, formatter and presentation responsibilities independently of folder spelling." },
  { path: "recognized imports, calls and input writes", role: "checker-facts", description: "The checker evaluates recognized runtime dependencies, effect calls and statically visible input mutations." },
];
const parametersSchema = decisionParameters("placement", "mappers", "formatters");

type ModelRule = Pick<RuleDefinitionInput, "code" | "summary" | "reason" | "fix" | "subject" | "capability" | "certainty"> & {
  effect: string;
  rule: string;
  messageId: string;
};

const definition = ({ code, subject, summary, reason, fix, capability, certainty = "static-approximation", effect, rule, messageId }: ModelRule) => defineMessage({
  code,
  parametersSchema,
  subject,
  summary,
  reason,
  fix,
  configuration: {
    architecture: { status: "declared", effects: [effect], reason: "This rule enforces one independently addressable UI model contract." },
    inputs,
  },
  capability,
  certainty,
  tags: ["architecture", "ui", "model"],
  executors: [{ provider: "monoatlas", integration: "custom-eslint-rule", rule, messageIds: [messageId], file: "src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/ui-model-purity.js" }],
});

export const uiModelRuntimeBoundary = definition({
  code: "BOUNDARY-033",
  subject: "dependency-edge",
  summary: "UI presentation models must not depend on React, state runtimes or consumer runtime modules.",
  reason: "Presentation models should transform supplied data without owning rendering, state lifecycle or consumer behavior.",
  fix: "Pass values into the model and keep runtime dependencies in their selected component, hook or state boundary. Use type-only imports for shared contracts.",
  capability: "architecture.ui.model.runtime-boundary",
  effect: "ui-model-runtime-boundary",
  rule: "local/ui-model-runtime-boundary",
  messageId: "runtime",
});

export const uiFormatterMapperBoundary = definition({
  code: "BOUNDARY-034",
  subject: "dependency-edge",
  summary: "UI formatters must not have value dependencies on UI mappers.",
  reason: "Mappers can depend on formatter output, so the reverse dependency creates a cycle between presentation responsibilities.",
  fix: "Move shared formatting behavior into a lower-level pure helper, then let both responsibilities depend on that helper.",
  capability: "architecture.ui.formatter-mapper-boundary",
  effect: "ui-formatter-mapper-boundary",
  rule: "local/ui-formatter-mapper-boundary",
  messageId: "formatterMapper",
});
