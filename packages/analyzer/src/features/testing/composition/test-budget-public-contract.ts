import type { TestingExecutionPolicy } from "#src/features/architecture/index.js";
import type {
  TestBudgetAllocationCapacity,
  TestBudgetAllocationDecision,
  TestBudgetDecision,
  TestBudgetInputs,
  TestResourceAllocation,
} from "#src/features/testing/composition/test-budget-public-contract.types.js";
import { checkCombinedTestBudgetAllocations } from "#src/features/testing/domain/test-budget-allocation.js";
import { calculateTestWorkerBudget } from "#src/features/testing/domain/test-budget.js";
import { readHostTestBudgetInputs } from "#src/features/testing/infrastructure/runner/host-test-budget-inputs.js";

export function resolveTestBudget(
  policy: Pick<TestingExecutionPolicy, "maxWorkers" | "maxConcurrency" | "budget"> | null,
  inputs: TestBudgetInputs,
): TestBudgetDecision {
  return calculateTestWorkerBudget(policy, inputs);
}

export function readTestBudgetInputs(options: {
  readonly ciLimit?: number | null;
  readonly readUserLimit?: boolean;
  readonly readCiLimit?: boolean;
} = {}): TestBudgetInputs {
  return readHostTestBudgetInputs(options);
}

export function validateTestBudgetAllocations(
  capacity: TestBudgetAllocationCapacity,
  allocations: readonly TestResourceAllocation[],
): TestBudgetAllocationDecision {
  return checkCombinedTestBudgetAllocations(capacity, allocations);
}
