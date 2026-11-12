import { monorepoChangeKinds, assertRepositoryPath } from "#src/application/changes/monorepo-plan.js";

/** Validate the bounded operation vocabulary; apply also recomputes the entire plan. */
export function eligibleMonorepoPlan(plan, fingerprint) {
  const fail = (message) => [{ code: "unsupported-operation", message }];
  if (!monorepoChangeKinds.includes(plan.change.kind) || plan.monorepoChange?.apiVersion !== "repoatlas.monorepo-change/v1" ||
      plan.monorepoChange.kind !== plan.change.kind || !Array.isArray(plan.monorepoChange.configurationPaths)) return fail("Expected a complete reviewed monorepo change.");
  if (plan.policies?.controls?.length || plan.policies?.requiresSeparateReview) return [{
    code: "policy-review-required", message: "Policy controls require separate review.",
  }];
  if (!["reviewable", "requires-work"].includes(plan.status) || plan.blockers?.length || !plan.operations?.length ||
      plan.status === "reviewable" && plan.tasks?.length) return [{ code: "plan-not-automatic", message: "Resolve blockers and review the remaining tasks before applying this plan." }];
  const entries = new Map(plan.preconditions.map((entry) => [entry.path, entry]));
  const outputs = new Set();
  const sources = new Set();
  let configUpdates = 0;
  for (const op of plan.operations) {
    if (op.automatic !== true) return fail("All operations must be explicitly automatic.");
    if (op.kind === "update-config") {
      if (op.path !== ".repoatlas/config.yaml" || ++configUpdates > 1 || op.reason?.code !== "monorepo-contract") return fail("Only the reviewed configuration patch is supported.");
      continue;
    }
    try { assertRepositoryPath(op.path); if (op.to) assertRepositoryPath(op.to); }
    catch (error) { return fail(error.message); }
    const destination = op.to ?? op.path;
    if (outputs.has(destination.toLowerCase())) return fail("Conflicting operation destinations, including case-insensitive collisions.");
    outputs.add(destination.toLowerCase());
    const source = entries.get(op.path);
    if (op.kind === "create-directory" || op.kind === "create-file") {
      if (source?.kind !== "missing") return fail("Created paths must have reviewed missing preconditions.");
    } else if (["update-file", "move-file"].includes(op.kind)) {
      if (source?.kind !== "file" || source.fingerprint !== op.sourceFingerprint) return fail("Updates and moves require matching source fingerprints.");
      if (op.kind === "move-file") {
        const applicationApiMove = plan.change.kind === "organize-api" && plan.change.scope?.kind === "application" &&
          plan.change.scope.applicationId === plan.scope?.application && plan.scope?.feature === plan.change.feature;
        if (!(["rename-owner", "extract-package"].includes(plan.change.kind) || applicationApiMove || (plan.change.kind === "configure-testing-system" && (plan.monorepoChange.moves ?? []).some((move) => move.from === op.path && move.to === op.to))) || sources.has(op.path) ||
            entries.get(op.to)?.kind !== "missing" || op.path.toLowerCase() === op.to.toLowerCase()) return fail("Moves require distinct, absent, non-case-only destinations.");
        sources.add(op.path);
      }
    } else return fail("Unsupported monorepo operation.");
    if (op.kind !== "create-directory" && (typeof op.contents !== "string" || fingerprint(op.contents) !== op.contentFingerprint)) return fail("Reviewed contents do not match the operation fingerprint.");
  }
  if ([...sources].some((source) => outputs.has(source.toLowerCase()))) return fail("Move sources cannot also be written by another operation.");
  if (configUpdates !== (plan.monorepoChange.configurationPaths.length ? 1 : 0)) return fail("The configuration operation must match the reviewed fields.");
  return [];
}
