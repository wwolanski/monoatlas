import catalog from "#src/features/architecture/domain/import-boundary-catalog.json" with { type: "json" };

const ELEMENT_TYPES = new Set([
  "feature-domain",
  "feature-application",
  "feature-infrastructure",
  "feature-ui",
  "feature-composition",
  "feature-module",
  "shared",
  "shared-domain",
  "shared-pure",
  "shared-ui",
  "shared-transport",
  "app-composition",
  "src-support",
  "test-only",
]);
const FEATURE_TYPES = new Set([
  "feature-domain",
  "feature-application",
  "feature-infrastructure",
  "feature-ui",
  "feature-composition",
  "feature-module",
]);
const CATALOG_KEYS = new Set(["version", "policies"]);
const POLICY_KEYS = new Set([
  "id",
  "ruleId",
  "description",
  "from",
  "to",
  "owner",
  "dependencyKind",
  "profileOnly",
  "fromPublicApi",
]);

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function requireRecord(value, label) {
  if (!isRecord(value)) throw new TypeError(`${label} must be an object.`);
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError(`${label} must be a plain object.`);
  }
}

function requireKeys(value, allowed, label) {
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) throw new TypeError(`${label} has unknown property "${key}".`);
  }
}

function requireText(value, label, pattern) {
  if (typeof value !== "string" || value.trim() === "" || value !== value.trim()) {
    throw new TypeError(`${label} must be a non-empty, trimmed string.`);
  }
  if (pattern && !pattern.test(value)) throw new TypeError(`${label} has an invalid format.`);
}

function freeze(value) {
  if (value && typeof value === "object") {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

function requireTypeList(value, label, { wildcard = false } = {}) {
  if (!Array.isArray(value) || value.length === 0) {
    throw new TypeError(`${label} must be a non-empty array.`);
  }
  const seen = new Set();
  for (const type of value) {
    if (!(wildcard && type === "*") && !ELEMENT_TYPES.has(type)) {
      throw new TypeError(`${label} contains unknown element type "${String(type)}".`);
    }
    if (seen.has(type)) throw new TypeError(`${label} contains duplicate element type "${type}".`);
    seen.add(type);
  }
}

function validateSerializable(value, label, seen = new Set()) {
  if (value === null || ["string", "boolean"].includes(typeof value)) return;
  if (typeof value === "number" && Number.isFinite(value)) return;
  if (typeof value !== "object") throw new TypeError(`${label} must contain only JSON-serializable data.`);
  if (seen.has(value)) throw new TypeError(`${label} must not contain cycles.`);
  seen.add(value);
  if (Array.isArray(value)) {
    for (const entry of value) validateSerializable(entry, label, seen);
  } else {
    requireRecord(value, label);
    for (const [key, entry] of Object.entries(value)) {
      if (entry === undefined) throw new TypeError(`${label}.${key} must be JSON-serializable.`);
      validateSerializable(entry, `${label}.${key}`, seen);
    }
  }
  seen.delete(value);
}

/** Validate and return a versioned, JSON-safe import-boundary policy catalog. */
export function validateImportBoundaryCatalog(value = catalog) {
  validateSerializable(value, "Import boundary catalog");
  requireRecord(value, "Import boundary catalog");
  requireKeys(value, CATALOG_KEYS, "Import boundary catalog");
  if (value.version !== 1) throw new TypeError("Import boundary catalog version must be 1.");
  if (!Array.isArray(value.policies)) throw new TypeError("Import boundary catalog policies must be an array.");

  const ids = new Set();
  for (const [index, policy] of value.policies.entries()) {
    const label = `Import boundary catalog policies[${index}]`;
    requireRecord(policy, label);
    requireKeys(policy, POLICY_KEYS, label);
    for (const key of ["id", "ruleId", "description", "from", "to"]) {
      if (!Object.hasOwn(policy, key)) throw new TypeError(`${label}.${key} is required.`);
    }
    requireText(policy.id, `${label}.id`, /^[a-z][a-z0-9-]*$/);
    if (ids.has(policy.id)) throw new TypeError(`Import boundary catalog has duplicate policy id "${policy.id}".`);
    ids.add(policy.id);
    requireText(policy.ruleId, `${label}.ruleId`, /^[A-Z]+-\d{3}$/);
    requireText(policy.description, `${label}.description`);
    requireTypeList(policy.from, `${label}.from`, { wildcard: true });
    requireTypeList(policy.to, `${label}.to`);
    if (policy.owner !== undefined && !["same-feature", "other-feature"].includes(policy.owner)) {
      throw new TypeError(`${label}.owner must be "same-feature" or "other-feature".`);
    }
    if (policy.owner !== undefined &&
      (!policy.from.every((type) => FEATURE_TYPES.has(type)) || !policy.to.every((type) => FEATURE_TYPES.has(type)))) {
      throw new TypeError(`${label}.owner can be used only with feature element types.`);
    }
    if (policy.dependencyKind !== undefined && policy.dependencyKind !== "export") {
      throw new TypeError(`${label}.dependencyKind must be "export" when provided.`);
    }
    for (const key of ["profileOnly", "fromPublicApi"]) {
      if (policy[key] !== undefined && typeof policy[key] !== "boolean") {
        throw new TypeError(`${label}.${key} must be a boolean.`);
      }
    }
    if (policy.fromPublicApi && (!policy.from.includes("feature-module") || policy.dependencyKind !== "export")) {
      throw new TypeError(`${label}.fromPublicApi requires feature-module as a source and dependencyKind "export".`);
    }
    if (policy.from.includes("*") && policy.from.length !== 1) {
      throw new TypeError(`${label}.from wildcard must be the only source selector.`);
    }
    if (policy.to.includes("test-only") && policy.to.length !== 1) {
      throw new TypeError(`${label}.to test-only must be the only destination selector.`);
    }
  }
  return value;
}

function validateEndpoint(endpoint, label) {
  requireRecord(endpoint, label);
  if (!ELEMENT_TYPES.has(endpoint.type)) throw new TypeError(`${label}.type must be a known element type.`);
  if (endpoint.owner !== undefined) requireText(endpoint.owner, `${label}.owner`);
  if (endpoint.publicApi !== undefined && typeof endpoint.publicApi !== "boolean") {
    throw new TypeError(`${label}.publicApi must be a boolean.`);
  }
}

function ownerMatches(policy, from, to) {
  if (!policy.owner) return true;
  const fromOwner = from.owner;
  const toOwner = to.owner;
  if (!fromOwner || !toOwner || fromOwner === "repository" || toOwner === "repository") return false;
  return policy.owner === "same-feature" ? fromOwner === toOwner : fromOwner !== toOwner;
}

/** Source-side eligibility. The destination and import kind are checked on an actual edge. */
export function matchesImportPolicySource(policy, from, profile) {
  return (!policy.profileOnly || profile) &&
    (!policy.fromPublicApi || from.publicApi === true) &&
    (policy.from.includes("*") || policy.from.includes(from.type));
}

function evaluateAgainstCatalog(selectedCatalog, {
  from,
  to,
  dependencyKind = "import",
  profile = true,
} = {}) {
  validateEndpoint(from, "from");
  validateEndpoint(to, "to");
  if (!["import", "export"].includes(dependencyKind)) {
    throw new TypeError('dependencyKind must be "import" or "export".');
  }
  if (typeof profile !== "boolean") throw new TypeError("profile must be a boolean.");

  return selectedCatalog.policies.filter((policy) =>
    matchesImportPolicySource(policy, from, profile) &&
    (!policy.dependencyKind || policy.dependencyKind === dependencyKind) &&
    policy.to.includes(to.type) &&
    ownerMatches(policy, from, to));
}

/** Create a reusable evaluator for a validated catalog snapshot. */
export function createImportBoundaryEvaluator(selectedCatalog = catalog) {
  validateImportBoundaryCatalog(selectedCatalog);
  return (input) => evaluateAgainstCatalog(selectedCatalog, input);
}

/** Return the policy definitions that match one resolved dependency edge. */
export function evaluateImportBoundaryPolicies(input = {}, { catalog: selectedCatalog = catalog } = {}) {
  return createImportBoundaryEvaluator(selectedCatalog)(input);
}

/** @type {import("#src/features/architecture/domain/model.js").ImportBoundaryCatalog} */
export const importBoundaryPolicyCatalog = freeze(validateImportBoundaryCatalog(catalog));
