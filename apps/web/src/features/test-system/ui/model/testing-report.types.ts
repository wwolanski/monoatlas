export interface TestingSuiteReport {
  key: string;
  suiteId: string;
  variantId: string;
  shard: string;
  owner: string;
  level: string;
  runner: string;
  status: string;
  expectedLocation: string;
  participants: readonly { owner: string; kind: string }[];
  cases: number | null;
  unassigned: number | null;
  undiscovered: number | null;
  skipped: number | null;
  flaky: number | null;
  quarantine: number | null;
  fingerprint: string | null;
  freshness: string;
  reasons: readonly string[];
}

interface TestingCoverageReport {
  owner: string;
  suiteId: string;
  variantId: string;
  status: string;
  metrics: Readonly<Record<string, number | null>>;
  missing: readonly string[];
}

export interface TestingSuitePlan {
  suiteId: string;
  owner: string;
  runner: string;
  runnerVersion: string;
  environment: string;
  matchedPatterns: readonly string[];
  excludedPatterns: readonly string[];
  executionPolicy: unknown;
  budgetPreview: unknown;
  recordedBudgets: readonly unknown[];
  variants: readonly unknown[];
  gates: readonly unknown[];
  repairCommands: readonly string[];
  prerequisites: readonly unknown[];
  missingEvidence: readonly unknown[];
  slowestModules: readonly unknown[];
}

export interface TestingFindingReport {
  ruleId: string;
  status: string;
  message: string;
  location: string | null;
  scope: string | null;
  expected: string | null;
  observed: string | null;
  cause: string | null;
  repair: string | null;
  verification: string | null;
}

export interface TestingReportView {
  kind: "inspection" | "gate" | "discovery" | "import" | "operation";
  operation: string | null;
  status: string;
  truncated: boolean;
  gateId: string | null;
  suiteId: string | null;
  variantId: string | null;
  evidencePath: string | null;
  selectedFiles: readonly string[];
  errors: readonly { stage: string; code: string; message: string }[];
  reasons: readonly string[];
  fingerprint: string | null;
  freshness: string;
  trust: string;
  reportedPassed: boolean;
  passed: boolean;
  suites: readonly TestingSuiteReport[];
  suitePlans: readonly TestingSuitePlan[];
  capabilities: readonly { name: string; status: string }[];
  coverage: readonly TestingCoverageReport[];
  requirements: readonly { id: string; status: string; linkedTests: number | null; activeTests: number | null; reviewed: boolean }[];
  limitations: readonly string[];
  findings: readonly TestingFindingReport[];
}
