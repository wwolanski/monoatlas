import { entrySchemas as dataSchemas, evaluate as evaluateData } from "#src/features/architecture/domain/operation-contracts/data.js";
import { entrySchemas as graphSchemas, evaluate as evaluateGraph } from "#src/features/architecture/domain/operation-contracts/graph.js";
import { entrySchemas as pilotSchemas, evaluate as evaluatePilot } from "#src/features/architecture/domain/operation-contracts/pilot.js";
import { entrySchemas as protocolSchemas, evaluate as evaluateProtocol } from "#src/features/architecture/domain/operation-contracts/protocol.js";
import { entrySchemas as rolesSchemas, evaluate as evaluateRoles } from "#src/features/architecture/domain/operation-contracts/roles.js";

/**
 * @template {Record<string, unknown>} S
 * @template E
 * @param {string} group
 * @param {S} schemas
 * @param {E} evaluate
 * @returns {Array<[string, {group: string, schema: S[keyof S], evaluate: E}]>}
 */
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
