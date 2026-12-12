import { architectureDecisionCatalog as catalog } from "#src/features/architecture/domain/decisions.js";

// A catalog choice and a supported repository transformation are distinct contracts.
// Add capabilities here only with a planner, semantic tasks and lifecycle evidence.
const capabilities = [
  { id: "ports-and-adapters", scope: "feature", module: "ports-and-adapters",
    extensions: ["ports-and-adapters"], decisions: ["ports-and-adapters-layout"],
    affectedModules: ["ports-and-adapters", "application", "backend-integration", "storage", "composition"] },
  { id: "global-styles", scope: "repository", module: "global-styles",
    extensions: ["global-styles"], decisions: ["global-style-organization"], affectedModules: ["global-styles"] },
];

export function getArchitectureChangeCapability(change) {
  if (change.kind === "configure-ports-and-adapters") return capabilities[0];
  if (change.kind !== "configure-architecture") return null;
  const scope = change.scope?.kind ?? "feature";
  const keys = ["extensions", "decisions"].flatMap((field) => Object.keys(change[field] ?? {}).map((id) => ({ field, id })));
  const capability = capabilities.find((entry) => entry.scope === scope && keys.length &&
    keys.every(({ field, id }) => entry[field].includes(id)));
  if (!capability) throw new TypeError("configure-architecture supports feature ports-and-adapters or repository global-styles choices. Other transitions require their dedicated planner.");
  return capability;
}

export function validateArchitectureChangeCapability(change, capability) {
  for (const field of ["presets", "policy", "moves", "testing"]) {
    if (change[field] !== undefined) throw new TypeError(`${change.kind} accepts only supported extension and decision choices; ${field} is separate work.`);
  }
  for (const field of ["extensions", "decisions"]) {
    if (change[field] === undefined) continue;
    if (!change[field] || typeof change[field] !== "object" || Array.isArray(change[field])) throw new TypeError(`change.${field} must be a mapping.`);
    for (const [id, value] of Object.entries(change[field])) {
      if (!capability[field].includes(id) || (field === "extensions" ? typeof value !== "boolean" :
        typeof value !== "string" || !Object.hasOwn(catalog.decisions[id].options, value))) {
        throw new TypeError(`change.${field}.${id} must be an explicit supported ${capability.id} choice.`);
      }
    }
  }
}

/** Derive only supported transition requests; other architecture edits keep their own lifecycle. */
export function architectureTransitionRequests(before, after, owners, referenceFor) {
  const requests = [];
  for (const capability of capabilities) {
    const targets = capability.scope === "repository" ? ["repository"] : owners;
    for (const owner of targets) {
      const left = referenceFor(before, owner);
      const right = referenceFor(after, owner);
      const request = { kind: "configure-architecture", ...(owner === "repository" ? { scope: { kind: "repository" } } : { feature: owner }) };
      for (const [field, records, valueKey] of [["extensions", "extensionRecord", "enabled"], ["decisions", "decisionRecord", "value"]]) {
        for (const id of capability[field]) {
          const previous = left[records].find((entry) => entry.id === id && entry.owner === owner);
          const target = right[records].find((entry) => entry.id === id && entry.owner === owner);
          if (!target || field === "decisions" && !target.active || previous?.[valueKey] === target[valueKey] && previous?.active === target.active) continue;
          request[field] ??= {};
          request[field][id] = target[valueKey];
        }
      }
      if (request.extensions || request.decisions) requests.push(request);
    }
  }
  return requests;
}
