import { withConfigurationInputs } from "#src/features/rules/domain/registry/define-message.js";

/** Keep explanatory projection limits in registry metadata without implying an effect. */
export function withProjectionLimitation(definition, reason, inputs = []) {
  const existingInputs = definition.configuration?.inputs ?? [];
  return withConfigurationInputs({
    ...definition,
    configuration: {
      ...definition.configuration,
      architecture: { status: "unmapped", effects: [], reason },
    },
  }, [...existingInputs, ...inputs]);
}
