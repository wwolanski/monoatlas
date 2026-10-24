import { resolvePolicyEffectMetadata } from "#src/domain/architecture/policy-effect-metadata.js";
import { evaluateUiPolicyEffect } from "#src/domain/architecture/ui-policy-contract.js";

export const policyPathIsValid = (path) => path === "." || typeof path === "string" && path.length > 0 &&
  !path.startsWith("/") && !/^[A-Za-z]:/.test(path) && !path.includes("\\") &&
  !path.split("/").some((part) => !part || part === "." || part === "..");

const boundaryFields = ["path", "kind", "nodeId", "owner", "role", "module", "uiRole", "stateRole", "statePolicy", "presence", "open", "allowFiles"];

function boundaryRecord(node) {
  return Object.fromEntries(boundaryFields.filter((key) => node[key] !== undefined)
    .map((key) => [key, structuredClone(node[key])]));
}

/** Resolve the full contract before choosing which seed/reference rows to display. */
export function resolvePolicyModel(catalog, { references = [], nodes } = {}) {
  const metadata = resolvePolicyEffectMetadata(catalog, references);
  const boundaries = new Map();
  for (const reference of references) for (const node of reference.nodes) {
    const value = boundaryRecord(node);
    const previous = boundaries.get(node.path);
    if (previous && JSON.stringify(previous) !== JSON.stringify(value)) {
      throw new TypeError(`Conflicting policy boundaries at "${node.path}".`);
    }
    boundaries.set(node.path, value);
  }
  const byOwner = new Map();
  for (const node of boundaries.values()) {
    if (!byOwner.has(node.owner)) byOwner.set(node.owner, []);
    byOwner.get(node.owner).push(node);
  }
  const effects = metadata.effects.map((effect) => {
    const definition = catalog.policyEffects.definitions.find(({ id }) => id === effect.definitionId);
    const reference = { nodes: byOwner.get(effect.owner) ?? [] };
    const locations = reference.nodes.map((node) => ({
      path: node.path, nodeId: node.nodeId,
      ...evaluateUiPolicyEffect(effect, { reference, node, path: node.path }),
    })).sort((a, b) => a.path.localeCompare(b.path));
    return {
      ...effect, label: definition.label, description: definition.description,
      projection: { support: "spatial", reason: "Resolved UI responsibility contract; code recognition and execution remain separate observations." },
      locations,
    };
  });
  const visible = new Map();
  for (const node of nodes ?? boundaries.values()) {
    if (!policyPathIsValid(node.path) || !["file", "directory"].includes(node.kind)) {
      throw new TypeError("Policy projection entries require normalized repository paths and file/directory kinds.");
    }
    if (visible.has(node.path)) throw new TypeError(`Duplicate policy projection path "${node.path}".`);
    visible.set(node.path, { path: node.path, kind: node.kind });
  }
  for (const node of visible.values()) {
    const parts = node.path.split("/");
    for (let length = parts.length - 1; length > 0; length -= 1) {
      if (visible.get(parts.slice(0, length).join("/"))?.kind === "file") {
        throw new TypeError("Policy projection files cannot contain entries.");
      }
    }
  }
  return {
    apiVersion: "repoatlas.policy-model/v1", status: references.length ? "ready" : "no-profile",
    effects, boundaries: [...boundaries.values()].sort((a, b) => a.path.localeCompare(b.path)),
    nodes: [...visible.values()].sort((a, b) => a.path.localeCompare(b.path)),
  };
}

export function assertPolicyModel(model) {
  if (model?.apiVersion !== "repoatlas.policy-model/v1") throw new TypeError("Expected repoatlas.policy-model/v1.");
}
