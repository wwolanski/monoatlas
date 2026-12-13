import { packageIntegrationInputs } from "#src/features/rules/domain/registry/architecture-metadata.js";
import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";
import { withConfigurationInputs } from "#src/features/rules/domain/registry/define-message.js";
import { decisionParameters } from "#src/features/rules/domain/registry/parameter-schemas.js";

const zustandSelected = defineMessage({
  code: "ZUSTAND-001",
  parametersSchema: decisionParameters("engine", "strategy"),
  summary: "Recognized Zustand subscriptions must select the state values their consumer needs.",
  reason: "A whole-store subscription rerenders for every store update. Static checks recognize imported Zustand APIs and local bound hooks, not arbitrary wrappers or re-exported hook semantics.",
  fix: "Pass a selector that returns the required state value. For vanilla useStore, pass the store API first and the selector second.",
  capability: "architecture.state.zustand.selected",
  certainty: "static-approximation",
  tags: ["architecture", "state", "zustand"],
  executors: [{ provider: "monoatlas", integration: "custom-eslint-rule", rule: "local/zustand-selected", file: "src/features/analysis/infrastructure/eslint/rules/architecture/zustand-selected.js" }],
});

const zustandStableSelector = defineMessage({
  code: "ZUSTAND-002",
  parametersSchema: decisionParameters("engine", "strategy"),
  summary: "Recognized Zustand selectors must not return an unstabilized object or array literal.",
  reason: "A new object or array reference can make a Zustand subscription report a changed selection on each store update. The check recognizes inline selector literals and named or namespace imports of Zustand useShallow; re-exported aliases and arbitrary wrappers are not analyzed.",
  fix: "Select a primitive or stable reference, or wrap an intentional composite selector with Zustand useShallow.",
  capability: "architecture.state.zustand.stable-selector",
  certainty: "static-approximation",
  tags: ["architecture", "state", "zustand"],
  executors: [{ provider: "monoatlas", integration: "custom-eslint-rule", rule: "local/zustand-stable-selector", file: "src/features/analysis/infrastructure/eslint/rules/architecture/zustand-stable-selector.js" }],
});

const zustandAtomicSelector = defineMessage({
  code: "ZUSTAND-003",
  parametersSchema: decisionParameters("engine", "strategy"),
  summary: "Atomic subscription policy requires recognized Zustand reads to select individual state values.",
  reason: "Object destructuring can subscribe a component to a broader state value than it consumes. This check covers direct recognized selector calls and does not infer the meaning of imported selector functions.",
  configuration: { architecture: { status: "declared", effects: ["client-state-atomic-subscriptions", "ui-state-atomic-subscriptions", "global-state-atomic-subscriptions"], reason: "The actual target store selects the atomic strategy; unknown targets remain unresolved." } },
  fix: "Select the specific state properties used by this component. Keep a grouped result only when the selected policy allows an intentional stabilized composite.",
  capability: "architecture.state.zustand.atomic-selector",
  certainty: "static-approximation",
  tags: ["architecture", "state", "zustand"],
  executors: [{ provider: "monoatlas", integration: "custom-eslint-rule", rule: "local/zustand-atomic-selector", file: "src/features/analysis/infrastructure/eslint/rules/architecture/zustand-atomic-selector.js" }],
});

export const zustandMessages = {
  zustandSelected: withConfigurationInputs({
    ...zustandSelected,
    configuration: {
      ...zustandSelected.configuration,
      architecture: {
        status: "declared",
        effects: ["client-state-subscriptions", "ui-state-subscriptions", "global-state-subscriptions"],
        reason: "This rule checks recognized Zustand subscription calls against the selected subscription strategy. Spatial projection is available when the actual store target is resolved; unknown stores and wrappers remain unresolved, and checker execution is reported separately.",
      },
    },
  }, [
    ...packageIntegrationInputs,
    { path: "architecture", role: "architecture-profile", description: "Provides the resolved state owner, decisions, and architecture roles used by stateContext." },
    { path: "paths.source", role: "analysis-scope", description: "Locates analyzed production files for state context resolution." },
    { path: "paths.features", role: "ownership-scope", description: "Resolves feature owners for imported store targets and consumers." },
    { path: "architecture.features.<feature>.decisions.state-engine", role: "integration-selection", description: "Selects the owning feature state engine; the checker applies Zustand recognition only to Zustand state contracts." },
    { path: "architecture.features.<feature>.decisions.state-subscriptions", role: "subscription-strategy", description: "Selects the client store subscription strategy resolved into the owning store state contract." },
    { path: "architecture.features.<feature>.decisions.ui-state-engine", role: "integration-selection", description: "Selects the UI state engine for consumers of the owning feature store." },
    { path: "architecture.features.<feature>.decisions.ui-state-subscriptions", role: "subscription-strategy", description: "Selects the UI store subscription strategy resolved into the owning store state contract." },
    { path: "architecture.decisions.global-state-engine", role: "integration-selection", description: "Selects the repository global state engine for global store consumers." },
    { path: "architecture.decisions.global-state-subscriptions", role: "subscription-strategy", description: "Selects the global store subscription strategy resolved into the global state contract." },
  ]),
  zustandStableSelector: withConfigurationInputs({
    ...zustandStableSelector,
    configuration: {
      ...zustandStableSelector.configuration,
      architecture: {
        status: "declared",
        effects: ["client-state-subscriptions", "ui-state-subscriptions", "global-state-subscriptions"],
        reason: "This rule checks recognized Zustand selector forms and useShallow stabilization. Spatial projection is available when the actual store target is resolved; unknown stores and wrappers remain unresolved, and checker execution is reported separately.",
      },
    },
  }, [
    ...packageIntegrationInputs,
    { path: "architecture", role: "architecture-profile", description: "Provides the resolved state owner, decisions, and architecture roles used by stateContext." },
    { path: "paths.source", role: "analysis-scope", description: "Locates analyzed production files for state context resolution." },
    { path: "paths.features", role: "ownership-scope", description: "Resolves feature owners for imported store targets and consumers." },
    { path: "architecture.features.<feature>.decisions.state-engine", role: "integration-selection", description: "Selects the owning feature state engine; the checker applies Zustand recognition only to Zustand state contracts." },
    { path: "architecture.features.<feature>.decisions.state-subscriptions", role: "subscription-strategy", description: "Selects the client store subscription strategy resolved into the owning store state contract." },
    { path: "architecture.features.<feature>.decisions.ui-state-engine", role: "integration-selection", description: "Selects the UI state engine for consumers of the owning feature store." },
    { path: "architecture.features.<feature>.decisions.ui-state-subscriptions", role: "subscription-strategy", description: "Selects the UI store subscription strategy resolved into the owning store state contract." },
    { path: "architecture.decisions.global-state-engine", role: "integration-selection", description: "Selects the repository global state engine for global store consumers." },
    { path: "architecture.decisions.global-state-subscriptions", role: "subscription-strategy", description: "Selects the global store subscription strategy resolved into the global state contract." },
  ]),
  zustandAtomicSelector: withConfigurationInputs(zustandAtomicSelector, [
    ...packageIntegrationInputs,
    { path: "architecture", role: "architecture-profile", description: "Provides the resolved state owner, decisions, and architecture roles used by stateContext." },
    { path: "paths.source", role: "analysis-scope", description: "Locates analyzed production files for state context resolution." },
    { path: "paths.features", role: "ownership-scope", description: "Resolves feature owners for imported store targets and consumers." },
    { path: "architecture.features.<feature>.decisions.state-engine", role: "integration-selection", description: "Selects the owning feature state engine; the checker applies Zustand recognition only to Zustand state contracts." },
    { path: "architecture.features.<feature>.decisions.state-subscriptions", role: "subscription-strategy", description: "Selects the client store subscription strategy resolved into the owning store state contract." },
    { path: "architecture.features.<feature>.decisions.ui-state-engine", role: "integration-selection", description: "Selects the UI state engine for consumers of the owning feature store." },
    { path: "architecture.features.<feature>.decisions.ui-state-subscriptions", role: "subscription-strategy", description: "Selects the UI store subscription strategy resolved into the owning store state contract." },
    { path: "architecture.decisions.global-state-engine", role: "integration-selection", description: "Selects the repository global state engine for global store consumers." },
    { path: "architecture.decisions.global-state-subscriptions", role: "subscription-strategy", description: "Selects the global store subscription strategy resolved into the global state contract." },
    { path: "resolved store target and statePolicy.subscriptions", role: "state-contract", description: "The actual resolved owner supplies selected/atomic strategy; unknown stores and wrappers remain unresolved." },
    { path: "recognized Zustand read and destructuring", role: "checker-facts", description: "The checker evaluates only direct, recognized Zustand selector call shapes." },
  ]),
};
