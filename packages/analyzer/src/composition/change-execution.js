import { executeRepositoryChangePlan as execute, recoverRepositoryChangePlan as recover } from "#src/application/changes/execute-change-plan.js";
import { validateRepositoryChangePlan } from "#src/composition/change-planning.js";
import { contentFingerprint } from "#src/infrastructure/repository/change-observation.js";
import { resolveRepositoryRoot } from "#src/infrastructure/repository/repository-root.js";
import { acquireChangeExecutionLock } from "#src/infrastructure/workspace/change-execution-lock.js";
import { makeSteps, assertJournal, outputStateIssues, unchangedInheritedConfiguration } from "#src/infrastructure/workspace/change-execution.js";
import { readChangeJournals, startChangeJournal, saveChangeJournal, finishChangeJournal,
  commitChangeStep, cleanupChangeStages, rollbackChangeJournal } from "#src/infrastructure/workspace/change-journal.js";
import { assertSafeWriteTargets } from "#src/infrastructure/workspace/safe-write.js";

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
