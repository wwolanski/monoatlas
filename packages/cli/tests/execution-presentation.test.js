import { describe, expect, it } from "vitest";
import { outputExecutionSummary } from "@cli/presentation/execution.js";

function record({ owner = { kind: "package", packageId: "admin-ui", workspaceId: "admin-ui" },
  executor = { provider: "repoatlas", integration: "native", rule: "workspace-graph" },
  ruleId = "API-007", status = "completed", coverage = "observed", description = "Recognized package exports only.",
  projects, error } = {}) {
  return { owner, executor, ruleId, status, scope: { kind: "paths", paths: ["packages/admin-ui/src/index.ts"],
    coverage, description, ...(projects ? { projects } : {}) }, ...(error ? { error } : {}) };
}

function render(records) {
  const lines = [];
  outputExecutionSummary({ records, write: (line) => lines.push(line) });
  return lines;
}

describe("compact execution presentation", () => {
  it("collapses a large observed ledger without claiming its checks passed", () => {
    const records = Array.from({ length: 1000 }, () => record());
    const lines = render(records);
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain("completed (observed): 1000");
    expect(lines.join("\n")).toContain("not a clean result");
    expect(lines.join("\n")).toContain("--format json");
    expect(lines.join("\n")).not.toContain("admin-ui");
    expect(lines.join("\n")).not.toContain("passed");
  });

  it("groups repeated unresolved records while retaining their rule IDs and record counts", () => {
    const records = [
      ...Array.from({ length: 6 }, () => record()),
      ...["API-007", "BOUNDARY-010", "BOUNDARY-045", "BOUNDARY-046"].map((ruleId) => record({ ruleId, coverage: "unknown" })),
      record({ ruleId: "TYPE-001", status: "disabled", coverage: "unknown", executor: { provider: "repoatlas", rule: "type-locality" } }),
    ];
    const text = render(records).join("\n");
    expect(text).toContain("completed (observed): 6");
    expect(text).toContain("completed (unknown): 4");
    expect(text.match(/Workspace admin-ui:/g)).toHaveLength(1);
    expect(text.match(/repoatlas\/workspace-graph/g)).toHaveLength(1);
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

  it("groups rules sharing an executor even when executor metadata repeats their individual IDs", () => {
    const records = ["DEPS-008", "DEPS-009", "DEPS-010"].map((ruleId) => record({
      ruleId, coverage: "unknown", executor: { provider: "repoatlas", integration: "native", rule: "library-dependencies", ruleId },
    }));
    const text = render(records).join("\n");
    expect(text.match(/repoatlas\/library-dependencies/g)).toHaveLength(1);
    expect(text).toContain("3 records; rules: DEPS-008, DEPS-009, DEPS-010");
    expect(text).not.toContain("Scope:");
  });
});
