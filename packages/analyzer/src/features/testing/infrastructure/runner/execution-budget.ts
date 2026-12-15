import type { RunnerOptions, RunnerSuite, RunnerVariant } from "#src/features/testing/application/ports/out/types/test-runner-port.js";
import { calculateTestWorkerBudget } from "#src/features/testing/domain/test-budget.js";
import type { TestBudgetDecision } from "#src/features/testing/domain/test-budget.types.js";
import type { TestExecutionBudgetEvidence } from "#src/features/testing/domain/test-evidence.types.js";
import { normalizedShard } from "#src/features/testing/infrastructure/runner/contract.js";
import { readHostTestBudgetInputs } from "#src/features/testing/infrastructure/runner/host-test-budget-inputs.js";

const USER_WORKER_LIMIT = "MONOATLAS_TEST_WORKERS";
const CI_WORKER_LIMIT = "MONOATLAS_CI_TEST_WORKERS";

interface ExecutionBudgetContext {
  v3ExecutionPolicy: boolean;
  executionPolicy: RunnerOptions["executionPolicy"] | null;
  budgetDecision: TestBudgetDecision;
  executionLimitations: string[];
}

interface BudgetReceiptContext extends ExecutionBudgetContext {
  suite: RunnerSuite;
  variant: RunnerVariant;
  appliedExecutionLimits?: { maxWorkers: number | null; maxConcurrency: number | null };
}

export function executionBudgetContext(suite: RunnerSuite, explicitPolicy: RunnerOptions["executionPolicy"]): ExecutionBudgetContext {
  const declaredPolicy = Object.hasOwn(suite, "executionPolicy");
  const v3ExecutionPolicy = declaredPolicy || (explicitPolicy !== undefined && explicitPolicy !== null);
  const policy = explicitPolicy === undefined ? suite.executionPolicy ?? null : explicitPolicy;
  const declaredEnvironment = suite.environmentVariables ?? {};
  const readUserLimit = v3ExecutionPolicy && (policy !== null || Object.hasOwn(declaredEnvironment, USER_WORKER_LIMIT));
  const readCiLimit = v3ExecutionPolicy && (policy !== null || Object.hasOwn(declaredEnvironment, CI_WORKER_LIMIT));
  const decision = calculateTestWorkerBudget(v3ExecutionPolicy ? policy : null, readHostTestBudgetInputs({ readUserLimit, readCiLimit }));
  const limitations = suite.runner === "external" && (decision.maxWorkers !== null || decision.maxConcurrency !== null)
    ? ["External runner protocol v1 cannot apply the resolved worker limits; its existing invocation is preserved."] : [];
  return { v3ExecutionPolicy, executionPolicy: policy, budgetDecision: decision, executionLimitations: limitations };
}

export function executionBudgetReceipt(context: BudgetReceiptContext, runId: string): TestExecutionBudgetEvidence | undefined {
  if (!context.v3ExecutionPolicy) return undefined;
  return {
    schemaVersion: 1,
    identity: { runId, suiteId: context.suite.id, variantId: context.variant.id ?? "default",
      shard: normalizedShard(context.variant),
      projectId: typeof context.variant.project === "string" ? context.variant.project : null },
    budget: context.executionPolicy?.budget ?? null,
    decision: context.budgetDecision,
    applied: context.appliedExecutionLimits ?? { maxWorkers: null, maxConcurrency: null },
    measurements: { activeWorkers: null, activeConcurrency: null },
    ...(context.executionLimitations.length ? { limitations: [...context.executionLimitations] } : {}),
  };
}

export function executionSummary(processResult: { startedAt: string; finishedAt: string }, discovery: {
  level: string; cases: readonly unknown[];
}, attempts: readonly { status: string; caseId?: string }[]): {
  durationMs: number | null;
  discoveredTests: number | null;
  executedTests: number;
} {
  const startedAtMs = Date.parse(processResult.startedAt);
  const finishedAtMs = Date.parse(processResult.finishedAt);
  const durationMs = Number.isFinite(startedAtMs) && Number.isFinite(finishedAtMs) && finishedAtMs >= startedAtMs
    ? finishedAtMs - startedAtMs : null;
  const discoveredTests = discovery.level === "cases" || discovery.level === "dynamic" ? discovery.cases.length : null;
  const executedTests = new Set(attempts.filter(({ status }) => ["passed", "failed", "expected-failure"].includes(status))
    .map(({ caseId }) => caseId).filter((caseId): caseId is string => typeof caseId === "string")).size;
  return { durationMs, discoveredTests, executedTests };
}

interface ControlledRunnerContext {
  suite: RunnerSuite;
  budgetDecision: TestBudgetDecision;
  appliedExecutionLimits?: { maxWorkers: number | null; maxConcurrency: number | null };
}

export function controlledWorkerLimit(context: ControlledRunnerContext): number | null {
  return context.suite.runner === "external" || context.budgetDecision.status === "over-budget"
    ? null : context.budgetDecision.maxWorkers;
}

export function markExecutionLimitsApplied(context: ControlledRunnerContext & { appliedExecutionLimits?: { maxWorkers: number | null; maxConcurrency: number | null } }): void {
  context.appliedExecutionLimits = {
    maxWorkers: controlledWorkerLimit(context),
    maxConcurrency: context.suite.runner === "vitest" && context.budgetDecision.status !== "over-budget"
      ? context.budgetDecision.maxConcurrency : null,
  };
}

export function vitestLimitArgs(context: ControlledRunnerContext): string[] {
  const args: string[] = [];
  const maxWorkers = controlledWorkerLimit(context);
  if (maxWorkers !== null) args.push(`--maxWorkers=${maxWorkers}`);
  if (context.budgetDecision.status !== "over-budget" && context.budgetDecision.maxConcurrency !== null) {
    args.push(`--maxConcurrency=${context.budgetDecision.maxConcurrency}`);
  }
  return args;
}

export function nodeTestOptions(context: ControlledRunnerContext): string[] {
  const maxWorkers = controlledWorkerLimit(context);
  const configured = context.suite.nodeOptions ?? [];
  const options: string[] = [];
  for (let index = 0; index < configured.length; index += 1) {
    const option = configured[index];
    if (maxWorkers !== null && option === "--test-concurrency") {
      if (configured[index + 1] !== undefined) index += 1;
      continue;
    }
    if (maxWorkers !== null && option.startsWith("--test-concurrency=")) continue;
    options.push(option);
  }
  if (maxWorkers !== null) options.push(`--test-concurrency=${maxWorkers}`);
  return options;
}
