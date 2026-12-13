import { describe, expect, it } from "vitest";

import { outputAnalysisExecution, outputExecutionSummary, outputOtherExecutionOutcomes } from "#cli/presentation/execution.js";
import type { ExecutionRecord } from "#cli/presentation/execution.types.js";

function record({ owner = { kind: "package", packageId: "admin-ui", workspaceId: "admin-ui" },
  executor = { provider: "monoatlas", integration: "native", rule: "workspace-graph" },
  ruleId = "API-007", status = "completed", coverage = "observed", description = "Recognized package exports only.",
  projects, error }: Partial<ExecutionRecord> & { coverage?: string; description?: string; projects?: string[] } = {}): ExecutionRecord & { scope: { paths: string[] } } {
  return { owner, executor, ruleId, status, scope: { kind: "paths", paths: ["packages/admin-ui/src/index.ts"],
    coverage, description, ...(projects ? { projects } : {}) }, ...(error ? { error } : {}) };
}

function render(records: ExecutionRecord[], limit?: number) {
  const lines: string[] = [];
  const write = (line: string) => lines.push(line);
  outputExecutionSummary({ records, write });
  outputOtherExecutionOutcomes({ records, limit, write });
  return lines;
}

describe("compact execution presentation", () => {
  it("collapses a large observed ledger without claiming its checks passed", () => {
    const records = Array.from({ length: 1000 }, () => record());
    const lines = render(records);
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain("completed (observed): 1000");
    expect(lines.join("\n")).toContain("not a clean result");
    expect(lines.join("\n")).toContain("--select /execution/records");
    expect(lines.join("\n")).not.toContain("admin-ui");
    expect(lines.join("\n")).not.toContain("passed");
  });

  it("groups repeated unresolved records while retaining their rule IDs and record counts", () => {
    const records = [
      ...Array.from({ length: 6 }, () => record()),
      ...["API-007", "BOUNDARY-010", "BOUNDARY-045", "BOUNDARY-046"].map((ruleId) => record({ ruleId, coverage: "unknown" })),
      record({ ruleId: "TYPE-001", status: "disabled", coverage: "unknown", executor: { provider: "monoatlas", rule: "type-locality" } }),
    ];
    const text = render(records).join("\n");
    expect(text).toContain("completed (observed): 6");
    expect(text).toContain("completed (unknown): 4");
    expect(text.match(/Workspace admin-ui:/g)).toHaveLength(1);
    expect(text.match(/monoatlas\/workspace-graph/g)).toHaveLength(1);
    expect(text).toContain("4 records; rules: API-007, BOUNDARY-010, BOUNDARY-045, BOUNDARY-046");
    expect(text).toContain("disabled (unknown)");
    expect(text).toContain("TYPE-001");
    expect(text).not.toContain('"kind":');
  });

  it("keeps different application units and workspace identities separate", () => {
    const records = [
      record({ owner: { kind: "business-unit", workspaceId: "server", applicationId: "api", unitId: "auth" }, status: "unknown", coverage: "unknown" }),
      record({ owner: { kind: "business-unit", workspaceId: "server", applicationId: "api", unitId: "library" }, status: "unknown", coverage: "unknown" }),
      record({ owner: { kind: "package", workspaceId: "client", packageId: "auth" }, status: "unknown", coverage: "unknown" }),
    ];
    const text = render(records).join("\n");
    expect(text.match(/Workspace server:/g)).toHaveLength(1);
    expect(text).toContain("Workspace client:");
    expect(text).toContain("Application api / unit auth");
    expect(text).toContain("Application api / unit library");
    expect(text).toContain("Package auth");
    expect(text).toContain("unknown (unknown): 3");
  });

  it("preserves failures, distinct prerequisites and all project names", () => {
    const executor = { provider: "typescript", integration: "cli", rule: "tsc", project: "server/tsconfig.json" };
    const records = [
      record({ executor, ruleId: "TYPECHECK-001", status: "failed", coverage: "unknown", error: { code: "tool-error", message: "Compiler crashed\nOriginal provider detail" } }),
      record({ executor, ruleId: "TYPECHECK-001", status: "timed-out", coverage: "unknown", error: "Timeout after 1s", projects: ["packages/contracts/tsconfig.json"] }),
      record({ ruleId: "API-007", status: "prerequisite-missing", coverage: "unknown", description: "Missing dist/index.d.ts" }),
      record({ ruleId: "API-007", status: "prerequisite-missing", coverage: "unknown", description: "Missing dist/browser.d.ts" }),
    ];
    const text = render(records).join("\n");
    for (const detail of ["failed (unknown)", "timed-out (unknown)", "Compiler crashed", "Original provider detail",
      "Timeout after 1s", "server/tsconfig.json", "packages/contracts/tsconfig.json", "Missing dist/index.d.ts", "Missing dist/browser.d.ts"]) {
      expect(text).toContain(detail);
    }
    expect(text.match(/Package admin-ui — prerequisite-missing/g)).toHaveLength(2);
  });

  it("retains unselected and unsupported outcomes without inventing rule IDs or owners", () => {
    const unowned = record({ status: "unsupported", coverage: "unknown" });
    delete unowned.owner;
    delete unowned.ruleId;
    const text = render([unowned, record({ status: "not-selected", coverage: "unknown" }), record({ status: "not-run", coverage: "unknown" })]).join("\n");
    expect(text).toContain("Owner not reported");
    expect(text).toContain("rule ID not reported");
    expect(text).toContain("unsupported (unknown)");
    expect(text).toContain("not-selected (unknown)");
    expect(text).toContain("not-run (unknown)");
  });

  it("does not mutate records retained by the JSON result", () => {
    const records = [record({ coverage: "unknown", ruleId: "TYPE-004" }), record({ coverage: "unknown", ruleId: "TYPE-001" })];
    const original = JSON.stringify(records);
    render(records);
    expect(JSON.stringify(records)).toBe(original);
    expect(render([])).toEqual(["Execution summary: 0 records."]);
  });

  it("never hides an attached provider error behind an observed status", () => {
    expect(render([record({ error: "Provider integrity error" })]).join("\n"))
      .toContain("Error: Provider integrity error");
  });

  it("prioritizes failed scopes when only some groups fit in the text preview", () => {
    const records = [record({ status: "disabled", coverage: "unknown" }),
      record({ owner: { kind: "application", applicationId: "worker", workspaceId: "worker" },
        status: "failed", coverage: "unknown", error: "Compiler could not start" })];
    const text = render(records, 1).join("\n");
    expect(text).toContain("disabled (unknown): 1");
    expect(text).toContain("failed (unknown): 1");
    expect(text).toContain("Application worker");
    expect(text).toContain("Compiler could not start");
    expect(text).not.toContain("Workspace admin-ui");
    expect(text).toContain("Showing 1 of 2 other execution outcomes");
  });

  it("groups rules sharing an executor even when executor metadata repeats their individual IDs", () => {
    const records = ["DEPS-008", "DEPS-009", "DEPS-010"].map((ruleId) => record({
      ruleId, coverage: "unknown", executor: { provider: "monoatlas", integration: "native", rule: "library-dependencies", ruleId },
    }));
    const text = render(records).join("\n");
    expect(text.match(/monoatlas\/library-dependencies/g)).toHaveLength(1);
    expect(text).toContain("3 records; rules: DEPS-008, DEPS-009, DEPS-010");
    expect(text).not.toContain("Scope:");
  });
});

describe("complete analysis execution list", () => {
  const api = { kind: "application", applicationId: "api", workspaceId: "api" };
  const renderer = { kind: "application", applicationId: "renderer", workspaceId: "renderer" };
  const repository = { kind: "repository" };
  const workspace = {
    nodes: [{ id: "$root", owner: repository }, { id: "api", owner: api }, { id: "renderer", owner: renderer },
      { id: "admin-ui", owner: { kind: "package", packageId: "admin-ui", workspaceId: "admin-ui" } }],
    files: [{ path: "server/tests/auth.test.js", workspaceId: "api" }],
  };
  function progress(records: ExecutionRecord[]) {
    const lines: string[] = [];
    outputAnalysisExecution({ records, workspace, write: (line) => lines.push(line) });
    return lines.join("\n");
  }

  it("includes clean client, server, package and tool execution, independent of diagnostic findings", () => {
    const records = [
      record({ owner: renderer, executor: { provider: "eslint", integration: "command", rule: "eslint" } }),
      record({ owner: api, executor: { provider: "monoatlas", integration: "native", rule: "server-architecture" } }),
      record(),
      record({ owner: repository, executor: { provider: "knip", integration: "command", rule: "knip" } }),
      record({ owner: api, executor: { provider: "typescript", integration: "command", rule: "tsc", project: "server/tsconfig.json" } }),
    ];
    const text = progress(records);
    expect(text).toContain("Analysis execution (5 records)");
    for (const name of ["Application renderer", "Application api", "Package admin-ui", "Repository", "eslint/eslint",
      "monoatlas/server-architecture", "monoatlas/workspace-graph", "knip/knip", "typescript/tsc", "server/tsconfig.json"]) expect(text).toContain(name);
    expect(text.match(/— completed \(observed\)/g)).toHaveLength(5);
    expect(text).toContain("not that it passed");
  });

  it("uses reported workspace ownership for string owners and file-level checks without mutating evidence", () => {
    const unowned = record({ executor: { provider: "vitest", integration: "eslint-plugin", rule: "expect-expect" } });
    delete unowned.owner;
    unowned.scope.paths = ["server/tests/auth.test.js"];
    const records = [record({ owner: "application:api" }), unowned];
    const before = JSON.stringify({ records, workspace });
    const text = progress(records);
    expect(text.match(/=== Application api \(Workspace api\) ===/g)).toHaveLength(1);
    expect(text).not.toContain("Owner not reported");
    expect(text).toContain("vitest/expect-expect");
    expect(JSON.stringify({ records, workspace })).toBe(before);
  });

  it("retains all statuses and coverage without counting disabled checks as executed", () => {
    const statuses = ["completed", "failed", "timed-out", "disabled", "not-selected", "not-run", "unsupported", "unknown"];
    const records = statuses.map(status => record({ status, coverage: "unknown" }));
    records.push(record());
    const text = progress(records);
    for (const status of statuses) expect(text).toContain(`— ${status} (unknown)`);
    expect(text).toContain("— completed (observed)");
    expect(text.match(/; 1 record;/g)).toHaveLength(records.length);
    expect(text).toContain("unexecuted statuses");
  });

  it("collapses repeated file checks while preserving every record and distinct executor project", () => {
    const records = Array.from({ length: 1000 }, () => record());
    records.push(record({ executor: { provider: "typescript", integration: "command", rule: "tsc", project: "one.json" } }),
      record({ executor: { provider: "typescript", integration: "command", rule: "tsc", project: "two.json" } }));
    const text = progress(records);
    expect(text).toContain("1002 records");
    expect(text).toContain("1000 records; 1 path.");
    expect(text.match(/— completed/g)).toHaveLength(3);
    expect(text).toContain("Projects: one.json");
    expect(text).toContain("Projects: two.json");
  });

  it("does not invent ownership for missing or mixed path evidence", () => {
    const unowned = record();
    delete unowned.owner;
    unowned.scope.paths = ["server/tests/auth.test.js", "not-in-inventory.js"];
    const text = progress([unowned, record({ owner: "technical:custom" })]);
    expect(text).toContain("Owner not reported");
    expect(text).toContain("technical:custom");
    expect(text).not.toContain("Application api");
  });

  it("resolves a technical reference by technical ID when its workspace ID differs", () => {
    const owner = { kind: "technical", technicalId: "tools", workspaceId: "tools-workspace" };
    const lines: string[] = [];
    outputAnalysisExecution({ records: [record({ owner: "technical:tools" }), record({ owner })],
      workspace: { nodes: [{ id: "tools-workspace", owner }] }, write: line => lines.push(line) });
    const text = lines.join("\n");
    expect(text).toContain("Technical tools (Workspace tools-workspace)");
    expect(text).toContain("2 records; 1 path.");
    expect(text).not.toContain("technical:tools");
  });
});
