import { repositoryPath, sourceFile } from "#src/features/architecture/domain/operation-contracts/entry-schema.js";
import type { Location, Issue } from "#src/features/architecture/domain/operation-contracts/entry-schema.types.js";

type Resource = { methods: readonly string[] } & (
  | { type: string; file: string } | { module: string; resource: string }
);
interface Entry {
  file?: string;
  role?: string;
  layer?: string;
  businessStorage?: readonly Resource[];
  allowedStorage?: readonly Resource[];
  expectedLayer?: string;
  policies?: readonly { name: string; operations: readonly string[]; decisions: readonly string[] }[];
}
type HostCall = Location & { view: string; operation: string };
type ErrorCall = Location & { symbol: string; errorType: string };
type StorageCall = Location & { operationKey: string; entry: string; operation: string; resource: string };
type Declaration = Location & { name: string; pairs?: readonly { operation: string | null; decision: string | null }[] };
interface Facts<T = HostCall | ErrorCall | StorageCall> {
  role?: string | null;
  calls?: readonly T[];
  declarations?: readonly Declaration[];
  unknown?: readonly string[];
}

const string = { type: "string", minLength: 1 };
const nonEmptyStrings = { type: "array", minItems: 1, items: string };
const typeReference = {
  type: "object", additionalProperties: false,
  properties: { file: sourceFile, type: string, methods: nonEmptyStrings },
  required: ["file", "type", "methods"],
};
const moduleReference = {
  type: "object", additionalProperties: false,
  properties: { module: string, methods: nonEmptyStrings, resource: string },
  required: ["module", "methods", "resource"],
};
const resourceReference = { oneOf: [typeReference, moduleReference] };
const nonEmptyResources = { type: "array", minItems: 1, items: resourceReference };

/** Closed, per-entry schemas for the recognized operation-contract roles. */
export const rolesEntrySchemas = Object.freeze({
  "BOUNDARY-064": {
    type: "object", additionalProperties: false,
    properties: { file: sourceFile, uiOwner: { type: "object", additionalProperties: false,
      properties: { applicationId: string, feature: string }, required: ["applicationId", "feature"] },
      hostOperations: { type: "array", minItems: 1, items: typeReference } },
    required: ["hostOperations"],
    oneOf: [{ properties: { file: sourceFile }, required: ["file"] },
      { properties: { uiOwner: { type: "object" } }, required: ["uiOwner"] }],
  },
  "BOUNDARY-065": {
    type: "object", additionalProperties: false,
    properties: { file: sourceFile, layer: { enum: ["domain", "application"] },
      transportErrors: { type: "array", minItems: 1, items: {
        type: "object", additionalProperties: false,
        properties: { file: sourceFile, symbol: string, kind: { enum: ["constructor", "factory"] } },
        required: ["file", "symbol", "kind"],
      } } },
    required: ["file", "layer", "transportErrors"],
  },
  "BOUNDARY-066": {
    type: "object", additionalProperties: false,
    properties: { file: sourceFile, role: { const: "composition" }, businessStorage: nonEmptyResources,
      allowedStorage: { type: "array", items: resourceReference } },
    required: ["file", "role", "businessStorage"],
  },
  "PLACEMENT-004": {
    type: "object", additionalProperties: false,
    properties: { file: sourceFile, expectedLayer: { enum: ["domain", "application"] },
      layers: { type: "object", minProperties: 1, additionalProperties: repositoryPath },
      policies: { type: "array", minItems: 1, items: {
        type: "object", additionalProperties: false,
        properties: { name: string, operations: nonEmptyStrings, decisions: nonEmptyStrings },
        required: ["name", "operations", "decisions"],
      } } },
    required: ["file", "expectedLayer", "policies"],
  },
});

const RULES = Object.freeze({
  "BOUNDARY-064": "host-operation-contract",
  "BOUNDARY-065": "transport-error-ownership",
  "BOUNDARY-066": "composition-storage-effects",
  "PLACEMENT-004": "business-policy-placement",
});

const roleName = (role: unknown) => {
  if (typeof role !== "string" || !role.trim()) return null;
  const resolved = role.split(/[.:/]/).at(-1)!;
  return ["unknown", "unresolved", "unmanaged", "none"].includes(resolved.toLowerCase()) ? null : resolved;
};
const locationIssue = (fact: Location) => ({
  ...(Number.isInteger(fact.line) ? { line: fact.line } : {}),
  ...(Number.isInteger(fact.column) ? { column: fact.column } : {}),
});
const unknownIssues = (facts: Facts) => (facts.unknown ?? []).map((unknown) => ({ unknown }));

function evaluateHostOperations(facts: Facts<HostCall>) {
  const role = roleName(facts.role);
  if (role && !["ui", "presentation", "view", "client-ui"].includes(role)) return [];
  return (facts.calls ?? []).map((call) => ({ ...locationIssue(call),
    values: { view: call.view, operation: call.operation } }));
}

function evaluateTransportErrors(entry: Entry, facts: Facts<ErrorCall>) {
  const role = roleName(facts.role);
  if (!role) return [{ unknown: "The current domain or application layer could not be resolved." }, ...unknownIssues(facts)];
  if (!["domain", "application"].includes(role)) return [];
  if (role !== entry.layer) return [{ unknown: `Configured layer ${entry.layer} does not match resolved role ${role}.` }, ...unknownIssues(facts)];
  return [
    ...(facts.calls ?? []).map((call) => ({ ...locationIssue(call),
      values: { symbol: call.symbol, errorType: call.errorType, layer: role } })),
    ...unknownIssues(facts),
  ];
}

const slash = (value: string) => value.replaceAll("\\", "/");
function operationKey(reference: Resource, method: string) {
  return "type" in reference
    ? `type:${slash(reference.file)}#${reference.type}.${method}`
    : `module:${reference.module}#${method}`;
}

function evaluateStorage(entry: Entry, facts: Facts<StorageCall>) {
  const role = roleName(facts.role);
  if (!role) return [{ unknown: "The current composition role could not be resolved." }, ...unknownIssues(facts)];
  if (role !== "composition") return [];
  const business = new Set(entry.businessStorage!.flatMap((reference) => reference.methods.map((method) => operationKey(reference, method))));
  const allowed = new Set((entry.allowedStorage ?? []).flatMap((reference) => reference.methods.map((method) => operationKey(reference, method))));
  return [
    ...(facts.calls ?? []).filter((call) => business.has(call.operationKey) && !allowed.has(call.operationKey))
      .map((call) => ({ ...locationIssue(call), values: { entry: call.entry, operation: call.operation, resource: call.resource } })),
    ...unknownIssues(facts),
  ];
}

function evaluatePolicyPlacement(entry: Entry, facts: Facts) {
  const role = roleName(facts.role);
  if (!role) return [{ unknown: "The current layer role could not be resolved from the repository model or configured layer paths." }, ...unknownIssues(facts)];
  const policies = new Map(entry.policies!.map((policy) => [policy.name, policy]));
  const issues = [];
  for (const declaration of facts.declarations ?? []) {
    const policy = policies.get(declaration.name);
    if (!policy) continue;
    const operations = new Set(policy.operations);
    const decisions = new Set(policy.decisions);
    const matches = (declaration.pairs ?? []).some((pair) => pair.operation !== null && pair.decision !== null && operations.has(pair.operation) && decisions.has(pair.decision));
    if (!matches || role === entry.expectedLayer) continue;
    issues.push({ ...locationIssue(declaration), values: {
      policy: policy.name, location: role, layer: entry.expectedLayer!,
    } });
  }
  return [...issues, ...unknownIssues(facts)];
}

/** Apply requirement meaning to facts recognized by the TypeScript repository adapter. */
export function evaluateRoles(ruleId: string, entry: Entry, facts: Facts = {}): Issue[] {
  if (!Object.hasOwn(RULES, ruleId)) return [{ unknown: `No operation-contract evaluator is available for ${ruleId}.` }];
  if (!facts || typeof facts !== "object" || Array.isArray(facts)) return [{ unknown: "Recognized operation-contract facts are required." }];
  if (ruleId === "BOUNDARY-064") return [...evaluateHostOperations(facts as Facts<HostCall>), ...unknownIssues(facts)];
  if (ruleId === "BOUNDARY-065") return evaluateTransportErrors(entry, facts as Facts<ErrorCall>);
  if (ruleId === "BOUNDARY-066") return evaluateStorage(entry, facts as Facts<StorageCall>);
  return evaluatePolicyPlacement(entry, facts);
}
