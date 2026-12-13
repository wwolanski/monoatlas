/*
 * @scenario-id monoatlas-analyzer-workspace-server-test-ownership
 * @targets package:analyzer
 * @scenario allows owner tests and reports private adapter imports from foreign and external tests
 * @flow Create a bounded repository fixture → invoke the declared analyzer responsibility → inspect its result and evidence.
 * @expect The analyzer reports the verified result: allows owner tests and reports private adapter imports from foreign and external tests
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { createServerArchitecture, resolveRepositoryModel } from "@monoatlas/analyzer/architecture";

import { repositoryModelConfig } from "../../../../../scripts/acceptance/fixtures/repository-model.mjs";
import { runWorkspaceServerAnalysis } from "../../../src/features/analysis/composition/workspace-server-analysis.js";

const scratchRoots: string[] = [];
const serverRoot = "services/api";
const testsRoot = `${serverRoot}/tests`;
const adapterPath = `${serverRoot}/src/modules/orders/infrastructure/adapters/postgres.ts`;
const billingPath = `${serverRoot}/src/modules/billing/domain/model.ts`;
const modulePrivateRuleIds = ["TEST-001", "BOUNDARY-008", "BOUNDARY-042"];
const externalPrivateRuleIds = ["BOUNDARY-007", "BOUNDARY-008", "BOUNDARY-042"];
const owner = (unitId: string) => ({ kind: "business-unit" as const, applicationId: "api", workspaceId: "api", unitId });
const appOwner = { kind: "application" as const, applicationId: "api", workspaceId: "api" };

function fixture({ testFiles, roots = [], externalPatterns, controls = {} }: {
  testFiles: string[];
  roots?: { path: string; ownership: "external" | "mirrored" }[];
  externalPatterns?: string[];
  controls?: ReturnType<typeof repositoryModelConfig>["tooling"]["rules"];
}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-server-test-owner-"));
  scratchRoots.push(root);
  const config = repositoryModelConfig({
    apps: [], servers: [{ id: "api", workspaceId: "api", root: serverRoot, units: ["orders", "billing"] }],
    packages: [], unmanaged: [],
  });
  Object.assign(config.applications.api, { architecture: createServerArchitecture({ units: ["orders", "billing"], portsAndAdapters: true }) });
  config.applications.api.testing = { runner: "node-test", environment: "node", files: ["tests/**/*.test.ts"] };
  config.tooling.rules = { ...config.tooling.rules, ...controls };
  config.tooling.testing.roots = roots;
  if (externalPatterns) config.tooling.testing.externalPatterns = externalPatterns;
  const files = new Map<string, typeof appOwner | ReturnType<typeof owner>>([[adapterPath, owner("orders")], [billingPath, owner("billing")]]);
  for (const file of testFiles) files.set(file, appOwner);
  for (const file of files.keys()) {
    const absolute = path.join(root, file);
    fs.mkdirSync(path.dirname(absolute), { recursive: true });
    fs.writeFileSync(absolute, file === adapterPath ? "export const adapter = {};\n" : "export {};\n");
  }
  const inventory = { nodes: [], excluded: [], issues: [], files: [...files].map(([file, fileOwner]) => ({ path: file, workspaceId: "api", owner: fileOwner,
    ...(file !== adapterPath ? { testOnly: true } : {}) })) };
  const edges = testFiles.map((file: string) => ({ path: file, sourceTarget: adapterPath, target: adapterPath,
    status: "resolved", kind: "value" as const, runtime: "retained", specifier: "#adapter", testOnly: true, line: 1, column: 1 }));
  return { root, config, inventory, graph: { nodes: [], errors: [], prerequisites: [], unknown: [], edges } };
}

function findingsFor({ root, config, inventory, graph }: ReturnType<typeof fixture>) {
  const result = runWorkspaceServerAnalysis({ root, config: { model: resolveRepositoryModel(config), tooling: config.tooling },
    inventory, graph, command: "repo" });
  return result.diagnostics.filter(({ ruleId }) => [...modulePrivateRuleIds, "BOUNDARY-007"].includes(ruleId))
    .map(({ ruleId, location, severity }) => ({ ruleId, file: location?.file, severity }));
}

afterEach(() => {
  for (const root of scratchRoots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("Node server test ownership boundaries", () => {
  it("allows owner tests and reports private adapter imports from foreign and external tests", () => {
    const own = `${testsRoot}/orders/adapter.test.ts`;
    const foreign = `${testsRoot}/billing/adapter.test.ts`;
    const acceptance = `${testsRoot}/orders/acceptance/adapter.test.ts`;
    const result = fixture({ testFiles: [own, foreign, acceptance] });
    const findings = findingsFor(result);
    expect(findings).toEqual([
      ...modulePrivateRuleIds.map((ruleId) => ({ ruleId, file: foreign, severity: "error" })),
      ...externalPrivateRuleIds.map((ruleId) => ({ ruleId, file: acceptance, severity: "error" })),
    ]);
  });

  it("honors mirrored custom roots and explicit external roots", () => {
    const mirrored = "services/api/tests/unit/orders/adapter.test.ts";
    const external = "services/api/tests/qa/orders/adapter.test.ts";
    const explicitAncestor = "services/api/tests/modules/orders/adapter.test.ts";
    const result = fixture({ testFiles: [mirrored, external, explicitAncestor], roots: [
      { path: testsRoot, ownership: "external" },
      { path: "services/api/tests/unit", ownership: "mirrored" },
      { path: "services/api/tests/qa", ownership: "external" },
    ] });
    expect(findingsFor(result)).toEqual([
      ...externalPrivateRuleIds.map((ruleId) => ({ ruleId, file: external, severity: "error" })),
      ...externalPrivateRuleIds.map((ruleId) => ({ ruleId, file: explicitAncestor, severity: "error" })),
    ]);
  });

  it("keeps owner fixtures private while shared helpers remain external consumers", () => {
    const ownerFixture = `${testsRoot}/modules/orders/fixtures/adapter-fixture.ts`;
    const sharedHelper = `${testsRoot}/support/adapter-fixture.ts`;
    const result = fixture({ testFiles: [ownerFixture, sharedHelper] });
    expect(findingsFor(result)).toEqual(externalPrivateRuleIds.map((ruleId) => ({ ruleId, file: sharedHelper, severity: "error" })));
  });

  it("classifies colocated tests and external patterns before granting module access", () => {
    const own = `${serverRoot}/src/modules/orders/domain/adapter.test.ts`;
    const external = `${serverRoot}/src/modules/orders/tests/acceptance/adapter.test.ts`;
    const result = fixture({ testFiles: [own, external] });
    for (const file of result.inventory.files) delete file.testOnly;
    for (const edge of result.graph.edges) Reflect.deleteProperty(edge, "testOnly");
    expect(findingsFor(result)).toEqual(externalPrivateRuleIds.map((ruleId) => ({ ruleId, file: external, severity: "error" })));
  });

  it("lets configured internal integration suites retain ownership without opening foreign modules", () => {
    const own = `${testsRoot}/orders/adapter.integration.test.ts`;
    const foreign = `${testsRoot}/billing/adapter.integration.test.ts`;
    const external = `${testsRoot}/orders/adapter.e2e.test.ts`;
    const result = fixture({ testFiles: [own, foreign, external], externalPatterns: [
      "**/{integration,e2e,contract,contracts,acceptance}/**/*.ts",
      "**/*.{e2e,contract,acceptance}.{test,spec}.ts",
    ] });
    expect(findingsFor(result)).toEqual([
      ...modulePrivateRuleIds.map((ruleId) => ({ ruleId, file: foreign, severity: "error" })),
      ...externalPrivateRuleIds.map((ruleId) => ({ ruleId, file: external, severity: "error" })),
    ]);
  });

  it("keeps module and external import controls independent", () => {
    const foreign = `${testsRoot}/billing/adapter.test.ts`;
    const external = `${testsRoot}/integration/orders/adapter.test.ts`;
    const result = fixture({ testFiles: [foreign, external], controls: {
      "TEST-001": false,
      "BOUNDARY-007": { enabled: true, severity: "error", exceptions: [], options: {} },
      "BOUNDARY-008": { enabled: true, severity: "warning", exceptions: [foreign, external], options: {} },
      "BOUNDARY-042": { enabled: true, severity: "warning", exceptions: [], options: {} },
    } });
    expect(findingsFor(result)).toEqual([
      { ruleId: "BOUNDARY-042", file: foreign, severity: "warning" },
      { ruleId: "BOUNDARY-007", file: external, severity: "error" },
      { ruleId: "BOUNDARY-042", file: external, severity: "warning" },
    ]);
  });
});
