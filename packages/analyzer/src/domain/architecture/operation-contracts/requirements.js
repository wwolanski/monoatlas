import { entrySchemas as dataSchemas, evaluate as evaluateData } from "#src/domain/architecture/operation-contracts/data.js";
import { entrySchemas as graphSchemas, evaluate as evaluateGraph } from "#src/domain/architecture/operation-contracts/graph.js";
import { entrySchemas as pilotSchemas, evaluate as evaluatePilot } from "#src/domain/architecture/operation-contracts/pilot.js";
import { entrySchemas as protocolSchemas, evaluate as evaluateProtocol } from "#src/domain/architecture/operation-contracts/protocol.js";
import { entrySchemas as rolesSchemas, evaluate as evaluateRoles } from "#src/domain/architecture/operation-contracts/roles.js";

function requirements(group, schemas, evaluate) {
  return Object.entries(schemas).map(([ruleId, schema]) => [ruleId, { group, schema, evaluate }]);
}

export const operationRequirements = Object.freeze(Object.fromEntries([
  ...requirements("data", dataSchemas, evaluateData),
  ...requirements("graph", graphSchemas, evaluateGraph),
  ...requirements("pilot", pilotSchemas, evaluatePilot),
  ...requirements("protocol", protocolSchemas, evaluateProtocol),
  ...requirements("roles", rolesSchemas, evaluateRoles),
]));

export function operationOptionsSchema(ruleId) {
  const { schema: items } = operationRequirements[ruleId];
  return {
    type: "object", additionalProperties: false,
    properties: { entries: { type: "array", uniqueItems: true, minItems: 1, items } },
  };
}
