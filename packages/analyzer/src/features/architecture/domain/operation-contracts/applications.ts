import { isArray } from "#src/features/architecture/domain/array-validation.js";
import { operationRequirements } from "#src/features/architecture/domain/operation-contracts/requirements.js";
import { resolveRepositoryOwner } from "#src/features/architecture/domain/repository-model.js";
import type { RepositoryModel, RepositoryLocation, RepositoryOwner } from "#src/features/architecture/domain/repository-model.types.js";
import { seedDataFingerprint } from "#src/features/architecture/domain/seed-fingerprint.js";

type Entry = { file: string; [field: string]: unknown };
type Declaration = { file?: string; uiOwner?: { applicationId: string; feature: string }; [field: string]: unknown };
type Rules = Readonly<Record<string, unknown>>;
interface Target {
  entry: Entry;
  ruleId: string;
  owner: RepositoryOwner;
  location: RepositoryLocation;
  controls: Rules;
  origin: string;
  empty?: boolean;
}

function entries(control: unknown): readonly Declaration[] | undefined {
  if (!control || typeof control !== "object" || !("options" in control)) return;
  const { options } = control;
  if (!options || typeof options !== "object" || !("entries" in options)) return;
  if (!isArray(options.entries) || !options.entries.every((item): item is Declaration =>
    item !== null && typeof item === "object" && ("file" in item || "uiOwner" in item))) {
    throw new TypeError("Operation contract entries must declare a source file.");
  }
  return options.entries;
}

/** A declaration selects a concrete source. Controls affect execution independently. */
export function operationTargets(model: RepositoryModel, files: readonly string[] = [], includeEmpty = false): Target[] {
  const targets: Target[] = [];
  const global = (model.tooling?.rules ?? {}) as Rules;
  const applications = new Map((model.applications ?? []).map((app) => [app.id, app]));
  function add(ownerId: string | null, rules: Rules) {
    for (const [ruleId, configured] of Object.entries(rules)) {
      if (!Object.hasOwn(operationRequirements, ruleId)) continue;
      for (const declaration of entries(configured) ?? []) {
        const selector = declaration.uiOwner;
        if (selector) {
          const app = applications.get(selector.applicationId);
          if (ruleId !== "BOUNDARY-064" || !app?.units.some((unit) => unit.id === selector.feature) ||
              (ownerId !== null && ownerId !== selector.applicationId)) {
            throw new TypeError(`${ruleId}: unknown or out-of-scope UI owner ${selector.applicationId}:${selector.feature}.`);
          }
        }
        const selected = selector ? files.filter((file) => {
          if (!/\.[cm]?[jt]sx?$/.test(file) || /(?:^|\/)(?:__tests__|tests?|__mocks__)(?:\/|$)|\.(?:test|spec)\.[cm]?[jt]sx?$/.test(file)) return false;
          const location = resolveRepositoryOwner(model, file);
          return location.applicationId === selector.applicationId && location.unitId === selector.feature && location.role === "ui";
        }) : declaration.file ? [declaration.file] : [];
        if (selector && includeEmpty && selected.length === 0) {
          const unit = applications.get(selector.applicationId)!.units.find((item) => item.id === selector.feature)!;
          const location = resolveRepositoryOwner(model, unit.path);
          const local = applications.get(selector.applicationId)?.rules ?? {};
          if (ownerId || !entries(local[ruleId])) targets.push({ ruleId, entry: { ...declaration, file: unit.path }, location,
            owner: location.owner ?? { kind: "repository" }, controls: { ...global, ...local },
            origin: ownerId ? `applications.${ownerId}.rules` : "tooling.rules", empty: true });
        }
        for (const file of selected) {
          const entry: Entry = { ...declaration, file };
          delete entry.uiOwner;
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

export function operationSource({ ruleId, entry, location, origin, empty }: Target): OperationSource {
  const owner = location.unitId ?? "repository";
  return {
    ruleId, scope: location.unitId ? "feature" : "repository", owner, applicability: "applicable",
    target: { id: `${ruleId}:${entry.file}:${seedDataFingerprint(entry)}`, module: "operation-contracts", owner: location.applicationId ?? location.packageId ?? location.technicalId ?? owner,
      paths: empty ? [] : [entry.file], selector: { role: empty ? ["ui"] : location.role ? [location.role] : [] } },
    origins: [{ kind: "operation-contract", path: `${origin}.${ruleId}.options.entries`, entry }],
  };
}
