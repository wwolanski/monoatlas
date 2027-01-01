import { configurationPatchIssue } from "#src/features/changes/application/configuration-execution-policy.js";
import { monorepoChangeKinds, assertRepositoryPath } from "#src/features/changes/application/monorepo-plan.js";
import type { ChangePlan } from "#src/features/changes/domain/change-plan.types.js";
import { CONFIG_FILE_NAME } from "#src/features/configuration/index.js";

type Plan = ChangePlan;
type Operation = ChangePlan["operations"][number];

function validateMonorepoOperation(op: Operation, plan: Plan, fingerprint: (text: string) => string,
  entries: Map<string, Plan["preconditions"][number]>, outputs: Set<string>, sources: Set<string>, configurationOutputs: Set<string>) {
  if (op.automatic !== true) return "All operations must be explicitly automatic.";
  if (op.kind === "update-config") {
    if (op.path !== CONFIG_FILE_NAME || op.reason?.code !== "monorepo-contract") return "Only the reviewed configuration patch is supported.";
    return configurationPatchIssue(plan, op, entries, configurationOutputs);
  }
  try { assertRepositoryPath(op.path); if (op.to) assertRepositoryPath(op.to); }
  catch (error) { return error instanceof Error ? error.message : String(error); }
  const destination = op.to ?? op.path;
  if (outputs.has(destination.toLowerCase())) return "Conflicting operation destinations, including case-insensitive collisions.";
  outputs.add(destination.toLowerCase());
  const source = entries.get(op.path);
  if (op.kind === "create-directory" || op.kind === "create-file") {
    if (source?.kind !== "missing") return "Created paths must have reviewed missing preconditions.";
  } else if (op.kind === "update-file" || op.kind === "move-file") {
    if (source?.kind !== "file" || source.fingerprint !== op.sourceFingerprint) return "Updates and moves require matching source fingerprints.";
    if (op.kind === "move-file") {
      const applicationApiMove = plan.change.kind === "organize-api" && plan.change.scope?.kind === "application" &&
        plan.change.scope.applicationId === plan.scope?.application && plan.scope?.feature === plan.change.feature;
      const allowed = ["rename-owner", "extract-package"].includes(plan.change.kind) || applicationApiMove ||
        plan.change.kind === "configure-testing-system" && (plan.monorepoChange?.moves ?? []).some((move) => move.from === op.path && move.to === op.to);
      if (!allowed || sources.has(op.path) || entries.get(op.to!)?.kind !== "missing" || op.path.toLowerCase() === op.to!.toLowerCase()) {
        return "Moves require distinct, absent, non-case-only destinations.";
      }
      sources.add(op.path);
    }
  } else return "Unsupported monorepo operation.";
  if (op.kind !== "create-directory" && (typeof op.contents !== "string" || fingerprint(op.contents) !== op.contentFingerprint)) {
    return "Reviewed contents do not match the operation fingerprint.";
  }
  return null;
}

/** Validate the bounded operation vocabulary; apply also recomputes the entire plan. */
export function eligibleMonorepoPlan(plan: ChangePlan, fingerprint: (text: string) => string): { code: string; message: string; }[] {
  const fail = (message: string) => [{ code: "unsupported-operation", message }];
  if (!monorepoChangeKinds.includes(plan.change.kind) || plan.monorepoChange?.apiVersion !== "monoatlas.monorepo-change/v1" ||
      plan.monorepoChange.kind !== plan.change.kind || !Array.isArray(plan.monorepoChange.configurationPaths)) return fail("Expected a complete reviewed monorepo change.");
  if (plan.policies?.controls?.length || plan.policies?.requiresSeparateReview) return [{
    code: "policy-review-required", message: "Policy controls require separate review.",
  }];
  if (!["reviewable", "requires-work"].includes(plan.status) || plan.blockers?.length || !plan.operations?.length ||
      plan.status === "reviewable" && plan.tasks?.length) return [{ code: "plan-not-automatic", message: "Resolve blockers and review the remaining tasks before applying this plan." }];
  const entries = new Map(plan.preconditions.map((entry) => [entry.path, entry]));
  const outputs = new Set<string>();
  const sources = new Set<string>();
  const configurationOutputs = new Set<string>();
  let configUpdates = 0;
  for (const op of plan.operations) {
    if (op.kind === "update-config" && ++configUpdates > 1) return fail("Only one reviewed configuration patch is supported.");
    const invalid = validateMonorepoOperation(op, plan, fingerprint, entries, outputs, sources, configurationOutputs);
    if (invalid) return fail(invalid);
  }
  if ([...sources].some((file) => configurationOutputs.has(file.toLowerCase())) ||
      [...configurationOutputs].some((file) => outputs.has(file))) {
    return fail("Configuration fragment files cannot overlap other planned source or destination paths.");
  }
  if ([...sources].some((source) => outputs.has(source.toLowerCase()))) return fail("Move sources cannot also be written by another operation.");
  if (configUpdates !== (plan.monorepoChange.configurationPaths.length ? 1 : 0)) return fail("The configuration operation must match the reviewed fields.");
  return [];
}
