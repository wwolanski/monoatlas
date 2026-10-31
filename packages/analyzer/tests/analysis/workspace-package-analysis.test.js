import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, it } from "vitest";

import { resolveRepositoryModel } from "@repoatlas/analyzer/architecture";
import { repositoryModelConfig } from "../../../../scripts/acceptance/fixtures/repository-model.mjs";
import { runWorkspacePackageAnalysis, projectWorkspacePackageConfig } from "../../src/composition/workspace-package-analysis.js";
import { runWorkspaceTools } from "../../src/composition/workspace-tools.js";

const roots = [];
const defaultPolicy = repositoryModelConfig({ apps: [], servers: [], unmanaged: [], packages: [
  { id: "fixture", workspaceId: "fixture", root: "packages/fixture", name: "@example/fixture", capabilities: ["node"] },
] }).packages.fixture.policy;

function makeRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-workspace-package-analysis-"));
  roots.push(root);
  return root;
}

function write(root, file, contents) {
  const absolute = path.join(root, file);
  fs.mkdirSync(path.dirname(absolute), { recursive: true });
  fs.writeFileSync(absolute, contents);
  return absolute;
}

function writePackageManifest(root, id, packageRoot = `packages/${id}`) {
  write(root, `${packageRoot}/package.json`, JSON.stringify({ name: `@example/${id}`, version: "1.0.0", type: "module" }));
}

function policy(overrides = {}) {
  const source = defaultPolicy;
  return { ...structuredClone(source), ...overrides, layers: { ...source.layers, ...(overrides.layers ?? {}) } };
}

function setup(packages) {
  const repository = repositoryModelConfig({
    apps: [], servers: [], unmanaged: [],
    packages: packages.map(({ id, root, name = `@example/${id}`, capabilities = ["node"] }) => ({
      id, workspaceId: id, root, name, capabilities,
    })),
  });
  for (const entry of packages) repository.packages[entry.id].policy = policy(entry.packagePolicy);
  repository.tooling.tools.eslint.enabled = true;
  repository.tooling.typescript.projects = [];
  repository.tooling.typescript.lintProject = null;
  repository.tooling.typescript.manifest = [];
  repository.tooling.tools.typecheck.projects = [];

  const model = resolveRepositoryModel(repository);
  const nodes = [{ id: "$root", root: ".", workspaceId: "$root", owner: { kind: "repository" }, managed: true }];
  for (const pkg of model.packages) nodes.push({ id: pkg.workspaceId, root: pkg.root, workspaceId: pkg.workspaceId,
    owner: pkg.owner, managed: true, packagePolicy: pkg.policy });
  const inventory = { nodes, files: [] };
  return { config: { ...repository, model }, inventory };
}

function addFile(inventory, model, packageId, file) {
  const pkg = model.packages.find((entry) => entry.id === packageId);
  inventory.files.push({ path: file, workspaceId: pkg.workspaceId, owner: pkg.owner });
}

function analyze(root, config, inventory, projects = []) {
  return runWorkspacePackageAnalysis({ root, config, inventory, projects, command: "lint" });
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
  ])("uses declared package capabilities without React runtime: %j", ({ capabilities, source, missing }) => {
    const root = makeRoot();
    const { config, inventory } = setup([{ id: "runtime", root: "packages/runtime", capabilities, packagePolicy: { layout: "flat" } }]);
    writePackageManifest(root, "runtime");
    const file = "packages/runtime/src/runtime.js";
    write(root, file, source);
    addFile(inventory, config.model, "runtime", file);
    const result = analyze(root, config, inventory);
    assert.deepEqual(result.errors, [], JSON.stringify(result));
    const undefinedNames = result.diagnostics.filter(({ ruleId }) => ruleId === "no-undef");
    if (missing) assert.ok(undefinedNames.some(({ message }) => message.includes(missing)), JSON.stringify(result));
    else assert.deepEqual(undefinedNames, [], JSON.stringify(result));
    assert.ok(!result.diagnostics.some(({ ruleId }) => ruleId.startsWith("REACT-") || ruleId.startsWith("react")));
  });

  it("uses an exact entry capability before the permissive package-level fallback", () => {
    const root = makeRoot();
    const { config, inventory } = setup([{ id: "runtime", root: "packages/runtime", capabilities: ["browser", "node"], packagePolicy: { layout: "flat" } }]);
    config.model.packages[0].contract = { kind: "node", distribution: "source", entries: {
      ".": { source: "src/runtime.js", capabilities: ["node"], kind: "runtime" },
    } };
    writePackageManifest(root, "runtime");
    const file = "packages/runtime/src/runtime.js";
    write(root, file, "export const runtime = window.location;\n");
    addFile(inventory, config.model, "runtime", file);
    const result = analyze(root, config, inventory);
    assert.deepEqual(result.errors, [], JSON.stringify(result));
    assert.ok(result.diagnostics.some(({ ruleId, message }) => ruleId === "no-undef" && message.includes("window")), JSON.stringify(result));
  });
});

describe("workspace package policy analysis", () => {
  it("projects custom layered roots and reports domain-to-infrastructure imports as BOUNDARY-002", () => {
    const root = makeRoot();
    const { config, inventory } = setup([{ id: "core", root: "packages/core", packagePolicy: {
      layout: "layered", layers: { domain: "lib/core", infrastructure: "lib/adapters" },
    } }]);
    writePackageManifest(root, "core");
    write(root, "packages/core/lib/core/model.js", "import { load } from '../adapters/store.js';\nexport const model = load();\n");
    write(root, "packages/core/lib/adapters/store.js", "export const load = () => true;\n");
    addFile(inventory, config.model, "core", "packages/core/lib/core/model.js");
    addFile(inventory, config.model, "core", "packages/core/lib/adapters/store.js");

    const projected = projectWorkspacePackageConfig({ root, config, pkg: config.model.packages[0] });
    const result = analyze(root, config, inventory);

    assert.equal(projected.configVersion, 1);
    assert.equal(projected.architecture, null);
    assert.equal(projected.applications, null);
    assert.equal(projected.paths.packages, "packages/core");
    assert.equal(projected.packagePolicy.typeLocality, config.model.packages[0].policy.typeLocality);
    assert.ok(result.diagnostics.some(({ ruleId, location }) => ruleId === "BOUNDARY-002" && location.file === "packages/core/lib/core/model.js"), JSON.stringify(result));
    assert.equal(result.execution.some(({ ruleId }) => ruleId === "BOUNDARY-002"), false, "the shared layer rule does not emit per-rule observations");
  });

  it("keeps a flat package with domain-named folders outside layered role checks", () => {
    const root = makeRoot();
    const { config, inventory } = setup([{ id: "flat", root: "packages/flat", packagePolicy: { layout: "flat" } }]);
    writePackageManifest(root, "flat");
    write(root, "packages/flat/src/domain/model.js", "import { load } from '../infrastructure/store.js';\nexport const model = load();\n");
    write(root, "packages/flat/src/infrastructure/store.js", "export const load = () => true;\n");
    addFile(inventory, config.model, "flat", "packages/flat/src/domain/model.js");
    addFile(inventory, config.model, "flat", "packages/flat/src/infrastructure/store.js");

    const result = analyze(root, config, inventory);

    assert.equal(result.diagnostics.some(({ ruleId }) => ruleId === "BOUNDARY-002"), false, JSON.stringify(result));
    assert.ok(result.execution.some(({ owner, status }) => owner.packageId === "flat" && status === "completed"));
  });

  it("activates auto roles only after two configured role directories exist", () => {
    const root = makeRoot();
    const { config, inventory } = setup([{ id: "automatic", root: "packages/automatic", packagePolicy: {
      layout: "auto", layers: { domain: "src/domain", infrastructure: "src/infrastructure" },
    } }]);
    writePackageManifest(root, "automatic");
    write(root, "packages/automatic/src/domain/model.js", "import { load } from '../shared.js';\nexport const model = load();\n");
    write(root, "packages/automatic/src/shared.js", "export const load = () => true;\n");
    addFile(inventory, config.model, "automatic", "packages/automatic/src/domain/model.js");
    addFile(inventory, config.model, "automatic", "packages/automatic/src/shared.js");
    const oneDirectory = analyze(root, config, inventory);
    write(root, "packages/automatic/src/infrastructure/store.js", "export const store = true;\n");
    write(root, "packages/automatic/src/domain/model.js", "import { store } from '../infrastructure/store.js';\nexport const model = store;\n");
    addFile(inventory, config.model, "automatic", "packages/automatic/src/infrastructure/store.js");

    const twoDirectories = analyze(root, config, inventory);

    assert.equal(oneDirectory.diagnostics.some(({ ruleId }) => ruleId === "BOUNDARY-002"), false, JSON.stringify(oneDirectory));
    assert.ok(twoDirectories.diagnostics.some(({ ruleId, location }) => ruleId === "BOUNDARY-002" && location.file === "packages/automatic/src/domain/model.js"), JSON.stringify(twoDirectories));
  });

  it("reports disabled and active sibling package policies separately", () => {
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

    const result = analyze(root, config, inventory);

    assert.equal(result.execution.find(({ owner }) => owner.packageId === "disabled").status, "disabled");
    assert.ok(result.diagnostics.some(({ ruleId, location }) => ruleId === "BOUNDARY-002" && location.file === "packages/active/src/domain/model.js"));
    assert.equal(result.diagnostics.some(({ ruleId, location }) => ruleId === "BOUNDARY-002" && location.file.startsWith("packages/disabled/")), false);
  });

  it("applies controlled severity and exceptions to package rule diagnostics", () => {
    const root = makeRoot();
    const { config, inventory } = setup([{ id: "controlled", root: "packages/controlled", packagePolicy: { layout: "layered" } }]);
    writePackageManifest(root, "controlled");
    write(root, "packages/controlled/src/domain/model.js", "import { load } from '../infrastructure/store.js';\nexport const model = load();\n");
    write(root, "packages/controlled/src/infrastructure/store.js", "export const load = () => true;\n");
    addFile(inventory, config.model, "controlled", "packages/controlled/src/domain/model.js");
    addFile(inventory, config.model, "controlled", "packages/controlled/src/infrastructure/store.js");
    config.tooling.rules["BOUNDARY-002"] = { enabled: true, severity: "warning", options: {}, exceptions: [] };

    const warning = analyze(root, config, inventory);
    config.tooling.rules["BOUNDARY-002"].exceptions = ["packages/controlled/src/domain/**"];
    const excepted = analyze(root, config, inventory);

    assert.equal(warning.diagnostics.find(({ ruleId }) => ruleId === "BOUNDARY-002")?.severity, "warning");
    assert.equal(excepted.diagnostics.some(({ ruleId }) => ruleId === "BOUNDARY-002"), false);
  });

  it("runs package core API checks and retains observed rule execution paths", () => {
    const root = makeRoot();
    const { config, inventory } = setup([{ id: "io", root: "packages/io", packagePolicy: {
      layout: "layered", layers: { domain: "lib/core", infrastructure: "lib/adapters" },
    } }]);
    writePackageManifest(root, "io");
    write(root, "packages/io/lib/core/network.js", 'export const response = fetch("/endpoint");\n');
    addFile(inventory, config.model, "io", "packages/io/lib/core/network.js");

    const result = analyze(root, config, inventory);
    const observation = result.execution.find(({ owner, ruleId }) => owner.packageId === "io" && ruleId === "BOUNDARY-037");

    assert.ok(result.diagnostics.some(({ ruleId, location }) => ruleId === "BOUNDARY-037" && location.file === "packages/io/lib/core/network.js"), JSON.stringify(result));
    assert.equal(observation?.status, "completed", JSON.stringify(result.execution));
    assert.equal(observation?.scope.coverage, "observed");
    assert.deepEqual(observation?.scope.paths, ["packages/io/lib/core/network.js"]);
  });

  it("does not JavaScript-parse package TypeScript outside the explicit project", () => {
    const root = makeRoot();
    const { config, inventory } = setup([{ id: "typed", root: "packages/typed", packagePolicy: { layout: "layered" } }]);
    writePackageManifest(root, "typed");
    write(root, "packages/typed/src/domain/model.ts", "export const model: number = 1;\n");
    addFile(inventory, config.model, "typed", "packages/typed/src/domain/model.ts");
    config.tooling.typescript.manifest = ["packages/typed/**/*.ts"];

    const result = analyze(root, config, inventory);

    assert.ok(result.errors.some(({ message, owner }) => owner.packageId === "typed" && message.includes("outside every explicit package-owned TypeScript project")));
    assert.ok(result.execution.some(({ owner, status, scope }) => owner.packageId === "typed" && status === "unknown" && scope.paths.includes("packages/typed/src/domain/model.ts")));
    assert.equal(result.errors.some(({ message }) => message.includes("Parsing error")), false);
  });

  it("reports unknown package scope instead of aborting when inventory file facts are unavailable", () => {
    const root = makeRoot();
    const { config, inventory } = setup([{ id: "missing", root: "packages/missing" }]);
    writePackageManifest(root, "missing");
    const result = analyze(root, config, { nodes: inventory.nodes });

    assert.equal(result.errors.length, 1);
    assert.match(result.errors[0].message, /inventory file facts are unavailable/);
    assert.equal(result.execution.find(({ owner }) => owner.packageId === "missing")?.status, "unknown");
  });

  it("keeps package sources out of generic ESLint and records per-package projection once", async () => {
    const root = makeRoot();
    const { config, inventory } = setup([{ id: "core", root: "packages/core", packagePolicy: { layout: "layered" } }]);
    writePackageManifest(root, "core");
    write(root, "packages/core/src/domain/model.js", "export const model = true;\n");
    addFile(inventory, config.model, "core", "packages/core/src/domain/model.js");

    const result = await runWorkspaceTools({ root, config, inventory, command: "lint" });

    const packageRecords = result.execution.filter(({ owner, executor }) => owner.packageId === "core" && executor.rule === "eslint");
    assert.equal(packageRecords.length, 1);
    assert.equal(packageRecords[0].status, "completed", JSON.stringify(result));
    assert.equal(packageRecords[0].scope.paths[0], "packages/core/src/domain/model.js");
    assert.equal(result.execution.some(({ owner, scope }) => owner.packageId === "core" && scope.description?.startsWith("Explicit node owner file list")), false);
  });
});
