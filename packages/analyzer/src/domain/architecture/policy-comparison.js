import { assertPolicyModel } from "#src/domain/architecture/policy-model.js";

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
  return value;
}
const same = (left, right) => JSON.stringify(canonical(left)) === JSON.stringify(canonical(right));
const active = (location) => location.permission !== "out-of-scope" || location.presence !== "out-of-scope";

function aspects(effect) {
  const activePaths = new Set(effect.locations.filter(active).map(({ path }) => path));
  const locations = effect.locations.filter((location) => {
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
      locations: locations.map(({ path, nodeId, presence, permission }) => ({ path, nodeId, presence,
        applicability: permission === "out-of-scope" ? "excluded" : "included" })) },
    conditions: { declared: effect.conditions, locations: effect.locations.filter(active)
      .map(({ path, permission, conditions }) => ({ path, permission, conditions })) },
    origins: effect.origins,
  };
}

/** Compare resolved contracts, including unchanged entries and provenance-only changes. */
export function comparePolicyEffects(before, after) {
  assertPolicyModel(before);
  assertPolicyModel(after);
  const previous = new Map(before.effects.map((effect) => [effect.instanceId, effect]));
  const current = new Map(after.effects.map((effect) => [effect.instanceId, effect]));
  const changes = [...new Set([...previous.keys(), ...current.keys()])].sort().map((instanceId) => {
    const oldEffect = previous.get(instanceId) ?? null;
    const newEffect = current.get(instanceId) ?? null;
    let changed = [];
    let status;
    if (!oldEffect) status = "added";
    else if (!newEffect) status = "removed";
    else {
      const left = aspects(oldEffect);
      const right = aspects(newEffect);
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
  return { apiVersion: "repoatlas.policy-comparison/v1",
    status: changes.every(({ status }) => status === "unchanged") ? "unchanged" : "changed",
    semanticChange: changes.some(({ semanticChange }) => semanticChange), changes,
    description: !changes.length ? "Neither contract has a policy profile; there are no resolved effects to compare."
      : changes.every(({ status }) => status === "unchanged") ? "All resolved effects and their origins are unchanged."
        : "Resolved effect differences are listed separately from checker IDs and displayed paths." };
}
