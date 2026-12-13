import {
  type ArchitectureContractChangeRequest, architectureDecisionCatalog as catalog,
  type ReferenceArchitecture,
} from "#src/features/architecture/index.js";

export type ChangeRequest = Omit<ArchitectureContractChangeRequest, "scope"> & {
  scope?: { kind: "repository" } | { kind: "application"; application: string };
};
interface Capability {
  id: "ports-and-adapters" | "global-styles";
  scope: "repository" | "feature";
  module: string;
  extensions: string[];
  decisions: string[];
  affectedModules: string[];
}

// A catalog choice and a supported repository transformation are distinct contracts.
// Add capabilities here only with a planner, semantic tasks and lifecycle evidence.
const capabilities: Capability[] = [
  { id: "ports-and-adapters", scope: "feature", module: "ports-and-adapters",
    extensions: ["ports-and-adapters"], decisions: ["ports-and-adapters-layout"],
    affectedModules: ["ports-and-adapters", "application", "backend-integration", "storage", "composition"] },
  { id: "global-styles", scope: "repository", module: "global-styles",
    extensions: ["global-styles"], decisions: ["global-style-organization"], affectedModules: ["global-styles"] },
];

export function getArchitectureChangeCapability(change: ChangeRequest): Capability | null {
  if (change.kind === "configure-ports-and-adapters") return capabilities[0];
  if (change.kind !== "configure-architecture") return null;
  const scope = change.scope?.kind ?? "feature";
  const keys = (["extensions", "decisions"] as const).flatMap((field) => Object.keys(change[field] ?? {}).map((id) => ({ field, id })));
  const capability = capabilities.find((entry) => entry.scope === scope && keys.length &&
    keys.every(({ field, id }) => entry[field].includes(id)));
  if (!capability) throw new TypeError("configure-architecture supports feature ports-and-adapters or repository global-styles choices. Other transitions require their dedicated planner.");
  return capability;
}

export function validateArchitectureChangeCapability(change: ChangeRequest, capability: Capability): void {
  for (const field of ["presets", "policy", "moves", "testing"] as const) {
    if (change[field] !== undefined) throw new TypeError(`${change.kind} accepts only supported extension and decision choices; ${field} is separate work.`);
  }
  for (const field of ["extensions", "decisions"] as const) {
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
export function architectureTransitionRequests<T>(before: T, after: T, owners: readonly string[], referenceFor: (contract: T, owner: string) => ReferenceArchitecture): ChangeRequest[] {
  const requests: ChangeRequest[] = [];
  for (const capability of capabilities) {
    const targets = capability.scope === "repository" ? ["repository"] : owners;
    for (const owner of targets) {
      const left = referenceFor(before, owner);
      const right = referenceFor(after, owner);
      const request: { kind: string; scope?: { kind: "repository" }; feature?: string; extensions?: Record<string, boolean>; decisions?: Record<string, string> } = { kind: "configure-architecture", ...(owner === "repository" ? { scope: { kind: "repository" } } : { feature: owner }) };
      for (const id of capability.extensions) {
        const previous = left.extensionRecord.find((entry) => entry.id === id && entry.owner === owner);
        const target = right.extensionRecord.find((entry) => entry.id === id && entry.owner === owner);
        if (!target || previous?.enabled === target.enabled) continue;
        (request.extensions ??= {})[id] = target.enabled;
      }
      for (const id of capability.decisions) {
        const previous = left.decisionRecord.find((entry) => entry.id === id && entry.owner === owner);
        const target = right.decisionRecord.find((entry) => entry.id === id && entry.owner === owner);
        if (!target?.active || previous?.value === target.value && previous.active === target.active) continue;
        (request.decisions ??= {})[id] = target.value;
      }
      if (request.extensions || request.decisions) requests.push(request);
    }
  }
  return requests;
}
