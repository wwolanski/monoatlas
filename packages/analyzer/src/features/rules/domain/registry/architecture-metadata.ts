import { withConfigurationInputs } from "#src/features/rules/domain/registry/define-message.js";
import type { RuleCandidate, RuleDefinition, RuleInput } from "#src/features/rules/domain/registry/model.types.js";


/** Keep explanatory projection limits in registry metadata without implying an effect. */
export function withProjectionLimitation(definition: RuleDefinition, reason: string, inputs?: readonly RuleInput[]): RuleDefinition;
export function withProjectionLimitation(definition: RuleCandidate, reason: string, inputs?: readonly RuleInput[]): RuleCandidate;
export function withProjectionLimitation(definition: RuleCandidate, reason: string, inputs: readonly RuleInput[] = []): RuleCandidate {
  const existingInputs = definition.configuration?.inputs ?? [];
  return withConfigurationInputs({
    ...definition,
    configuration: {
      ...definition.configuration,
      architecture: { status: "unmapped", effects: [], reason },
    },
  }, [...existingInputs, ...inputs]);
}

export const packageIntegrationInputs: readonly RuleInput[] = [
  { path: "packages.<id>.architecture.decisions.portable", role: "integration-selection",
    description: "Declares the package modules and library decisions. Flat and automatic layouts also declare the selected source roots." },
  { path: "packages.<id>.architecture.features.<feature>.decisions.portable", role: "integration-selection",
    description: "Declares modules and library decisions for this package feature independently of its siblings." },
];

export const workflowIntegrationInputs: readonly RuleInput[] = [
  ...packageIntegrationInputs,
  { path: "applications.<id>.architecture.modules.<module>.decisions.portable", role: "integration-selection",
    description: "Selects a server module's workflow engine independently of any browser or host lifecycle." },
];
