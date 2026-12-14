import { executeRepositoryChangePlan, recoverRepositoryChangePlan } from "#src/features/changes/application/execute-change-plan.js";
import type { ExecutionResult } from "#src/features/changes/application/execute-change-plan.types.js";
import { validateRepositoryChangePlan } from "#src/features/changes/composition/change-planning.js";
import { contentFingerprint } from "#src/features/changes/infrastructure/repository/change-observation.js";
import { acquireChangeExecutionLock } from "#src/features/changes/infrastructure/workspace/change-execution-lock.js";
import { makeSteps, assertJournal, outputStateIssues, unchangedInheritedConfiguration } from "#src/features/changes/infrastructure/workspace/change-execution.js";
import {
  readChangeJournals, startChangeJournal, saveChangeJournal, finishChangeJournal,
  commitChangeStep, cleanupChangeStages, rollbackChangeJournal
} from "#src/features/changes/infrastructure/workspace/change-journal.js";
import { resolveRepositoryRoot } from "#src/features/repository/index.js";
import { assertSafeWriteTargets } from "#src/features/repository/observations.js";

const operations = { resolveRepositoryRoot, contentFingerprint, validateRepositoryChangePlan,
  assertSafeWriteTargets, acquireChangeExecutionLock, readChangeJournals, startChangeJournal,
  saveChangeJournal, finishChangeJournal, commitChangeStep, cleanupChangeStages,
  rollbackChangeJournal, makeSteps, assertJournal, outputStateIssues, unchangedInheritedConfiguration };

function composeRepositoryChangeExecution(options: Omit<Parameters<typeof executeRepositoryChangePlan>[0], "root"> & { root?: string } = {}): Promise<ExecutionResult> {
  return executeRepositoryChangePlan({ root: process.cwd(), ...options }, operations);
}

function recoverRepositoryChangeExecution(options: Omit<Parameters<typeof executeRepositoryChangePlan>[0], "root"> & { root?: string } = {}): ExecutionResult {
  return recoverRepositoryChangePlan({ root: process.cwd(), ...options }, operations);
}

export { composeRepositoryChangeExecution as executeRepositoryChangePlan, recoverRepositoryChangeExecution as recoverRepositoryChangePlan };
