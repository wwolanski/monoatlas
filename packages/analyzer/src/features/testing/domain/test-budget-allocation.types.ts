export interface TestBudgetAllocationCapacity {
  readonly maxWorkers: number;
  readonly memoryMiB: number;
  readonly databaseConnections?: number | null;
  readonly browserInstances?: number | null;
  readonly childProcesses?: number | null;
}

export interface TestResourceAllocation {
  readonly id: string;
  readonly workers: number;
  /** Estimated memory for one worker's complete process tree. */
  readonly workerMiB: number;
  /** Shared service memory assigned to this command, counted once. */
  readonly serviceMiB?: number;
  readonly databaseConnections?: number;
  readonly browserInstances?: number;
  readonly childProcesses?: number;
}

export type TestBudgetAllocationResource = "workers" | "memoryMiB" | "databaseConnections" | "browserInstances" | "childProcesses";

interface TestBudgetAllocationViolation {
  readonly resource: TestBudgetAllocationResource;
  readonly allocated: number;
  readonly limit: number;
}

export interface TestBudgetAllocationDecision {
  readonly status: "resolved" | "over-budget";
  readonly totals: Readonly<{
    workers: number;
    memoryMiB: number;
    databaseConnections: number;
    browserInstances: number;
    childProcesses: number;
  }>;
  readonly limits: Readonly<{
    workers: number;
    memoryMiB: number;
    databaseConnections: number | null;
    browserInstances: number | null;
    childProcesses: number | null;
  }>;
  readonly violations: readonly TestBudgetAllocationViolation[];
}
