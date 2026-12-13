import { isArray } from "#src/features/architecture/domain/array-validation.js";
import { operationRequirements } from "#src/features/architecture/domain/operation-contracts/requirements.js";
import { resolveRepositoryOwner } from "#src/features/architecture/domain/repository-model.js";
import type { RepositoryModel, RepositoryLocation, RepositoryOwner } from "#src/features/architecture/domain/repository-model.types.js";
import { seedDataFingerprint } from "#src/features/architecture/domain/seed-fingerprint.js";

type Entry = { file: string; [field: string]: unknown };
type Rules = Readonly<Record<string, unknown>>;
interface Target {
  entry: Entry;
  ruleId: string;
  owner: RepositoryOwner;
  location: RepositoryLocation;
  controls: Rules;
  origin: string;
}

function entries(control: unknown): readonly Entry[] | undefined {
  if (!control || typeof control !== "object" || !("options" in control)) return;
  const { options } = control;
  if (!options || typeof options !== "object" || !("entries" in options)) return;
  if (!isArray(options.entries) || !options.entries.every((item): item is Entry =>
    item !== null && typeof item === "object" && "file" in item && typeof item.file === "string")) {
    throw new TypeError("Operation contract entries must declare a source file.");
  }
  return options.entries;
}

/** A declaration selects a concrete source. Controls affect execution independently. */
export function operationTargets(model: RepositoryModel): Target[] {
  const targets: Target[] = [];
  const global = (model.tooling?.rules ?? {}) as Rules;
  const applications = new Map((model.applications ?? []).map((app) => [app.id, app]));
  function add(ownerId: string | null, rules: Rules) {
    for (const [ruleId, configured] of Object.entries(rules)) {
      if (!Object.hasOwn(operationRequirements, ruleId)) continue;
      for (const entry of entries(configured) ?? []) {
        const location = resolveRepositoryOwner(model, entry.file);
        if (ownerId && location.applicationId !== ownerId) {
          throw new TypeError(`${ruleId}: ${entry.file} does not belong to application ${ownerId}.`);
        }
        const local = location.applicationId ? applications.get(location.applicationId)?.rules ?? {} : {};
        if (!ownerId && entries(local[ruleId])) continue;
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

interface OperationSource {
  ruleId: string;
  scope: "feature" | "repository";
  owner: string;
  applicability: "applicable";
  target: { id: string; module: string; owner: string; paths: string[]; selector: { role: string[] } };
  origins: { kind: "operation-contract"; path: string; entry: Entry }[];
}

export function operationSource({ ruleId, entry, location, origin }: Target): OperationSource {
  const owner = location.unitId ?? "repository";
  return {
    ruleId, scope: location.unitId ? "feature" : "repository", owner, applicability: "applicable",
    target: { id: `${ruleId}:${entry.file}:${seedDataFingerprint(entry)}`, module: "operation-contracts", owner: location.applicationId ?? location.packageId ?? location.technicalId ?? owner,
      paths: [entry.file], selector: { role: location.role ? [location.role] : [] } },
    origins: [{ kind: "operation-contract", path: `${origin}.${ruleId}.options.entries`, entry }],
  };
}
