import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { formatDiagnostic } from "#src/features/diagnostics/domain/diagnostic.js";
import { checkTestingSystem } from "#src/features/testing/infrastructure/repository/testing-system.js";

type TestOwner = {
  owner: string; sourceRoots: string[]; testRoot: string; management: string; reason: string | null;
  sourceRootKinds?: Record<string, "directory" | "file">; generatedSourceRoots?: string[];
};
type TestApplication = {
  id: string; workspaceId: string; root: string; units?: { id: string; path: string }[];
  rules?: Record<string, { severity?: string; exceptions?: string[]; options?: Record<string, unknown> }>;
};

function required<T>(value: T | null | undefined): T {
  if (value == null) throw new Error("Missing testing-system fixture or result");
  return value;
}

function evidenceField(evidence: unknown, key: string) {
  if (typeof evidence !== "object" || evidence === null) return undefined;
  const value: unknown = Reflect.get(evidence, key);
  return typeof value === "string" ? value : undefined;
}

const roots: string[] = [];
function repository() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-testing-system-"));
  roots.push(root);
  return root;
}

function write(root: string, filename: string, source: string) {
  const destination = path.join(root, filename);
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.writeFileSync(destination, source);
}

function config({ include = ["apps/client/tests/**/*.unit.test.ts", "apps/client/tests/**/*.integration.test.ts", "apps/client/tests/**/*.e2e.test.ts"] } = {}) {
  return {
    model: {
      apiVersion: "monoatlas.repository-model/v1",
      workspaces: { client: { root: "apps/client" } } as Record<string, { root: string }>,
      applications: [{ id: "client", workspaceId: "client", root: "apps/client",
        units: [{ id: "orders", path: "apps/client/src/features/orders" }] }] as TestApplication[],
      packages: [], technical: [],
    },
    tooling: { rules: {} } as { rules: Record<string, unknown>; ignores?: string[] },
    testingSystem: {
      apiVersion: "monoatlas.testing-system/v1", convention: "owner-mirror/v1",
      owners: [
        { owner: "repository", sourceRoots: ["scripts"], testRoot: "tests", management: "managed", reason: null },
        { owner: "application:client", sourceRoots: ["src"], testRoot: "tests", management: "managed", reason: null },
      ] as TestOwner[],
      suites: [{ id: "client-tests", owner: "application:client", kind: "unit", runner: "vitest", runnerVersion: "5.1.2",
        cwd: "apps/client", config: null, files: { include, exclude: [] }, timeoutMs: 30_000, environment: "node",
        participants: [] as { owner: string; kind: "real" | "mock" }[], variants: [{ id: "linux", required: true, project: null, platform: "linux", shards: ["all"] }], prerequisites: [],
        coverage: { mode: "none", metrics: [], thresholds: {}, include: [], exclude: [] } }],
      gates: [], requirements: [], quarantine: [],
    },
  };
}

function serverConfig({ includeCatalog = false, catalogEntrypoints }: { includeCatalog?: boolean; catalogEntrypoints?: string[] } = {}) {
  const include = ["apps/api/tests/integration/**/*.integration.test.ts"];
  const input = config({ include });
  input.model.workspaces = { api: { root: "apps/api" } };
  input.model.applications = [{ id: "api", workspaceId: "api", root: "apps/api",
    units: [{ id: "notes", path: "apps/api/src/modules/notes" }] }];
  input.testingSystem.owners = [
    { owner: "application:api", sourceRoots: ["src"], testRoot: "tests", management: "managed", reason: null },
  ];
  if (includeCatalog) {
    input.model.workspaces.catalog = { root: "apps/catalog" };
    input.model.applications.push({ id: "catalog", workspaceId: "catalog", root: "apps/catalog",
      units: [{ id: "catalog", path: "apps/catalog/src/features/catalog" }],
      ...(catalogEntrypoints ? { rules: { "BOUNDARY-007": { options: { entrypoints: catalogEntrypoints } } } } : {}) });
    input.testingSystem.owners.push({ owner: "application:catalog", sourceRoots: ["src"], testRoot: "tests",
      management: "unmanaged", reason: "The fixture owner is only an imported dependency." });
  }
  input.testingSystem.suites = [{ ...input.testingSystem.suites[0], id: "api-integration", owner: "application:api",
    kind: "integration", runner: "node-test", runnerVersion: process.version.slice(1), cwd: "apps/api",
    files: { include, exclude: [] } }];
  return input;
}

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("checkTestingSystem", () => {
  it("limits recognition of a dynamic write but keeps a parser failure blocking", () => {
    const root = repository();
    const file = "apps/client/tests/src/features/orders/domain/total.unit.test.ts";
    const input = config();
    Object.assign(input.testingSystem, { apiVersion: "monoatlas.testing-system/v2", vitestPolicy: {
      scope: "all-managed-vitest", execution: { pool: "forks", isolate: true, fileParallelism: true, sequenceConcurrent: false },
      nestedAnalysis: { matlasCheckMaxWorkers: 1 },
    } });
    write(root, file, 'import { writeFileSync } from "node:fs"; import { test, vi } from "vitest"; test.concurrent("write", () => { writeFileSync(target(), "x"); vi.useFakeTimers(); });');
    const result = checkTestingSystem({ root, config: input });
    expect(result.unknown.filter(({ ruleIds }) => ruleIds.includes("TEST-039"))).toEqual([]);
    expect(result.limitations).toContainEqual(expect.objectContaining({
      capability: "test-execution-policy", path: file, line: 1, ruleIds: ["TEST-039", "TEST-041"],
    }));
    expect(result.records).toContainEqual(expect.objectContaining({ ruleId: "TEST-039", status: "unknown" }));
    expect(result.records.filter(({ ruleId, owner }) => owner === "application:client" &&
      ["TEST-050", "TEST-051", "TEST-052"].includes(ruleId ?? ""))
      .map(({ ruleId, status }) => [ruleId, status])).toEqual([
      ["TEST-050", "not-applicable"], ["TEST-051", "not-applicable"], ["TEST-052", "not-applicable"],
    ]);
    write(root, file, 'import { test } from "vitest"; test("broken", () => {');
    const invalid = checkTestingSystem({ root, config: input });
    expect(invalid.unknown.some(({ ruleIds }) => ruleIds.includes("TEST-039"))).toBe(true);
  });

  it("distinguishes resolved external and builtin imports from unresolved private targets", () => {
    const root = repository();
    const filename = "apps/client/tests/src/features/orders/domain/total.unit.test.ts";
    write(root, "apps/client/src/features/orders/domain/total.ts", "export const total = 1;\n");
    write(root, filename, 'import { expect, test } from "vitest"; test("total", () => expect(1).toBe(1));\n');
    const external = { path: filename, specifier: "vitest", status: "resolved", sourceTarget: null,
      installedManifest: "/installed/vitest/package.json", installedVersion: "5.1.2", toOwner: null, toWorkspaceId: null };
    const builtin = { path: filename, specifier: "node:assert/strict", status: "builtin", sourceTarget: null };
    const observed = checkTestingSystem({ root, config: config(), graph: { edges: [external, builtin] } });
    expect(observed.unknown.filter(({ ruleIds }) => ruleIds.includes("TEST-001"))).toEqual([]);
    const unresolved = checkTestingSystem({ root, config: config(), graph: { edges: [
      { ...external, status: "unresolved", installedManifest: null },
      { path: filename, specifier: "./missing-private.js", status: "unresolved", sourceTarget: null },
    ] } });
    expect(unresolved.unknown.filter(({ ruleIds }) => ruleIds.includes("TEST-001"))).toHaveLength(2);
  });

  it("keeps ignored declared test-root candidates visible before suite selector assignment", () => {
    const root = repository();
    const unassigned = "apps/client/tests/src/protocol/capture-unit.test.mjs";
    const fixture = "apps/client/tests/fixtures/capture.unit.test.mjs";
    write(root, unassigned, `import test from "node:test";\n${Array.from({ length: 7 }, (_, index) => `test("capture ${index + 1}", () => {});`).join("\n")}\n`);
    write(root, fixture, "export const captured = true;\n");
    const input = config({ include: ["apps/client/tests/src/features/orders/**/*.unit.test.ts"] });
    input.tooling.ignores = ["apps/client/tests/src/protocol/**", "apps/client/tests/fixtures/**"];

    const result = checkTestingSystem({ root, config: input });
    const observed = required(result.inventory).files.find(({ path: filename }) => filename === unassigned);

    expect(observed).toMatchObject({ path: unassigned, inventorySource: "declared-test-root", role: "test",
      executable: true, candidate: true, language: "javascript", runner: "node-test", recognition: "recognized-api",
      ignoredByConfiguration: true, suiteSelectionReason: "no-declared-suite-selector-matches" });
    expect(result.diagnostics.filter(({ location }) => location?.file === unassigned).map(({ ruleId }) => ruleId))
      .toEqual(expect.arrayContaining(["TEST-009", "TEST-026"]));
    expect(result.diagnostics.filter(({ ruleId, location }) => ruleId === "TEST-026" && location?.file === unassigned)).toHaveLength(1);
    expect(result.diagnostics.some(({ ruleId, location }) => ruleId === "TEST-026" && location?.file === fixture)).toBe(false);
  });

  it("reports overlapping primary suites without also reporting a missing assignment for a native test", () => {
    const root = repository();
    const file = "apps/client/tests/src/features/orders/duplicate.unit.test.ts";
    write(root, file, 'import test from "node:test"; test("observed", () => {});\n');
    const input = config();
    const suite = { ...input.testingSystem.suites[0], runner: "node-test", runnerVersion: process.version.slice(1) };
    input.testingSystem.suites = [suite, { ...suite, id: "another-suite", files: { include: [file], exclude: [] } }];
    const result = checkTestingSystem({ root, config: input });
    const assignments = result.diagnostics.filter(({ ruleId, location }) =>
      location?.file === file && ["TEST-026", "TEST-027"].includes(ruleId));
    expect(assignments.map(({ ruleId }) => ruleId)).toEqual(["TEST-027"]);
  });

  it("checks source-root presence and expected kind at the resolved owner path for its active variant", () => {
    const root = repository();
    const input = config();
    required(input.testingSystem.owners.find(({ owner }) => owner === "application:client")).sourceRootKinds = { src: "directory" };
    input.model.applications[0].rules = { "TEST-037": { severity: "warning" } };

    const missing = checkTestingSystem({ root, config: input });
    const violation = missing.diagnostics.find(({ ruleId }) => ruleId === "TEST-037");

    expect(violation).toMatchObject({ severity: "warning", capability: "tests.structure", certainty: "deterministic",
      location: { file: "apps/client/src" }, evidence: { observed: "missing", expected: "directory in variant linux" } });
    expect(required(violation).message).toContain("application:client expects apps/client/src to resolve to directory in linux. Found missing.");
    expect(required(violation).message).not.toContain("{{");
    expect(missing.records.find(({ ruleId, owner }) => ruleId === "TEST-037" && owner === "application:client"))
      .toMatchObject({ status: "completed", scope: { paths: ["apps/client/src"], coverage: "observed" } });

    const exceptedConfig = structuredClone(input);
    required(exceptedConfig.model.applications[0].rules)["TEST-037"].exceptions = ["apps/client/src"];
    const excepted = checkTestingSystem({ root, config: exceptedConfig });
    expect(excepted.diagnostics.some(({ ruleId }) => ruleId === "TEST-037")).toBe(false);
    expect(excepted.records.find(({ ruleId, owner }) => ruleId === "TEST-037" && owner === "application:client")?.scope.exceptions)
      .toContain("apps/client/src");
  });

  it("accepts file source roots and leaves declared generated roots unknown before their build phase", () => {
    const root = repository();
    const input = config();
    const owner = required(input.testingSystem.owners.find(({ owner: ownerId }) => ownerId === "application:client"));
    owner.sourceRoots = ["src/entry.js"];
    write(root, "apps/client/src/entry.js", "export const entry = true;\n");
    const present = checkTestingSystem({ root, config: input });
    expect(present.diagnostics.some(({ ruleId }) => ruleId === "TEST-037")).toBe(false);
    expect(present.records.find(({ ruleId, owner: ownerId }) => ruleId === "TEST-037" && ownerId === owner.owner))
      .toMatchObject({ status: "completed", scope: { paths: ["apps/client/src/entry.js"] } });

    const generatedOwner = structuredClone(owner);
    generatedOwner.sourceRoots = ["generated-entry.js"];
    generatedOwner.generatedSourceRoots = ["generated-entry.js"];
    input.testingSystem.owners = input.testingSystem.owners.map((entry) => entry.owner === owner.owner ? generatedOwner : entry);
    const generated = checkTestingSystem({ root, config: input });
    expect(generated.diagnostics.some(({ ruleId }) => ruleId === "TEST-037")).toBe(false);
    expect(generated.unknown.some(({ ruleIds, path: file, reason }) => ruleIds.includes("TEST-037") &&
      file === "apps/client/generated-entry.js" && reason.includes("build prerequisite"))).toBe(true);
  });

  it("limits unknown private-access coverage to tests reaching an unresolved helper import", () => {
    const root = repository();
    const testRoot = "apps/client/tests/src/features/orders/domain";
    const observed = `${testRoot}/total.unit.test.ts`;
    const unresolved = `${testRoot}/order.unit.test.ts`;
    const helper = "apps/client/tests/support/load-order.ts";
    write(root, "apps/client/src/features/orders/domain/total.ts", "export const total = 1;");
    write(root, observed, 'import { test } from "vitest"; test("total", () => {});');
    write(root, unresolved, 'import { test } from "vitest"; test("order", () => {});');
    write(root, helper, "export function loadOrder(specifier) { return import(specifier); }");
    const graph = { edges: [
      { path: unresolved, status: "resolved", sourceTarget: helper },
      { path: helper, status: "unknown", specifier: null },
    ] };

    const result = checkTestingSystem({ root, config: config(), graph });

    expect(result.records.filter(({ ruleId, owner }) => ruleId === "TEST-001" && owner === "application:client"))
      .toMatchObject([
        { status: "unknown", scope: { paths: [unresolved], coverage: "unknown" } },
        { status: "completed", scope: { paths: [observed], coverage: "observed" } },
      ]);
  });

  it("groups unresolved helper imports by location and specifier while retaining dependent tests", () => {
    const root = repository();
    const first = "apps/client/tests/src/features/orders/domain/a.unit.test.ts";
    const second = "apps/client/tests/src/features/orders/domain/b.unit.test.ts";
    const helper = "apps/client/tests/support/load-order.ts";
    for (const file of [first, second]) write(root, file, 'import { test } from "vitest"; test("order", () => {});');
    write(root, helper, "export const helper = true;");
    const edges = [
      ...[first, second].map((file) => ({ path: file, status: "resolved", sourceTarget: helper })),
      { path: helper, status: "unresolved", line: 1, column: 1, specifier: "./missing" },
      { path: helper, status: "unresolved", line: 2, column: 1, specifier: "./missing" },
      { path: helper, status: "unresolved", line: 1, column: 1, specifier: "./other" },
      { path: helper, status: "unresolved", line: 1, column: 1, specifier: "./missing", reason: "Missing file" },
      { path: helper, status: "unresolved", line: 1, column: 1, specifier: "./missing", reason: "Missing package" },
      { path: helper, status: "unresolved", line: 1, column: 1, specifier: "./missing", runtimeReason: "Runtime unknown" },
    ];
    const result = checkTestingSystem({ root, config: config(), graph: { edges } });
    const facts = result.unknown.filter(({ ruleIds }) => ruleIds.includes("TEST-001"));
    expect(facts).toHaveLength(6);
    expect(facts).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: helper, line: 1, column: 1, specifier: "./missing", tests: [first, second] }),
      expect.objectContaining({ path: helper, line: 2, column: 1, specifier: "./missing", tests: [first, second] }),
      expect.objectContaining({ path: helper, line: 1, column: 1, specifier: "./other", tests: [first, second] }),
      expect.objectContaining({ path: helper, resolutionReason: "Missing file", tests: [first, second] }),
      expect.objectContaining({ path: helper, resolutionReason: "Missing package", tests: [first, second] }),
      expect.objectContaining({ path: helper, runtimeReason: "Runtime unknown", tests: [first, second] }),
    ]));
    expect(result.records.filter(({ ruleId, owner }) => ruleId === "TEST-001" && owner === "application:client"))
      .toEqual([expect.objectContaining({ status: "unknown", scope: expect.objectContaining({ paths: [first, second] }) })]);
    const input = config();
    input.tooling.rules["TEST-001"] = { exceptions: [first] };
    const excepted = checkTestingSystem({ root, config: input, graph: { edges } });
    expect(excepted.records.filter(({ ruleId, owner }) => ruleId === "TEST-001" && owner === "application:client"))
      .toEqual(expect.arrayContaining([
        expect.objectContaining({ status: "excepted", scope: expect.objectContaining({ paths: [first] }) }),
        expect.objectContaining({ status: "unknown", scope: expect.objectContaining({ paths: [second] }) }),
      ]));
    input.tooling.rules["TEST-001"] = { enabled: false };
    const disabled = checkTestingSystem({ root, config: input, graph: { edges } });
    expect(disabled.records.filter(({ ruleId, owner }) => ruleId === "TEST-001" && owner === "application:client")
      .every(({ status }) => status === "disabled")).toBe(true);
  });

  it("accepts a test under the source responsibility mirror without treating its runner as execution proof", () => {
    const root = repository();
    write(root, "apps/client/src/features/orders/domain/total.js", "export const total = (items) => items.length;\n");
    write(root, "apps/client/tests/src/features/orders/domain/total.unit.test.ts",
      'import { expect, test } from "vitest";\ntest("counts items", () => { expect(total([1])).toBe(1); });\n');

    const result = checkTestingSystem({ root, config: config() });

    expect(result.diagnostics).toEqual([]);
    expect(result.records.find(({ ruleId }) => ruleId === "TEST-008")?.scope.coverage).toBe("observed");
    expect(result.capabilities).toMatchObject({ execution: "not-run" });
    expect(result.unknown.some(({ ruleIds }) => ruleIds.includes("TEST-025"))).toBe(false);
  });

  it("reports mirror and level-name violations independently while controls remain local to each ID", () => {
    const root = repository();
    write(root, "apps/client/src/features/orders/domain/total.js", "export const total = () => 0;\n");
    write(root, "apps/client/tests/orders/total.test.ts",
      'import { expect, test } from "vitest";\ntest("counts", () => expect(total()).toBe(0));\n');
    const input = config();
    input.tooling.rules["TEST-008"] = { enabled: false };

    const result = checkTestingSystem({ root, config: input });

    expect(result.diagnostics.some(({ ruleId }) => ruleId === "TEST-008")).toBe(false);
    expect(result.diagnostics.some(({ ruleId }) => ruleId === "TEST-009")).toBe(true);
    expect(result.records.find(({ ruleId }) => ruleId === "TEST-008")?.status).toBe("disabled");
  });

  it("formats registry-backed TEST diagnostics and preserves owner severity and exceptions", () => {
    const root = repository();
    const filename = "apps/client/tests/src/features/orders/domain/unassigned.unit.test.ts";
    write(root, "apps/client/src/features/orders/domain/total.ts", "export const total = () => 0;\n");
    write(root, filename, 'import { test } from "vitest"; test("unassigned", () => {});\n');
    const input = config({ include: ["apps/client/tests/src/features/orders/domain/selected.unit.test.ts"] });
    input.model.applications[0].rules = { "TEST-026": { severity: "warning" } };

    const result = checkTestingSystem({ root, config: input });
    const violation = result.diagnostics.find((entry) => entry.ruleId === "TEST-026" && entry.location?.file === filename);

    expect(violation).toMatchObject({
      capability: "tests.structure",
      provider: { id: "monoatlas", rule: "testing-system" },
      certainty: "deterministic",
      severity: "warning",
      location: { file: filename },
    });
    expect(formatDiagnostic(required(violation))).toContain("certainty: deterministic | provider: monoatlas/testing-system");

    const exceptedConfig = structuredClone(input);
    required(exceptedConfig.model.applications[0].rules)["TEST-026"].exceptions = [filename];
    const excepted = checkTestingSystem({ root, config: exceptedConfig });

    expect(excepted.diagnostics.some((entry) => entry.ruleId === "TEST-026" && entry.location?.file === filename)).toBe(false);
    expect(excepted.records.find(({ ruleId, owner }) => ruleId === "TEST-026" && owner === "application:client")?.scope.exceptions).toContain(filename);
  });

  it("requires an integration header without cascading missing-field findings when the block is absent", () => {
    const root = repository();
    write(root, "apps/client/src/features/orders/domain/total.js", "export const total = () => 0;\n");
    write(root, "apps/client/tests/integration/checkout.integration.test.ts",
      'import { expect, test } from "vitest";\ntest("checks checkout", () => expect(1).toBe(1));\n');

    const result = checkTestingSystem({ root, config: config() });
    const headerIds = result.diagnostics.filter(({ ruleId }) => /^TEST-0(?:1[3-9]|2[0-4])$/.test(ruleId)).map(({ ruleId }) => ruleId);

    expect(headerIds).toEqual(["TEST-013"]);
    expect(result.unknown.some(({ ruleIds }) => ruleIds.includes("TEST-018"))).toBe(true);
  });

  it.each([
    ["TEST-013", () => "import { test } from \"vitest\";\ntest(\"scenario\", () => {});\n"],
    ["TEST-014", (block: string) => `${block}\n\n${block}\n\nimport { test } from "vitest";\ntest("scenario", () => {});\n`],
    ["TEST-015", (block: string) => `import { test } from "vitest";\n${block}\ntest("scenario", () => {});\n`],
    ["TEST-016", (block: string) => block.replace(" * @flow The order is saved and then loaded again.",
      " * @flow The order is saved and then loaded again.\n * @flow A second flow statement.") + "\n\nimport { test } from \"vitest\";\ntest(\"scenario\", () => {});\n"],
    ["TEST-017", (block: string) => `${block.replace(" * @scenario-id header-matrix-order-persistence\n", "")}\n\nimport { test } from "vitest";\ntest("scenario", () => {});\n`],
    ["TEST-018", (block: string) => `${block.replace(" * @targets application:client#unit:orders#responsibility:src/features/orders\n", "")}\n\nimport { test } from "vitest";\ntest("scenario", () => {});\n`],
    ["TEST-019", (block: string) => `${block.replace(" * @scenario A saved order retains its total after reload.\n", "")}\n\nimport { test } from "vitest";\ntest("scenario", () => {});\n`],
    ["TEST-020", (block: string) => `${block.replace(" * @flow The order is saved and then loaded again.\n", "")}\n\nimport { test } from "vitest";\ntest("scenario", () => {});\n`],
    ["TEST-021", (block: string) => `${block.replace(" * @expect The persisted order total remains 22.\n", "")}\n\nimport { test } from "vitest";\ntest("scenario", () => {});\n`],
    ["TEST-022", (block: string) => `${block.replace("responsibility:src/features/orders", "responsibility:src/does-not-exist")}\n\nimport { test } from "vitest";\ntest("scenario", () => {});\n`],
    ["TEST-023", (block: string) => `${block.replace(" * @flow The order is saved and then loaded again.",
      " * @flow The order is saved and then loaded again.\n * @covers UNKNOWN-REQUIREMENT-001")}\n\nimport { test } from "vitest";\ntest("scenario", () => {});\n`],
    ["TEST-024", (block: string) => `${block}\n\nimport { test } from "vitest";\ntest("scenario", () => {});\n`],
  ])("keeps %s as an independently observable header violation", (ruleId, mutate) => {
    const root = repository();
    const file = "apps/client/tests/integration/header-matrix.integration.test.ts";
    const header = [
      "/*", " * @scenario-id header-matrix-order-persistence",
      " * @targets application:client#unit:orders#responsibility:src/features/orders",
      " * @scenario A saved order retains its total after reload.",
      " * @flow The order is saved and then loaded again.",
      " * @expect The persisted order total remains 22.", " */",
    ].join("\n");
    write(root, "apps/client/src/features/orders/order.js", "export const order = {};\n");
    write(root, file, mutate(header));
    if (ruleId === "TEST-024") {
      write(root, "apps/client/tests/integration/header-matrix-duplicate.integration.test.ts", mutate(header));
    }

    const result = checkTestingSystem({ root, config: config() });
    const targeted = required(result.findings).filter(({ ruleId: actual, file: pathName }) => actual === ruleId && pathName === file);

    expect(targeted).toHaveLength(1);
    expect(targeted[0].status).toBe("violation");
  });

  it("blocks private foreign imports directly and through shared test support", () => {
    const root = repository();
    write(root, "apps/client/src/features/orders/domain/total.ts", "export const total = () => 0;\n");
    write(root, "apps/catalog/src/features/catalog/domain/item.ts", "export const item = {};\n");
    write(root, "apps/client/tests/src/features/orders/domain/total.unit.test.ts",
      'import { test } from "vitest";\nimport "../../../../support/foreign.ts";\nimport "../../../../src/features/catalog/domain/item.ts";\ntest("counts", () => {});\n');
    write(root, "apps/client/tests/support/foreign.ts", 'import "../../../../src/features/catalog/domain/item.ts";\n');
    const input = config();
    input.model.workspaces.catalog = { root: "apps/catalog" };
    input.model.applications.push({ id: "catalog", workspaceId: "catalog", root: "apps/catalog" });
    input.testingSystem.owners.push({ owner: "application:catalog", sourceRoots: ["src"], testRoot: "tests", management: "managed", reason: null });
    const graph = { edges: [
      { path: "apps/client/tests/src/features/orders/domain/total.unit.test.ts", status: "resolved", sourceTarget: "apps/client/tests/support/foreign.ts", public: true },
      { path: "apps/client/tests/src/features/orders/domain/total.unit.test.ts", status: "resolved", sourceTarget: "apps/catalog/src/features/catalog/domain/item.ts", toOwner: { kind: "business-unit", applicationId: "catalog", unitId: "catalog" }, public: false, line: 3 },
      { path: "apps/client/tests/support/foreign.ts", status: "resolved", sourceTarget: "apps/catalog/src/features/catalog/domain/item.ts", toOwner: { kind: "business-unit", applicationId: "catalog", unitId: "catalog" }, public: false, line: 1 },
    ] };

    const result = checkTestingSystem({ root, config: input, graph });

    expect(result.diagnostics.filter(({ ruleId }) => ruleId === "TEST-001")).toHaveLength(2);
    expect(evidenceField(result.diagnostics.find(({ ruleId }) => ruleId === "TEST-001")?.evidence, "target")).toBe("apps/catalog/src/features/catalog/domain/item.ts");
  });

  it("allows canonical public unit entries to app integration tests and support but keeps private paths blocked", () => {
    const root = repository();
    const file = "apps/api/tests/integration/notes-api.integration.test.ts";
    const support = "apps/api/tests/support/notes-repository-contract.ts";
    const publicEntry = "apps/api/src/modules/notes/index.ts";
    const nestedIndex = "apps/api/src/modules/notes/domain/index.ts";
    const privateFile = "apps/api/src/modules/notes/domain/note.ts";
    write(root, publicEntry, "export interface NotesApi {}\n");
    write(root, nestedIndex, "export const privateHelper = true;\n");
    write(root, privateFile, "export const note = {};\n");
    write(root, file, [
      "/*",
      " * @scenario-id api-notes-public-entry",
      " * @targets application:api",
      " * @scenario The integration suite consumes the notes module facade.",
      " * @flow The suite uses the public unit entry and shared support.",
      " * @expect Public entries are allowed while private implementations remain blocked.",
      " */",
      'import test from "node:test";',
      'import "../../src/modules/notes/index.js";',
      'import "../support/notes-repository-contract.js";',
      'import "../../src/modules/notes/domain/note.js";',
      'test("public unit entry", () => {});',
      "",
    ].join("\n"));
    write(root, support, [
      'import type { NotesApi } from "../../src/modules/notes/index.js";',
      'import "../../src/modules/notes/domain/index.js";',
      'import "../../src/modules/notes/domain/note.js";',
      "void (null as unknown as NotesApi);",
      "",
    ].join("\n"));
    const unitOwner = { kind: "business-unit", applicationId: "api", unitId: "notes" };
    const graph = { edges: [
      { path: file, status: "resolved", sourceTarget: publicEntry, toOwner: unitOwner, public: null, line: 10 },
      { path: file, status: "resolved", sourceTarget: support, toOwner: { kind: "application", applicationId: "api" }, public: null, line: 11 },
      { path: file, status: "resolved", sourceTarget: privateFile, toOwner: unitOwner, public: false, line: 12 },
      { path: support, status: "resolved", sourceTarget: publicEntry, toOwner: unitOwner, public: null, line: 1 },
      { path: support, status: "resolved", sourceTarget: nestedIndex, toOwner: unitOwner, public: false, line: 2 },
      { path: support, status: "resolved", sourceTarget: privateFile, toOwner: unitOwner, public: false, line: 3 },
    ] };

    const result = checkTestingSystem({ root, config: serverConfig(), graph });

    expect(result.diagnostics.filter(({ ruleId }) => ruleId === "TEST-001").map(({ location, evidence }) =>
      [location?.file, evidenceField(evidence, "target")]).sort((left, right) => left.join("/").localeCompare(right.join("/")))).toEqual([
      [support, nestedIndex],
      [support, privateFile],
      [file, privateFile],
    ].sort((left, right) => left.join("/").localeCompare(right.join("/"))));
  });

  it("allows a declared foreign unit public entry without adding that owner to the test targets", () => {
    const root = repository();
    const file = "apps/api/tests/integration/catalog-api.integration.test.ts";
    const publicEntry = "apps/catalog/src/features/catalog/index.ts";
    write(root, publicEntry, "export interface CatalogApi {}\n");
    write(root, file, [
      "/*",
      " * @scenario-id api-catalog-public-entry",
      " * @targets application:api",
      " * @scenario The API integration consumes the catalog module's public facade.",
      " * @flow The local application imports a foreign public unit entry.",
      " * @expect Public dependencies do not expand the test's declared subject.",
      " */",
      'import test from "node:test";',
      'import "../../../../apps/catalog/src/features/catalog/index.js";',
      'test("foreign public unit entry", () => {});',
      "",
    ].join("\n"));
    const graph = { edges: [{ path: file, status: "resolved", sourceTarget: publicEntry,
      toOwner: { kind: "business-unit", applicationId: "catalog", unitId: "catalog" }, public: null, line: 10 }] };

    const result = checkTestingSystem({ root, config: serverConfig({ includeCatalog: true }), graph });

    expect(result.diagnostics.filter(({ ruleId }) => ruleId === "TEST-001")).toEqual([]);
  });

  it("uses the target owner's configured public entries and preserves known-private graph facts", () => {
    const root = repository();
    const file = "apps/api/tests/integration/catalog-api.integration.test.ts";
    const support = "apps/api/tests/support/catalog-contract.ts";
    const customEntry = "apps/catalog/src/features/catalog/api.ts";
    const defaultEntry = "apps/catalog/src/features/catalog/index.ts";
    write(root, customEntry, "export interface CatalogApi {}\n");
    write(root, defaultEntry, "export const privateIndex = true;\n");
    write(root, file, [
      "/*",
      " * @scenario-id api-catalog-custom-public-entry",
      " * @targets application:api",
      " * @scenario The API integration uses the configured catalog facade.",
      " * @flow The test consumes configured public and default entry paths.",
      " * @expect Only the target owner's configured public entry is public.",
      " */",
      'import test from "node:test";',
      'import "../../../../apps/catalog/src/features/catalog/api.js";',
      'import "../../../../apps/catalog/src/features/catalog/index.js";',
      'import "../support/catalog-contract.js";',
      'test("configured public unit entry", () => {});',
      "",
    ].join("\n"));
    write(root, support, 'import "../../../catalog/src/features/catalog/api.js";\n');
    const catalogOwner = { kind: "business-unit", applicationId: "catalog", unitId: "catalog" };
    const graph = { edges: [
      { path: file, status: "resolved", sourceTarget: customEntry, toOwner: catalogOwner, public: null, line: 10 },
      { path: file, status: "resolved", sourceTarget: defaultEntry, toOwner: catalogOwner, public: null, line: 11 },
      { path: file, status: "resolved", sourceTarget: support, toOwner: { kind: "application", applicationId: "api" }, public: null, line: 12 },
      { path: support, status: "resolved", sourceTarget: customEntry, toOwner: catalogOwner, public: false, line: 1 },
    ] };

    const result = checkTestingSystem({ root, config: serverConfig({ includeCatalog: true, catalogEntrypoints: ["api.ts"] }), graph });

    expect(result.diagnostics.filter(({ ruleId }) => ruleId === "TEST-001").map(({ location, evidence }) =>
      [location?.file, evidenceField(evidence, "target")]).sort((left, right) => left.join("/").localeCompare(right.join("/")))).toEqual([
      [file, defaultEntry],
      [support, customEntry],
    ].sort((left, right) => left.join("/").localeCompare(right.join("/"))));
  });

  it("allows a mirrored local integration test to reach private code in its own unit", () => {
    const root = repository();
    write(root, "apps/client/src/features/orders/domain/total.ts", "export const total = () => 0;\n");
    write(root, "apps/client/src/features/orders/infrastructure/adapter.ts", "export const adapter = {};\n");
    write(root, "apps/client/tests/src/features/orders/domain/orders.integration.test.ts",
      ["/*", " * @scenario-id orders-flow", " * @targets application:client#unit:orders#responsibility:src/features/orders/domain", " * @scenario Orders flow remains coherent.", " * @flow test → order adapter", " * @expect the private implementation is exercised", " */", 'import { test } from "vitest";', "test(\"orders\", () => {});", ""].join("\n"));
    const graph = { edges: [{ path: "apps/client/tests/src/features/orders/domain/orders.integration.test.ts", status: "resolved",
      sourceTarget: "apps/client/src/features/orders/infrastructure/adapter.ts", toOwner: { kind: "business-unit", applicationId: "client", unitId: "orders" }, public: false, line: 9 }] };

    const result = checkTestingSystem({ root, config: config(), graph });

    expect(result.diagnostics.filter(({ ruleId }) => ruleId === "TEST-001"), JSON.stringify(result.diagnostics)).toEqual([]);
    expect(required(result.findings).some(({ ruleId }) => ruleId === "TEST-025")).toBe(false);
    expect(required(result.findings).find(({ ruleId }) => ruleId === "TEST-022")?.status).toBe("passed");
    expect(result.records.find(({ ruleId, owner }) => ruleId === "TEST-025" && owner === "application:client"))
      .toMatchObject({ status: "not-applicable", scope: { coverage: "observed" } });
  });

  it("does not let a scenario target grant private access to a different physical unit", () => {
    const root = repository();
    write(root, "apps/client/src/features/orders/domain/total.ts", "export const total = () => 0;\n");
    write(root, "apps/client/src/features/billing/domain/invoice.ts", "export const invoice = {};\n");
    const file = "apps/client/tests/src/features/orders/domain/billing.integration.test.ts";
    write(root, file, [
      "/*",
      " * @scenario-id billing-from-orders-test",
      " * @targets application:client#unit:billing#responsibility:src/features/billing/domain",
      " * @scenario The header points at another unit.",
      " * @flow test → billing implementation",
      " * @expect private billing code is not granted by the header.",
      " */",
      'import { test } from "vitest";',
      'test("billing", () => {});',
      "",
    ].join("\n"));
    const input = config();
    required(input.model.applications[0].units).push({ id: "billing", path: "apps/client/src/features/billing" });
    input.tooling.rules["TEST-011"] = false;
    const graph = { edges: [{ path: file, status: "resolved", sourceTarget: "apps/client/src/features/billing/domain/invoice.ts",
      toOwner: { kind: "business-unit", applicationId: "client", unitId: "billing" }, public: false, line: 9 }] };

    const result = checkTestingSystem({ root, config: input, graph });

    expect(result.diagnostics.some(({ ruleId }) => ruleId === "TEST-011")).toBe(false);
    expect(result.diagnostics.some(({ ruleId, evidence }) => ruleId === "TEST-001" && evidenceField(evidence, "target")?.endsWith("billing/domain/invoice.ts"))).toBe(true);
  });

  it("never grants application private access to repository-level tests", () => {
    const root = repository();
    write(root, "apps/client/src/features/orders/domain/total.ts", "export const total = () => 0;\n");
    const file = "tests/scripts/private.unit.test.ts";
    write(root, file, 'import { test } from "node:test";\ntest("repository helper", () => {});\n');
    const input = config();
    const repositorySuite = structuredClone(input.testingSystem.suites[0]);
    repositorySuite.id = "repository-unit";
    repositorySuite.owner = "repository";
    repositorySuite.runner = "node-test";
    repositorySuite.runnerVersion = process.version.slice(1);
    repositorySuite.cwd = ".";
    repositorySuite.files.include = ["tests/scripts/**/*.unit.test.ts"];
    input.testingSystem.suites.push(repositorySuite);
    const graph = { edges: [{ path: file, status: "resolved", sourceTarget: "apps/client/src/features/orders/domain/total.ts",
      toOwner: { kind: "business-unit", applicationId: "client", unitId: "orders" }, public: false, line: 2 }] };

    const result = checkTestingSystem({ root, config: input, graph });

    expect(result.diagnostics.some(({ ruleId, evidence }) => ruleId === "TEST-001" && evidenceField(evidence, "test") === file)).toBe(true);
  });

  it("requires scenario responsibilities to contain observed production code", () => {
    const root = repository();
    const testPath = "apps/client/tests/integration/missing.integration.test.ts";
    write(root, testPath, [
      "/*",
      " * @scenario-id missing-subject",
      " * @targets application:client#responsibility:src/features/missing/domain",
      " * @scenario Missing responsibility is named.",
      " * @flow test → missing domain",
      " * @expect subject resolves to production",
      " */",
      'import { test } from "vitest";',
      'test("missing", () => {});',
      "",
    ].join("\n"));

    const result = checkTestingSystem({ root, config: config() });

    expect(required(result.findings).find(({ ruleId }) => ruleId === "TEST-022")).toMatchObject({ status: "violation", observed: "violation" });
  });

  it("only accepts direct owner-root tests when the owner declares its root as a source responsibility", () => {
    const root = repository();
    write(root, "apps/client/src/index.ts", "export const ready = true;\n");
    write(root, "apps/client/tests/top.unit.test.ts", 'import { test } from "vitest";\ntest("ready", () => {});\n');
    const input = config();

    const sourceSubdirectory = checkTestingSystem({ root, config: input });
    required(input.testingSystem.owners.find(({ owner }) => owner === "application:client")).sourceRoots = ["."];
    const declaredRoot = checkTestingSystem({ root, config: input });

    expect(sourceSubdirectory.diagnostics.some(({ ruleId, location }) => ruleId === "TEST-008" && location?.file?.endsWith("/top.unit.test.ts"))).toBe(true);
    expect(declaredRoot.diagnostics.some(({ ruleId, location }) => ruleId === "TEST-008" && location?.file?.endsWith("/top.unit.test.ts"))).toBe(false);
  });

  it("reports TEST-025 when a recognized integration mock contradicts the suite's real participant", () => {
    const root = repository();
    write(root, "apps/catalog/src/features/catalog/api/client.ts", "export const client = {};\n");
    const testPath = "apps/api/tests/integration/orders.integration.test.ts";
    const specifier = "../../../catalog/src/features/catalog/api/client.ts";
    write(root, testPath, [
      "/*",
      " * @scenario-id orders-live-client",
      " * @targets application:api",
      " * @scenario Orders use the live client.",
      " * @flow orders → API client",
      " * @expect requests reach the real service",
      " */",
      'import { vi } from "vitest";',
      `import { client } from "${specifier}";`,
      `vi.mock("${specifier}");`,
      "void client;",
      "",
    ].join("\n"));
    const input = serverConfig({ includeCatalog: true });
    input.testingSystem.suites[0].participants = [{ owner: "application:catalog", kind: "real" }];
    const graph = { edges: [{ path: testPath, specifier,
      status: "resolved", sourceTarget: "apps/catalog/src/features/catalog/api/client.ts",
      toOwner: { kind: "business-unit", applicationId: "catalog", unitId: "catalog" }, public: false }] };

    const result = checkTestingSystem({ root, config: input, graph });

    expect(result.diagnostics.some(({ ruleId }) => ruleId === "TEST-025")).toBe(true);
    expect(required(result.findings).find(({ ruleId }) => ruleId === "TEST-025")?.status).toBe("violation");
    expect(result.observedParticipants).toMatchObject([{ owner: "application:catalog", kind: "mock" }]);
  });

  it("reports participant coverage for resolved and unresolved scenarios separately", () => {
    const root = repository();
    const testRoot = "apps/api/tests/integration";
    const observed = `${testRoot}/catalog.integration.test.ts`;
    const unresolved = `${testRoot}/endpoint.integration.test.ts`;
    const target = "apps/catalog/src/features/catalog/api/client.ts";
    const specifier = "../../../catalog/src/features/catalog/api/client.ts";
    write(root, target, "export const client = {};");
    write(root, observed, [
      'import { vi } from "vitest";',
      `vi.mock("${specifier}");`,
      `vi.doMock("${specifier}");`,
    ].join("\n"));
    write(root, unresolved, "\n  fetch(process.env.SERVICE_URL);\nfetch(input); fetch(other);");
    const input = serverConfig({ includeCatalog: true });
    input.testingSystem.suites[0].participants = [{ owner: "application:catalog", kind: "mock" }];
    const graph = { edges: [{ path: observed, specifier, status: "resolved", sourceTarget: target,
      toOwner: { kind: "application", applicationId: "catalog" }, public: true }] };

    const result = checkTestingSystem({ root, config: input, graph });

    expect(result.findings).toContainEqual(expect.objectContaining({ ruleId: "TEST-025", file: observed, status: "passed" }));
    const unknown = result.unknown.filter(({ ruleIds }) => ruleIds.includes("TEST-025"));
    expect(unknown).toMatchObject([{ path: unresolved, line: 2, column: 3, observed: null }]);
    expect(unknown[0].reason.match(/dynamic URL/g)).toHaveLength(1);
    expect(unknown[0].reason).toContain("(2:3, 3:1, 3:15)");
    expect(result.records.filter(({ ruleId, owner }) => ruleId === "TEST-025" && owner === "application:api"))
      .toMatchObject([
        { status: "completed", scope: { paths: [observed], coverage: "observed" } },
        { status: "unknown", scope: { paths: [unresolved], coverage: "unknown" } },
      ]);
    input.tooling.rules["TEST-025"] = { exceptions: [unresolved] };
    const excepted = checkTestingSystem({ root, config: input, graph });
    expect(excepted.unknown.some(({ ruleIds }) => ruleIds.includes("TEST-025"))).toBe(false);
    expect(excepted.records.find(({ ruleId, status }) => ruleId === "TEST-025" && status === "excepted"))
      .toMatchObject({ scope: { paths: [unresolved], exceptions: [unresolved] } });
  });

  it.each([{ runner: "node-test", specifier: "node:test" }, { runner: "playwright", specifier: "@playwright/test" }])(
    "maps $runner quality findings to complete public diagnostics while preserving source locations and owner severity", ({ runner, specifier }) => {
    const root = repository();
    const filename = "apps/client/tests/src/features/orders/domain/total.unit.test.ts";
    write(root, "apps/client/src/features/orders/domain/total.ts", "export const total = () => 0;\n");
    write(root, filename, `import { test } from "${specifier}";\n\n  test("counts", () => {});\n`);
    const input = config();
    input.testingSystem.suites[0].runner = runner;
    input.model.applications[0].rules = { "VITEST-001": { severity: "warning" } };

    const result = checkTestingSystem({ root, config: input });
    const violation = result.diagnostics.find(({ ruleId }) => ruleId === "VITEST-001");

    expect(violation).toMatchObject({
      ruleId: "VITEST-001", severity: "warning", capability: "tests.quality.vitest-001", certainty: "static-approximation",
      provider: { id: "monoatlas", rule: `testing-quality/${runner}` },
      location: { file: filename, line: 3, column: 3 },
      evidence: { runner, kind: "missing-assertion" },
    });
    expect(formatDiagnostic(required(violation))).toContain("certainty: static-approximation | provider: monoatlas/");
  });

  it("keeps generic runner recognition limitations non-blocking while preserving unknown coverage", () => {
    const root = repository();
    const filename = "apps/client/tests/src/features/orders/domain/total.unit.test.ts";
    write(root, "apps/client/src/features/orders/domain/total.ts", "export const total = () => 0;\n");
    write(root, filename, 'import { test } from "node:test";\nimport assert from "node:assert/strict";\ntest("counts", () => assert.equal(1 + 1, 2));\n');
    const input = config();
    input.testingSystem.suites[0].runner = "node-test";

    const result = checkTestingSystem({ root, config: input });

    expect(required(result.inventory).files.find(({ path: current }) => current === filename)).toMatchObject({ runner: "node-test", executable: true, level: "unit" });
    expect(result.unknown.filter(({ ruleIds }) => ruleIds.includes("TEST-035"))).toEqual([]);
    expect(required(result.limitations).some(({ capability, reason }) => capability === "test-quality" && reason.includes("arbitrary-assertion-wrappers-not-followed"))).toBe(true);
    expect(result.records.find(({ ruleId, owner }) => ruleId === "TEST-035" && owner === "application:client")?.scope.coverage).toBe("unknown");
    expect(result.records.find(({ ruleId, owner }) => ruleId === "VITEST-001" && owner === "application:client")?.executor.rule).toBe("testing-quality/node-test");
  });

  it("marks an executable candidate unknown when no test callback body is recognized", () => {
    const root = repository();
    const filename = "apps/client/tests/src/features/orders/domain/total.unit.test.ts";
    write(root, "apps/client/src/features/orders/domain/total.ts", "export const total = () => 0;\n");
    write(root, filename, 'import { test } from "./support/test-wrapper.js";\ntest("counts", () => {});\n');
    const input = config();
    input.testingSystem.suites[0].runner = "node-test";

    const result = checkTestingSystem({ root, config: input });

    expect(result.unknown.some(({ ruleIds, path }) => ruleIds.includes("TEST-035") && path === filename)).toBe(true);
    expect(result.records.find(({ ruleId, owner }) => ruleId === "TEST-035" && owner === "application:client")?.status).toBe("unknown");
  });
});
