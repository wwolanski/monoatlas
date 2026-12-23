/*
 * @scenario-id monoatlas-analyzer-analysis-workspace-package-analysis
 * @targets package:analyzer
 * @scenario uses declared package capabilities without React runtime: %j
 * @flow Read a configured repository → run analyzer stages → inspect diagnostics and execution evidence.
 * @expect The analyzer reports the verified result: uses declared package capabilities without React runtime: %j
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { consumerProjectFiles } from "#src/features/analysis/composition/consumer-project-files.js";
import { resolveUiPolicies } from "#src/features/architecture/inspection.js";
import { resolveRepositoryModel } from "@monoatlas/analyzer/architecture";

import { repositoryModelConfig } from "../../../../../scripts/acceptance/fixtures/repository-model.mjs";
import { runWorkspacePackageAnalysis } from "../../../src/features/analysis/composition/workspace-package-analysis.js";
import { runWorkspaceTools } from "../../../src/features/analysis/composition/workspace-tools.js";

import type { WorkspaceInventory } from "../../../src/features/analysis/application/ports/out/types/workspace-operations-port.js";

const roots: string[] = [];
const defaultPolicy = repositoryModelConfig({ apps: [], servers: [], unmanaged: [], packages: [
  { id: "fixture", workspaceId: "fixture", root: "packages/fixture", name: "@example/fixture", capabilities: ["node"] },
] }).packages.fixture.policy;

function packageIdOf(owner: unknown) {
  return typeof owner === "object" && owner && "packageId" in owner ? owner.packageId : undefined;
}

function makeRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-workspace-package-analysis-"));
  roots.push(root);
  return root;
}

function write(root: string, file: string, contents: string) {
  const absolute = path.join(root, file);
  fs.mkdirSync(path.dirname(absolute), { recursive: true });
  fs.writeFileSync(absolute, contents);
  return absolute;
}

describe("locality consumer project members", () => {
  it("preserves selected order and admits only ignored members of the managed owner", () => {
    const root = makeRoot();
    const selected = "packages/a/src/selected.ts";
    const generated = "packages/a/src/generated/consumer.ts";
    const configuredIgnore = "packages/a/src/generated/skip.ts";
    const nestedOwner = "packages/a/nested/other.ts";
    const installed = "packages/a/node_modules/lib/index.ts";
    for (const file of [selected, generated, configuredIgnore, nestedOwner, installed]) write(root, file, "export {};\n");
    const link = path.join(root, "packages/a/src/generated/link.ts");
    fs.symlinkSync(path.join(root, selected), link);
    const inventory = { files: [{ path: selected, workspaceId: "a" }], nodes: [
      { id: "node-a", workspaceId: "a", root: "packages/a", managed: true },
      { id: "b", root: "packages/a/nested", managed: true },
    ], excluded: [
      { path: "packages/a/src/generated", reason: "gitignore" },
      { path: "packages/a/nested", reason: "gitignore" },
      { path: "packages/a/node_modules", reason: "gitignore" },
    ] };
    const project = { workspaceId: "a", fileNames: [generated, selected, configuredIgnore, nestedOwner, installed, link] };
    expect(consumerProjectFiles(root, project, inventory, [configuredIgnore])).toEqual([selected, generated]);
  });
});

function writePackageManifest(root: string, id: string, packageRoot = `packages/${id}`) {
  write(root, `${packageRoot}/package.json`, JSON.stringify({ name: `@example/${id}`, version: "1.0.0", type: "module" }));
}

type PackagePolicy = typeof defaultPolicy;
type Overrides = Partial<Omit<PackagePolicy, "layers">> & { layers?: Partial<PackagePolicy["layers"]> };
type Contract = ReturnType<typeof repositoryModelConfig>["packages"][string]["contract"];
type FixtureConfig = ReturnType<typeof setup>["config"];

function policy(overrides: Overrides = {}) {
  const source = defaultPolicy;
  return { ...structuredClone(source), ...overrides, layers: { ...source.layers, ...(overrides.layers ?? {}) } };
}

function setup(packages: {
  id: string;
  root: string;
  name?: string;
  capabilities?: string[];
  packagePolicy?: Overrides;
  contract?: Contract;
}[]) {
  const repository = repositoryModelConfig({
    apps: [], servers: [], unmanaged: [],
    packages: packages.map(({ id, root, name = `@example/${id}`, capabilities = ["node"] }) => ({
      id, workspaceId: id, root, name, capabilities,
    })),
  });
  for (const entry of packages) {
    repository.packages[entry.id].policy = policy(entry.packagePolicy);
    if (entry.contract) repository.packages[entry.id].contract = structuredClone(entry.contract);
  }
  repository.tooling.tools.eslint.enabled = true;
  repository.tooling.typescript.projects = [];
  repository.tooling.typescript.lintProject = null;
  repository.tooling.typescript.manifest = [];
  repository.tooling.tools.typecheck.projects = [];

  const model = resolveRepositoryModel(repository);
  const nodes: (WorkspaceInventory["nodes"][number] & { workspaceId: string })[] = [{ id: "$root", root: ".", workspaceId: "$root", owner: { kind: "repository" }, managed: true }];
  for (const pkg of model.packages) nodes.push({ id: pkg.workspaceId, root: pkg.root, workspaceId: pkg.workspaceId,
    owner: pkg.owner, managed: true, packagePolicy: pkg.policy });
  const inventory: WorkspaceInventory = { nodes, files: [], issues: [], excluded: [] };
  return { config: { ...repository, model }, inventory };
}

function resolveAuthoredConfig(config: FixtureConfig) {
  const authored: Partial<FixtureConfig> = structuredClone(config);
  delete authored.model;
  return resolveRepositoryModel(authored);
}

function addFile(inventory: WorkspaceInventory, model: FixtureConfig["model"], packageId: string, file: string) {
  const pkg = model.packages.find((entry) => entry.id === packageId);
  assert.ok(pkg);
  inventory.files.push({ path: file, workspaceId: pkg.workspaceId, owner: pkg.owner });
}

async function analyze(root: string, config: FixtureConfig, inventory: Partial<WorkspaceInventory>) {
  return runWorkspacePackageAnalysis({ root, config, inventory, command: "lint" });
}

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("R7 package runtime globals", () => {
  it.each([
    { capabilities: ["browser"], source: "export const runtime = window.location;\n", missing: null },
    { capabilities: ["browser"], source: "export const runtime = process.version;\n", missing: "process" },
    { capabilities: ["node"], source: "export const runtime = process.version;\n", missing: null },
    { capabilities: ["node"], source: "export const runtime = window.location;\n", missing: "window" },
    { capabilities: ["browser", "node"], source: "export const runtime = [window.location, process.version];\n", missing: null },
  ])("uses declared package capabilities without React runtime: %j", async ({ capabilities, source, missing }) => {
    const root = makeRoot();
    const { config, inventory } = setup([{ id: "runtime", root: "packages/runtime", capabilities, packagePolicy: { layout: "flat" } }]);
    writePackageManifest(root, "runtime");
    const file = "packages/runtime/src/runtime.js";
    write(root, file, source);
    addFile(inventory, config.model, "runtime", file);
    const result = await analyze(root, config, inventory);
    assert.deepEqual(result.errors, [], JSON.stringify(result));
    const undefinedNames = result.diagnostics.filter(({ ruleId }) => ruleId === "no-undef");
    if (missing) assert.ok(undefinedNames.some(({ message }) => message.includes(missing)), JSON.stringify(result));
    else assert.deepEqual(undefinedNames, [], JSON.stringify(result));
    assert.ok(!result.diagnostics.some(({ ruleId }) => ruleId.startsWith("REACT-") || ruleId.startsWith("react")));
  });

  it("uses an exact entry capability before the permissive package-level fallback", async () => {
    const root = makeRoot();
    const { config, inventory } = setup([{ id: "runtime", root: "packages/runtime", capabilities: ["browser", "node"], packagePolicy: { layout: "flat" } }]);
    config.packages.runtime.contract = { kind: "node", distribution: "source", entries: {
      ".": { source: "src/runtime.js", capabilities: ["node"], kind: "runtime" },
    } };
    config.model = resolveAuthoredConfig(config);
    writePackageManifest(root, "runtime");
    const file = "packages/runtime/src/runtime.js";
    write(root, file, "export const runtime = window.location;\n");
    addFile(inventory, config.model, "runtime", file);
    const result = await analyze(root, config, inventory);
    assert.deepEqual(result.errors, [], JSON.stringify(result));
    assert.ok(result.diagnostics.some(({ ruleId, message }) => ruleId === "no-undef" && message.includes("window")), JSON.stringify(result));
  });
});

describe("workspace package policy analysis", () => {
  it("uses the canonical package owner context for custom layers and reports BOUNDARY-002", async () => {
    const root = makeRoot();
    const { config, inventory } = setup([{ id: "core", root: "packages/core", packagePolicy: {
      layout: "layered", layers: { domain: "lib/core", infrastructure: "lib/adapters" },
    } }]);
    writePackageManifest(root, "core");
    write(root, "packages/core/lib/core/model.js", "import { load } from '../adapters/store.js';\nexport const model = load();\n");
    write(root, "packages/core/lib/adapters/store.js", "export const load = () => true;\n");
    addFile(inventory, config.model, "core", "packages/core/lib/core/model.js");
    addFile(inventory, config.model, "core", "packages/core/lib/adapters/store.js");

    const result = await analyze(root, config, inventory);

    assert.ok(result.diagnostics.some(({ ruleId, location }) => ruleId === "BOUNDARY-002" && location?.file === "packages/core/lib/core/model.js"), JSON.stringify(result));
    assert.ok(result.execution.some(({ owner, status, ruleId }) => packageIdOf(owner) === "core" && status === "completed" && ruleId === undefined),
      "the package ESLint executor completes in the selected owner context");
  });

  it("keeps a flat package with domain-named folders outside layered role checks", async () => {
    const root = makeRoot();
    const { config, inventory } = setup([{ id: "flat", root: "packages/flat", packagePolicy: { layout: "flat" } }]);
    writePackageManifest(root, "flat");
    write(root, "packages/flat/src/domain/model.js", "import { load } from '../infrastructure/store.js';\nexport const model = load();\n");
    write(root, "packages/flat/src/infrastructure/store.js", "export const load = () => true;\n");
    addFile(inventory, config.model, "flat", "packages/flat/src/domain/model.js");
    addFile(inventory, config.model, "flat", "packages/flat/src/infrastructure/store.js");

    const result = await analyze(root, config, inventory);

    assert.equal(result.diagnostics.some(({ ruleId }) => ruleId === "BOUNDARY-002"), false, JSON.stringify(result));
    assert.ok(result.execution.some(({ owner, status }) => packageIdOf(owner) === "flat" && status === "completed"));
  });

  it("activates auto roles only after two configured role directories exist", async () => {
    const root = makeRoot();
    const { config, inventory } = setup([{ id: "automatic", root: "packages/automatic", packagePolicy: {
      layout: "auto", layers: { domain: "src/domain", infrastructure: "src/infrastructure" },
    } }]);
    writePackageManifest(root, "automatic");
    write(root, "packages/automatic/src/domain/model.js", "import { load } from '../shared.js';\nexport const model = load();\n");
    write(root, "packages/automatic/src/shared.js", "export const load = () => true;\n");
    addFile(inventory, config.model, "automatic", "packages/automatic/src/domain/model.js");
    addFile(inventory, config.model, "automatic", "packages/automatic/src/shared.js");
    const oneDirectory = await analyze(root, config, inventory);
    write(root, "packages/automatic/src/infrastructure/store.js", "export const store = true;\n");
    write(root, "packages/automatic/src/domain/model.js", "import { store } from '../infrastructure/store.js';\nexport const model = store;\n");
    addFile(inventory, config.model, "automatic", "packages/automatic/src/infrastructure/store.js");

    const twoDirectories = await analyze(root, config, inventory);

    assert.equal(oneDirectory.diagnostics.some(({ ruleId }) => ruleId === "BOUNDARY-002"), false, JSON.stringify(oneDirectory));
    assert.ok(twoDirectories.diagnostics.some(({ ruleId, location }) => ruleId === "BOUNDARY-002" && location?.file === "packages/automatic/src/domain/model.js"), JSON.stringify(twoDirectories));
  });

  it("reports disabled and active sibling package policies separately", async () => {
    const root = makeRoot();
    const { config, inventory } = setup([
      { id: "disabled", root: "packages/disabled", packagePolicy: { enabled: false, layout: "layered" } },
      { id: "active", root: "packages/active", packagePolicy: { layout: "layered" } },
    ]);
    for (const id of ["disabled", "active"]) {
      writePackageManifest(root, id);
      write(root, `packages/${id}/src/domain/model.js`, "import { load } from '../infrastructure/store.js';\nexport const model = load();\n");
      write(root, `packages/${id}/src/infrastructure/store.js`, "export const load = () => true;\n");
      addFile(inventory, config.model, id, `packages/${id}/src/domain/model.js`);
      addFile(inventory, config.model, id, `packages/${id}/src/infrastructure/store.js`);
    }

    const result = await analyze(root, config, inventory);

    assert.equal(result.execution.find(({ owner, executor }) => packageIdOf(owner) === "disabled" && executor.rule === "eslint")?.status, "disabled");
    assert.ok(result.diagnostics.some(({ ruleId, location }) => ruleId === "BOUNDARY-002" && location?.file === "packages/active/src/domain/model.js"));
    assert.equal(result.diagnostics.some(({ ruleId, location }) => ruleId === "BOUNDARY-002" && location?.file?.startsWith("packages/disabled/")), false);
  });

  it("independently selects package source lint and layer checks", async () => {
    const root = makeRoot();
    const settings = [
      { id: "language", enabled: false, sourceLint: true },
      { id: "layers", enabled: true, sourceLint: false },
      { id: "both", enabled: true, sourceLint: true },
      { id: "neither", enabled: false, sourceLint: false },
    ];
    const { config, inventory } = setup(settings.map(({ id, enabled, sourceLint }) => ({
      id, root: "packages/" + id, packagePolicy: { enabled, sourceLint, layout: "layered" },
    })));
    for (const { id } of settings) {
      writePackageManifest(root, id);
      const file = `packages/${id}/src/domain/model.js`;
      const store = `packages/${id}/src/infrastructure/store.js`;
      write(root, file, "import { load } from '../infrastructure/store.js';\nexport const model = load();\nexport const regex = /\\x01/;\n");
      write(root, store, "export const load = () => true;\n");
      addFile(inventory, config.model, id, file);
      addFile(inventory, config.model, id, store);
    }
    const result = await analyze(root, config, inventory);
    expect(result.errors).toEqual([]);
    for (const { id, enabled, sourceLint } of settings) {
      const owned = result.diagnostics.filter(({ location }) => location?.file === `packages/${id}/src/domain/model.js`);
      expect(owned.some(({ ruleId }) => ruleId === "QUALITY-002"), id).toBe(sourceLint);
      expect(owned.some(({ ruleId }) => ruleId === "BOUNDARY-002"), id).toBe(enabled);
    }
  });

  it("applies controlled severity and exceptions to package rule diagnostics", async () => {
    const root = makeRoot();
    const { config, inventory } = setup([{ id: "controlled", root: "packages/controlled", packagePolicy: { layout: "layered" } }]);
    writePackageManifest(root, "controlled");
    write(root, "packages/controlled/src/domain/model.js", "import { load } from '../infrastructure/store.js';\nexport const model = load();\n");
    write(root, "packages/controlled/src/infrastructure/store.js", "export const load = () => true;\n");
    addFile(inventory, config.model, "controlled", "packages/controlled/src/domain/model.js");
    addFile(inventory, config.model, "controlled", "packages/controlled/src/infrastructure/store.js");
    const boundaryRule = { enabled: true, severity: "warning", options: {}, exceptions: [] };
    config.tooling.rules["BOUNDARY-002"] = boundaryRule;
    config.model = resolveAuthoredConfig(config);

    const warning = await analyze(root, config, inventory);
    config.tooling.rules["BOUNDARY-002"] = { ...boundaryRule, exceptions: ["packages/controlled/src/domain/**"] };
    config.model = resolveAuthoredConfig(config);
    const excepted = await analyze(root, config, inventory);

    assert.equal(warning.diagnostics.find(({ ruleId }) => ruleId === "BOUNDARY-002")?.severity, "warning");
    assert.equal(excepted.diagnostics.some(({ ruleId }) => ruleId === "BOUNDARY-002"), false);
  });

  it("runs package core API checks and retains observed rule execution paths", async () => {
    const root = makeRoot();
    const { config, inventory } = setup([{ id: "io", root: "packages/io", packagePolicy: {
      layout: "layered", layers: { domain: "lib/core", infrastructure: "lib/adapters" },
    } }]);
    writePackageManifest(root, "io");
    write(root, "packages/io/lib/core/network.js", 'import { createElement } from "react";\nexport const response = fetch("/endpoint").then(() => createElement("div"));\n');
    addFile(inventory, config.model, "io", "packages/io/lib/core/network.js");

    const result = await analyze(root, config, inventory);
    const observation = result.execution.find(({ owner, ruleId }) => packageIdOf(owner) === "io" && ruleId === "BOUNDARY-037");

    assert.ok(result.diagnostics.some(({ ruleId, location }) => ruleId === "BOUNDARY-011" && location?.file === "packages/io/lib/core/network.js"));
    assert.ok(result.diagnostics.some(({ ruleId, location }) => ruleId === "BOUNDARY-037" && location?.file === "packages/io/lib/core/network.js"), JSON.stringify(result));
    assert.equal(observation?.status, "completed", JSON.stringify(result.execution));
    assert.equal(observation?.scope.coverage, "observed");
    assert.deepEqual(observation?.scope.paths, ["packages/io/lib/core/network.js"]);
  });

  it("does not JavaScript-parse package TypeScript outside the explicit project", async () => {
    const root = makeRoot();
    const { config, inventory } = setup([{ id: "typed", root: "packages/typed", packagePolicy: { layout: "layered" } }]);
    writePackageManifest(root, "typed");
    write(root, "packages/typed/src/domain/model.ts", "export const model: number = 1;\n");
    addFile(inventory, config.model, "typed", "packages/typed/src/domain/model.ts");
    config.tooling.typescript.manifest = ["packages/typed/**/*.ts"];

    const result = await analyze(root, config, inventory);

    assert.ok(result.errors.some(({ message, owner }) => packageIdOf(owner) === "typed" && message.includes("outside every explicit package-owned TypeScript project")));
    assert.ok(result.execution.some(({ owner, status, scope }) => packageIdOf(owner) === "typed" && status === "unknown" && scope.paths.includes("packages/typed/src/domain/model.ts")));
    assert.equal(result.errors.some(({ message }) => message.includes("Parsing error")), false);
  });

  it("uses rule controls and exceptions independently of package policy and source lint", async () => {
    const root = makeRoot();
    const { config, inventory } = setup([{ id: "typed", root: "packages/typed", packagePolicy: { layout: "flat", enabled: false } }]);
    writePackageManifest(root, "typed");
    const source = "packages/typed/src/public/model.ts";
    const absoluteSource = write(root, source, "export interface PublicShape { value: string; }\n");
    const tsconfig = "packages/typed/tsconfig.json";
    write(root, tsconfig, JSON.stringify({ compilerOptions: { strict: true, noEmit: true }, include: ["src/**/*.ts"] }));
    addFile(inventory, config.model, "typed", source);
    config.tooling.typescript.projects = [tsconfig];
    config.tooling.typescript.manifest = ["packages/typed/**/*.ts"];
    const project = { path: tsconfig, workspaceId: "typed", owner: config.model.packages[0].owner, fileNames: [absoluteSource] };
    const typeRule = { enabled: true, severity: "error", options: {}, exceptions: [] };
    config.tooling.rules["TYPE-003"] = typeRule;
    const runChecks = () => runWorkspacePackageAnalysis({ root, config, inventory, projects: [project], command: "check", eslintArgs: ["--checks-only"] });

    const active = await runChecks();
    expect(active.diagnostics.some(({ ruleId, location }) => ruleId === "TYPE-003" && location?.file === source)).toBe(true);
    expect(active.execution.find(({ owner, ruleId }) => packageIdOf(owner) === "typed" && ruleId === "TYPE-003"))
      .toMatchObject({ status: "completed", scope: { coverage: "observed", paths: [source] } });

    config.tooling.rules["TYPE-003"] = { ...typeRule, enabled: false };
    const disabled = await runChecks();
    expect(disabled.diagnostics.some(({ ruleId }) => ruleId === "TYPE-003")).toBe(false);
    expect(disabled.execution.find(({ owner, ruleId }) => packageIdOf(owner) === "typed" && ruleId === "TYPE-003")?.status).toBe("disabled");

    expect(disabled.execution.filter(({ ruleId }) => ruleId === "TYPE-001" || ruleId === "TYPE-004")
      .map(({ status }) => status)).toEqual(["completed", "completed"]);

    config.tooling.rules["TYPE-003"] = { ...typeRule, exceptions: [source] };
    const excepted = await runChecks();
    expect(excepted.diagnostics.some(({ ruleId }) => ruleId === "TYPE-003")).toBe(false);
    expect(excepted.execution.find(({ owner, ruleId }) => packageIdOf(owner) === "typed" && ruleId === "TYPE-003"))
      .toMatchObject({ status: "completed", scope: { coverage: "observed", paths: [source] } });
  });

  it("executes explicitly selected typed switch lint in a package with source lint disabled", async () => {
    const root = makeRoot();
    const { config, inventory } = setup([{ id: "typed", root: "packages/typed", packagePolicy: {
      layout: "flat", enabled: false, sourceLint: false, typedSwitchExhaustiveness: true,
    } }]);
    writePackageManifest(root, "typed");
    const source = "packages/typed/src/model.ts";
    const absoluteSource = write(root, source, 'export function choose(value: "a" | "b"): number { switch (value) { case "a": return 1; default: return 0; } }');
    const tsconfig = "packages/typed/tsconfig.json";
    write(root, tsconfig, JSON.stringify({ compilerOptions: { strict: true, noEmit: true }, include: ["src/**/*.ts"] }));
    config.tooling.typescript.projects = [tsconfig];
    config.tooling.typescript.manifest = ["packages/typed/**/*.ts"];
    config.model = resolveAuthoredConfig(config);
    const owner = config.model.packages[0].owner;
    addFile(inventory, config.model, "typed", source);
    const project = { path: tsconfig, workspaceId: "typed", owner, fileNames: [absoluteSource] };
    const applications = resolveUiPolicies(config.model).applications;
    const result = await runWorkspacePackageAnalysis({ root, config, inventory, projects: [project], command: "lint", uiPolicyApplications: applications });
    expect(result.errors).toEqual([]);
    expect(result.diagnostics.filter(({ ruleId }) => ruleId === "TYPESCRIPT-008")).toEqual([
      expect.objectContaining({ location: expect.objectContaining({ file: source }) }),
    ]);
    expect(result.execution).toContainEqual(expect.objectContaining({ ruleId: "TYPESCRIPT-008", ruleApplicationId: applications[0].id,
      owner, status: "completed", scope: expect.objectContaining({ coverage: "observed", paths: [source] }) }));
    config.tooling.rules["TYPESCRIPT-008"] = { enabled: false, severity: null, options: {}, exceptions: [] };
    config.model = resolveAuthoredConfig(config);
    const disabledApplications = resolveUiPolicies(config.model).applications;
    const disabled = await runWorkspacePackageAnalysis({ root, config, inventory, projects: [project], command: "lint", uiPolicyApplications: disabledApplications });
    expect(disabled.diagnostics.some(({ ruleId }) => ruleId === "TYPESCRIPT-008")).toBe(false);
    expect(disabled.execution).toContainEqual(expect.objectContaining({ ruleId: "TYPESCRIPT-008", ruleApplicationId: disabledApplications[0].id,
      owner, status: "disabled", scope: expect.objectContaining({ paths: [source] }) }));
  });

  it("counts external package consumers without claiming their files for the declaring package", async () => {
    const root = makeRoot();
    const { config, inventory } = setup([
      { id: "typed", root: "packages/typed", packagePolicy: { layout: "flat" } },
      { id: "other", root: "packages/other", packagePolicy: { layout: "flat" } },
    ]);
    const source = "packages/typed/src/model.ts";
    const projects = config.model.packages.map(({ id, workspaceId, owner, root: directory }) => {
      writePackageManifest(root, id);
      const project = directory + "/tsconfig.json";
      write(root, project, JSON.stringify({ compilerOptions: { strict: true, noEmit: true }, include: ["src/**/*.ts"] }));
      const consumers = ["first", "second"].map((name) => directory + "/src/" + name + ".ts");
      const fileNames = (id === "typed" ? [source] : consumers).map((file) => {
        addFile(inventory, config.model, id, file);
        return write(root, file, id === "typed" ? "export interface Shape { count: number }\n"
          : 'import type { Shape } from "../../typed/src/model"; export const get = (value: Shape) => value.count;\n');
      });
      return { workspaceId, owner, path: project, fileNames };
    });
    config.tooling.typescript.projects = projects.map((project) => project.path);
    config.tooling.typescript.manifest = ["packages/**/*.ts"];
    const result = await runWorkspacePackageAnalysis({ root, config, inventory, projects, command: "check", eslintArgs: ["--checks-only"] });
    expect(result.errors).toEqual([]);
    expect(result.diagnostics.filter(({ ruleId }) => ruleId.startsWith("TYPE-")).map(({ ruleId }) => ruleId)).toEqual(["TYPE-001"]);
    expect(result.execution.find(({ owner, ruleId }) => packageIdOf(owner) === "typed" && ruleId === "TYPE-001")?.scope.paths).toEqual([source]);
  });

  it.each(["source-entrypoints", "runtime", "types"] as const)("treats declared %s package entries as public type APIs", async (entry) => {
    const root = makeRoot();
    const source = "packages/public-api/src/index.ts";
    const contract: Contract = { kind: "pure", distribution: "source", entries: {
      ".": { source: "src/index.ts", capabilities: ["browser", "node"], kind: entry === "types" ? "types" : "runtime" },
    } };
    const { config, inventory } = setup([{ id: "public-api", root: "packages/public-api", capabilities: ["browser", "node"], packagePolicy: {
      layout: "flat", enabled: false, sourceEntrypoints: entry === "source-entrypoints" ? ["src/index.ts"] : [],
    }, ...(entry === "source-entrypoints" ? {} : { contract }) }]);
    writePackageManifest(root, "public-api");
    const absoluteSource = write(root, source, "export interface PublicShape { value: string; }\n");
    addFile(inventory, config.model, "public-api", source);
    const tsconfig = "packages/public-api/tsconfig.json";
    write(root, tsconfig, JSON.stringify({ compilerOptions: { strict: true, noEmit: true }, include: ["src/**/*.ts"] }));
    config.tooling.typescript.projects = [tsconfig];
    config.tooling.typescript.manifest = ["packages/public-api/**/*.ts"];
    for (const ruleId of ["TYPE-001", "TYPE-003", "TYPE-004"]) {
      config.tooling.rules[ruleId] = { enabled: true, severity: "error", options: {}, exceptions: [] };
    }
    const project = { path: tsconfig, workspaceId: "public-api", owner: config.model.packages[0].owner, fileNames: [absoluteSource] };

    const result = await runWorkspacePackageAnalysis({ root, config, inventory, projects: [project], command: "check", eslintArgs: ["--checks-only"] });

    expect(result.errors).toEqual([]);
    expect(result.diagnostics.some(({ ruleId, location }) => ruleId === "TYPE-001" && location?.file === source)).toBe(true);
    expect(result.diagnostics.some(({ ruleId }) => ["TYPE-003", "TYPE-004"].includes(ruleId))).toBe(false);
  });

  it("recognizes a dedicated type declaration re-exported from a declared runtime entry", async () => {
    const root = makeRoot();
    const index = "packages/public-types/src/index.ts";
    const source = "packages/public-types/src/public.types.ts";
    const contract: Contract = { kind: "pure", distribution: "source", entries: {
      ".": { source: "src/index.ts", capabilities: ["browser", "node"], kind: "runtime" },
    } };
    const { config, inventory } = setup([{ id: "public-types", root: "packages/public-types", capabilities: ["browser", "node"], packagePolicy: {
      layout: "flat",
    }, contract }]);
    writePackageManifest(root, "public-types");
    const absoluteIndex = write(root, index, 'export type { PublicShape } from "./public.types.js";\n');
    const absoluteSource = write(root, source, "export interface PublicShape { value: string; }\n");
    addFile(inventory, config.model, "public-types", index);
    addFile(inventory, config.model, "public-types", source);
    const tsconfig = "packages/public-types/tsconfig.json";
    write(root, tsconfig, JSON.stringify({ compilerOptions: { strict: true, noEmit: true }, include: ["src/**/*.ts"] }));
    config.tooling.typescript.projects = [tsconfig];
    config.tooling.typescript.manifest = ["packages/public-types/**/*.ts"];
    for (const ruleId of ["TYPE-001", "TYPE-003", "TYPE-004"]) {
      config.tooling.rules[ruleId] = { enabled: true, severity: "error", options: {}, exceptions: [] };
    }
    const project = { path: tsconfig, workspaceId: "public-types", owner: config.model.packages[0].owner,
      fileNames: [absoluteIndex, absoluteSource] };

    const result = await runWorkspacePackageAnalysis({ root, config, inventory, projects: [project], command: "check", eslintArgs: ["--checks-only"] });

    expect(result.errors).toEqual([]);
    expect(result.diagnostics.some(({ ruleId }) => ["TYPE-001", "TYPE-003", "TYPE-004"].includes(ruleId))).toBe(false);
  });

  it("reports unknown package scope instead of aborting when inventory file facts are unavailable", async () => {
    const root = makeRoot();
    const { config, inventory } = setup([{ id: "missing", root: "packages/missing" }]);
    writePackageManifest(root, "missing");
    const result = await analyze(root, config, { nodes: inventory.nodes });

    assert.ok(result.errors.some(({ message }) => message.includes("inventory file facts are unavailable")));
    expect(result.execution.filter(({ executor }) => executor.rule === "type-locality")
      .map(({ status }) => status)).toEqual(["unknown", "unknown", "unknown"]);
    assert.equal(result.execution.find(({ owner, executor }) => packageIdOf(owner) === "missing" && executor.rule === "eslint")?.status, "unknown");
  });

  it("keeps package sources out of generic ESLint and records per-package projection once", async () => {
    const root = makeRoot();
    const { config, inventory } = setup([{ id: "core", root: "packages/core", packagePolicy: { layout: "layered" } }]);
    writePackageManifest(root, "core");
    write(root, "packages/core/src/domain/model.js", "export const model = true;\n");
    addFile(inventory, config.model, "core", "packages/core/src/domain/model.js");

    const result = await runWorkspaceTools({ root, config, inventory, command: "lint" });

    const packageRecords = result.execution.filter(({ owner, executor }) => packageIdOf(owner) === "core" && executor.rule === "eslint");
    assert.equal(packageRecords.length, 1);
    assert.equal(packageRecords[0].status, "completed", JSON.stringify(result));
    assert.equal(packageRecords[0].scope.paths[0], "packages/core/src/domain/model.js");
    assert.equal(result.execution.some(({ owner, scope }) => packageIdOf(owner) === "core" && scope.description?.startsWith("Explicit node owner file list")), false);
  });
});
