import { entrySchemas as dataSchemas, evaluate as evaluateData } from "#src/features/architecture/domain/operation-contracts/data.js";
import type { Issue } from "#src/features/architecture/domain/operation-contracts/entry-schema.types.js";
import { entrySchemas as graphSchemas, evaluate as evaluateGraph } from "#src/features/architecture/domain/operation-contracts/graph.js";
import { entrySchemas as pilotSchemas, evaluate as evaluatePilot } from "#src/features/architecture/domain/operation-contracts/pilot.js";
import { entrySchemas as protocolSchemas, evaluate as evaluateProtocol } from "#src/features/architecture/domain/operation-contracts/protocol.js";
import { entrySchemas as rolesSchemas, evaluate as evaluateRoles } from "#src/features/architecture/domain/operation-contracts/roles.js";

interface Requirement {
  group: string;
  schema: { type: string; required: readonly string[]; properties: Readonly<Record<string, Readonly<Record<string, unknown>>>>; additionalProperties: boolean };
  evaluate(ruleId: string, entry: { file: string }, facts: object): Issue[];
}

// Each registered schema selects an evaluator and a collector for the same validated entry.
function requirements<Entry extends object, Facts extends object>(
  group: string,
  schemas: Record<string, Requirement["schema"]>,
  evaluate: (id: string, entry: Entry, facts: Facts) => Issue[],
): [string, Requirement][] {
  return Object.entries(schemas).map(([ruleId, schema]) => [ruleId, {
    group, schema,
    evaluate: (id, entry, facts) => evaluate(id, entry as Entry & typeof entry, facts as Facts),
  }]);
}

export const operationRequirements = Object.freeze(Object.fromEntries([
  ...requirements("data", dataSchemas, evaluateData),
  ...requirements("graph", graphSchemas, evaluateGraph),
  ...requirements("pilot", pilotSchemas, evaluatePilot),
  ...requirements("protocol", protocolSchemas, evaluateProtocol),
  ...requirements("roles", rolesSchemas, evaluateRoles),
]));

type OperationOptionsSchema = {
  type: "object";
  additionalProperties: false;
  properties: { entries: { type: "array"; uniqueItems: true; minItems: 1; items: Requirement["schema"] } };
};

export function operationOptionsSchema(ruleId: string): OperationOptionsSchema {
  const { schema: items } = operationRequirements[ruleId];
  return {
    type: "object", additionalProperties: false,
    properties: { entries: { type: "array", uniqueItems: true, minItems: 1, items } },
  };
}
