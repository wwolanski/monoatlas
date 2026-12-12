import { getCorePolicyEffectTargetRootIds } from "#src/features/architecture/domain/core-boundary-contract.js";
import { evaluatePolicyEffect, getPolicyEffectContext } from "#src/features/architecture/domain/policy-contract.js";
import { assertPolicyModel } from "#src/features/architecture/domain/policy-model.js";

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
  return value;
}
const same = (left, right) => JSON.stringify(canonical(left)) === JSON.stringify(canonical(right));
const active = (location) => location.permission !== "out-of-scope" || location.presence !== "out-of-scope";

function comparisonContext(model) {
  const boundaries = new Map(model.boundaries.map((node) => [node.path, node]));
  const byOwner = new Map();
  for (const node of model.boundaries) {
    if (!byOwner.has(node.owner)) byOwner.set(node.owner, []);
    byOwner.get(node.owner).push(node);
  }
  return { boundaries, byOwner };
}

function semanticLocations(effect, { boundaries, byOwner }) {
  if (effect.kind === "structural-requirement") return effect.locations;
  const semantic = ({ permission, presence, conditions }) => ({ permission, presence, conditions });
  const reference = { nodes: byOwner.get(effect.owner) ?? [] };
  const coreRootIds = new Set(getCorePolicyEffectTargetRootIds(effect.definitionId));
  const coreRoots = [...reference.nodes].filter(({ nodeId }) => coreRootIds.has(nodeId));
  return effect.locations.filter((location) => {
    if (coreRootIds.size) {
      if (coreRoots.some(({ path }) => path === location.path)) return true;
      const root = coreRoots.find(({ path }) => location.path.startsWith(`${path}/`));
      if (root) {
        // The stable core root carries the same fixed obligation over its whole
        // subtree. Retain a descendant only when its resolved evaluation differs.
        const inherited = evaluatePolicyEffect(effect, { reference, node: root, path: location.path });
        return !same(semantic(location), semantic(inherited));
      }
    }
    // An ordinary starter/example file does not establish another responsibility
    // if it already inherits the same full constraint from its open parent.
    if (boundaries.get(location.path)?.kind !== "file") return true;
    const parts = location.path.split("/");
    for (let length = parts.length - 1; length > 0; length -= 1) {
      const parent = boundaries.get(parts.slice(0, length).join("/"));
      if (!parent) continue;
      if (parent.kind !== "directory" || parent.allowFiles === false ||
          !(parent.open || length === parts.length - 1 && parent.allowFiles)) return true;
      return !same(semantic(location), semantic(evaluatePolicyEffect(effect, { reference, node: parent, path: location.path })));
    }
    return true;
  });
}

function aspects(effect, context) {
  const resolved = semanticLocations(effect, context);
  const contextualOrigins = resolved.filter(active).flatMap(({ path }) => {
    const inputs = getPolicyEffectContext(effect, context.boundaries.get(path)).inputs
      .filter((input) => input.status === "resolved" && input.origins?.length)
      .map(({ parameter, origins }) => ({ parameter, origins }));
    return inputs.length ? [{ path, inputs }] : [];
  });
  const activePaths = new Set(resolved.filter(active).map(({ path }) => path));
  const locations = resolved.filter((location) => {
    if (active(location)) return true;
    if (effect.kind === "structural-requirement") return false;
    const parts = location.path.split("/");
    // Narrower exclusions change an enclosing permission even though the
    // excluded place itself is out-of-scope. Unrelated sibling areas do not.
    for (let length = parts.length - 1; length > 0; length -= 1) {
      if (activePaths.has(parts.slice(0, length).join("/"))) return true;
    }
    return false;
  });
  return {
    parameters: effect.parameters,
    scope: { applicability: effect.applicability, scope: effect.scope, owner: effect.owner,
      module: effect.module, area: effect.area, targets: effect.targets,
      locations: locations.map(({ path, presence, permission }) => ({ path, presence,
        kind: context.boundaries.get(path)?.kind,
        applicability: permission === "out-of-scope" ? "excluded" : "included" })) },
    conditions: { declared: effect.conditions, locations: resolved.filter(active)
      .map(({ path, permission, conditions }) => ({ path, permission, conditions })) },
    origins: { declared: effect.origins, contextual: contextualOrigins },
  };
}

/** Compare resolved contracts, including unchanged entries and provenance-only changes. */
export function comparePolicyEffects(before, after) {
  assertPolicyModel(before);
  assertPolicyModel(after);
  const previous = new Map(before.effects.map((effect) => [effect.instanceId, effect]));
  const current = new Map(after.effects.map((effect) => [effect.instanceId, effect]));
  const previousContext = comparisonContext(before);
  const currentContext = comparisonContext(after);
  const changes = [...new Set([...previous.keys(), ...current.keys()])].sort().map((instanceId) => {
    const oldEffect = previous.get(instanceId) ?? null;
    const newEffect = current.get(instanceId) ?? null;
    let changed = [];
    let status;
    if (!oldEffect) status = "added";
    else if (!newEffect) status = "removed";
    else {
      const left = aspects(oldEffect, previousContext);
      const right = aspects(newEffect, currentContext);
      changed = Object.keys(left).filter((key) => !same(left[key], right[key]));
      status = !changed.length ? "unchanged" : changed.every((key) => key === "origins") ? "origins-only" : "changed";
    }
    return { instanceId, definitionId: (newEffect ?? oldEffect).definitionId, owner: (newEffect ?? oldEffect).owner,
      status, changed, semanticChange: ["added", "removed", "changed"].includes(status),
      description: status === "unchanged" ? "The resolved effect, its scope, conditions and origins are unchanged."
        : status === "origins-only" ? "Only the source of the effective choices changed; the architectural constraint is unchanged."
          : status === "changed" ? `The resolved effect changed: ${changed.join(", ")}.`
            : `The resolved effect was ${status}.`,
      before: oldEffect, after: newEffect };
  });
  return { apiVersion: "monoatlas.policy-comparison/v1",
    status: changes.every(({ status }) => status === "unchanged") ? "unchanged" : "changed",
    semanticChange: changes.some(({ semanticChange }) => semanticChange), changes,
    description: !changes.length ? "Neither contract has a policy profile; there are no resolved effects to compare."
      : changes.every(({ status }) => status === "unchanged") ? "All resolved effects and their origins are unchanged."
        : "Resolved effect differences are listed separately from checker IDs and displayed paths." };
}
