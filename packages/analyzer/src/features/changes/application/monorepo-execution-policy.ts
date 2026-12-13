import { monorepoChangeKinds, assertRepositoryPath } from "#src/features/changes/application/monorepo-plan.js";
import type { ChangePlan } from "#src/features/changes/domain/change-plan.types.js";
import { CONFIG_FILE_NAME, isConfigFragmentPath } from "#src/features/configuration/index.js";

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
    if (op.automatic !== true) return fail("All operations must be explicitly automatic.");
    if (op.kind === "update-config") {
      if (op.path !== CONFIG_FILE_NAME || ++configUpdates > 1 || op.reason?.code !== "monorepo-contract") return fail("Only the reviewed configuration patch is supported.");
      if (op.configurationFiles !== undefined) {
        if (!Array.isArray(op.configurationFiles) || op.configurationFiles.length === 0) return fail("Configuration fragment updates must be a non-empty reviewed file list.");
        for (const file of op.configurationFiles) {
          const allowedPath = file?.path === CONFIG_FILE_NAME || isConfigFragmentPath(file?.path);
          const precondition = entries.get(file?.path);
          if (!allowedPath || configurationOutputs.has(file.path.toLowerCase()) || precondition?.kind !== "file" ||
              !/^sha256:[a-f0-9]{64}$/.test(file.sourceFingerprint ?? "") || precondition.fingerprint !== file.sourceFingerprint) {
            return fail("Configuration fragments require unique, existing, reviewed files under .monoatlas/config/.");
          }
          configurationOutputs.add(file.path.toLowerCase());
        }
      }
      continue;
    }
    try { assertRepositoryPath(op.path); if (op.to) assertRepositoryPath(op.to); }
    catch (error) { return fail((error instanceof Error ? error.message : String(error))); }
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
            entries.get(op.to!)?.kind !== "missing" || op.path.toLowerCase() === op.to!.toLowerCase()) return fail("Moves require distinct, absent, non-case-only destinations.");
        sources.add(op.path);
      }
    } else return fail("Unsupported monorepo operation.");
    if (op.kind !== "create-directory" && (typeof op.contents !== "string" || fingerprint(op.contents) !== op.contentFingerprint)) return fail("Reviewed contents do not match the operation fingerprint.");
  }
  if ([...sources].some((file) => configurationOutputs.has(file.toLowerCase())) ||
      [...configurationOutputs].some((file) => outputs.has(file))) {
    return fail("Configuration fragment files cannot overlap other planned source or destination paths.");
  }
  if ([...sources].some((source) => outputs.has(source.toLowerCase()))) return fail("Move sources cannot also be written by another operation.");
  if (configUpdates !== (plan.monorepoChange.configurationPaths.length ? 1 : 0)) return fail("The configuration operation must match the reviewed fields.");
  return [];
}
