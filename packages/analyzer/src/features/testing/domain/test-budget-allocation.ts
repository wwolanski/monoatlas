import type {
  TestBudgetAllocationCapacity,
  TestBudgetAllocationDecision,
  TestBudgetAllocationResource,
  TestResourceAllocation,
} from "#src/features/testing/domain/test-budget-allocation.types.js";

function integer(value: number, label: string, allowZero: boolean): void {
  if (!Number.isSafeInteger(value) || value < (allowZero ? 0 : 1)) {
    throw new TypeError(`${label} must be a ${allowZero ? "nonnegative" : "positive"} safe integer.`);
  }
}

function optionalLimit(value: number | null | undefined, label: string): number | null {
  if (value == null) return null;
  integer(value, label, true);
  return value;
}

/** Check a combined host allocation before starting concurrent test commands. */
export function checkCombinedTestBudgetAllocations(
  capacity: TestBudgetAllocationCapacity,
  allocations: readonly TestResourceAllocation[],
): TestBudgetAllocationDecision {
  integer(capacity.maxWorkers, "Capacity maxWorkers", true);
  integer(capacity.memoryMiB, "Capacity memoryMiB", true);
  const limits = {
    workers: capacity.maxWorkers,
    memoryMiB: capacity.memoryMiB,
    databaseConnections: optionalLimit(capacity.databaseConnections, "Capacity databaseConnections"),
    browserInstances: optionalLimit(capacity.browserInstances, "Capacity browserInstances"),
    childProcesses: optionalLimit(capacity.childProcesses, "Capacity childProcesses"),
  };

  const ids = new Set<string>();
  const totals = { workers: 0, memoryMiB: 0, databaseConnections: 0, browserInstances: 0, childProcesses: 0 };
  for (const allocation of allocations) {
    if (typeof allocation.id !== "string" || allocation.id.trim() === "") throw new TypeError("Allocation id must be nonempty.");
    if (ids.has(allocation.id)) throw new TypeError(`Allocation id ${allocation.id} is duplicated.`);
    ids.add(allocation.id);
    integer(allocation.workers, `Allocation ${allocation.id} workers`, false);
    integer(allocation.workerMiB, `Allocation ${allocation.id} workerMiB`, false);
    const serviceMiB = allocation.serviceMiB ?? 0;
    const databaseConnections = allocation.databaseConnections ?? 0;
    const browserInstances = allocation.browserInstances ?? 0;
    const childProcesses = allocation.childProcesses ?? 0;
    integer(serviceMiB, `Allocation ${allocation.id} serviceMiB`, true);
    integer(databaseConnections, `Allocation ${allocation.id} databaseConnections`, true);
    integer(browserInstances, `Allocation ${allocation.id} browserInstances`, true);
    integer(childProcesses, `Allocation ${allocation.id} childProcesses`, true);
    totals.workers += allocation.workers;
    totals.memoryMiB += allocation.workers * allocation.workerMiB + serviceMiB;
    totals.databaseConnections += databaseConnections;
    totals.browserInstances += browserInstances;
    totals.childProcesses += childProcesses;
    for (const [resource, value] of Object.entries(totals)) {
      if (!Number.isSafeInteger(value)) throw new TypeError(`Accumulated ${resource} allocation exceeds a safe integer.`);
    }
  }

  const violations = [] as TestBudgetAllocationDecision["violations"][number][];
  for (const [resource, value] of Object.entries(totals) as Array<[TestBudgetAllocationResource, number]>) {
    const limit = limits[resource];
    if (limit !== null && value > limit) violations.push({ resource, allocated: value, limit });
  }
  return { status: violations.length ? "over-budget" : "resolved", totals, limits, violations };
}
