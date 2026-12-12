import { operationRequirements } from "#src/features/architecture/domain/operation-contracts/requirements.js";
import { resolveRepositoryOwner } from "#src/features/architecture/domain/repository-model.js";
import { seedDataFingerprint } from "#src/features/architecture/domain/seed-fingerprint.js";

/** A declaration selects a concrete source. Controls affect execution independently. */
export function operationTargets(model) {
  const targets = [];
  const global = model.tooling?.rules ?? {};
  const applications = new Map((model.applications ?? []).map((app) => [app.id, app]));
  function add(ownerId, rules) {
    for (const [ruleId, configured] of Object.entries(rules)) {
      if (!Object.hasOwn(operationRequirements, ruleId)) continue;
      for (const entry of configured?.options?.entries ?? []) {
        const location = resolveRepositoryOwner(model, entry.file);
        if (ownerId && location.applicationId !== ownerId) {
          throw new TypeError(`${ruleId}: ${entry.file} does not belong to application ${ownerId}.`);
        }
        const local = applications.get(location.applicationId)?.rules ?? {};
        if (!ownerId && local[ruleId]?.options?.entries) continue;
        const controls = { ...global, ...local };
        targets.push({ ruleId, entry, location, controls,
          owner: location.owner ?? { kind: "repository" },
          origin: ownerId ? `applications.${ownerId}.rules` : "tooling.rules" });
      }
    }
  }
  add(null, global);
  for (const app of applications.values()) add(app.id, app.rules ?? {});
  return targets;
}

export function operationSource({ ruleId, entry, location, origin }) {
  const owner = location.unitId ?? "repository";
  return {
    ruleId, scope: location.unitId ? "feature" : "repository", owner, applicability: "applicable",
    target: { id: `${ruleId}:${entry.file}:${seedDataFingerprint(entry)}`, module: "operation-contracts", owner: location.applicationId ?? location.packageId ?? location.technicalId ?? owner,
      paths: [entry.file], selector: { role: location.role ? [location.role] : [] } },
    origins: [{ kind: "operation-contract", path: `${origin}.${ruleId}.options.entries`, entry }],
  };
}
