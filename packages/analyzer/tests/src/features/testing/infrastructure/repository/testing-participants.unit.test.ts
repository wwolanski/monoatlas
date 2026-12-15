import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { evaluateTestingParticipants } from "#src/features/testing/domain/testing-participants.js";
import { inspectTestingParticipants } from "#src/features/testing/infrastructure/repository/testing-participants.js";

const roots: string[] = [];
function fixture(source: string) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-participants-"));
  roots.push(root);
  const filename = "apps/client/tests/integration/flow.integration.test.ts";
  const absolute = path.join(root, filename);
  fs.mkdirSync(path.dirname(absolute), { recursive: true });
  fs.writeFileSync(absolute, source);
  const system = {
    owners: [
      { owner: "application:client", root: "apps/client", sourceRoots: ["apps/client/src"], testRoot: "apps/client/tests" },
      { owner: "application:catalog", root: "apps/catalog", sourceRoots: ["apps/catalog/src"], testRoot: "apps/catalog/tests" },
    ] as { owner: string; root: string; sourceRoots: string[]; testRoot: string; workspaceId?: string }[],
    suites: [{ id: "client-integration", owner: "application:client", kind: "integration", cwd: "apps/client",
      files: { include: ["apps/client/tests/**/*.integration.test.ts"], exclude: [] }, participants: [] as { owner: string; kind: "real" | "mock" }[] }],
  };
  const file = { path: filename, owner: "application:client", level: "integration", assignedSuites: ["client-integration"] };
  return { root, filename, system, file };
}

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("TEST-025 recognized participant facts", () => {
  it("reports a recognized mock that contradicts a declared real participant", () => {
    const { root, filename, system, file } = fixture([
      'import { vi as mocker } from "vitest";',
      'import { catalogClient } from "@example/catalog";',
      'mocker.mock("@example/catalog");',
      "void catalogClient;",
      "",
    ].join("\n"));
    system.suites[0].participants = [{ owner: "application:catalog", kind: "real" }];
    const graph = { edges: [
      { path: filename, fromWorkspaceId: "client-workspace", host: "browser", specifier: "@example/client-host", status: "builtin" },
      { path: "apps/client/src/catalog-bridge.ts", fromWorkspaceId: "client-workspace", host: "browser",
        status: "resolved", target: "apps/catalog/src/index.ts", specifier: "@example/catalog",
        toOwner: { kind: "application", applicationId: "catalog" } },
    ] };

    const inspected = inspectTestingParticipants({ root, system, files: [file], graph });
    const result = evaluateTestingParticipants(system, { files: [file], ...inspected });

    expect(inspected.observations.map(({ owner, kind }) => ({ owner, kind }))).toEqual([{ owner: "application:catalog", kind: "mock" }]);
    expect(result.findings[0]).toMatchObject({ ruleId: "TEST-025", status: "violation", file: filename });
  });

  it("accepts a recognized mock that matches the declared participant", () => {
    const { root, filename, system, file } = fixture([
      'import { vi } from "vitest";',
      'import { catalogClient } from "@example/catalog";',
      'vi.mock("@example/catalog");',
      "void catalogClient;",
      "",
    ].join("\n"));
    system.suites[0].participants = [{ owner: "application:catalog", kind: "mock" }];
    const graph = { edges: [
      { path: filename, fromWorkspaceId: "client-workspace", host: "browser", specifier: "@example/client-host", status: "builtin" },
      { path: "apps/client/src/catalog-bridge.ts", fromWorkspaceId: "client-workspace", host: "browser",
        status: "resolved", target: "apps/catalog/src/index.ts", specifier: "@example/catalog",
        toOwner: { kind: "application", applicationId: "catalog" } },
    ] };

    const inspected = inspectTestingParticipants({ root, system, files: [file], graph });
    const result = evaluateTestingParticipants(system, { files: [file], ...inspected });

    expect(result.findings[0]).toMatchObject({ ruleId: "TEST-025", status: "passed" });
  });

  it("keeps a dynamic fetch participant unknown", () => {
    const { root, system, file } = fixture("fetch(process.env.SERVICE_URL);\n");
    system.suites[0].participants = [{ owner: "application:catalog", kind: "real" }];

    const inspected = inspectTestingParticipants({ root, system, files: [file], graph: { edges: [] } });
    const result = evaluateTestingParticipants(system, { files: [file], ...inspected });

    expect(result.findings[0]).toMatchObject({ ruleId: "TEST-025", status: "unknown" });
    expect(inspected.limitations.some(({ reason }) => reason.includes("dynamic URL"))).toBe(true);
  });

  it("keeps distinct unresolved causes and their call sites alongside partial participant evidence", () => {
    const { root, system, file } = fixture([
      'import { fork } from "node:child_process";',
      'import { vi } from "vitest";',
      'fork("../catalog/src/server.js");',
      'vi.mock(target);',
      'fork(entry);',
      'vi.mock(anotherTarget);',
    ].join("\n"));
    system.suites[0].participants = [{ owner: "application:catalog", kind: "real" }, { owner: "application:other", kind: "mock" }];

    const inspected = inspectTestingParticipants({ root, system, files: [file] });
    const result = evaluateTestingParticipants(system, { files: [file], ...inspected });

    expect(result.findings).toMatchObject([{ status: "unknown", line: 4, column: 1,
      observed: [{ owner: "application:catalog", kind: "real" }] }]);
    expect(result.findings[0].reason).toContain("module target. (4:1, 6:1)");
    expect(result.findings[0].reason).toContain("workspace entrypoint. (5:1)");
  });

  it("does not treat a mocked Node builtin as an unresolved workspace participant", () => {
    const { root, system, file, filename } = fixture([
      'import { vi } from "vitest";',
      'import { spawn } from "node:child_process";',
      'vi.mock("node:child_process");',
      "void spawn;",
      "",
    ].join("\n"));
    const graph = { edges: [{ path: filename, fromWorkspaceId: "client-workspace", host: "node",
      specifier: "node:child_process", status: "builtin" }] };

    const inspected = inspectTestingParticipants({ root, system, files: [file], graph });
    const result = evaluateTestingParticipants(system, { files: [file], ...inspected });

    expect(result.findings).toEqual([]);
    expect(inspected.limitations.filter(({ unknown }) => unknown === true)).toEqual([]);
  });

  it("recognizes builtin mocks without a matching import and retains unknown module targets", () => {
    const { root, system, file } = fixture([
      'import { vi } from "vitest";',
      'vi.mock("node:child_process");',
      'vi.mock("node:no-such-module");',
    ].join("\n"));
    const { limitations } = inspectTestingParticipants({ root, system, files: [file], graph: { edges: [] } });
    expect(limitations).toMatchObject([{ unknown: true, reason: expect.stringContaining("node:no-such-module") }]);
  });

  it("distinguishes globalThis.process from a locally shadowed process host", () => {
    const { root, system, file } = fixture([
      'import { spawnSync } from "node:child_process";',
      'spawnSync(globalThis.process.execPath, ["../catalog/src/server.js"]);',
      'function start(globalThis) { spawnSync(globalThis.process.execPath, ["../catalog/src/server.js"]); }',
    ].join("\n"));
    const inspected = inspectTestingParticipants({ root, system, files: [file], graph: { edges: [] } });
    expect(inspected.observations).toMatchObject([{ owner: "application:catalog", kind: "real", evidence: { line: 2 } }]);
    expect(inspected.limitations).toMatchObject([{ unknown: true }]);
  });

  it("ignores fetch, mock and process calls whose imported names are shadowed", () => {
    const { root, system, file } = fixture([
      'import { vi } from "vitest";',
      'import { spawn } from "node:child_process";',
      "function localCalls(fetch, vi, spawn) {",
      '  fetch(process.env.SERVICE_URL);',
      '  vi.mock("@example/catalog");',
      '  spawn(process.execPath, ["../catalog/src/server.js"]);',
      "}",
      "",
    ].join("\n"));

    const inspected = inspectTestingParticipants({ root, system, files: [file], graph: { edges: [] } });

    expect(inspected.limitations.filter(({ unknown }) => unknown === true)).toEqual([]);
    expect(inspected.observations).toEqual([]);
  });

  it("keeps a mock target unknown when workspace edges disagree on its owner", () => {
    const { root, filename, system, file } = fixture([
      'import { vi } from "vitest";',
      'vi.mock("@example/catalog");',
      "",
    ].join("\n"));
    system.suites[0].participants = [{ owner: "application:catalog", kind: "mock" }];
    const graph = { edges: [
      { path: filename, fromWorkspaceId: "client-workspace", host: "browser", specifier: "@example/client-host", status: "builtin" },
      { path: "apps/client/src/catalog-bridge.ts", fromWorkspaceId: "client-workspace", host: "browser", status: "resolved", target: "apps/catalog/src/index.ts",
        specifier: "@example/catalog", toOwner: { kind: "application", applicationId: "catalog" } },
      { path: "apps/client/src/catalog-alias.ts", fromWorkspaceId: "client-workspace", host: "browser", status: "resolved", target: "apps/other/src/catalog.ts",
        specifier: "@example/catalog", toOwner: { kind: "application", applicationId: "other" } },
      { path: "apps/other/src/catalog-bridge.ts", fromWorkspaceId: "other-workspace", host: "browser", status: "resolved", target: "apps/other/src/catalog.ts",
        specifier: "@example/catalog", toOwner: { kind: "application", applicationId: "other" } },
    ] };
    system.owners.push({ owner: "application:other", root: "apps/other", workspaceId: "other-workspace",
      sourceRoots: ["apps/other/src"], testRoot: "apps/other/tests" });

    const inspected = inspectTestingParticipants({ root, system, files: [file], graph });
    const result = evaluateTestingParticipants(system, { files: [file], ...inspected });

    expect(inspected.observations).toEqual([]);
    expect(result.findings[0]).toMatchObject({ ruleId: "TEST-025", status: "unknown", file: filename });
  });

  it("does not borrow a mock resolution from another workspace with the same alias", () => {
    const { root, filename, system, file } = fixture([
      'import { vi } from "vitest";',
      'vi.mock("@example/catalog");',
      "",
    ].join("\n"));
    system.suites[0].participants = [{ owner: "application:catalog", kind: "mock" }];
    const graph = { edges: [
      { path: filename, fromWorkspaceId: "client-workspace", host: "browser", specifier: "@example/client-host", status: "builtin" },
      { path: "apps/other/src/catalog-bridge.ts", fromWorkspaceId: "other-workspace", host: "browser", status: "resolved",
        target: "apps/catalog/src/index.ts", specifier: "@example/catalog", toOwner: { kind: "application", applicationId: "catalog" } },
    ] };

    const inspected = inspectTestingParticipants({ root, system, files: [file], graph });
    const result = evaluateTestingParticipants(system, { files: [file], ...inspected });

    expect(inspected.observations).toEqual([]);
    expect(result.findings[0]).toMatchObject({ ruleId: "TEST-025", status: "unknown", file: filename });
  });

  it("does not count same-owner mocks as external participants or hide a mixed external participant", () => {
    const { root, filename, system, file } = fixture([
      'import { vi } from "vitest";',
      'vi.mock("@example/client-internal");',
      'vi.mock("@example/catalog");',
      "",
    ].join("\n"));
    system.suites[0].participants = [{ owner: "application:catalog", kind: "mock" }];
    const graph = { edges: [
      { path: filename, fromWorkspaceId: "client-workspace", host: "browser", specifier: "@example/client-host", status: "builtin" },
      { path: filename, fromWorkspaceId: "client-workspace", host: "browser", status: "resolved", specifier: "@example/client-internal",
        target: "apps/client/src/internal.ts", toOwner: { kind: "application", applicationId: "client" } },
      { path: "apps/client/src/catalog-bridge.ts", fromWorkspaceId: "client-workspace", host: "browser", status: "resolved",
        target: "apps/catalog/src/index.ts", specifier: "@example/catalog", toOwner: { kind: "application", applicationId: "catalog" } },
    ] };

    const inspected = inspectTestingParticipants({ root, system, files: [file], graph });
    const result = evaluateTestingParticipants(system, { files: [file], ...inspected });

    expect(inspected.observations.map(({ owner, kind }) => ({ owner, kind }))).toEqual([{ owner: "application:catalog", kind: "mock" }]);
    expect(result.findings[0]).toMatchObject({ ruleId: "TEST-025", status: "passed" });
  });

  it("does not treat a correct scenario header or dependency import as runtime proof", () => {
    const { root, filename, system, file } = fixture([
      'import { catalogClient } from "@example/catalog";',
      "void catalogClient;",
      "",
    ].join("\n"));
    system.suites[0].participants = [{ owner: "application:catalog", kind: "real" }];
    const graph = { edges: [{ path: filename, specifier: "@example/catalog", toOwner: { kind: "application", applicationId: "catalog" } }] };

    const inspected = inspectTestingParticipants({ root, system, files: [file], graph });
    const result = evaluateTestingParticipants(system, { files: [file], ...inspected });

    expect(result.findings).toEqual([]);
    expect(inspected.capability).toBe("partial");
  });

  it("recognizes a real workspace process entrypoint from a literal child-process call", () => {
    const { root, system, file } = fixture([
      'import { spawn } from "node:child_process";',
      'const identity = <T>(value: T) => value;',
      'spawn(process.execPath, ["../catalog/src/server.js"]);',
      'void identity;',
      "",
    ].join("\n"));
    system.suites[0].participants = [{ owner: "application:catalog", kind: "real" }];

    const inspected = inspectTestingParticipants({ root, system, files: [file], graph: { edges: [] } });
    const result = evaluateTestingParticipants(system, { files: [file], ...inspected });

    expect(inspected.observations).toMatchObject([{ owner: "application:catalog", kind: "real" }]);
    expect(result.findings[0]).toMatchObject({ ruleId: "TEST-025", status: "passed" });
  });

  it.each([
    'spawn("echo", ["../catalog/src/server.js"]);',
    'spawn(process.execPath, ["-e", "", "../catalog/src/server.js"]);',
    'fork();',
  ])("keeps a process participant unknown for %s", (call) => {
    const { root, system, file } = fixture(`import { spawn, fork } from "node:child_process";\n${call}\n`);

    const inspected = inspectTestingParticipants({ root, system, files: [file], graph: { edges: [] } });

    expect(inspected.observations).toEqual([]);
    expect(inspected.limitations).toMatchObject([{ unknown: true }]);
  });

  it("resolves a constant fileURLToPath fixture entrypoint to its owning application", () => {
    const { root, system, file } = fixture([
      'import { fork as startServerProcess } from "node:child_process";',
      'import { fileURLToPath } from "node:url";',
      'function startServer() {',
      '  const fixturePath = fileURLToPath(new URL("../../../catalog/tests/fixtures/server.mts", import.meta.url));',
      '  return startServerProcess(fixturePath, { cwd: process.env.TEST_CWD });',
      '}',
      "",
    ].join("\n"));
    system.suites[0].participants = [{ owner: "application:catalog", kind: "real" }];
    fs.mkdirSync(path.join(root, "apps/catalog/tests/fixtures"), { recursive: true });
    fs.writeFileSync(path.join(root, "apps/catalog/tests/fixtures/server.mts"), "export {};\n");

    const inspected = inspectTestingParticipants({ root, system, files: [file], graph: { edges: [] } });
    const result = evaluateTestingParticipants(system, { files: [file], ...inspected });

    expect(inspected.observations).toMatchObject([{ owner: "application:catalog", kind: "real" }]);
    expect(result.findings[0]).toMatchObject({ ruleId: "TEST-025", status: "passed" });
  });

  it("resolves a relative child cwd from the suite working directory", () => {
    const { root, system, file } = fixture([
      'import { spawn } from "node:child_process";',
      'spawn(process.execPath, ["src/server.js"], { cwd: "../catalog" });',
      "",
    ].join("\n"));
    system.suites[0].participants = [{ owner: "application:catalog", kind: "real" }];
    fs.mkdirSync(path.join(root, "apps/catalog/src"), { recursive: true });
    fs.writeFileSync(path.join(root, "apps/catalog/src/server.js"), "export {};\n");

    const inspected = inspectTestingParticipants({ root, system, files: [file], graph: { edges: [] } });
    const result = evaluateTestingParticipants(system, { files: [file], ...inspected });

    expect(inspected.observations).toMatchObject([{ owner: "application:catalog", kind: "real" }]);
    expect(result.findings[0]).toMatchObject({ ruleId: "TEST-025", status: "passed" });
  });

  it("keeps a process participant unknown when its entrypoint is dynamic", () => {
    const { root, system, file } = fixture([
      'import { fork } from "node:child_process";',
      'const fixturePath = process.env.TEST_FIXTURE;',
      'fork(fixturePath);',
      "",
    ].join("\n"));
    system.suites[0].participants = [{ owner: "application:catalog", kind: "real" }];

    const inspected = inspectTestingParticipants({ root, system, files: [file], graph: { edges: [] } });
    const result = evaluateTestingParticipants(system, { files: [file], ...inspected });

    expect(inspected.observations).toEqual([]);
    expect(result.findings[0]).toMatchObject({ ruleId: "TEST-025", status: "unknown" });
  });

  it("keeps a process participant unknown when its cwd is dynamic", () => {
    const { root, system, file } = fixture([
      'import { fork } from "node:child_process";',
      'fork("../catalog/src/server.js", [], { cwd: process.env.TEST_CWD });',
      "",
    ].join("\n"));
    system.suites[0].participants = [{ owner: "application:catalog", kind: "real" }];

    const inspected = inspectTestingParticipants({ root, system, files: [file], graph: { edges: [] } });
    const result = evaluateTestingParticipants(system, { files: [file], ...inspected });

    expect(inspected.observations).toEqual([]);
    expect(result.findings[0]).toMatchObject({ ruleId: "TEST-025", status: "unknown" });
  });

  it("keeps a relative process entrypoint unknown when options use computed keys", () => {
    const { root, system, file } = fixture([
      'import { fork } from "node:child_process";',
      'const optionName = "cwd";',
      'fork("../catalog/src/server.js", [], { [optionName]: process.env.TEST_CWD });',
      "",
    ].join("\n"));
    system.suites[0].participants = [{ owner: "application:catalog", kind: "real" }];

    const inspected = inspectTestingParticipants({ root, system, files: [file], graph: { edges: [] } });
    const result = evaluateTestingParticipants(system, { files: [file], ...inspected });

    expect(inspected.observations).toEqual([]);
    expect(result.findings[0]).toMatchObject({ ruleId: "TEST-025", status: "unknown" });
  });

  it("treats a repository script child process as harness tooling, not a runtime participant", () => {
    const { root, system, file } = fixture([
      'import { spawn } from "node:child_process";',
      'spawn(process.execPath, ["../../scripts/prepare-fixture.mjs"]);',
      "",
    ].join("\n"));
    system.owners.push({ owner: "repository", root: ".", sourceRoots: ["scripts"], testRoot: "tests" });

    const inspected = inspectTestingParticipants({ root, system, files: [file], graph: { edges: [] } });
    const result = evaluateTestingParticipants(system, { files: [file], ...inspected });

    expect(inspected.observations).toEqual([]);
    expect(result.findings).toEqual([]);
    expect(inspected.limitations.some(({ unknown }) => unknown === true)).toBe(false);
  });
});
