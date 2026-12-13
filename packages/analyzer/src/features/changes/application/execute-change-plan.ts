import { eligible } from "#src/features/changes/application/change-execution-policy.js";
import type { ChangeIssue, ChangePlan } from "#src/features/changes/domain/change-plan.js";

type Verification = { ok: boolean; diagnostics?: unknown; errors?: unknown; unknown?: unknown; summary?: unknown; providerSummary?: unknown; execution?: unknown; coverage?: unknown };
type Verify = (root: string) => Promise<Verification>;
type ExecutionOptions = { root: string; plan?: ChangePlan; dryRun?: boolean; verify?: Verify };
export interface ExecutionResult {
  apiVersion: string;
  root: string;
  planId?: string;
  status: string;
  dryRun: boolean;
  ok: boolean;
  issues: ChangeIssue[];
  verification: { status: string; reason?: string; tasks?: ChangePlan["tasks"]; command?: string } & Partial<Verification>;
  journal?: string;
  alreadyApplied?: boolean;
  operations?: ChangePlan["operations"];
}
interface State { journal: { plan: ChangePlan; status: string }; source: string }
interface Step { path: string; kind: string }
interface ExecutionServices<S extends State, T extends Step> {
  resolveRepositoryRoot(this: void, root: string): string;
  contentFingerprint(this: void, source: string): string;
  acquireChangeExecutionLock(this: void, root: string, options: { dryRun: boolean }): { assertOwned(): void; release(): void };
  assertSafeWriteTargets(this: void, root: string, targets: string[], options?: { allowMissingParents?: boolean }): void;
  readChangeJournals(this: void, root: string, plan: ChangePlan): { active: string; pending?: S | null; completed?: S | null; receipt: string };
  validateRepositoryChangePlan(this: void, input: { root: string; plan: ChangePlan }): { valid: boolean; issues: ChangeIssue[] };
  makeSteps(this: void, root: string, plan: ChangePlan): T[];
  startChangeJournal(this: void, root: string, plan: ChangePlan, steps: T[]): S;
  commitChangeStep(this: void, root: string, state: S, index: number): void;
  assertJournal(this: void, root: string, plan: ChangePlan, state: S): void;
  outputStateIssues(this: void, root: string, state: S): ChangeIssue[];
  unchangedInheritedConfiguration(this: void, root: string, state: S): ChangeIssue[];
  rollbackChangeJournal(this: void, root: string, state: S, options?: { dryRun: boolean }): ChangeIssue[];
  saveChangeJournal(this: void, root: string, state: S): void;
  finishChangeJournal(this: void, root: string, state: S): void;
  cleanupChangeStages(this: void, root: string, state: S, options: { completed: boolean; dryRun?: boolean }): void;
}

const configPath = ".monoatlas/config.yaml";
const issue = (code: string, message: string) => ({ code, message });
const requiresWorkResult = (result: ExecutionResult, plan: ChangePlan) => {
  result.ok = true;
  result.status = "requires-work";
  result.verification = { status: "not-run", reason: "The plan still has semantic integration tasks.", tasks: plan.tasks };
  return result;
};

/**
 * Transaction operations supplied by composition: root resolution, plan validation,
 * fingerprints, safe target checks, locks, journal lifecycle, step preparation,
 * commit/rollback and output observations. Each operation preserves the existing
 * workspace transaction protocol; this use case owns their order and verification.
 * Lock acquisition returns an object with assertOwned() and release(); ownership
 * is checked before each mutation and after asynchronous verification. Journal
 * operations retain the same state object throughout commit and recovery.
 */

/**
 * Coordinate the reviewed transaction; composition supplies post-write analysis.
 * @param {object} input Reviewed plan, repository root, dry-run flag and async verifier.
 * @param {object} operations Synchronous transaction operations described above.
 */
export async function executeRepositoryChangePlan<S extends State, T extends Step>({ root, plan, dryRun = false, verify }: ExecutionOptions, operations: ExecutionServices<S, T>): Promise<ExecutionResult> {
  const { resolveRepositoryRoot, contentFingerprint, acquireChangeExecutionLock, assertSafeWriteTargets,
    readChangeJournals, finishChangeJournal, assertJournal, outputStateIssues, cleanupChangeStages,
    validateRepositoryChangePlan, makeSteps, startChangeJournal, commitChangeStep,
    unchangedInheritedConfiguration, rollbackChangeJournal, saveChangeJournal } = operations;
  if (typeof dryRun !== "boolean") throw new TypeError("dryRun must be a boolean.");
  const repositoryRoot = resolveRepositoryRoot(root);
  const result: ExecutionResult = { apiVersion: "monoatlas.plan-application/v1", ok: false, status: "rejected", root: repositoryRoot,
    planId: plan?.id, dryRun, issues: [], verification: { status: "not-run" } };
  result.issues = eligible(plan, contentFingerprint);
  if (!plan || result.issues.length) return result;
  let state;
  let lock;
  try {
    lock = acquireChangeExecutionLock(repositoryRoot, { dryRun });
    lock.assertOwned();
  } catch (error) {
    result.issues = [issue((error as { code?: string }).code ?? "change-in-progress", (error instanceof Error ? error.message : String(error)))];
    return result;
  }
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
      if (!plan || result.issues.length) return result;
      result.alreadyApplied = true;
      if (dryRun) return { ...result, ok: true, status: "dry-run" };
      if (state.journal.status === "completed" && !journals.completed) {
        if (plan.status === "requires-work") {
          lock.assertOwned();
          cleanupChangeStages(repositoryRoot, state, { completed: true });
          lock.assertOwned();
          finishChangeJournal(repositoryRoot, state);
          return requiresWorkResult(result, plan);
        }
        cleanupChangeStages(repositoryRoot, state, { completed: true });
        finishChangeJournal(repositoryRoot, state);
        return { ...result, ok: true, status: "already-completed" };
      }
      // Completed receipts are immutable; verification can be repeated without writes.
      if (journals.completed) {
        if (plan.status === "requires-work") {
          result.ok = true;
          result.status = "requires-work";
          result.verification = { status: "not-run", reason: "The plan still has semantic integration tasks.", tasks: plan.tasks };
          return result;
        }
        await verifyResult(result, verify, repositoryRoot);
        lock.assertOwned();
        const drift = outputStateIssues(repositoryRoot, state);
        if (drift.length) { result.ok = false; result.status = "verification-failed"; result.issues.push(...drift); }
        return result;
      }
    } else {
      const validation = validateRepositoryChangePlan({ root: repositoryRoot, plan });
      if (!validation.valid) { result.issues = validation.issues; return result; }
      const steps = makeSteps(repositoryRoot, plan);
      for (const step of steps) assertSafeWriteTargets(repositoryRoot, [step.kind === "create-directory" ? `${step.path}/.monoatlas-probe` : step.path], { allowMissingParents: true });
      result.operations = plan.operations;
      if (dryRun) return { ...result, ok: true, status: "dry-run" };
      state = startChangeJournal(repositoryRoot, plan, steps);
      try {
        for (let index = 0; index < steps.length; index += 1) {
          lock.assertOwned();
          commitChangeStep(repositoryRoot, state, index);
        }
      } catch (error) {
        const conflicts = unchangedInheritedConfiguration(repositoryRoot, state);
        result.issues = [issue("write-failed", (error instanceof Error ? error.message : String(error))), ...(conflicts.length ? conflicts : rollbackChangeJournal(repositoryRoot, state))];
        result.status = result.issues.length > 1 ? "recovery-required" : "rolled-back";
        return result;
      }
    }
    if (plan.status === "requires-work") {
      requiresWorkResult(result, plan);
      lock.assertOwned();
      state.journal.status = "completed";
      saveChangeJournal(repositoryRoot, state);
      lock.assertOwned();
      cleanupChangeStages(repositoryRoot, state, { completed: true });
      lock.assertOwned();
      finishChangeJournal(repositoryRoot, state);
      return result;
    }
    lock.assertOwned();
    state.journal.status = "verifying";
    saveChangeJournal(repositoryRoot, state);
    await verifyResult(result, verify, repositoryRoot);
    lock.assertOwned();
    // Verify the generated outputs again after providers/extensions have run.
    const drift = outputStateIssues(repositoryRoot, state);
    if (drift.length) {
      result.ok = false;
      result.status = "verification-failed";
      result.issues.push(...drift);
    }
    state.journal.status = result.status;
    saveChangeJournal(repositoryRoot, state);
    cleanupChangeStages(repositoryRoot, state, { completed: result.ok });
    if (result.ok) finishChangeJournal(repositoryRoot, state);
  } catch (error) {
    result.ok = false;
    result.status = state ? "recovery-required" : "rejected";
    result.issues.push(issue("application-failed", (error instanceof Error ? error.message : String(error))));
  } finally {
    lock.release();
  }
  return result;
}

async function verifyResult(result: ExecutionResult, verify: Verify | undefined, root: string) {
  try {
    const analysis = await verify!(root);
    result.ok = analysis.ok === true;
    result.status = result.ok ? "completed" : "verification-failed";
    result.verification = { status: result.ok ? "passed" : "failed", command: "check", diagnostics: analysis.diagnostics,
      errors: analysis.errors, unknown: analysis.unknown ?? [], summary: analysis.summary, providerSummary: analysis.providerSummary,
      execution: analysis.execution, coverage: analysis.coverage };
    if (!result.ok) result.issues.push(issue("verification-failed", "Repository check did not pass. Inspect its diagnostics and errors; the change remains incomplete. Fix and reapply to verify, or recover the plan."));
  } catch (error) {
    result.status = "verification-failed";
    result.verification = { status: "failed", command: "check", diagnostics: [], errors: [{ stage: "verification", message: (error instanceof Error ? error.message : String(error)) }] };
    result.issues.push(issue("verification-failed", (error instanceof Error ? error.message : String(error))));
  }
  return result;
}

/**
 * Recover an interrupted change synchronously, rolling back only journal-owned writes.
 * @param {object} input Reviewed plan, repository root and dry-run flag.
 * @param {object} operations Same transaction operations used by execution.
 */
export function recoverRepositoryChangePlan<S extends State, T extends Step>({ root, plan, dryRun = false }: ExecutionOptions, operations: ExecutionServices<S, T>): ExecutionResult {
  const { resolveRepositoryRoot, contentFingerprint, acquireChangeExecutionLock, assertSafeWriteTargets,
    readChangeJournals, assertJournal, finishChangeJournal, outputStateIssues, cleanupChangeStages,
    unchangedInheritedConfiguration, rollbackChangeJournal } = operations;
  if (typeof dryRun !== "boolean") throw new TypeError("dryRun must be a boolean.");
  const repositoryRoot = resolveRepositoryRoot(root);
  const result: ExecutionResult = { apiVersion: "monoatlas.plan-recovery/v1", ok: false, status: "rejected", root: repositoryRoot,
    planId: plan?.id, dryRun, issues: eligible(plan, contentFingerprint), verification: { status: "not-run" } };
  if (!plan || result.issues.length) return result;
  let lock;
  try {
    lock = acquireChangeExecutionLock(repositoryRoot, { dryRun });
    lock.assertOwned();
  } catch (error) {
    result.issues.push(issue((error as { code?: string }).code ?? "change-in-progress", (error instanceof Error ? error.message : String(error))));
    return result;
  }
  try {
    assertSafeWriteTargets(repositoryRoot, [configPath]);
    const journals = readChangeJournals(repositoryRoot, plan);
    result.journal = journals.active;
    if (!journals.pending) {
      // A completed plan is not an open transaction and cannot undo later development.
      if (journals.completed && plan.status === "requires-work") return requiresWorkResult(result, plan);
      return { ...result, ok: true, status: journals.completed ? "already-completed" : "no-pending-change" };
    }
    const state = journals.pending;
    assertJournal(repositoryRoot, plan, state);
    if (journals.completed) {
      assertJournal(repositoryRoot, plan, journals.completed);
      if (state.journal.status !== "completed" || journals.completed.source !== state.source) throw new Error("Active and completed journals conflict; preserve both for review.");
      if (!dryRun) finishChangeJournal(repositoryRoot, state);
      if (plan.status === "requires-work") return requiresWorkResult(result, plan);
      return { ...result, ok: true, status: "already-completed" };
    }
    if (state.journal.status === "completed") {
      result.issues = outputStateIssues(repositoryRoot, state);
      if (result.issues.length) return { ...result, status: "recovery-required" };
      cleanupChangeStages(repositoryRoot, state, { completed: true, dryRun });
      if (!dryRun) finishChangeJournal(repositoryRoot, state);
      if (plan.status === "requires-work") return requiresWorkResult(result, plan);
      return { ...result, ok: true, status: dryRun ? "dry-run" : "already-completed" };
    }
    result.issues = unchangedInheritedConfiguration(repositoryRoot, state);
    lock.assertOwned();
    if (!result.issues.length) result.issues = rollbackChangeJournal(repositoryRoot, state, { dryRun });
    result.ok = result.issues.length === 0;
    result.status = result.ok ? dryRun ? "dry-run" : "rolled-back" : "recovery-required";
  } catch (error) { result.issues.push(issue((error as { code?: string }).code ?? "recovery-failed", (error instanceof Error ? error.message : String(error)))); }
  finally { lock.release(); }
  return result;
}
