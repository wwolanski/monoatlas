import { seedRuntimeCatalog } from "#src/features/architecture/catalogs.js";
import { canonicalJson } from "#src/features/architecture/primitives.js";
import type { Comparison } from "#src/features/changes/application/change-comparison.types.js";
import {
  planApplicationArchitectureChange,
} from "#src/features/changes/application/plan-application-architecture-change.js";
import { planApplicationFeature } from "#src/features/changes/application/plan-application-feature.js";
import { planArchitectureChoiceEdit } from "#src/features/changes/application/plan-architecture-choice-edit.js";
import { planFastifyRoutes } from "#src/features/changes/application/plan-fastify-routes.js";
import { planFeatureOperations } from "#src/features/changes/application/plan-feature-operations.js";
import { planMonorepoAddition } from "#src/features/changes/application/plan-monorepo-additions.js";
import { planMonorepoContract } from "#src/features/changes/application/plan-monorepo-contract.js";
import { planMonorepoMigration } from "#src/features/changes/application/plan-monorepo-migration.js";
import { planMonorepoTesting } from "#src/features/changes/application/plan-monorepo-testing.js";
import { planPackageCreation } from "#src/features/changes/application/plan-package-creation.js";
import { planTestingSystemMigration } from "#src/features/changes/application/plan-testing-system-migration.js";
import { planTestingSystemChange } from "#src/features/changes/application/plan-testing-system.js";
import type { PlanningServices } from "#src/features/changes/application/planning-services.types.js";
import { stateChangeTasks } from "#src/features/changes/application/state-change-tasks.js";
import type { ChangePlan, ChangeWork, PlanRequest } from "#src/features/changes/domain/change-plan.types.js";

type SavedPlan = { root?: string; plan?: ChangePlan; target?: string };

const apiVersion = "monoatlas.change-plan/v3";
const digest = (value: unknown, operations: PlanningServices) => operations.contentFingerprint(canonicalJson(value));
const inside = (parent: string, target: string) => target === parent || target.startsWith(`${parent}/`);

function planOperations(comparison: Comparison, services: PlanningServices) {
  const { scope, change, observation } = comparison;
  const observed = new Map(observation.entries.map((entry) => [entry.path, entry]));
  const operations: ChangeWork["operations"] = [];
  const tasks: ChangeWork["tasks"] = [];
  const blockers: ChangeWork["blockers"] = [];
  const task = (code: string, message: string, fields: object = {}) => tasks.push({ code, message, automatic: false, ...fields });
  if (!comparison.supported) {
    task("unsupported-change", `Operation "${change.kind}" is not supported. Define and review its transformations before implementation.`);
    return { operations, tasks, blockers };
  }
  if (change.kind === "configure-tests") return { operations, tasks, blockers };
  if (change.kind === "add-feature") return planFeatureOperations(comparison, services);
  if (comparison.contractTransition) {
    tasks.push(...comparison.contractTransition.tasks);
    if (scope.kind === "feature" && observed.get(scope.path)?.kind !== "directory") {
      blockers.push({ code: "feature-not-found", path: scope.path,
        message: "Architecture configuration requires an existing feature directory; add the feature before planning a transition." });
    }
  }

  const feature = observed.get(scope.path);
  if (change.kind === "organize-api" && feature!.kind !== "directory") blockers.push({ code: "feature-not-found", path: scope.path, message: "API organization requires an existing feature directory." });
  if (change.kind === "configure-library" && feature!.kind !== "directory") blockers.push({ code: "feature-not-found", path: scope.path, message: "Library configuration requires an existing feature directory; add the feature before configuring its library choice." });
  if (change.kind === "configure-state" && scope.kind === "feature" && feature!.kind !== "directory") blockers.push({ code: "feature-not-found", path: scope.path, message: "State configuration requires an existing feature directory; add the feature before configuring its state boundaries." });
  const scheduled = new Set();
  if (comparison.contractTransition?.id === "global-styles" && comparison.requirements.length) {
    const source = scope.path.slice(0, -"/shared/ui/styles".length);
    if (observed.get(source)?.kind !== "directory") blockers.push({ code: "repository-foundation-missing", path: source,
      message: "Restore the configured source directory before creating the required global stylesheet." });
  }
  if (change.kind === "configure-state" && scope.kind === "repository" && comparison.requirements.length) {
    const appRoot = observed.get(scope.path);
    if (appRoot?.kind === "missing") {
      const parent = services.path.dirname(scope.path);
      if (parent !== "." && observed.get(parent)?.kind !== "directory") {
        blockers.push({ code: "repository-foundation-missing", path: parent,
          message: "The source directory required by the application boundary is missing or is not a directory. Restore that configured source boundary, then recompute the global-state plan." });
        return { operations, tasks, blockers };
      }
      scheduled.add(scope.path);
      operations.push({ kind: "create-directory", path: scope.path, automatic: true,
        reason: { code: "required-parent", message: "Parent application directory for the selected repository global-state boundary." } });
    } else if (appRoot?.kind !== "directory") {
      blockers.push({ code: "path-collision", path: scope.path, expected: "directory", actual: appRoot?.kind ?? "missing",
        message: "Preserve the existing application path and resolve this kind conflict before configuring repository global state." });
    }
  }
  function planRequiredBoundaries() {
    for (const entry of comparison.requirements) {
      const state = observed.get(entry.path);
      if (entry.requirement === "application-entrypoint" && seedRuntimeCatalog["react-vite"].applicationEntrypoints.some((name) =>
        observed.get(`${services.path.dirname(entry.path)}/${name}`)?.kind === "file")) continue;
      if (entry.reason.code === "feature-entrypoint" && observation.satisfyingPublicEntrypoints!.length) continue;
      const entryPath = entry.reason.code === "feature-entrypoint" ? observation.publicEntrypointCandidates![0] : entry.path;
      const actual = observed.get(entryPath) ?? state!;
      if (actual.kind === entry.kind) continue;
      if (actual.kind !== "missing") {
        blockers.push({ code: "path-collision", path: entryPath, expected: entry.kind, actual: actual.kind, message: "Preserve the existing element and resolve this kind conflict before applying a plan." });
        continue;
      }
      const activatedRepositoryRequirement = change.kind === "configure-library" &&
        comparison.repositoryRequirements.some((node) => node.path === entryPath);
      if (!inside(scope.path, entryPath) && !activatedRepositoryRequirement) {
        if (entry.required) blockers.push({ code: "repository-foundation-missing", path: entryPath, message: "A required repository boundary is missing. Prepare that boundary explicitly before adding or reorganizing this feature." });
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
    // Required children of an already active optional parent are still requirements.
    for (const boundary of comparison.boundaries) {
      const node = boundary.after;
      if (!node || node.presence !== "required" || scheduled.has(node.path) || !inside(scope.path, node.path)) continue;
      if (node.requirement === "feature-entrypoint") continue;
      const parent = node.path.slice(0, node.path.lastIndexOf("/"));
      if (observed.get(parent)?.kind !== "directory" && !scheduled.has(parent)) continue;
      const actual = observed.get(node.path);
      if (actual?.kind === "missing") {
        scheduled.add(node.path);
        operations.push({ kind: node.kind === "directory" ? "create-directory" : "create-file", path: node.path, automatic: true,
          reason: { code: "active-parent-requirement", message: "Required child of an active boundary." } });
      }
    }
  }
  planRequiredBoundaries();
  function planApiMigration() {
    const changed = comparison.choices.effective.some((entry) => entry.after?.module === "backend-integration" &&
      (entry.before?.value !== entry.after.value || entry.before?.active !== entry.after.active));
    if (change.kind === "organize-api" && changed && change.moves === undefined) {
      const apiBoundaries = [...comparison.moduleBoundaries.before, ...comparison.moduleBoundaries.after];
      const apiPath = apiBoundaries.map((entry) => entry.path).sort((a, b) => a.length - b.length || a.localeCompare(b))[0];
      const destinations = comparison.moduleBoundaries.after.filter((entry) => entry.kind === "directory").map((entry) => entry.path).sort();
      for (const file of observation.entries.filter((entry) => entry.kind === "file" && inside(apiPath, entry.path) && !entry.path.endsWith("/.gitkeep"))) {
        operations.push({ kind: "reorganize-file", path: file.path, automatic: false, destinations,
          reason: { code: "semantic-assignment-required", message: "Assign operations and transport contracts to their intended roles; split mixed responsibilities explicitly. Filenames do not establish semantics." } });
        task("classify-api-file", "Choose the destination and any required code split, preserving behavior and layer import directions.", { path: file.path, destinations });
      }
      for (const boundary of comparison.boundaries.filter((entry) => entry.before && !entry.after)) {
        if (observed.get(boundary.path)?.kind !== "missing") task("retired-boundary", "Move or merge the existing contents before retiring this boundary; no deletion is planned.", { path: boundary.path });
      }
      for (const entrypoint of observation.publicEntrypoints!) task("review-public-entrypoint", "Preserve the feature's public contract and update resolved re-exports after assigning file destinations.", { path: entrypoint });
      if (observation.imports.length) task("review-imports", "Update affected static imports after file destinations are known; unresolved and runtime-computed dependencies require explicit review.");
    }
  }
  planApiMigration();
  const parentScope = comparison.contractTransition?.id === "global-styles" ? scope.path.slice(0, -"/shared/ui/styles".length) : scope.path;
  for (const operation of [...operations]) {
    if (!["create-file", "create-directory"].includes(operation.kind)) continue;
    let parent = services.path.dirname(operation.path);
    while (inside(parentScope, parent) && parent !== parentScope) {
      if (observed.get(parent)?.kind === "missing" && !scheduled.has(parent)) {
        scheduled.add(parent);
        operations.push({ kind: "create-directory", path: parent, automatic: true,
          reason: { code: "required-parent", message: "Parent directory for a required feature boundary or configured public entrypoint." } });
      }
      parent = services.path.dirname(parent);
    }
  }
  operations.sort((left, right) => left.path.split("/").length - right.path.split("/").length || left.path.localeCompare(right.path));
  // Repeating a request after its mechanical application does not prove that
  // consumers and lifecycle behavior have been migrated.
  if (comparison.stateChange) {
    tasks.push(...stateChangeTasks(comparison));
    for (const boundary of comparison.boundaries.filter((entry) => entry.before && !entry.after)) {
      if (observed.get(boundary.path)?.kind !== "missing") task("retired-state-boundary", "Reconcile existing contents and imports before removing this retired boundary. The plan preserves them.", { path: boundary.path });
    }
  }
  return { operations, tasks, blockers };
}

/**
 * Compute a reviewable plan. Repository reads and fingerprints come from the
 * injected infrastructure operation object; this policy never writes files.
 */
export function planRepositoryChange({ root, change }: { root?: string; change?: PlanRequest } = {}, operations: PlanningServices): ChangePlan {
  if (change?.kind === "edit-architecture-choice") return planArchitectureChoiceEdit({ root, change }, operations);
  if (change?.kind === "add-package") return planPackageCreation({ root, change: change }, operations);
  if (["add-server", "add-module"].includes(change?.kind ?? "")) return planMonorepoAddition({ root, change: change! }, operations);
  if (["add-subpath", "configure-package", "configure-server"].includes(change?.kind ?? "")) return planMonorepoContract({ root, change: change! }, operations);
  if (["rename-owner", "extract-package"].includes(change?.kind ?? "")) return planMonorepoMigration({ root, change: change! }, operations);
  if (change?.kind === "configure-tests") return planMonorepoTesting({ root, change: change }, operations);
  if (change?.kind === "configure-fastify-routes") return planFastifyRoutes({ root, change: change as Parameters<typeof planFastifyRoutes>[0]["change"] }, operations);
  if (change?.kind === "configure-testing-system") return planTestingSystemChange({ root, change: change }, operations);
  if (change?.kind === "migrate-testing-system") return planTestingSystemMigration({ root, change }, operations);
  if (change?.kind === "add-feature") return planApplicationFeature({ root, change: change }, operations);
  if (change?.kind === "configure-ports-and-adapters" && change.scope?.kind === "package") {
    return planMonorepoContract({ root, change: change }, operations);
  }
  if (["configure-state", "configure-architecture", "configure-library", "organize-api", "configure-ports-and-adapters"].includes(change?.kind ?? "")) {
    return planApplicationArchitectureChange({ root, change: change! }, operations, planOperations);
  }
  throw new TypeError(`Unsupported repository change kind: ${change?.kind ?? "<missing>"}.`);
}

/** Recompute scope and fingerprints; a valid plan remains a review document, not permission to execute. */
export function validateRepositoryChangePlan({ root, plan }: SavedPlan = {}, operations: PlanningServices): { apiVersion: string; valid: boolean; issues: { code: string; message: string; }[]; } {
  const issues = [];
  if (plan?.apiVersion !== apiVersion) return { apiVersion: "monoatlas.plan-validation/v1", valid: false, issues: [{ code: "unsupported-plan-version", message: `Expected ${apiVersion}.` }] };
  const { id, ...body } = plan;
  if (id !== digest(body, operations)) issues.push({ code: "plan-modified", message: "Plan contents do not match its identifier. Recompute the plan from the change request." });
  try {
    // A local migration retains its reviewed comparison context: discovering an
    // unrelated sibling adds no constraints to the selected owner's transition.
    // Repository-wide changes still discover every owner on each validation.
    const current = planRepositoryChange({ root, change: plan.change }, operations);
    if (current.selectionEvidence?.currentStatus === "unavailable") {
      issues.push({ code: "selection-unavailable", message: "Repository path selection could not be observed safely; recompute after Git and ignore-file observations are available." });
    }
    if (current.root !== plan.root) issues.push({ code: "repository-changed", message: "The plan belongs to a different repository root." });
    for (const field of ["configuration", "catalog", "files", "selection"] as const) {
      if (field === "selection" && plan.fingerprints?.selection === undefined) continue;
      if (current.fingerprints[field] !== plan.fingerprints?.[field]) issues.push({ code: `${field}-changed`, message: `${field} fingerprint changed; recompute and review the plan.` });
    }
    if (!issues.length && current.id !== id) issues.push({ code: "plan-outdated", message: "The observed impact or planner output changed; recompute the plan." });
  } catch (error) {
    issues.push({ code: "precondition-failed", message: (error instanceof Error ? error.message : String(error)) });
  }
  return { apiVersion: "monoatlas.plan-validation/v1", valid: issues.length === 0, issues };
}

/** Explicitly save a current plan to an absent path; never overwrite repository input. */
export function saveRepositoryChangePlan({ root, plan, target }: SavedPlan = {}, operations: PlanningServices): { path: string; id: string; } {
  if (typeof target !== "string" || !target.endsWith(".json")) throw new TypeError("Plan output must be a .json file path.");
  const validation = validateRepositoryChangePlan({ root, plan }, operations);
  if (!validation.valid) throw new Error(`Cannot save an invalid or stale plan: ${validation.issues.map((issue) => issue.code).join(", ")}`);
  const repositoryRoot = operations.resolveRepositoryRoot(root);
  const { absolute, relative } = operations.planDestination(root, repositoryRoot, target);
  if (inside(plan!.scope.path, relative)) throw new Error("Save the plan outside the selected scope so saving does not change its preconditions.");
  operations.assertSafeWriteTargets(repositoryRoot, [relative]);
  if (operations.observeChangePath(repositoryRoot, relative).kind !== "missing") throw new Error(`Plan output already exists: ${relative}. Choose a new output path.`);
  operations.writePlan(absolute, `${JSON.stringify(plan, null, 2)}\n`);
  return { path: relative, id: plan!.id };
}
