import { describe, expect, it, vi } from "vitest";
import { parseTestingArguments, runTestingCommand } from "#cli/commands/testing.js";

describe("tests command", () => {
  it("requires explicit selectors for executable and gate operations", () => {
    expect(() => parseTestingArguments(["run"])).toThrow("requires --suite ID");
    expect(() => parseTestingArguments(["verify"])).toThrow("requires --gate ID");
    expect(() => parseTestingArguments(["import"])).toThrow("requires --evidence FILE");
  });

  it("rejects duplicate and unknown selectors before invoking a runner", () => {
    expect(() => parseTestingArguments(["run", "--suite", "unit", "--suite", "e2e"])).toThrow("only be specified once");
    expect(() => parseTestingArguments(["inspect", "--layout", "legacy"])).toThrow("Unknown repoatlas tests");
  });

  it("keeps inspect read-only and maps statuses to the documented gate exit codes", async () => {
    const inspect = vi.fn(async () => ({ status: "ready", system: { suites: [] } }));
    const write = vi.fn();
    const result = await runTestingCommand({ repositoryRoot: "/repo", forwarded: ["inspect"], write,
      loadConfig: () => ({ parsed: { testingSystem: { apiVersion: "repoatlas.testing-system/v1" } } }),
      api: { inspect } });

    expect(inspect).toHaveBeenCalledWith({ root: "/repo", config: { testingSystem: { apiVersion: "repoatlas.testing-system/v1" } } });
    expect(result.exitCode).toBe(0);
    expect(JSON.parse(write.mock.calls[0][0]).status).toBe("ready");
  });

  it.each([
    ["passed", 0], ["violations", 1], ["execution-error", 2], ["insufficient", 3],
  ])("maps %s to exit code %d", async (status, exitCode) => {
    const run = vi.fn(async () => ({ status }));
    const result = await runTestingCommand({ repositoryRoot: "/repo", forwarded: ["run", "--suite", "unit"], write: vi.fn(),
      loadConfig: () => ({ parsed: {} }), api: { run } });
    expect(result.exitCode).toBe(exitCode);
  });

  it("imports evidence as parsed data and never interprets its fields as commands", async () => {
    const importEvidence = vi.fn(async ({ evidence }) => ({ status: "insufficient", evidence }));
    const write = vi.fn();
    const result = await runTestingCommand({ repositoryRoot: process.cwd(), forwarded: ["import", "--evidence", "package.json"], write,
      loadConfig: () => ({ parsed: {} }), api: { import: importEvidence } });
    expect(importEvidence).toHaveBeenCalledWith({ root: process.cwd(), config: {}, evidence: expect.objectContaining({ name: "repoatlas-workspace" }) });
    expect(result.exitCode).toBe(3);
  });

  it("reports an unreadable evidence file as a configuration failure", async () => {
    const importEvidence = vi.fn();
    const write = vi.fn();
    const result = await runTestingCommand({ repositoryRoot: process.cwd(), forwarded: ["import", "--evidence", "no-such-evidence.json"], write,
      loadConfig: () => ({ parsed: {} }), api: { import: importEvidence } });
    expect(importEvidence).not.toHaveBeenCalled();
    expect(result.exitCode).toBe(2);
  });
});
