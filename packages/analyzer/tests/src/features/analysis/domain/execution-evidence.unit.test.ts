import { describe, expect, it } from "vitest";

import { createExecutionEvidence, createExecutionRecord, repositoryScope } from "#src/features/analysis/domain/execution-evidence.js";

describe("provider execution records", () => {
  const executor = { provider: "eslint", integration: "command", rule: "eslint" };

  it("preserves command failure without inventing rule or path coverage", () => {
    const error = { code: "MISSING_TOOL", message: "The CLI tool is unavailable." };
    const scope = repositoryScope("No rule observations.");
    const record = createExecutionRecord({ executor, status: "failed", scope, error });
    expect(createExecutionEvidence([record])).toEqual({
      apiVersion: "monoatlas.execution/v1",
      records: [{ executor, status: "failed", scope: {
        kind: "repository", paths: [], coverage: "unknown", description: "No rule observations.",
      }, error }],
    });
    expect(record).not.toHaveProperty("ruleId");
    expect(record.executor).not.toBe(executor);
  });

  it("normalizes exact paths without reordering the provider input", () => {
    const paths = Object.freeze(["b.js", "a.js", "b.js"]);
    const record = createExecutionRecord({ executor, status: "completed", ruleId: "TEST-001",
      scope: { kind: "paths", paths, coverage: "observed", description: "Observed files." } });
    expect(record.scope.paths).toEqual(["a.js", "b.js"]);
    expect(record.ruleId).toBe("TEST-001");
    expect(record).not.toHaveProperty("error");
  });
});
