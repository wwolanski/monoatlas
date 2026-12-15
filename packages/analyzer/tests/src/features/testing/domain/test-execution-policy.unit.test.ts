import { describe, expect, it } from "vitest";

import { assessTestExecutionPolicy } from "#src/features/testing/domain/test-execution-policy.js";
import type { TestExecutionPolicyFact } from "#src/features/testing/domain/test-execution-policy.types.js";

const location = { file: "apps/client/tests/service.integration.test.ts", line: 12, column: 3 };

describe("test execution policy assessment", () => {
  it("rejects fixed Node ports and accepts port zero", () => {
    const facts: TestExecutionPolicyFact[] = [
      { kind: "listen", ...location, port: { status: "fixed", value: 3010 } },
      { kind: "listen", ...location, port: { status: "ephemeral" } },
      { kind: "listen", ...location, port: { status: "unknown", reason: "computed port" } },
    ];

    expect(assessTestExecutionPolicy(facts, 1)).toMatchObject([
      { ruleId: "TEST-038", status: "violation", observed: 3010, expected: "port 0" },
      { ruleId: "TEST-038", status: "unknown", reason: "computed port" },
    ]);
  });

  it("distinguishes a source-root write, a shared write, private output, and an unresolved target", () => {
    const facts: TestExecutionPolicyFact[] = [
      { kind: "write", ...location, target: "source-root", path: "apps/client/src/generated.ts" },
      { kind: "write", ...location, target: "shared", path: "/tmp/report.json" },
      { kind: "write", ...location, target: "private", path: "/tmp/private/report.json" },
      { kind: "write", ...location, target: "unknown", reason: "dynamic path" },
    ];

    expect(assessTestExecutionPolicy(facts, 1)).toMatchObject([
      { ruleId: "TEST-041", status: "violation", observed: "apps/client/src/generated.ts" },
      { ruleId: "TEST-039", status: "violation", observed: "/tmp/report.json" },
      { ruleId: "TEST-039", status: "unknown", reason: "dynamic path" },
      { ruleId: "TEST-041", status: "unknown", reason: "dynamic path" },
    ]);
  });

  it("rejects environment changes in concurrent cases but leaves sequential cases clear", () => {
    const facts: TestExecutionPolicyFact[] = [
      { kind: "environment-mutation", ...location, concurrent: "yes" },
      { kind: "environment-mutation", ...location, concurrent: "no" },
      { kind: "environment-mutation", ...location, concurrent: "unknown", reason: "wrapped test" },
    ];

    expect(assessTestExecutionPolicy(facts, 1)).toMatchObject([
      { ruleId: "TEST-040", status: "violation" },
      { ruleId: "TEST-040", status: "unknown", reason: "wrapped test" },
    ]);
  });

  it("requires a nested matlas check to pass an explicit worker cap", () => {
    const fact = (values: readonly string[]) => ({ kind: "nested-analysis" as const, ...location,
      command: "matlas-check" as const, args: { status: "complete" as const, values } });
    const facts: TestExecutionPolicyFact[] = [
      fact(["./node_modules/.bin/matlas", "check"]),
      fact(["./node_modules/.bin/matlas", "check", "--workers", "1"]),
      fact(["./node_modules/.bin/matlas", "check", "--workers=4"]),
      { kind: "nested-analysis", ...location, command: "matlas-check", args: { status: "incomplete", reason: "dynamic arguments" } },
    ];

    expect(assessTestExecutionPolicy(facts, 2)).toMatchObject([
      { ruleId: "TEST-044", status: "violation", observed: "no explicit --workers limit" },
      { ruleId: "TEST-044", status: "violation", observed: "--workers 4" },
      { ruleId: "TEST-044", status: "unknown", reason: "dynamic arguments" },
    ]);
  });
});
