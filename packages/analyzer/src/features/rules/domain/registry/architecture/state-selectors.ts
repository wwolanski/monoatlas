import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";
import { decisionParameters, parameterSchemaVariants } from "#src/features/rules/domain/registry/parameter-schemas.js";

const configuration = {
  architecture: { status: "declared" as const, effects: ["client-state-selectors", "ui-state-selectors", "global-state-selectors"], reason: "This rule consumes the actual state owner and its selected responsibility contract." },
  inputs: [
    { path: "architecture.features.<feature>.decisions.state-engine", role: "engine-selection", description: "Selects the feature store engine and available state API contract." },
    { path: "architecture.features.<feature>.decisions.state-selectors", role: "selector-layout", description: "Selects the feature store selector layout used to resolve selector responsibility." },
    { path: "architecture.features.<feature>.decisions.ui-state-engine", role: "engine-selection", description: "Selects the UI state engine used by feature consumers." },
    { path: "architecture.features.<feature>.decisions.ui-state-selectors", role: "selector-layout", description: "Selects the UI state selector layout used for feature consumers." },
    { path: "architecture.decisions.global-state-engine", role: "engine-selection", description: "Selects the repository global store engine and available state API contract." },
    { path: "architecture.decisions.global-state-selectors", role: "selector-layout", description: "Selects the repository global store selector layout." },
    { path: "resolved statePolicy and stateRole", role: "state-contract", description: "Resolved node roles identify the owner and distinguish store, selector, binding, action, and runtime responsibilities." },
    { path: "recognized imports and direct writes", role: "checker-facts", description: "The checker evaluates only recognized imports and statically visible selector mutations." },
  ],
};
const transformationPurityConfiguration = {
  ...configuration,
  inputs: [
    ...configuration.inputs,
    { path: "architecture.features.<feature>.decisions.ui-model", role: "ui-model-decision", description: "Selects the feature presentation model location and its structural boundaries." },
    { path: "resolved node.uiRole", role: "resolved-role", description: "Identifies selector, model, mapper and formatter responsibilities independently of folder spelling." },
    { path: "recognized imports, calls and input writes", role: "checker-facts", description: "The checker evaluates recognized runtime dependencies, effect calls and statically visible input mutations." },
  ],
};

export const selectorRuntimeDependencies = defineMessage({
  code: "BOUNDARY-031",
  parametersSchema: decisionParameters("placement", "engine"),
  subject: "dependency-edge",
  summary: "Separated selectors must not import state runtimes, store values, actions or UI bindings.",
  reason: "Selectors receive snapshots from their callers; runtime dependencies couple projections to state lifecycle and UI consumption.",
  fix: "Accept a snapshot argument and import only its types. Subscribe and invoke actions in the owning UI binding or component.",
  configuration,
  capability: "architecture.state.selectors.runtime",
  certainty: "deterministic",
  tags: ["architecture", "state", "selectors"],
  executors: [{ provider: "monoatlas", integration: "custom-eslint-rule", rule: "local/selector-runtime-dependencies", messageIds: ["runtime"], file: "src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/state-selectors.js" }],
});

export const selectorExternalEffects = defineMessage({
  code: "PURITY-001",
  parametersSchema: parameterSchemaVariants(
    decisionParameters("placement", "engine"),
    decisionParameters("placement", "mappers", "formatters"),
  ),
  subject: "external-effect",
  summary: "Recognized transformations must not perform recognized external effects.",
  reason: "A transformation derives a result from its input; external effects make that result depend on execution timing and the environment.",
  fix: "Return derived values and perform effects through application operations and infrastructure adapters.",
  configuration: {
    ...transformationPurityConfiguration,
    architecture: { ...configuration.architecture, effects: [...configuration.architecture.effects, "ui-model-effect-purity"] },
  },
  capability: "architecture.transformations.external-effects",
  certainty: "deterministic",
  tags: ["architecture", "state", "selectors"],
  executors: [
    { provider: "monoatlas", integration: "custom-eslint-rule", rule: "local/selector-external-effects", messageIds: ["effect"], file: "src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/state-selectors.js" },
    { provider: "monoatlas", integration: "custom-eslint-rule", rule: "local/ui-model-external-effects", messageIds: ["effect"], file: "src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/ui-model-purity.js" },
  ],
});

export const selectorInputMutation = defineMessage({
  code: "PURITY-002",
  parametersSchema: parameterSchemaVariants(
    decisionParameters("placement", "engine"),
    decisionParameters("placement", "mappers", "formatters"),
  ),
  subject: "input-write",
  summary: "Recognized transformations must not mutate their input.",
  reason: "Input mutation changes caller-owned snapshots and makes repeated transformations unpredictable.",
  fix: "Return a derived value or copy and leave the input unchanged. If a mutation represents a state transition, perform it through a named action of the owning store.",
  configuration: {
    ...transformationPurityConfiguration,
    architecture: { ...configuration.architecture, effects: [...configuration.architecture.effects, "ui-model-input-purity"] },
  },
  capability: "architecture.transformations.input-mutation",
  certainty: "deterministic",
  tags: ["architecture", "state", "selectors"],
  executors: [
    { provider: "monoatlas", integration: "custom-eslint-rule", rule: "local/selector-input-mutation", messageIds: ["mutation"], file: "src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/state-selectors.js" },
    { provider: "monoatlas", integration: "custom-eslint-rule", rule: "local/ui-model-input-mutation", messageIds: ["mutation"], file: "src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/ui-model-purity.js" },
  ],
});
