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

export interface TestingReportView {
  kind: "inspection" | "gate";
  status: string;
  gateId: string | null;
  fingerprint: string | null;
  freshness: string;
  trust: string;
  reportedPassed: boolean;
  passed: boolean;
  suites: readonly TestingSuiteReport[];
  capabilities: readonly { name: string; status: string }[];
  coverage: readonly TestingCoverageReport[];
  requirements: readonly { id: string; status: string; linkedTests: number | null; activeTests: number | null; reviewed: boolean }[];
  limitations: readonly string[];
  findings: readonly { ruleId: string; status: string; message: string }[];
}
