import { describe, expect, it, vi } from "vitest";

import { analyzeWorkspace } from "#src/features/analysis/application/analyze-workspace.js";

describe("workspace ESLint argument contract", () => {
  it.each(["check", "repo", "typecheck", "dead-code"])("rejects autofix outside lint in the public analysis flow: %s", async (command) => {
    const discover = vi.fn();
    const result = await analyzeWorkspace({ discover }, {
      root: process.cwd(), command, eslintArgs: ["--fix"],
      config: { model: { applications: [] }, tooling: { rules: {}, tools: { output: { format: "json" } } } },
    });
    expect(result.errors).toEqual([expect.objectContaining({ code: "unsupported-arguments" })]);
    expect(discover).not.toHaveBeenCalled();
  });

  it.each([["--fix"], ["--cache"], ["--ignore-pattern=services/**"], ["--global=window"], ["--checks-only", "--eslint-only"]])("rejects unsupported arguments before executing any owner: %j", async (...args) => {
    const discover = vi.fn();
    const runTools = vi.fn();
    const runClients = vi.fn();
    const result = await analyzeWorkspace({ discover, runTools, runClients }, {
      root: process.cwd(), command: "check", eslintArgs: args,
      config: { model: { applications: [] }, tooling: { rules: {}, tools: { output: { format: "json" } } } },
    });
    expect(result).toMatchObject({ ok: false, status: "error", errors: [{ stage: "eslint", code: "unsupported-arguments" }] });
    expect(result.execution.records).toEqual([expect.objectContaining({ status: "failed", scope: expect.objectContaining({ coverage: "unknown" }) })]);
    expect(discover).not.toHaveBeenCalled();
    expect(runTools).not.toHaveBeenCalled();
    expect(runClients).not.toHaveBeenCalled();
  });
});
