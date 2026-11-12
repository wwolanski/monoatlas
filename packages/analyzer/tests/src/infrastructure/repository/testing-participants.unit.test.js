import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { evaluateTestingParticipants } from "#src/domain/architecture/testing-participants.js";
import { inspectTestingParticipants } from "#src/infrastructure/repository/testing-participants.js";

const roots = [];
function fixture(source) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-participants-"));
  roots.push(root);
  const filename = "apps/client/tests/integration/flow.integration.test.ts";
  const absolute = path.join(root, filename);
  fs.mkdirSync(path.dirname(absolute), { recursive: true });
  fs.writeFileSync(absolute, source);
  const system = {
    owners: [
      { owner: "application:client", root: "apps/client", sourceRoots: ["apps/client/src"], testRoot: "apps/client/tests" },
      { owner: "application:catalog", root: "apps/catalog", sourceRoots: ["apps/catalog/src"], testRoot: "apps/catalog/tests" },
    ],
    suites: [{ id: "client-integration", owner: "application:client", kind: "integration", cwd: "apps/client",
      files: { include: ["apps/client/tests/**/*.integration.test.ts"], exclude: [] }, participants: [] }],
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
    const graph = { edges: [{ path: filename, specifier: "@example/catalog", toOwner: { kind: "application", applicationId: "catalog" } }] };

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
    const graph = { edges: [{ path: filename, specifier: "@example/catalog", toOwner: { kind: "application", applicationId: "catalog" } }] };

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
      'spawn(process.execPath, ["../catalog/src/server.js"]);',
      "",
    ].join("\n"));
    system.suites[0].participants = [{ owner: "application:catalog", kind: "real" }];

    const inspected = inspectTestingParticipants({ root, system, files: [file], graph: { edges: [] } });
    const result = evaluateTestingParticipants(system, { files: [file], ...inspected });

    expect(inspected.observations).toMatchObject([{ owner: "application:catalog", kind: "real" }]);
    expect(result.findings[0]).toMatchObject({ ruleId: "TEST-025", status: "passed" });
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
