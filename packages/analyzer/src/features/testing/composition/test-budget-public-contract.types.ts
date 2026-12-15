export interface TestBudgetInputs {
  readonly availableParallelism: number | null;
  readonly availableMemoryMiB: number | null;
  readonly userLimit?: number | null;
  readonly ciLimit?: number | null;
}

export type TestBudgetLimitSource = "cpu" | "memory" | "policy" | "user" | "ci" | "fallback";

export interface TestBudgetDecision {
  readonly status: "resolved" | "unconstrained" | "over-budget";
  readonly maxWorkers: number | null;
  readonly maxConcurrency: number | null;
  readonly limits: Readonly<{
    cpu: number | null;
    memory: number | null;
    policy: number | null;
    user: number | null;
    ci: number | null;
  }>;
  readonly sources: readonly TestBudgetLimitSource[];
  readonly warnings: readonly string[];
}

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
  readonly workerMiB: number;
  readonly serviceMiB?: number;
  readonly databaseConnections?: number;
  readonly browserInstances?: number;
  readonly childProcesses?: number;
}

export type TestBudgetAllocationResource = "workers" | "memoryMiB" | "databaseConnections" | "browserInstances" | "childProcesses";

export interface TestBudgetAllocationViolation {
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
