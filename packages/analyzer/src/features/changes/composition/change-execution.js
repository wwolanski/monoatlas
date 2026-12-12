import { executeRepositoryChangePlan as execute, recoverRepositoryChangePlan as recover } from "#src/features/changes/application/execute-change-plan.js";
import { validateRepositoryChangePlan } from "#src/features/changes/composition/change-planning.js";
import { contentFingerprint } from "#src/features/changes/infrastructure/adapters/out/repository/change-observation.js";
import { acquireChangeExecutionLock } from "#src/features/changes/infrastructure/adapters/out/workspace/change-execution-lock.js";
import { makeSteps, assertJournal, outputStateIssues, unchangedInheritedConfiguration } from "#src/features/changes/infrastructure/adapters/out/workspace/change-execution.js";
import { readChangeJournals, startChangeJournal, saveChangeJournal, finishChangeJournal,
  commitChangeStep, cleanupChangeStages, rollbackChangeJournal } from "#src/features/changes/infrastructure/adapters/out/workspace/change-journal.js";
import { resolveRepositoryRoot } from "#src/features/repository/infrastructure/adapters/out/repository-root.js";
import { assertSafeWriteTargets } from "#src/features/repository/infrastructure/adapters/out/safe-write.js";

const operations = { resolveRepositoryRoot, contentFingerprint, validateRepositoryChangePlan,
  assertSafeWriteTargets, acquireChangeExecutionLock, readChangeJournals, startChangeJournal,
  saveChangeJournal, finishChangeJournal, commitChangeStep, cleanupChangeStages,
  rollbackChangeJournal, makeSteps, assertJournal, outputStateIssues, unchangedInheritedConfiguration };

export function executeRepositoryChangePlan(options = {}) {
  return execute({ root: process.cwd(), ...options }, operations);
}

export function recoverRepositoryChangePlan(options = {}) {
  return recover({ root: process.cwd(), ...options }, operations);
}
