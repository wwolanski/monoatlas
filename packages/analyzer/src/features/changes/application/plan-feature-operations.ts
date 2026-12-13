import { seedRuntimeCatalog as runtimeCatalog } from "#src/features/architecture/catalogs.js";
import type { Comparison } from "#src/features/changes/application/change-comparison.types.js";
import type { PlanningServices } from "#src/features/changes/application/planning-services.types.js";
import { stateChangeTasks } from "#src/features/changes/application/state-change-tasks.js";
import type { ChangeWork } from "#src/features/changes/domain/change-plan.types.js";

const inside = (parent: string, target: string) => target === parent || target.startsWith(`${parent}/`);

/** Shared file planning for a new feature in a declared application. */
export function planFeatureOperations(comparison: Comparison, services: PlanningServices): ChangeWork {
  const { scope, change, observation } = comparison;
  const observed = new Map(observation.entries.map((entry) => [entry.path, entry]));
  const operations: ChangeWork["operations"] = [];
  const tasks: ChangeWork["tasks"] = [];
  const blockers: ChangeWork["blockers"] = [];

  if (!comparison.supported) {
    tasks.push({ code: "unsupported-change", message: `Operation "${change.kind}" is not supported. Define and review its transformations before implementation.`, automatic: false });
    return { operations, tasks, blockers };
  }

  const feature = observed.get(scope.path);
  if (feature?.kind !== "missing") {
    blockers.push({ code: "feature-already-exists", path: scope.path,
      message: "Adding a feature requires an absent target; preserve the existing feature and plan its evolution separately." });
    return { operations, tasks, blockers };
  }

  const scheduled = new Set();
  for (const entry of comparison.requirements) {
    const state = observed.get(entry.path);
    if (entry.requirement === "application-entrypoint" && runtimeCatalog["react-vite"].applicationEntrypoints.some((name) =>
      observed.get(`${services.path.dirname(entry.path)}/${name}`)?.kind === "file")) continue;
    if (entry.reason.code === "feature-entrypoint" && observation.satisfyingPublicEntrypoints?.length) continue;
    const entryPath = entry.reason.code === "feature-entrypoint" ? observation.publicEntrypointCandidates?.[0] ?? entry.path : entry.path;
    const actual = observed.get(entryPath) ?? state;
    if (actual?.kind === entry.kind) continue;
    if (!actual || actual.kind !== "missing") {
      blockers.push({ code: "path-collision", path: entryPath, expected: entry.kind, actual: actual?.kind ?? "unobserved",
        message: "Preserve the existing element and resolve this kind conflict before applying a plan." });
      continue;
    }
    const activatedRepositoryRequirement = comparison.repositoryRequirements.some((node) => node.path === entryPath);
    if (!inside(scope.path, entryPath) && !activatedRepositoryRequirement) {
      if (entry.required) blockers.push({ code: "repository-foundation-missing", path: entryPath,
        message: "A required application boundary is missing. Prepare that boundary explicitly before adding this feature." });
      continue;
    }
    scheduled.add(entryPath);
    operations.push({ kind: entry.kind === "directory" ? "create-directory" : "create-file", path: entryPath,
      automatic: true, reason: activatedRepositoryRequirement
        ? { code: "activated-repository-requirement", message: `The selected architecture activates the repository contract "${entry.nodeId}". ${entry.reason.message}` }
        : entry.reason, ...(entry.kind === "file" ? {
        contents: entry.content, templateId: entry.templateId, templateVersion: entry.templateVersion,
        contentFingerprint: services.contentFingerprint(entry.content!),
      } : {}) });
  }

  // Keep required children of newly active optional parents in the same plan.
  for (const boundary of comparison.boundaries) {
    const node = boundary.after;
    if (!node || node.presence !== "required" || scheduled.has(node.path) || !inside(scope.path, node.path)) continue;
    if (node.requirement === "feature-entrypoint") continue;
    const parent = node.path.slice(0, node.path.lastIndexOf("/"));
    if (observed.get(parent)?.kind !== "directory" && !scheduled.has(parent)) continue;
    if (observed.get(node.path)?.kind !== "missing") continue;
    scheduled.add(node.path);
    operations.push({ kind: node.kind === "directory" ? "create-directory" : "create-file", path: node.path, automatic: true,
      reason: { code: "active-parent-requirement", message: "Required child of an active boundary." } });
  }

  if (comparison.stateChange) tasks.push(...stateChangeTasks(comparison));

  for (const operation of [...operations]) {
    if (!["create-file", "create-directory"].includes(operation.kind)) continue;
    let parent = services.path.dirname(operation.path);
    while (inside(scope.path, parent) && parent !== scope.path) {
      if (observed.get(parent)?.kind === "missing" && !scheduled.has(parent)) {
        scheduled.add(parent);
        operations.push({ kind: "create-directory", path: parent, automatic: true,
          reason: { code: "required-parent", message: "Parent directory for a required feature boundary or configured public entrypoint." } });
      }
      parent = services.path.dirname(parent);
    }
  }
  operations.sort((left, right) => left.path.split("/").length - right.path.split("/").length || left.path.localeCompare(right.path));
  return { operations, tasks, blockers };
}
