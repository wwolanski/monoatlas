import { testingSystemConfigSchema, validateTestingSystemConfig } from "@monoatlas/analyzer/architecture";
import { resolveRepositoryConfig } from "@monoatlas/analyzer/config";
import { describe, expect, it, vi } from "vitest";

import { testingExamples } from "#cli/commands/testing-examples.js";
import { parseTestingArguments, runTestingCommand } from "#cli/commands/testing.js";
import { isRecord } from "#cli/presentation/json-view.js";
import { planRequestTopics } from "#cli/presentation/plan-requests.js";

function object(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) throw new Error("Expected an object");
  return value;
}

function outputFrom(write: { mock: { calls: string[][] } }): Record<string, unknown> {
  return object(JSON.parse(write.mock.calls[0][0]));
}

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
      .toThrow("only supported with matlas tests run --gate ID");
    expect(() => parseTestingArguments(["verify", "--gate", "release", "--force"]))
      .toThrow("only supported with matlas tests run --gate ID");
  });

  it("rejects duplicate and unknown selectors before invoking a runner", () => {
    expect(() => parseTestingArguments(["run", "--suite", "unit", "--suite", "e2e"])).toThrow("only be specified once");
    expect(() => parseTestingArguments(["inspect", "--layout", "legacy"])).toThrow("Unknown matlas tests");
  });

  it.each([
    ["inspect", ["--suite", "unit"], "--suite"],
    ["discover", ["--suite", "unit", "--gate", "release"], "--gate"],
    ["run", ["--suite", "unit", "--evidence", "run.json"], "--evidence"],
    ["verify", ["--gate", "release", "--suite", "unit"], "--suite"],
    ["import", ["--evidence", "run.json", "--gate", "release"], "--gate"],
  ])("rejects selectors that %s cannot honor", (operation, args, flag) => {
    expect(() => parseTestingArguments([operation, ...args])).toThrow(`does not accept ${flag}`);
  });

  it("prints the shared versioned schema without reading repository configuration", async () => {
    const write = vi.fn<(line: string) => void>();
    const loadConfig = vi.fn(() => { throw new Error("must not read config"); });
    const result = await runTestingCommand({ repositoryRoot: "/missing", forwarded: ["schema"], write, loadConfig });
    const output = outputFrom(write);
    expect(loadConfig).not.toHaveBeenCalled();
    expect(result.exitCode).toBe(0);
    expect(output.apiVersion).toBe("monoatlas.testing-schema/v1");
    expect(output.configField).toBe("testingSystem");
    expect(output.schema).toEqual(testingSystemConfigSchema);
    expect(object(output.schema).required).toEqual(["apiVersion", "convention", "owners", "suites", "gates", "requirements", "quarantine", "deviations"]);
  });

  it("prints complete JavaScript and technical bridge examples plus the required tooling.testing relation", async () => {
    const write = vi.fn<(line: string) => void>();
    const loadConfig = vi.fn(() => { throw new Error("must not read config"); });
    await runTestingCommand({ repositoryRoot: "/missing", forwarded: ["example"], write, loadConfig });
    const output = outputFrom(write);
    expect(loadConfig).not.toHaveBeenCalled();
    expect(output.apiVersion).toBe("monoatlas.testing-example/v1");
    const profiles = object(output.profiles);
    expect(Object.keys(profiles)).toEqual(["javascript-typescript", "vitest-policy", "execution-policy", "technical-bridge"]);
    for (const [name, expected] of Object.entries(testingExamples)) {
      const profile = profiles[name];
      const configuration = object(object(profile).configuration);
      expect(configuration.testingSystem).toMatchObject({ apiVersion: name === "vitest-policy"
        ? "monoatlas.testing-system/v2" : name === "execution-policy" ? "monoatlas.testing-system/v3" : "monoatlas.testing-system/v1", convention: "owner-mirror/v1" });
      expect(configuration.testingSystem).toEqual(expected.testingSystem);
      expect(validateTestingSystemConfig(expected.testingSystem)).toEqual([]);
      expect(object(configuration.tooling).testing).toMatchObject({ packages: null, roots: expect.any(Array), filePatterns: expect.any(Array), externalPatterns: expect.any(Array), supportPatterns: expect.any(Array) });
      expect(resolveRepositoryConfig(configuration, "/example").model.apiVersion).toBe("monoatlas.repository-model/v1");
    }
    expect(object(profiles["vitest-policy"]).configuration).toMatchObject({
      testingSystem: { vitestPolicy: { scope: "all-managed-vitest", execution: { isolate: true, pool: "forks" } },
        suites: [{ runner: "vitest" }], gates: [{ id: "ci" }] },
    });
    expect(object(profiles["technical-bridge"]).configuration).toMatchObject({
      technical: { python: { workspaceId: "python-tools", language: "python" } },
      workspaces: { "python-tools": { manifest: null } },
    });
    const incomplete = structuredClone(object(object(profiles["javascript-typescript"]).configuration));
    delete object(incomplete.tooling).testing;
    expect(() => resolveRepositoryConfig(incomplete, "/example")).toThrow(/tooling\.testing/);
    const incompleteDeclaration = structuredClone(object(object(profiles["javascript-typescript"]).configuration));
    delete object(incompleteDeclaration.testingSystem).suites;
    expect(() => resolveRepositoryConfig(incompleteDeclaration, "/example")).toThrow(/testingSystem\.suites/);
  });

  it("documents the configure-testing-system planner and a real request shape", () => {
    const { examples } = planRequestTopics["configure-testing-system"];
    if (!Array.isArray(examples)) throw new Error("Expected inline examples");
    const request = examples[0];
    expect(object(request.testingSystem).apiVersion).toBe("monoatlas.testing-system/v1");
    expect(object(request.classifications)[0]).toMatchObject({ level: "unit", targets: [{ owner: "repository" }] });
  });

  it("keeps inspect read-only and maps statuses to the documented gate exit codes", async () => {
    const inspect = vi.fn(() => Promise.resolve({ status: "ready", system: { suites: [] } }));
    const write = vi.fn<(line: string) => void>();
    const result = await runTestingCommand({ repositoryRoot: "/repo", forwarded: ["inspect"], write,
      loadConfig: () => ({ parsed: { testingSystem: { apiVersion: "monoatlas.testing-system/v1" } } }),
      api: { inspect } });

    expect(inspect).toHaveBeenCalledWith({ root: "/repo", config: { testingSystem: { apiVersion: "monoatlas.testing-system/v1" } } });
    expect(result.exitCode).toBe(0);
    expect(outputFrom(write).status).toBe("ready");
  });

  it("passes the selected file only to inspection", async () => {
    const inspect = vi.fn(() => Promise.resolve({ status: "observed", exitCode: 0, files: [] }));
    await runTestingCommand({ repositoryRoot: "/repo", forwarded: ["inspect", "--file", "tests/a.unit.test.ts"],
      write: vi.fn(), loadConfig: () => ({ parsed: {} }), api: { inspect } });
    expect(inspect).toHaveBeenCalledWith({ root: "/repo", config: {}, filename: "tests/a.unit.test.ts" });
    expect(() => parseTestingArguments(["run", "--suite", "a", "--file", "x"])).toThrow("does not accept");
  });

  it("reports the v2 requirements separately from the last execution evidence", async () => {
    const inspect = vi.fn(() => Promise.resolve({ status: "observed", exitCode: 0, files: [],
      system: testingExamples["vitest-policy"].testingSystem, vitestExecutionPolicy: { status: "insufficient" } }));
    const write = vi.fn<(line: string) => void>();
    await runTestingCommand({ repositoryRoot: "/repo", forwarded: ["inspect"], format: "text", write,
      loadConfig: () => ({ parsed: {} }), api: { inspect } });
    expect(write.mock.calls[0][0]).toContain("Vitest policy: all-managed-vitest (v2)");
    expect(write.mock.calls[0][0]).toContain("Vitest execution evidence: insufficient");
    expect(write.mock.calls[0][0]).toContain("Test execution: not-run");
  });

  it("includes every static limitation and suite in full text inspection", async () => {
    const inspect = vi.fn(() => Promise.resolve({
      status: "observed", exitCode: 0, files: [],
      static: { limitations: Array.from({ length: 4 }, (_, index) => `limitation-${index + 1}`) },
      system: { suites: Array.from({ length: 13 }, (_, index) => ({ id: `suite-${index + 1}`, owner: "repository", runner: "node-test" })) },
    }));
    const write = vi.fn<(line: string) => void>();
    const args = { repositoryRoot: "/repo", forwarded: ["inspect"], format: "text" as const, write,
      loadConfig: () => ({ parsed: {} }), api: { inspect } };

    await runTestingCommand(args);
    expect(write.mock.calls[0][0]).toContain("1 more static limitations");
    expect(write.mock.calls[0][0]).not.toContain("Suite suite-13");

    await runTestingCommand({ ...args, full: true });
    expect(write.mock.calls[1][0]).toContain("LIMITATION: limitation-4");
    expect(write.mock.calls[1][0]).toContain("Suite suite-13");
    expect(write.mock.calls[1][0]).not.toContain("more static limitations");
  });

  it.each([
    ["passed", 0], ["violations", 1], ["execution-error", 2], ["insufficient", 3],
  ])("maps %s to exit code %d", async (status, exitCode) => {
    const run = vi.fn(() => Promise.resolve({ status }));
    const result = await runTestingCommand({ repositoryRoot: "/repo", forwarded: ["run", "--suite", "unit"], write: vi.fn(),
      loadConfig: () => ({ parsed: {} }), api: { run } });
    expect(result.exitCode).toBe(exitCode);
  });

  it("passes gate force, progress callback and cancellation signal to the testing API", async () => {
    const controller = new AbortController();
    const stderr = vi.fn<(message: string) => void>();
    const run = vi.fn(({ onProgress }: { onProgress?: (event: { phase: string; status?: string; suiteId?: string; variantId?: string; shard?: string | number }) => void }) => {
      if (!onProgress) throw new Error("Expected progress callback");
      onProgress({ phase: "measurement", status: "started" });
      onProgress({ phase: "runner", status: "started", suiteId: "unit", variantId: "linux", shard: 2 });
      onProgress({ phase: "shard", suiteId: "unit", variantId: "linux", shard: 2 });
      onProgress({ phase: "runner", status: "completed", suiteId: "unit", variantId: "linux", shard: 2 });
      onProgress({ phase: "shard", suiteId: "unit", variantId: "linux", shard: 2 });
      return Promise.resolve({ status: "passed" });
    });
    await runTestingCommand({ repositoryRoot: "/repo", forwarded: ["run", "--gate", "release", "--force"],
      write: vi.fn(), stderr, signal: controller.signal, loadConfig: () => ({ parsed: {} }), api: { run } });

    expect(run).toHaveBeenCalledWith(expect.objectContaining({
      root: "/repo", config: {}, gate: "release", force: true, signal: controller.signal,
      onProgress: expect.any(Function),
    }));
    expect(stderr.mock.calls.flat()).toEqual([
      "MonoAtlas tests run: starting release",
      "MonoAtlas tests run: runner unit linux 2",
      "MonoAtlas tests run: shard unit linux 2",
    ]);
  });

  it("names the missing observation and explains how to refresh the selected gate", async () => {
    const verify = vi.fn(() => Promise.resolve({ status: "insufficient", exitCode: 3, vitestExecutionPolicy: { findings: [
      { ruleId: "TEST-053", suiteId: "client", variantId: "dom", shard: "default", status: "unavailable",
        expected: "jsdom", reason: "missing-module-environment" },
    ] } }));
    const write = vi.fn();
    await runTestingCommand({ repositoryRoot: "/repo", forwarded: ["verify", "--gate", "release"], format: "text", write,
      loadConfig: () => ({ parsed: {} }), api: { verify } });
    expect(write.mock.calls[0][0]).toContain("TEST-053 client/dom shard default at .monoatlas/config.yaml: missing-module-environment. Expected jsdom, observed unknown.");
    expect(write.mock.calls[0][0]).toContain("matlas tests run --gate release and then matlas tests verify --gate release");
  });

  it("renders TEST-032 denominator and preflight gaps in both text and JSON", async () => {
    const findings = [
      { ruleId: "TEST-032", suiteId: "client", variantId: "unit", status: "unavailable", passed: null,
        missing: ["preflight:TEST_RUNNER_PREFLIGHT"],
        message: "Coverage denominator evidence is unavailable because runner preflight failed: TEST_RUNNER_PREFLIGHT." },
      { ruleId: "TEST-032", suiteId: "server", variantId: "unit", status: "violation", passed: false,
        missing: ["src/unreported.ts"],
        message: "Coverage denominator is incomplete. Missing production coverage evidence: src/unreported.ts." },
    ];
    const missingMessageDiagnostic = { ruleId: "TEST-032", severity: "error" };
    const verify = vi.fn(() => Promise.resolve({ status: "insufficient", exitCode: 3, gateId: "ci", findings,
      diagnostics: [missingMessageDiagnostic] }));
    const jsonWrite = vi.fn<(line: string) => void>();
    await runTestingCommand({ repositoryRoot: "/repo", forwarded: ["verify", "--gate", "ci"], write: jsonWrite,
      loadConfig: () => ({ parsed: {} }), api: { verify } });
    expect(outputFrom(jsonWrite).findings).toEqual(findings);

    const textWrite = vi.fn<(line: string) => void>();
    await runTestingCommand({ repositoryRoot: "/repo", forwarded: ["verify", "--gate", "ci"], format: "text", write: textWrite,
      loadConfig: () => ({ parsed: {} }), api: { verify } });
    expect(textWrite.mock.calls[0][0]).toContain("TEST-032 client/unit unavailable: Coverage denominator evidence is unavailable because runner preflight failed");
    expect(textWrite.mock.calls[0][0]).toContain("TEST-032 server/unit violation: Coverage denominator is incomplete. Missing production coverage evidence: src/unreported.ts.");
    expect(textWrite.mock.calls[0][0]).toContain("error TEST-032: No detail reported.");
    expect(textWrite.mock.calls[0][0]).not.toContain("undefined");
  });

  it("explains a gate verification failure in text", async () => {
    const verify = vi.fn(() => Promise.resolve({ status: "configuration-error", exitCode: 2, reasons: ["unknown-gate"] }));
    const write = vi.fn<(line: string) => void>();
    await runTestingCommand({ repositoryRoot: "/repo", forwarded: ["verify", "--gate", "release"], format: "text", write,
      loadConfig: () => ({ parsed: {} }), api: { verify } });
    expect(write.mock.calls[0][0]).toBe("MonoAtlas tests verify: configuration-error\nGate: release\nReason: unknown-gate");
  });

  it("imports evidence as parsed data and never interprets its fields as commands", async () => {
    const importEvidence = vi.fn(({ evidence }: { evidence?: unknown }) => Promise.resolve({ status: "insufficient", evidence }));
    const write = vi.fn<(line: string) => void>();
    const result = await runTestingCommand({ repositoryRoot: process.cwd(), forwarded: ["import", "--evidence", "package.json"], write,
      loadConfig: () => ({ parsed: {} }), api: { import: importEvidence } });
    expect(importEvidence).toHaveBeenCalledWith({ root: process.cwd(), config: {}, evidence: expect.objectContaining({ name: "monoatlas-workspace" }) });
    expect(result.exitCode).toBe(3);
  });

  it("reports an unreadable evidence file as a configuration failure", async () => {
    const importEvidence = vi.fn();
    const write = vi.fn<(line: string) => void>();
    const result = await runTestingCommand({ repositoryRoot: process.cwd(), forwarded: ["import", "--evidence", "no-such-evidence.json"], write,
      loadConfig: () => ({ parsed: {} }), api: { import: importEvidence } });
    expect(importEvidence).not.toHaveBeenCalled();
    expect(result.exitCode).toBe(2);
  });
});
