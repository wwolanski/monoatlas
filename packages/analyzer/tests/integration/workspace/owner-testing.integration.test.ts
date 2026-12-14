/*
 * @scenario-id monoatlas-owner-test-plans
 * @targets package:analyzer
 * @scenario Resolve internal API consumers and test plans per workspace.
 * @flow Compare identical module names, external consumers and incomplete observations.
 * @expect Only internal exports with complete test-only use are reported. Required files follow their own plan.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import type { ProviderContext, WorkspaceInventory } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import { runWorkspaceOwnerChecks } from "#src/features/analysis/composition/workspace-owner-checks.js";
import { checkWorkspaceTests } from "#src/features/analysis/composition/workspace-tests.js";
import { resolveWorkspaceAnalysisScope } from "#src/features/analysis/domain/analysis-scope.js";
import { createPortableArchitecture, proposeTestingSystem, resolveRepositoryModel } from "#src/features/architecture/index.js";
import { getRepositoryModelReference } from "#src/features/architecture/inspection.js";

import { repositoryModelConfig } from "../../../../../scripts/acceptance/fixtures/repository-model.mjs";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { force: true, recursive: true });
});

function fixture(assets?: string) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "owner-test-plans-"));
  roots.push(root);
  const declaration = repositoryModelConfig({
    apps: [{ id: "web", workspaceId: "web", root: "apps/web", units: ["orders"] }],
    servers: [{ id: "api", workspaceId: "api", root: "apps/api", units: ["orders"] }],
    packages: [{ id: "lib", workspaceId: "lib", root: "packages/lib", name: "@example/lib", capabilities: ["node"] }], unmanaged: [],
  });
  const policy = declaration.packages.lib.policy;
  policy.layout = "feature-layered";
  for (const key of Object.keys(policy.layers) as (keyof typeof policy.layers)[]) policy.layers[key] = `src/features/{feature}/${key}`;
  policy.features = { orders: { portsAndAdapters: false, portsAndAdaptersLayout: null, publicEntries: ["extra.ts"] } };
  if (assets) {
    const portable = { ...createPortableArchitecture({}), sourceRoots: [], assets };
    declaration.applications.api.architecture.modules.orders.portable = portable;
    policy.features.orders.portable = portable;
  }
  declaration.applications.api.testing = { runner: "node-test", environment: "node", files: ["tests/required.test.ts", "tests/**/*.test.ts"] };
  const model = resolveRepositoryModel(declaration);
  const inventory: WorkspaceInventory = { nodes: [], files: [], issues: [], excluded: [] };
  const graph: ProviderContext["graph"] = { nodes: inventory.nodes, edges: [], errors: [], prerequisites: [], unknown: [] };
  const write = (file: string, value: string) => {
    fs.mkdirSync(path.dirname(path.resolve(root, file)), { recursive: true });
    fs.writeFileSync(path.resolve(root, file), value);
  };
  for (const workspace of [...model.applications, ...model.packages]) {
    const { workspaceId, owner } = workspace;
    const manifest = { name: workspaceId, private: true };
    inventory.nodes.push({ id: workspaceId, root: workspace.root, owner, managed: true, manifest });
    const module = "units" in workspace ? workspace.units[0].path : "packages/lib/src/features/orders";
    const target = `${module}/${workspaceId === "lib" ? "extra" : "index"}.ts`;
    const test = `${workspace.root}/tests/${path.posix.relative(workspace.root, module)}/orders.unit.test.ts`;
    write(target, "export const probe = 1;\n");
    write(test, "void 0;\n");
    inventory.files.push({ path: target, owner, workspaceId }, { path: test, owner, workspaceId, testOnly: true });
    graph.edges.push({ path: test, target, status: "resolved", importedNames: ["probe"], fromWorkspaceId: workspaceId });
  }
  const input: ProviderContext = { root, config: { ...declaration, model }, command: "repo", projects: [], inventory, graph,
    analysisScope: resolveWorkspaceAnalysisScope({ model, inventory, graph }) };
  return { input, write, declaration };
}

describe("workspace native test plans", () => {
  it("uses repository paths across owners, honors controls and suppresses partial consumer graphs", () => {
    const { input } = fixture();
    const results = () => checkWorkspaceTests(input).diagnostics.filter(({ ruleId }) => ruleId === "TEST-002");
    expect(results().map(({ location }) => location?.file)).toEqual([
      "apps/web/src/features/orders/index.ts", "apps/api/src/modules/orders/index.ts", "packages/lib/src/features/orders/extra.ts",
    ]);
    input.config.tooling.rules = { "TEST-002": { severity: "error", exceptions: ["apps/api/src/modules/orders/index.ts"] } };
    expect(results().map(({ severity }) => severity)).toEqual(["error", "error"]);
    input.graph.edges.push({ path: "apps/web/tests/integration/contract.test.ts", status: "resolved",
      target: "apps/web/src/features/orders/index.ts", importedNames: ["probe"] });
    expect(results()).toMatchObject([{ location: { file: "packages/lib/src/features/orders/extra.ts" } }]);
    input.graph.unknown.push({ path: "apps/api/src/consumer.ts", reason: "computed import" });
    expect(results()).toEqual([]);
    expect(checkWorkspaceTests(input).execution.filter(({ ruleId }) => ruleId === "TEST-002")
      .every(({ status }) => status === "unknown")).toBe(true);
    input.graph.unknown = [];
    input.config.tooling.rules = { "TEST-002": false };
    expect(results()).toEqual([]);
  });

  it("excludes publishable packages and follows production consumers from other owners", () => {
    const { input } = fixture();
    input.config.model = { ...input.config.model, packages: input.config.model.packages.map((pkg) => ({
      ...pkg, contract: { kind: "node", distribution: "publishable", entries: {} },
    })) };
    input.graph.edges.push({ path: "packages/lib/src/main.ts", status: "resolved",
      sourceTarget: "apps/api/src/modules/orders/index.ts", importedNames: ["probe"] });
    const result = checkWorkspaceTests(input);
    expect(result.diagnostics.filter(({ ruleId }) => ruleId === "TEST-002")).toMatchObject([
      { location: { file: "apps/web/src/features/orders/index.ts" } },
    ]);
    expect(result.execution).toContainEqual(expect.objectContaining({ ruleId: "TEST-002",
      status: "not-applicable", owner: input.config.model.packages[0].owner }));
  });

  it("observes only selected production files and applies server and package controls independently", () => {
    const { input, write } = fixture();
    const server = "apps/api/src/modules/orders/index.ts";
    const pkg = "packages/lib/src/features/orders/extra.ts";
    for (const file of [server, pkg]) write(file, "export const probe = 1;\nexport const another = 2;\n");
    input.config.tooling.rules = { "QUALITY-001": { options: { maxLines: 1 }, severity: "error", exceptions: [server] } };
    const first = runWorkspaceOwnerChecks(input);
    expect(first.errors).toEqual([]);
    expect(first.diagnostics.filter(({ ruleId }) => ruleId === "QUALITY-001")).toMatchObject([
      { location: { file: pkg, line: 1 }, severity: "error", measured: { value: 2 } },
    ]);
    expect(first.execution).toContainEqual(expect.objectContaining({ ruleId: "QUALITY-001", status: "completed",
      scope: expect.objectContaining({ coverage: "observed", paths: [pkg] }) }));
    input.analysisScope = { ...input.analysisScope, full: false, selectedWorkspaceIds: ["api"] };
    input.config.tooling.rules = { "QUALITY-001": { options: { maxLines: 1 } } };
    const selected = runWorkspaceOwnerChecks(input);
    expect(selected.diagnostics.filter(({ ruleId }) => ruleId === "QUALITY-001")).toMatchObject([
      { location: { file: server }, severity: "warning" },
    ]);
    expect(selected.execution.some(({ owner }) => typeof owner === "object" && owner?.workspaceId === "lib")).toBe(false);
    expect(runWorkspaceOwnerChecks({ ...input, command: "lint", eslintArgs: ["--eslint-only"] }).execution).toEqual([]);
  });

  it("projects explicit static assets for server and package modules, with independent exceptions", () => {
    const { input, write, declaration } = fixture("public/media");
    const paths = ["apps/api/src/modules/orders", "packages/lib/src/features/orders"].map((unit) => unit + "/public/media");
    const projection = getRepositoryModelReference(declaration);
    const applications = [...projection.applications, ...projection.packages].flatMap((owner) => owner.ruleApplications ?? []);
    const targets = applications.filter(({ ruleId }) => ruleId === "PLACEMENT-003").flatMap(({ target }) => target.paths);
    expect(targets).toEqual(expect.arrayContaining(paths));
    const result = () => runWorkspaceOwnerChecks(input).diagnostics.filter(({ ruleId }) => ruleId === "PLACEMENT-003");
    for (const folder of paths) write(folder + "/logo.svg", "<svg/>");
    expect(result()).toEqual([]);
    const files = paths.map((folder) => folder + "/behavior.ts");
    for (const file of files) write(file, "export const probe = true;\n");
    expect(result().map(({ location }) => location?.file)).toEqual(files);
    input.config.tooling.rules = { "PLACEMENT-003": { exceptions: [files[0]] } };
    expect(result().map(({ location }) => location?.file)).toEqual([files[1]]);
  });

  it("checks each declared package source directory and applies an explicit override once", () => {
    const { input, write } = fixture();
    const [pkg] = input.config.model.packages;
    const portable = createPortableArchitecture({ react: true }, {}, ["src", "renderer"]);
    input.config.model = { ...input.config.model, packages: [{ ...pkg, policy: { ...pkg.policy,
      layout: "flat", features: {}, portable } }] };
    input.analysisScope = { ...input.analysisScope, full: false, selectedWorkspaceIds: ["lib"] };
    const source = "packages/lib/renderer";
    const result = () => runWorkspaceOwnerChecks(input);
    expect(result().diagnostics.filter(({ ruleId }) => ruleId === "STRUCTURE-001")).toMatchObject([{ location: { file: source } }]);
    input.config.tooling.rules = { "STRUCTURE-001": { exceptions: [source] } };
    expect(result().execution).toContainEqual(expect.objectContaining({ ruleId: "STRUCTURE-001", status: "excepted",
      scope: expect.objectContaining({ paths: [source] }) }));
    input.config.tooling.rules = {};
    write(source + "/index.ts", "export {};\n");
    expect(result().diagnostics.filter(({ ruleId }) => ruleId === "STRUCTURE-001")).toEqual([]);
    input.config.tooling.rules = { "STRUCTURE-001": { options: { directory: "packages/lib/source" } } };
    expect(result().execution.filter(({ ruleId }) => ruleId === "STRUCTURE-001")).toHaveLength(1);
    expect(result().diagnostics.filter(({ ruleId }) => ruleId === "STRUCTURE-001")).toHaveLength(1);
  });

  it("measures a production feature called testing while excluding its test-only files", () => {
    const { input, write } = fixture();
    const source = "packages/lib/src/features/testing/domain/evaluate.ts";
    const test = "packages/lib/src/features/testing/domain/evaluate.test.ts";
    for (const file of [source, test]) {
      write(file, "export const probe = 1;\nexport const another = 2;\n");
      input.inventory.files.push({ path: file, workspaceId: "lib", owner: input.config.model.packages[0].owner, testOnly: file === test });
    }
    input.config.tooling.rules = { "QUALITY-001": { options: { maxLines: 1 } } };
    const result = runWorkspaceOwnerChecks(input);
    expect(result.diagnostics.filter(({ ruleId }) => ruleId === "QUALITY-001"))
      .toMatchObject([{ location: { file: source }, measured: { value: 2 } }]);
    expect(result.execution).toContainEqual(expect.objectContaining({ ruleId: "QUALITY-001",
      scope: expect.objectContaining({ paths: expect.arrayContaining([source]) }) }));
  });

  it("measures non-script code assets without including tests or ignored paths", () => {
    const { input, write } = fixture();
    const css = "packages/lib/src/theme.css";
    const ignored = "packages/lib/src/generated.css";
    const test = "apps/api/tests/fixture.css";
    for (const file of [css, ignored, test]) write(file, "body {\n  color: blue;\n}\n");
    input.inventory.assetFiles = [css, ignored, test];
    input.config.tooling.ignores = [ignored];
    input.config.tooling.rules = { "QUALITY-001": { options: { maxLines: 1 } } };
    expect(runWorkspaceOwnerChecks(input).diagnostics.filter(({ ruleId }) => ruleId === "QUALITY-001"))
      .toMatchObject([{ location: { file: css }, measured: { value: 3 } }]);
  });

  it.each(["application:api", "package:lib"] as const)("checks the explicit Vitest plan and hoisted pair for %s", (owner) => {
    const { input, write } = fixture();
    const cwd = owner === "application:api" ? "apps/api" : "packages/lib";
    const config = `${cwd}/vitest.config.ts`;
    const manifest = `${cwd}/package.json`;
    const owners = [["application:web", "apps/web"], ["application:api", "apps/api"], ["package:lib", "packages/lib"]] as const;
    input.config.testingSystem = proposeTestingSystem(input.config.model, { suites: owners.map(([id, directory]) => ({
      id: id.slice(id.indexOf(":") + 1), owner: id, kind: "unit", runner: "vitest", runnerVersion: "4.1.12",
      cwd: directory, config: id === owner ? config : null,
      files: { include: [`${directory}/tests/**/*.unit.test.ts`], exclude: [] }, timeoutMs: 30000, environment: "node",
      bridgeVersion: null, command: null, retryPolicy: { retries: 0 }, requiredCapabilities: ["discovery", "results"],
      participants: [], variants: [{ id: "default", required: true, project: null, platform: "any", shards: ["default"] }], prerequisites: [],
      coverage: { mode: id === owner ? "report" : "none", metrics: ["lines"], thresholds: {}, include: [`${directory}/src/**/*.ts`], exclude: [] },
    })) });
    write(manifest, JSON.stringify({ devDependencies: { vitest: "^4.1.0", "@vitest/coverage-v8": "^4.1.0" } }));
    write("node_modules/vitest/package.json", JSON.stringify({ version: "4.1.12" }));
    const provider = "node_modules/@vitest/coverage-v8/package.json";
    const pair = () => checkWorkspaceTests(input).execution.filter(({ ruleId, status }) => ruleId === "DEPS-014" && status !== "not-applicable");
    expect(pair()).toMatchObject([{ status: "unknown" }]);
    write(provider, JSON.stringify({ version: "4.1.11" }));
    input.config.tooling.rules = { "DEPS-014": { exceptions: [manifest] } };
    expect(pair()).toMatchObject([{ status: "excepted" }]);
    expect(checkWorkspaceTests(input).diagnostics.some(({ ruleId }) => ruleId === "DEPS-014")).toBe(false);
    input.config.tooling.rules = {};
    const before = checkWorkspaceTests(input);
    expect(before.errors).toEqual([]);
    expect(before.diagnostics).toContainEqual(expect.objectContaining({ ruleId: "TEST-007", location: { file: config } }));
    expect(before.diagnostics.filter(({ ruleId }) => ruleId === "DEPS-014")).toMatchObject([{ location: { file: manifest } }]);
    expect(before.diagnostics.filter(({ ruleId }) => ruleId === "TEST-002")).toHaveLength(3);
    write(config, "export default {};\n");
    write(provider, JSON.stringify({ version: "4.1.12" }));
    const after = checkWorkspaceTests(input);
    expect(after.diagnostics.filter(({ ruleId, location }) => ruleId === "DEPS-014" || location?.file === config)).toEqual([]);
    expect(after.execution).toContainEqual(expect.objectContaining({ ruleId: "DEPS-014", status: "completed",
      scope: expect.objectContaining({ coverage: "observed", paths: expect.arrayContaining([manifest, provider]) }) }));
  });

  it("stops at a symbolic link above a declared test file and reports the path once", () => {
    const { input, write } = fixture();
    const target = path.join(input.root, "apps/api/tests");
    fs.rmSync(target, { recursive: true });
    write("other/required.test.ts", "export {};\n");
    fs.symlinkSync(path.join(input.root, "other"), target, "junction");
    const result = checkWorkspaceTests(input);
    expect(result.errors).toEqual([]);
    expect(result.diagnostics.filter(({ ruleId }) => ruleId === "STRUCTURE-003" || ruleId === "TEST-007"))
      .toMatchObject([{ ruleId: "STRUCTURE-003", location: { file: "apps/api/tests" } }]);
    expect(result.execution).toContainEqual(expect.objectContaining({ ruleId: "TEST-007", status: "unknown" }));
  });

  it("checks literal server test files without treating discovery globs as paths", () => {
    const { input, write } = fixture();
    const result = () => checkWorkspaceTests(input).diagnostics.filter(({ ruleId }) => ruleId === "TEST-007");
    const file = "apps/api/tests/required.test.ts";
    expect(result()).toMatchObject([{ location: { file }, severity: "error" }]);
    input.config.tooling.rules = { "TEST-007": { exceptions: [file] } };
    expect(result()).toEqual([]);
    input.config.tooling.rules = {};
    write(file, "export {};\n");
    expect(result()).toEqual([]);
    expect(checkWorkspaceTests(input).execution).toContainEqual(expect.objectContaining({ ruleId: "TEST-007",
      status: "completed", scope: expect.objectContaining({ paths: [file], coverage: "observed" }) }));
  });
});
