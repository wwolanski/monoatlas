import fs from "node:fs";
import path from "node:path";
import { parseDocument } from "yaml";
import { canonicalJson } from "#src/architecture/canonical-json.js";
import { contentFingerprint, observeChangePath } from "#src/repository/change-observation.js";
import { resolveRepositoryRoot } from "#src/workspace/repository-root.js";
import { validateRepositoryChangePlan } from "#src/workspace/plan-repository-change.js";
import { assertSafeWriteTargets } from "#src/workspace/safe-write.js";
import {
  readChangeJournals, startChangeJournal, saveChangeJournal, finishChangeJournal,
  commitChangeStep, cleanupChangeStages, rollbackChangeJournal,
} from "#src/workspace/change-journal.js";

const configPath = ".repoatlas/config.yaml";
const inside = (parent, target) => target === parent || target.startsWith(`${parent}/`);
const issue = (code, message) => ({ code, message });

function eligible(plan) {
  const { id, ...body } = plan ?? {};
  if (plan?.apiVersion !== "repoatlas.change-plan/v1") return [issue("unsupported-plan-version", "Expected repoatlas.change-plan/v1; recompute and review the plan.")];
  if (id !== contentFingerprint(canonicalJson(body))) return [issue("plan-modified", "Plan contents differ from its identifier; recompute and review the plan.")];
  if (plan.change?.kind !== "add-feature") return [issue("unsupported-application", "This executor supports add-feature. API migrations require a separate implementation and review.")];
  if (plan.policies?.controls?.length || plan.policies?.requiresSeparateReview || Object.keys(plan.change.policy ?? {}).length) {
    return [issue("policy-review-required", "Apply does not change rule or provider controls. Review policy changes separately with the repository owner.")];
  }
  if (plan.status !== "reviewable" || plan.tasks?.length || plan.blockers?.length) return [issue("plan-not-automatic", "Resolve the plan's blockers and manual tasks, then recompute and review it.")];
  if (!Array.isArray(plan.operations) || !plan.operations.length || plan.operations.some((op) =>
    !op.automatic || !["create-file", "create-directory", "update-config"].includes(op.kind) ||
    (op.kind === "update-config" ? op.path !== configPath : !inside(plan.scope.path, op.path)) ||
    (op.kind === "create-file" && (typeof op.contents !== "string" || op.contentFingerprint !== contentFingerprint(op.contents))))) {
    return [issue("unsupported-operation", "Every operation must create a planned feature boundary/file or update its local configuration.")];
  }
  return [];
}

function makeSteps(root, plan) {
  return [...plan.operations].sort((a, b) => Number(a.kind === "update-config") - Number(b.kind === "update-config"))
    .map((op) => {
      if (op.kind !== "update-config") return { kind: op.kind, path: op.path, before: null, after: op.contents ?? null, state: "pending" };
      const target = path.join(root, configPath);
      const before = fs.readFileSync(target, "utf8");
      const document = parseDocument(before);
      const keys = ["architecture", "features", plan.scope.feature];
      document.setIn(keys, plan.targetContract.architecture.features[plan.scope.feature]);
      const after = document.toString();
      if (canonicalJson(parseDocument(after).toJS()) !== canonicalJson(plan.targetContract)) {
        throw new Error("Configuration update would change fields outside the selected feature. Recompute the plan.");
      }
      const stat = fs.statSync(target);
      return { kind: op.kind, path: op.path, before, after, mode: stat.mode & 0o7777,
        beforeIdentity: { dev: stat.dev, ino: stat.ino }, state: "pending" };
    });
}

function assertJournal(root, plan, state) {
  if (canonicalJson(state.journal.plan) !== canonicalJson(plan) || plan.root !== root) throw new Error("Journal belongs to a different plan or repository.");
  // Reconstruct all writes from the reviewed plan and the recorded original YAML.
  const operations = [...plan.operations].sort((a, b) => Number(a.kind === "update-config") - Number(b.kind === "update-config"));
  if (operations.length !== state.journal.steps.length) throw new Error("Journal operations differ from the reviewed plan.");
  for (const [index, step] of state.journal.steps.entries()) {
    const op = operations[index];
    if (op.path !== step.path || op.kind !== step.kind || !["pending", "intent", "done", "reverted"].includes(step.state)) throw new Error("Journal step differs from the reviewed plan.");
    if (step.stage && step.stage !== `.repoatlas/changes/${plan.id.slice(7)}-${index}.stage`) throw new Error("Invalid journal stage path.");
    if (step.restoreStage && (step.kind !== "update-config" || step.restoreStage !== `${step.stage}.restore`)) throw new Error("Invalid journal restoration stage path.");
    if (op.kind === "update-config") {
      const document = parseDocument(step.before);
      if (contentFingerprint(canonicalJson(document.toJS())) !== plan.fingerprints.configuration) throw new Error("Journal configuration baseline differs from the plan.");
      document.setIn(["architecture", "features", plan.scope.feature], plan.targetContract.architecture.features[plan.scope.feature]);
      if (step.after !== document.toString() || canonicalJson(parseDocument(step.after).toJS()) !== canonicalJson(plan.targetContract)) throw new Error("Journal configuration output differs from the plan.");
    } else if (step.before !== null || step.after !== (op.contents ?? null)) throw new Error("Journal contents differ from the plan.");
  }
}

function outputStateIssues(root, state) {
  const issues = [];
  for (const step of state.journal.steps) {
    const observed = observeChangePath(root, step.path);
    const expected = step.kind === "create-directory" ? "directory" : "file";
    if (observed.kind !== expected || (expected === "file" && observed.fingerprint !== contentFingerprint(step.after))) {
      issues.push({ code: "applied-state-changed", path: step.path, message: "Previously applied output has changed. Preserve subsequent work; do not recreate it by applying the old plan." });
    }
  }
  issues.push(...unchangedInheritedConfiguration(root, state));
  return issues;
}

function unchangedInheritedConfiguration(root, state) {
  if (state.journal.steps.some((step) => step.kind === "update-config")) return [];
  const current = observeChangePath(root, configPath);
  if (current.kind !== "file" || contentFingerprint(canonicalJson(parseDocument(fs.readFileSync(path.join(root, configPath), "utf8")).toJS())) !== state.journal.plan.fingerprints.configuration) {
    return [{ code: "configuration-changed", path: configPath, message: "The inherited configuration changed after this plan was applied. Preserve subsequent choices and reconcile the pending change before recovery or verification." }];
  }
  return [];
}

/** Internal workspace engine: analysis supplies the verifier so dependencies point inward. */
export async function executeRepositoryChangePlan({ root = process.cwd(), plan, dryRun = false, verify }) {
  if (typeof dryRun !== "boolean") throw new TypeError("dryRun must be a boolean.");
  const repositoryRoot = resolveRepositoryRoot(root);
  const result = { apiVersion: "repoatlas.plan-application/v1", ok: false, status: "rejected", root: repositoryRoot,
    planId: plan?.id, dryRun, issues: [], verification: { status: "not-run" } };
  result.issues = eligible(plan);
  if (result.issues.length) return result;
  let state;
  try {
    // safe-write also checks repository ancestors; inspection alone permits an opened root alias.
    assertSafeWriteTargets(repositoryRoot, [configPath]);
    const journals = readChangeJournals(repositoryRoot, plan);
    result.journal = journals.active;
    if (journals.pending && journals.pending.journal.plan.id !== plan.id) {
      result.issues = [issue("change-in-progress", "Another change has a pending journal. Verify or recover that plan before applying a new change.")];
      return result;
    }
    state = journals.pending ?? journals.completed;
    if (state) {
      assertJournal(repositoryRoot, plan, state);
      if (journals.completed) {
        assertJournal(repositoryRoot, plan, journals.completed);
        if (journals.pending) {
          if (state.journal.status !== "completed" || journals.completed.source !== state.source) throw new Error("Active and completed journals conflict; preserve both for review.");
          // Complete the previous commit before running a fresh check. A later
          // failing check must not reopen or rewrite a confirmed transaction.
          if (!dryRun) finishChangeJournal(repositoryRoot, state);
        }
        result.journal = journals.receipt;
      }
      if (!["completed", "verification-failed", "verifying"].includes(state.journal.status)) {
        result.status = "recovery-required";
        result.issues = [issue("interrupted-change", "The previous write was interrupted. Run recover-plan with this plan, then recompute and review before retrying.")];
        return result;
      }
      result.issues = outputStateIssues(repositoryRoot, state);
      if (result.issues.length) return result;
      result.alreadyApplied = true;
      if (dryRun) return { ...result, ok: true, status: "dry-run" };
      // Completed receipts are immutable; verification can be repeated without writes.
      if (journals.completed) {
        await verifyResult(result, verify, repositoryRoot);
        const drift = outputStateIssues(repositoryRoot, state);
        if (drift.length) { result.ok = false; result.status = "verification-failed"; result.issues.push(...drift); }
        return result;
      }
    } else {
      const validation = validateRepositoryChangePlan({ root: repositoryRoot, plan });
      if (!validation.valid) { result.issues = validation.issues; return result; }
      const steps = makeSteps(repositoryRoot, plan);
      for (const step of steps) assertSafeWriteTargets(repositoryRoot, [step.kind === "create-directory" ? `${step.path}/.repoatlas-probe` : step.path], { allowMissingParents: true });
      result.operations = plan.operations;
      if (dryRun) return { ...result, ok: true, status: "dry-run" };
      state = startChangeJournal(repositoryRoot, plan, steps);
      try {
        for (let index = 0; index < steps.length; index += 1) commitChangeStep(repositoryRoot, state, index);
      } catch (error) {
        const conflicts = unchangedInheritedConfiguration(repositoryRoot, state);
        result.issues = [issue("write-failed", error.message), ...(conflicts.length ? conflicts : rollbackChangeJournal(repositoryRoot, state))];
        result.status = result.issues.length > 1 ? "recovery-required" : "rolled-back";
        return result;
      }
    }
    state.journal.status = "verifying";
    saveChangeJournal(repositoryRoot, state);
    await verifyResult(result, verify, repositoryRoot);
    // Verify the generated outputs again after providers/extensions have run.
    const drift = outputStateIssues(repositoryRoot, state);
    if (drift.length) {
      result.ok = false;
      result.status = "verification-failed";
      result.issues.push(...drift);
    }
    state.journal.status = result.status;
    saveChangeJournal(repositoryRoot, state);
    cleanupChangeStages(repositoryRoot, state);
    if (result.ok) finishChangeJournal(repositoryRoot, state);
  } catch (error) {
    result.ok = false;
    result.status = state ? "recovery-required" : "rejected";
    result.issues.push(issue("application-failed", error.message));
  }
  return result;
}

async function verifyResult(result, verify, root) {
  try {
    const analysis = await verify(root);
    result.ok = analysis.ok === true;
    result.status = result.ok ? "completed" : "verification-failed";
    result.verification = { status: result.ok ? "passed" : "failed", command: "check", diagnostics: analysis.diagnostics,
      errors: analysis.errors, summary: analysis.summary, providerSummary: analysis.providerSummary, execution: analysis.execution, coverage: analysis.coverage };
    if (!result.ok) result.issues.push(issue("verification-failed", "Repository check did not pass. Inspect its diagnostics and errors; the change remains incomplete. Fix and reapply to verify, or recover the plan."));
  } catch (error) {
    result.status = "verification-failed";
    result.verification = { status: "failed", command: "check", diagnostics: [], errors: [{ stage: "verification", message: error.message }] };
    result.issues.push(issue("verification-failed", error.message));
  }
  return result;
}

/** Explicitly recover an interrupted/failed change by rolling back its own writes. */
export function recoverRepositoryChangePlan({ root = process.cwd(), plan, dryRun = false } = {}) {
  if (typeof dryRun !== "boolean") throw new TypeError("dryRun must be a boolean.");
  const repositoryRoot = resolveRepositoryRoot(root);
  const result = { apiVersion: "repoatlas.plan-recovery/v1", ok: false, status: "rejected", root: repositoryRoot,
    planId: plan?.id, dryRun, issues: eligible(plan), verification: { status: "not-run" } };
  if (result.issues.length) return result;
  try {
    assertSafeWriteTargets(repositoryRoot, [configPath]);
    const journals = readChangeJournals(repositoryRoot, plan);
    result.journal = journals.active;
    if (!journals.pending) {
      // A completed plan is not an open transaction and cannot undo later development.
      return { ...result, ok: true, status: journals.completed ? "already-completed" : "no-pending-change" };
    }
    const state = journals.pending;
    assertJournal(repositoryRoot, plan, state);
    if (journals.completed) {
      assertJournal(repositoryRoot, plan, journals.completed);
      if (state.journal.status !== "completed" || journals.completed.source !== state.source) throw new Error("Active and completed journals conflict; preserve both for review.");
      if (!dryRun) finishChangeJournal(repositoryRoot, state);
      return { ...result, ok: true, status: "already-completed" };
    }
    result.issues = unchangedInheritedConfiguration(repositoryRoot, state);
    if (!result.issues.length) result.issues = rollbackChangeJournal(repositoryRoot, state, { dryRun });
    result.ok = result.issues.length === 0;
    result.status = result.ok ? dryRun ? "dry-run" : "rolled-back" : "recovery-required";
  } catch (error) { result.issues.push(issue("recovery-failed", error.message)); }
  return result;
}
