import { describe, expect, it, vi } from "vitest";
import { testingSystemConfigSchema, validateTestingSystemConfig } from "@repoatlas/analyzer/architecture";
import { resolveRepositoryConfig } from "@repoatlas/analyzer/config";
import { commandCatalog } from "#cli/command-catalog.js";
import { parseTestingArguments, runTestingCommand } from "#cli/commands/testing.js";

describe("tests command", () => {
  it("requires explicit selectors for executable and gate operations", () => {
    expect(() => parseTestingArguments(["run"])).toThrow("requires --suite ID");
    expect(parseTestingArguments(["run", "--gate", "release"]).options).toMatchObject({ gate: "release" });
    expect(() => parseTestingArguments(["verify"])).toThrow("requires --gate ID");
    expect(() => parseTestingArguments(["import"])).toThrow("requires --evidence FILE");
  });

  it("requires run selectors to be exclusive and limits force to gate runs", () => {
    expect(() => parseTestingArguments(["run", "--suite", "unit", "--gate", "release"]))
      .toThrow("either --suite ID or --gate ID");
    expect(parseTestingArguments(["run", "--gate", "release", "--force"]).options)
      .toMatchObject({ gate: "release", force: true });
    expect(() => parseTestingArguments(["run", "--suite", "unit", "--force"]))
      .toThrow("only supported with repoatlas tests run --gate ID");
    expect(() => parseTestingArguments(["verify", "--gate", "release", "--force"]))
      .toThrow("only supported with repoatlas tests run --gate ID");
  });

  it("rejects duplicate and unknown selectors before invoking a runner", () => {
    expect(() => parseTestingArguments(["run", "--suite", "unit", "--suite", "e2e"])).toThrow("only be specified once");
    expect(() => parseTestingArguments(["inspect", "--layout", "legacy"])).toThrow("Unknown repoatlas tests");
  });

  it("prints the shared versioned schema without reading repository configuration", async () => {
    const write = vi.fn();
    const loadConfig = vi.fn(() => { throw new Error("must not read config"); });
    const result = await runTestingCommand({ repositoryRoot: "/missing", forwarded: ["schema"], write, loadConfig });
    const output = JSON.parse(write.mock.calls[0][0]);
    expect(loadConfig).not.toHaveBeenCalled();
    expect(result.exitCode).toBe(0);
    expect(output.apiVersion).toBe("repoatlas.testing-schema/v1");
    expect(output.configField).toBe("testingSystem");
    expect(output.schema).toEqual(testingSystemConfigSchema);
    expect(output.schema.required).toEqual(["apiVersion", "convention", "owners", "suites", "gates", "requirements", "quarantine", "deviations"]);
  });

  it("prints complete JavaScript and technical bridge examples plus the required tooling.testing relation", async () => {
    const write = vi.fn();
    const loadConfig = vi.fn(() => { throw new Error("must not read config"); });
    await runTestingCommand({ repositoryRoot: "/missing", forwarded: ["example"], write, loadConfig });
    const output = JSON.parse(write.mock.calls[0][0]);
    expect(loadConfig).not.toHaveBeenCalled();
    expect(output.apiVersion).toBe("repoatlas.testing-example/v1");
    expect(Object.keys(output.profiles)).toEqual(["javascript-typescript", "technical-bridge"]);
    for (const example of Object.values(output.profiles)) {
      expect(example.configuration.testingSystem).toMatchObject({ apiVersion: "repoatlas.testing-system/v1", convention: "owner-mirror/v1" });
      expect(validateTestingSystemConfig(example.configuration.testingSystem)).toEqual([]);
      expect(example.configuration.tooling.testing).toMatchObject({ packages: null, roots: expect.any(Array), filePatterns: expect.any(Array), externalPatterns: expect.any(Array), supportPatterns: expect.any(Array) });
      expect(resolveRepositoryConfig(example.configuration, "/example").model.apiVersion).toBe("repoatlas.repository-model/v1");
    }
    expect(output.profiles["technical-bridge"].configuration).toMatchObject({
      technical: { python: { workspaceId: "python-tools", language: "python" } },
      workspaces: { "python-tools": { manifest: null } },
    });
    const incomplete = structuredClone(output.profiles["javascript-typescript"].configuration);
    delete incomplete.tooling.testing;
    expect(() => resolveRepositoryConfig(incomplete, "/example")).toThrow(/tooling\.testing/);
    const incompleteDeclaration = structuredClone(output.profiles["javascript-typescript"].configuration);
    delete incompleteDeclaration.testingSystem.suites;
    expect(() => resolveRepositoryConfig(incompleteDeclaration, "/example")).toThrow(/testingSystem\.suites/);
  });

  it("documents the configure-testing-system planner and a real request shape", () => {
    const plan = commandCatalog.plan;
    expect(plan.notes.join(" ")).toContain("configure-testing-system");
    const request = plan.requestExamples.find(({ request: value }) => value.kind === "configure-testing-system").request;
    expect(request.testingSystem.apiVersion).toBe("repoatlas.testing-system/v1");
    expect(request.classifications[0]).toMatchObject({ level: "unit", targets: [{ owner: "repository" }] });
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

  it("passes gate force, progress callback and cancellation signal to the testing API", async () => {
    const controller = new AbortController();
    const stderr = vi.fn();
    const run = vi.fn(async ({ onProgress }) => {
      onProgress({ phase: "shard", suiteId: "unit", variantId: "linux", shard: 2 });
      return { status: "passed" };
    });
    await runTestingCommand({ repositoryRoot: "/repo", forwarded: ["run", "--gate", "release", "--force"],
      write: vi.fn(), stderr, signal: controller.signal, loadConfig: () => ({ parsed: {} }), api: { run } });

    expect(run).toHaveBeenCalledWith(expect.objectContaining({
      root: "/repo", config: {}, gate: "release", force: true, signal: controller.signal,
      onProgress: expect.any(Function),
    }));
    expect(stderr).toHaveBeenCalledWith("RepoAtlas tests run: starting release");
    expect(stderr).toHaveBeenCalledWith("RepoAtlas tests run: shard unit linux 2");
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
