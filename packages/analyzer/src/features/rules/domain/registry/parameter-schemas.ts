import type { RuleSchema } from "#src/features/rules/domain/registry/model.types.js";

/** Build a closed object schema for resolved rule application parameters. */
export function closedParametersSchema(properties: Record<string, RuleSchema> = {}, required: readonly string[] = Object.keys(properties)): RuleSchema {
  return {
    type: "object",
    properties,
    required: [...required],
    additionalProperties: false,
  };
}

/** Decision parameters carry resolved choice values without copying catalog enums. */
export function decisionParameters(...names: string[]): RuleSchema {
  const valueSchema = { type: "string", minLength: 1 };
  return closedParametersSchema(
    Object.fromEntries(names.map((name) => [name, valueSchema])),
    names,
  );
}

/** Some controls are backed by distinct, non-combinable effect parameter sets. */
export function parameterSchemaVariants(...variants: RuleSchema[]): RuleSchema {
  return { type: "object", anyOf: variants };
}

export const noParametersSchema = closedParametersSchema();
