import type { TestExecutionPolicyFact } from "#src/features/testing/domain/test-execution-policy.types.js";

interface TestExecutionPolicyFinding {
  file: string;
  line: number;
  column: number;
  ruleId: "TEST-038" | "TEST-039" | "TEST-040" | "TEST-041" | "TEST-044" | "TEST-050" | "TEST-051" | "TEST-052";
  status: "violation" | "unknown";
  observed: unknown;
  expected: string;
  reason: string;
}

/** Assess statically recognized facts. Unknown syntax never becomes a violation. */
export function assessTestExecutionPolicy(
  facts: readonly TestExecutionPolicyFact[],
  nestedAnalysisMaxWorkers: number,
): TestExecutionPolicyFinding[] {
  const findings: TestExecutionPolicyFinding[] = [];
  for (const fact of facts) {
    if (fact.kind === "recognition-unknown") {
      findings.push({ ruleId: fact.ruleId, ...locationOf(fact), status: "unknown", observed: "source could not be analyzed",
        expected: "statically analyzable test source", reason: fact.reason });
      continue;
    }
    if (fact.kind === "listen") {
      if (fact.port.status === "fixed") findings.push({ ruleId: "TEST-038", ...locationOf(fact), status: "violation",
        observed: fact.port.value, expected: "port 0", reason: `This recognized Node server uses fixed TCP port ${fact.port.value}. Use port 0 and read the assigned address after listening.` });
      else if (fact.port.status === "unknown") findings.push({ ruleId: "TEST-038", ...locationOf(fact), status: "unknown",
        observed: fact.port, expected: "a statically recognizable port 0 or fixed TCP port", reason: fact.port.reason });
      continue;
    }
    if (fact.kind === "write") {
      if (fact.target === "source-root") findings.push({ ruleId: "TEST-041", ...locationOf(fact), status: "violation",
        observed: fact.path ?? "write under a source root", expected: "a target outside every owner's source roots",
        reason: `This recognized write targets source root ${JSON.stringify(fact.path)}. Write to a copy of the source tree.` });
      else if (fact.target === "shared") findings.push({ ruleId: "TEST-039", ...locationOf(fact), status: "violation",
        observed: fact.path ?? "a fixed shared path", expected: "a private per-test directory",
        reason: `This recognized write targets shared path ${JSON.stringify(fact.path)}. Create a private directory with mkdtemp for the test case.` });
      else if (fact.target === "unknown") {
        findings.push({ ruleId: "TEST-039", ...locationOf(fact), status: "unknown", observed: fact.reason ?? "dynamic write target",
          expected: "a statically resolved target", reason: fact.reason ?? "The write target is dynamic; sharing cannot be established." });
        findings.push({ ruleId: "TEST-041", ...locationOf(fact), status: "unknown", observed: fact.reason ?? "dynamic write target",
          expected: "a statically resolved target", reason: fact.reason ?? "The write target is dynamic; source-root ownership cannot be established." });
      }
      continue;
    }
    if (fact.kind === "environment-mutation") {
      if (fact.concurrent === "yes") findings.push({ ruleId: "TEST-040", ...locationOf(fact), status: "violation",
        observed: fact.reason ?? "environment mutation in a concurrent case", expected: "no process-environment mutation in a concurrent case",
        reason: "This concurrent test mutates process environment. Inject the value or make cases sequential and restore state." });
      else if (fact.concurrent === "unknown") findings.push({ ruleId: "TEST-040", ...locationOf(fact), status: "unknown",
        observed: fact.reason ?? "concurrent test context is unresolved", expected: "a statically recognized sequential or concurrent test context",
        reason: fact.reason ?? "The test execution context is unresolved; concurrency cannot be established." });
      continue;
    }
    if (fact.kind === "state-isolation") {
      if (fact.concurrent === "yes") findings.push({ ruleId: fact.ruleId, ...locationOf(fact), status: "violation",
        observed: fact.operation, expected: "no shared state mutation in a concurrent test or inherited hook",
        reason: fact.ruleId === "TEST-050"
          ? "This concurrent test changes the global clock. Use fake timers in a sequential case and restore the clock."
          : fact.ruleId === "TEST-051"
            ? "This concurrent test mutates a global object. Keep the value local to the test or restore the global state."
            : "This concurrent test changes the process working directory. Pass an explicit cwd to file and process operations." });
      else if (fact.concurrent === "unknown") findings.push({ ruleId: fact.ruleId, ...locationOf(fact), status: "unknown",
        observed: fact.operation, expected: "a statically recognized sequential or concurrent test context",
        reason: "The mutation is recognized, but its test concurrency context could not be established." });
      continue;
    }
    if (fact.command === "other") continue;
    if (fact.command === "unknown" || fact.args.status === "incomplete") {
      findings.push({ ruleId: "TEST-044", ...locationOf(fact), status: "unknown",
        observed: fact.args.status === "incomplete" ? fact.args.reason : "dynamic nested command",
        expected: `a complete matlas check argument list with --workers at most ${nestedAnalysisMaxWorkers}`,
        reason: fact.args.status === "incomplete" ? fact.args.reason : "The nested command target is dynamic; a matlas check cannot be confirmed." });
      continue;
    }
    const worker = workerArgument(fact.args.values);
    if (worker.status === "unknown") findings.push({ ruleId: "TEST-044", ...locationOf(fact), status: "unknown",
      observed: worker.observed, expected: `--workers at most ${nestedAnalysisMaxWorkers}`,
      reason: "The nested matlas check worker argument is dynamic or malformed." });
    else if (worker.status === "invalid") findings.push({ ruleId: "TEST-044", ...locationOf(fact), status: "violation",
      observed: worker.observed, expected: `a positive --workers value at most ${nestedAnalysisMaxWorkers}`,
      reason: `This nested matlas check has an invalid --workers value (${worker.observed}). Pass --workers ${nestedAnalysisMaxWorkers} or lower.` });
    else if (worker.value === null || worker.value > nestedAnalysisMaxWorkers) {
      findings.push({ ruleId: "TEST-044", ...locationOf(fact), status: "violation",
        observed: worker.value === null ? "no explicit --workers limit" : `--workers ${worker.value}`,
        expected: `--workers at most ${nestedAnalysisMaxWorkers}`,
        reason: worker.value === null
          ? `This nested matlas check has no explicit worker limit. Pass --workers ${nestedAnalysisMaxWorkers} or lower.`
          : `This nested matlas check allows ${worker.value} workers, above the configured cap of ${nestedAnalysisMaxWorkers}. Pass --workers ${nestedAnalysisMaxWorkers} or lower.` });
    }
  }
  return findings;
}

function locationOf(fact: { file: string; line: number; column: number }): { file: string; line: number; column: number } {
  return { file: fact.file, line: fact.line, column: fact.column };
}

function workerArgument(args: readonly string[]): { status: "known"; value: number | null } | { status: "invalid"; observed: string } | { status: "unknown"; observed: string } {
  let value: number | null = null;
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === "--workers") {
      const next = args[index + 1];
      if (next === undefined || next.startsWith("--")) return { status: "known", value: null };
      if (!/^\d+$/.test(next)) return { status: "invalid", observed: `--workers ${next}` };
      value = Number(next);
      if (value < 1) return { status: "invalid", observed: `--workers ${next}` };
      index += 1;
      continue;
    }
    if (argument.startsWith("--workers=")) {
      const next = argument.slice("--workers=".length);
      if (!/^\d+$/.test(next) || Number(next) < 1) return { status: "invalid", observed: argument };
      value = Number(next);
    }
  }
  return { status: "known", value };
}
