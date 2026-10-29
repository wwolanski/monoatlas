import { compareArchitectureChange, recordPortTransitionObservation } from "#src/application/changes/change-comparison.js";
import { canonicalJson } from "#src/domain/architecture/canonical-json.js";
import { resolveRepositoryConfig } from "#src/domain/configuration/repository-config.js";
import { comparePolicyControls } from "#src/domain/rules/change-policy.js";
import { planApiMigration } from "#src/application/changes/plan-api-migration.js";
import { planLibraryIntegration } from "#src/application/changes/plan-library-integration.js";
import { stateChangeTasks } from "#src/application/changes/state-change-tasks.js";
import { planClientTesting } from "#src/application/changes/plan-client-testing.js";
import runtimeCatalog from "#src/domain/architecture/seed-runtime-catalog.json" with { type: "json" };

const apiVersion = "repoatlas.change-plan/v3";
const digest = (value, operations) => operations.contentFingerprint(canonicalJson(value));
const inside = (parent, target) => target === parent || target.startsWith(`${parent}/`);

function planOperations(comparison, services) {
  const { scope, change, observation } = comparison;
  const observed = new Map(observation.entries.map((entry) => [entry.path, entry]));
  const operations = [];
  const tasks = [];
  const blockers = [];
  const task = (code, message, fields = {}) => tasks.push({ code, message, automatic: false, ...fields });
  if (!comparison.supported) {
    task("unsupported-change", `Operation "${change.kind}" is not supported. Define and review its transformations before implementation.`);
    return { operations, tasks, blockers };
  }
  if (change.kind === "configure-tests") return { operations, tasks, blockers };
  if (change.kind === "configure-ports-and-adapters") {
    if (observed.get(scope.path)?.kind !== "directory") blockers.push({ code: "feature-not-found", path: scope.path,
      message: "configure-ports-and-adapters requires an existing feature directory; add the feature before planning a ports transition." });
    const transition = comparison.portTransition;
    const files = transition?.preservedFiles ?? [];
    const relations = [...new Map([
      ...(transition?.relations?.before?.relations ?? []),
      ...(transition?.relations?.targetAssessment?.relations ?? []),
    ].map((relation) => [`${relation.kind}:${relation.source}:${relation.target}:${relation.location.file}`, relation])).values()];
    if (transition?.direction === "off-to-on") {
      task("define-application-ports", "Identify only the operations consumed by owning adapters and define their application-owned contracts in the target ports boundary. Keep the port framework independent and leave adapter implementations in infrastructure; no empty or mandatory adapter is required.", { path: transition.targetContract.portsDirectory, files });
      task("review-output-adapters", "Review observed and declared adapter points, name the ports each supported implementation is intended to realize, and preserve their feature ownership. The graph reports declarations and recognized relations, not type compatibility or runtime behavior.", { path: transition.targetContract.adaptersDirectory, files, relations });
      task("review-technical-integrations", "Keep transport clients, DTOs, serialization, and mapping in their declared technical API or storage boundaries. Move no code automatically and keep technical helpers separate from adapter responsibility.", { path: scope.path, files });
      task("reconcile-port-dependencies", "Update owning adapter imports to target only contracts in this feature's declared ports boundary, then review composition wiring and behavior. This preview does not move files, rewrite imports, or prove adapter implementation.", { path: scope.path, files, relations });
    } else if (transition?.direction === "on-to-off") {
      task("review-lightweight-contracts", "Choose which existing port contracts remain beside their use cases as lightweight injected operations, and update composition wiring to preserve behavior. Disabling the boundary does not delete or move port files.", { path: scope.path, files });
      task("review-adapter-dependencies", "Review every observed infrastructure-to-application import and each recognized implementation relation, then decide how each contract should be organized under the lightweight variant. Disabling this extension does not establish that semantic migration is complete or change the core dependency and I/O requirements.", { path: scope.path, files, relations });
      task("review-technical-integrations", "Keep transport clients, DTOs, serialization, and mapping in their declared technical API or storage boundaries. Disabling ports and adapters does not erase these responsibilities.", { path: scope.path, files });
    } else {
      task("review-ports-transition", "The requested ports-and-adapters setting already matches the resolved target. Review the current ports, adapters, technical integration boundaries, and recognized relations manually; a no-op preview does not verify semantic migration, adapter implementation, or composition wiring.", { path: scope.path, files, relations });
    }
    return { operations, tasks, blockers, requiresWork: true };
  }
  const feature = observed.get(scope.path);
  if (change.kind === "add-feature" && feature.kind !== "missing") blockers.push({ code: "feature-already-exists", path: scope.path, message: "Adding a feature requires an absent target; preserve the existing feature and plan its evolution separately." });
  if (change.kind === "organize-api" && feature.kind !== "directory") blockers.push({ code: "feature-not-found", path: scope.path, message: "API organization requires an existing feature directory." });
  if (change.kind === "configure-library" && feature.kind !== "directory") blockers.push({ code: "feature-not-found", path: scope.path, message: "Library configuration requires an existing feature directory; add the feature before configuring its library choice." });
  if (change.kind === "configure-state" && scope.kind === "feature" && feature.kind !== "directory") blockers.push({ code: "feature-not-found", path: scope.path, message: "State configuration requires an existing feature directory; add the feature before configuring its state boundaries." });
  const scheduled = new Set();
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
  for (const entry of comparison.requirements) {
    const state = observed.get(entry.path);
    if (entry.requirement === "application-entrypoint" && runtimeCatalog["react-vite"].applicationEntrypoints.some((name) =>
      observed.get(`${services.path.dirname(entry.path)}/${name}`)?.kind === "file")) continue;
    if (entry.reason.code === "feature-entrypoint" && observation.satisfyingPublicEntrypoints.length) continue;
    const entryPath = entry.reason.code === "feature-entrypoint" ? observation.publicEntrypointCandidates[0] : entry.path;
    const actual = observed.get(entryPath) ?? state;
    if (actual.kind === entry.kind) continue;
    if (actual.kind !== "missing") {
      blockers.push({ code: "path-collision", path: entryPath, expected: entry.kind, actual: actual.kind, message: "Preserve the existing element and resolve this kind conflict before applying a plan." });
      continue;
    }
    const activatedRepositoryRequirement = ["add-feature", "configure-library"].includes(change.kind) &&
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
        contentFingerprint: services.contentFingerprint(entry.content),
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
    for (const entrypoint of observation.publicEntrypoints) task("review-public-entrypoint", "Preserve the feature's public contract and update resolved re-exports after assigning file destinations.", { path: entrypoint });
    if (observation.imports.length) task("review-imports", "Update affected static imports after file destinations are known; unresolved and runtime-computed dependencies require explicit review.");
  }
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
export function planRepositoryChange({ root, change } = {}, operations, comparisonOwners) {
  const repositoryRoot = operations.resolveRepositoryRoot(root);
  const configState = operations.observeChangePath(repositoryRoot, ".repoatlas/config.yaml");
  if (configState.kind !== "file") throw new TypeError("Planning requires .repoatlas/config.yaml as a regular file. Run `repoatlas init` to prepare the repository.");
  const { parsed } = operations.readRepositoryConfig(repositoryRoot);
  const config = resolveRepositoryConfig(parsed, repositoryRoot);
  const comparison = compareArchitectureChange({ contract: parsed, change, paths: config.paths, featureNames: comparisonOwners ?? operations.architectureFeatureNames(config) }, {
    getArchitectureSeedPlan: operations.getArchitectureSeedPlan,
    compareArchitectureContracts: operations.compareArchitectureContracts,
  });
  const proposed = resolveRepositoryConfig(comparison.targetContract, repositoryRoot);
  comparison.observation = change.kind === "configure-tests"
    ? { entries: [], publicEntrypoints: [], satisfyingPublicEntrypoints: [], publicEntrypointCandidates: [], imports: [], limitations: [] }
    : operations.observeArchitectureChange(repositoryRoot, config, comparison, proposed);
  recordPortTransitionObservation(comparison);
  const work = planOperations(comparison, operations);
  const clientTesting = planClientTesting({ root: repositoryRoot, config, proposed, comparison, work, operations });
  if (clientTesting) comparison.clientTesting = clientTesting;
  if (change.kind === "organize-api" && change.moves !== undefined) planApiMigration(repositoryRoot, config, comparison, work, operations);
  const libraryIntegration = planLibraryIntegration({ root: repositoryRoot, config, proposed, comparison, work, operations });
  if (libraryIntegration) comparison.libraryIntegration = libraryIntegration;
  const controls = comparePolicyControls(config, proposed);
  for (const control of controls) work.tasks.push({ code: "policy-change", field: control.field, automatic: false,
    message: "Review this policy change separately from code repair. The plan does not authorize weakening enforcement." });
  const configChanged = canonicalJson(parsed) !== canonicalJson(comparison.targetContract);
  if (comparison.portTransition) comparison.portTransition.policyControls = controls.filter((control) => control.field.includes("BOUNDARY-039"));
  if (configChanged && change.kind !== "configure-ports-and-adapters") work.operations.unshift({ kind: "update-config", path: ".repoatlas/config.yaml", automatic: !controls.length,
    reason: { code: "explicit-contract-change", message: "Persist only the requested local choices and explicitly proposed policy changes; preserve unrelated configuration." } });
  if (comparison.stateChange && work.tasks.length && work.operations.length) work.requiresWork = true;
  if (change.kind === "configure-tests" && work.tasks.length && work.operations.length) work.requiresWork = true;
  if (change.kind === "configure-ports-and-adapters") work.requiresWork = true;
  const { observation } = comparison;
  const model = { ...comparison };
  for (const key of ["observation", "requirements", "supported"]) delete model[key];
  const body = {
    ...model, apiVersion, root: repositoryRoot, executable: false,
    status: work.blockers.length ? "blocked" : work.requiresWork ? "requires-work" : work.tasks.length ? "manual" : "reviewable",
    ...work,
    policies: { ...model.policies, controls, requiresSeparateReview: controls.length > 0 },
    impact: { publicEntrypoints: observation.publicEntrypoints, imports: observation.imports, analysis: "not-run" },
    limitations: observation.limitations,
    fingerprints: { configuration: digest(parsed, operations), catalog: operations.catalogFingerprint(), files: digest(observation.entries, operations) },
    preconditions: observation.entries,
  };
  return { ...body, id: digest(body, operations) };
}

/** Recompute scope and fingerprints; a valid plan remains a review document, not permission to execute. */
export function validateRepositoryChangePlan({ root, plan } = {}, operations) {
  const issues = [];
  if (plan?.apiVersion !== apiVersion) return { apiVersion: "repoatlas.plan-validation/v1", valid: false, issues: [{ code: "unsupported-plan-version", message: `Expected ${apiVersion}.` }] };
  const { id, ...body } = plan;
  if (id !== digest(body, operations)) issues.push({ code: "plan-modified", message: "Plan contents do not match its identifier. Recompute the plan from the change request." });
  try {
    // A local migration retains its reviewed comparison context: discovering an
    // unrelated sibling adds no constraints to the selected owner's transition.
    // Repository-wide changes still discover every owner on each validation.
    const owners = plan.scope?.kind === "feature" ? plan.comparison?.comparedOwners.filter((owner) => owner !== "repository" &&
      (plan.change.kind !== "add-feature" || owner !== plan.change.feature ||
        plan.preconditions.some((entry) => entry.path === plan.scope.path && entry.kind === "directory"))) : undefined;
    const current = planRepositoryChange({ root, change: plan.change }, operations, owners);
    if (current.root !== plan.root) issues.push({ code: "repository-changed", message: "The plan belongs to a different repository root." });
    for (const field of ["configuration", "catalog", "files"]) {
      if (current.fingerprints[field] !== plan.fingerprints?.[field]) issues.push({ code: `${field}-changed`, message: `${field} fingerprint changed; recompute and review the plan.` });
    }
    if (!issues.length && current.id !== id) issues.push({ code: "plan-outdated", message: "The observed impact or planner output changed; recompute the plan." });
  } catch (error) {
    issues.push({ code: "precondition-failed", message: error.message });
  }
  return { apiVersion: "repoatlas.plan-validation/v1", valid: issues.length === 0, issues };
}

/** Explicitly save a current plan to an absent path; never overwrite repository input. */
export function saveRepositoryChangePlan({ root, plan, target } = {}, operations) {
  if (typeof target !== "string" || !target.endsWith(".json")) throw new TypeError("Plan output must be a .json file path.");
  const validation = validateRepositoryChangePlan({ root, plan }, operations);
  if (!validation.valid) throw new Error(`Cannot save an invalid or stale plan: ${validation.issues.map((issue) => issue.code).join(", ")}`);
  const repositoryRoot = operations.resolveRepositoryRoot(root);
  const { absolute, relative } = operations.planDestination(root, repositoryRoot, target);
  if (inside(plan.scope.path, relative)) throw new Error("Save the plan outside the selected scope so saving does not change its preconditions.");
  operations.assertSafeWriteTargets(repositoryRoot, [relative]);
  if (operations.observeChangePath(repositoryRoot, relative).kind !== "missing") throw new Error(`Plan output already exists: ${relative}. Choose a new output path.`);
  operations.writePlan(absolute, `${JSON.stringify(plan, null, 2)}\n`);
  return { path: relative, id: plan.id };
}
