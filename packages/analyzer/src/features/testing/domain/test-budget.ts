import type { TestingExecutionPolicy } from "#src/features/architecture/index.js";
import type { TestBudgetDecision, TestBudgetInputs, TestBudgetLimitSource } from "#src/features/testing/domain/test-budget.types.js";

const MAX_SAFE_WORKERS = Number.MAX_SAFE_INTEGER;

function validLimit(value: number | null | undefined, label: string): number | null {
  if (value == null) return null;
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new TypeError(`${label} must be a positive safe integer.`);
  }
  return value;
}

function validNonnegative(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new TypeError(`${label} must be a nonnegative safe integer.`);
  }
}

/** Resolve the host worker allocation once, before starting parallel test commands. */
export function calculateTestWorkerBudget(
  policy: Pick<TestingExecutionPolicy, "maxWorkers" | "maxConcurrency" | "budget"> | null,
  inputs: TestBudgetInputs,
): TestBudgetDecision {
  const maxWorkers = validLimit(policy?.maxWorkers, "Testing policy maxWorkers");
  const userLimit = validLimit(inputs.userLimit, "MONOATLAS_TEST_WORKERS");
  const ciLimit = validLimit(inputs.ciLimit, "CI test worker limit");
  const maxConcurrency = validLimit(policy?.maxConcurrency, "Testing policy maxConcurrency");
  const budget = policy?.budget ?? null;
  if (budget) {
    validNonnegative(budget.reserveCpu, "Testing budget reserveCpu");
    validNonnegative(budget.reserveMiB, "Testing budget reserveMiB");
    if (!Number.isSafeInteger(budget.workerMiB) || budget.workerMiB <= 0) {
      throw new TypeError("Testing budget workerMiB must be a positive safe integer.");
    }
  }

  const isConstrained = maxWorkers !== null || userLimit !== null || ciLimit !== null || budget !== null;
  if (!isConstrained) {
    return { status: maxConcurrency === null ? "unconstrained" : "resolved", maxWorkers: null, maxConcurrency, limits: {
      cpu: null, memory: null, policy: null, user: null, ci: null,
    }, sources: [], warnings: [] };
  }

  const warnings: string[] = [];
  const sources: TestBudgetLimitSource[] = [];
  const processors = inputs.availableParallelism;
  let cpu = 1;
  if (processors === null || !Number.isSafeInteger(processors) || processors <= 0) {
    cpu = 1;
    warnings.push("CPU parallelism is unavailable; using one test worker.");
    sources.push("fallback");
  } else {
    const reserveCpu = budget?.reserveCpu ?? 0;
    cpu = Math.max(1, processors - reserveCpu);
  }

  let memory: number | null = null;
  if (budget) {
    const availableMiB = inputs.availableMemoryMiB;
    if (availableMiB === null || !Number.isFinite(availableMiB) || availableMiB < 0) {
      memory = 1;
      warnings.push("Available memory is unavailable; using one test worker.");
      sources.push("fallback");
    } else {
      memory = Math.floor((availableMiB - budget.reserveMiB) / budget.workerMiB);
      if (memory < 1) {
        return { status: "over-budget", maxWorkers: null, maxConcurrency, limits: {
          cpu, memory, policy: maxWorkers, user: userLimit, ci: ciLimit,
        }, sources: ["memory"], warnings: [
          `The available memory budget (${Math.floor(availableMiB)} MiB) cannot fit one worker tree. It requires ${budget.reserveMiB + budget.workerMiB} MiB ` +
          `(${budget.reserveMiB} MiB reserved and ${budget.workerMiB} MiB for the worker).`,
        ] };
      }
    }
  }

  const constraints: Array<{ source: TestBudgetLimitSource; value: number }> = [
    { source: "cpu", value: cpu },
    ...(memory === null ? [] : [{ source: "memory" as const, value: memory }]),
    ...(maxWorkers === null ? [] : [{ source: "policy" as const, value: maxWorkers }]),
    ...(userLimit === null ? [] : [{ source: "user" as const, value: userLimit }]),
    ...(ciLimit === null ? [] : [{ source: "ci" as const, value: ciLimit }]),
  ];
  const capWithoutUser = Math.min(...constraints.filter(({ source }) => source !== "user").map(({ value }) => value));
  if (userLimit !== null && userLimit > capWithoutUser) {
    warnings.push(`MONOATLAS_TEST_WORKERS (${userLimit}) exceeds the active host or policy cap (${capWithoutUser}); the allocation is limited to ${capWithoutUser}.`);
  }
  const capWithoutCi = Math.min(...constraints.filter(({ source }) => source !== "ci").map(({ value }) => value));
  if (ciLimit !== null && ciLimit > capWithoutCi) {
    warnings.push(`The CI worker limit (${ciLimit}) exceeds the active host, policy, or user cap (${capWithoutCi}); the allocation is limited to ${capWithoutCi}.`);
  }
  const resolvedWorkers = Math.min(MAX_SAFE_WORKERS, ...constraints.map(({ value }) => value));
  for (const constraint of constraints) if (constraint.value === resolvedWorkers) sources.push(constraint.source);
  return { status: "resolved", maxWorkers: resolvedWorkers, maxConcurrency, limits: {
    cpu, memory, policy: maxWorkers, user: userLimit, ci: ciLimit,
  }, sources: [...new Set(sources)], warnings };
}
