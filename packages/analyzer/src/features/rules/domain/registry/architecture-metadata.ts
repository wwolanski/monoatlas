import { withConfigurationInputs } from "#src/features/rules/domain/registry/define-message.js";
import type { RuleCandidate, RuleDefinition, RuleInput } from "#src/features/rules/domain/registry/model.js";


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
