import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { resolvePackageManager } from "./package-manager.mjs";
import { repositoryModelConfig } from "./fixtures/repository-model.mjs";
import { nativeTypeScriptDevDependencies } from "./fixtures/typescript.mjs";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-workspace-graph-"));
const npm = resolvePackageManager("npm");
const corepack = resolvePackageManager("corepack");
const offline = process.env.REPOATLAS_ACCEPTANCE_OFFLINE !== "0";
const managerCases = [
  { id: "npm", command: npm, versionArgs: ["--version"] },
  { id: "pnpm", command: corepack, versionArgs: ["pnpm@12.16.1", "--version"], prefix: ["pnpm@12.16.1"] },
];
const evidence = { offline, artifacts: [], managers: [] };
let passed = false;

function run(command, args, cwd, acceptedStatuses = [0], environment = {}) {
  const descriptor = typeof command === "object";
  const executable = descriptor ? command.executable : command;
  const commandArgs = descriptor ? [...command.args, ...args] : args;
  const result = spawnSync(executable, commandArgs, {
    cwd,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
    timeout: 240_000,
    env: { ...process.env, CI: "1", NO_COLOR: "1", npm_config_audit: "false", npm_config_fund: "false", ...environment },
  });
  if (result.error) throw result.error;
  assert.ok(acceptedStatuses.includes(result.status),
    `${executable} ${commandArgs.join(" ")} exited ${result.status}\n${result.stdout}\n${result.stderr}`);
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

function write(root, relative, contents) {
  const filename = path.join(root, relative);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, contents);
  return filename;
}

function jsonFile(root, relative, value) {
  return write(root, relative, `${JSON.stringify(value, null, 2)}\n`);
}

function manifest(name, extra = {}) {
  return { name, version: "1.0.0", private: true, type: "module", ...extra };
}

function packagePolicy() {
  return {
    enabled: true,
    layout: "auto",
    layers: structuredClone(repositoryModelConfig().packages.contracts.policy.layers),
    sourceEntrypoints: ["src/index.ts"],
    allowedDependencies: null,
    enforcePublicImports: true,
    typeLocality: false,
  };
}

function makeConfig() {
  const config = repositoryModelConfig({
    apps: [{ id: "client", workspaceId: "client", root: "apps/client", units: ["orders"] }],
    servers: [{ id: "api", workspaceId: "api", root: "services/api", units: ["orders"] }],
    packages: [
      { id: "contracts", workspaceId: "contracts", root: "packages/contracts", name: "@example/contracts", capabilities: ["browser", "node"] },
      { id: "pure", workspaceId: "pure", root: "packages/pure", name: "@example/pure", capabilities: ["node"] },
    ],
    unmanaged: [],
  });
  for (const entry of Object.values(config.packages)) entry.policy = packagePolicy();
  config.tooling.tools.eslint.enabled = false;
  config.tooling.tools.typecheck.enabled = false;
  config.tooling.tools.knip.enabled = false;
  config.tooling.tools.output.format = "json";
  config.tooling.typescript.projects = [
    "apps/client/tsconfig.json",
    "services/api/tsconfig.json",
    "packages/contracts/tsconfig.json",
    "packages/pure/tsconfig.json",
  ];
  config.tooling.typescript.lintProject = "packages/contracts/tsconfig.json";
  config.tooling.tools.typecheck.projects = ["packages/contracts/tsconfig.json"];
  return config;
}

function createWorkspace(root, managerId) {
  const rootManifest = manifest(`repoatlas-${managerId}-workspace`, {
    workspaces: ["apps/*", "services/*", "packages/*"],
    dependencies: { "@example/contracts": managerId === "pnpm" ? "workspace:*" : "1.0.0" },
    devDependencies: nativeTypeScriptDevDependencies,
  });
  jsonFile(root, "package.json", rootManifest);
  if (managerId === "pnpm") {
    write(root, "pnpm-workspace.yaml", "packages:\n  - apps/*\n  - services/*\n  - packages/*\n");
    write(root, ".npmrc", "link-workspace-packages=true\nprefer-workspace-packages=true\n");
  }

  jsonFile(root, "apps/client/package.json", manifest("@example/client"));
  jsonFile(root, "services/api/package.json", manifest("@example/api"));
  const contracts = manifest("@example/contracts", {
    exports: {
      ".": { types: "./src/index.ts", import: "./src/index.js" },
      "./private": null,
    },
  });
  jsonFile(root, "packages/contracts/package.json", contracts);
  jsonFile(root, "packages/pure/package.json", manifest("@example/pure", {
    exports: { ".": { types: "./src/index.ts", import: "./src/index.js" } },
  }));
  write(root, "packages/contracts/src/index.ts", "export const contractValue: string = 'ready';\n");
  write(root, "packages/contracts/src/index.js", "export const contractValue = 'ready';\n");
  write(root, "packages/contracts/tsconfig.json", JSON.stringify({
    compilerOptions: { rootDir: "src", outDir: "dist" }, include: ["src/**/*.ts"],
  }, null, 2) + "\n");
  write(root, "packages/pure/src/index.ts", "export const pureValue: string = 'pure';\n");
  write(root, "packages/pure/src/index.js", "export const pureValue = 'pure';\n");
  write(root, "packages/pure/tsconfig.json", JSON.stringify({
    compilerOptions: { rootDir: "src", outDir: "dist" }, include: ["src/**/*.ts"],
  }, null, 2) + "\n");
  write(root, "apps/client/src/features/orders/domain/order.ts", 'import { contractValue } from "@example/contracts";\nexport const orderContract = contractValue;\n');
  write(root, "services/api/src/index.ts", "export const serverReady = true;\n");
  write(root, "services/api/src/server.js", "export const serverLintReady = true;\n");
  for (const workspace of ["apps/client", "services/api"]) {
    write(root, `${workspace}/tsconfig.json`, JSON.stringify({
      compilerOptions: { rootDir: "src", outDir: "dist" }, include: ["src/**/*.ts"],
    }, null, 2) + "\n");
  }
  write(root, ".repoatlas/config.yaml", `${JSON.stringify(makeConfig(), null, 2)}\n`);
}

function addVitestConfigScenario(root) {
  for (const workspace of ["apps/client", "packages/contracts"]) {
    const manifestPath = `${workspace}/package.json`;
    const workspaceManifest = JSON.parse(fs.readFileSync(path.join(root, manifestPath), "utf8"));
    workspaceManifest.devDependencies = { ...workspaceManifest.devDependencies, vitest: "4.0.0" };
    jsonFile(root, manifestPath, workspaceManifest);
    write(root, `${workspace}/vitest.config.js`, 'import { defineConfig } from "vitest/config";\nexport default defineConfig({});\n');
  }
  write(root, "apps/client/src/vitest-runtime.js", 'import { defineConfig } from "vitest/config";\nvoid defineConfig({});\n');
  jsonFile(root, "node_modules/vitest/package.json", {
    name: "vitest",
    version: "4.0.0",
    exports: { "./config": "./config.js" },
  });
  write(root, "node_modules/vitest/config.js", "export const defineConfig = (value) => value;\n");
}

function snapshot(root) {
  const files = [];
  const visit = (relative = ".") => {
    for (const entry of fs.readdirSync(path.join(root, relative), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const child = relative === "." ? entry.name : `${relative}/${entry.name}`;
      if (entry.name === "node_modules" || entry.name === ".git") continue;
      if (entry.isDirectory()) visit(child);
      else if (entry.isFile()) files.push([child, fs.readFileSync(path.join(root, child)).toString("base64")]);
    }
  };
  visit();
  return files;
}

function cliCommand(cli, root, cwd, args, environment = {}) {
  const runResult = run(process.execPath, [cli, ...args, "--format", "json", "--full"], cwd, [0, 1], environment);
  let json;
  try {
    json = JSON.parse(runResult.stdout);
  } catch (error) {
    throw new Error(`CLI did not emit JSON for ${args.join(" ")}\n${runResult.stdout}\n${runResult.stderr}`, { cause: error });
  }
  return { ...runResult, json };
}

function assertV2(result, enabledTools = new Set()) {
  assert.equal(result.apiVersion, "repoatlas.analysis/v2");
  assert.ok(["observed", "partial", "error", "unknown"].includes(result.status), `Unexpected analysis status: ${result.status}`);
  assert.equal(typeof result.ok, "boolean");
  assert.ok(Array.isArray(result.diagnostics));
  assert.ok(Array.isArray(result.errors));
  assert.ok(Array.isArray(result.execution?.records));
  assert.equal(result.coverage?.repoWide, false, "owner-scoped work does not claim repository-wide coverage");
  assert.ok(Array.isArray(result.graph?.edges), "v2 report exposes the resolved workspace graph");
  assert.ok(Array.isArray(result.workspace?.nodes), "v2 report exposes managed workspace nodes");
  for (const record of result.execution.records) {
    assert.equal(typeof record.owner, "object");
    assert.ok(record.executor !== undefined);
    assert.equal(typeof record.scope, "object");
    assert.equal(typeof record.status, "string");
    const provider = typeof record.executor === "string" ? record.executor : record.executor?.provider ?? record.executor?.id;
    const executor = provider === "typescript" ? "typecheck" : provider;
    if (["eslint", "typecheck", "knip"].includes(executor) && !enabledTools.has(executor)) {
      assert.ok(["not-run", "not-selected", "disabled"].includes(record.status),
        `Generic tool was disabled in this fixture but recorded as executed: ${executor}/${record.status}`);
    }
  }
}

function canonicalRepositoryReport(report) {
  const canonical = structuredClone(report);
  delete canonical.performance;
  if (canonical.graph && typeof canonical.graph === "object") delete canonical.graph.cache;
  return canonical;
}

function cacheFiles(cacheRoot) {
  if (!fs.existsSync(cacheRoot)) return [];
  return fs.readdirSync(cacheRoot).filter((name) => name.endsWith(".json")).sort()
    .map((name) => ({ name, filename: path.join(cacheRoot, name) }));
}

function assertTypecheckCache(cacheRoot) {
  const entries = cacheFiles(cacheRoot);
  assert.ok(entries.length > 0, "typecheck must populate the isolated external cache");
  for (const { name, filename } of entries) {
    const entry = JSON.parse(fs.readFileSync(filename, "utf8"));
    assert.equal(entry.schema, 1);
    assert.equal(typeof entry.key, "string");
    assert.match(entry.key, /^[a-f0-9]{64}$/);
    assert.equal(name, `${entry.key}.json`);
    assert.equal(typeof entry.buildInfo, "string");
    assert.ok(entry.buildInfo.length > 0);
    assert.equal(entry.integrity, createHash("sha256").update(entry.buildInfo).digest("hex"));
  }
  return entries;
}

function assertTypecheckEvidence(report, expectedDiagnostic) {
  const contract = report.execution.records.find((record) =>
    record.ruleId === "TYPECHECK-001" && record.executor?.provider === "typescript" &&
    record.executor?.project === "packages/contracts/tsconfig.json");
  assert.ok(contract, `typecheck must report per-project TYPECHECK-001 evidence: ${JSON.stringify(report.execution.records)}`);
  assert.deepEqual(contract.owner, { kind: "package", packageId: "contracts", workspaceId: "contracts" });
  assert.equal(contract.status, "completed");
  if (expectedDiagnostic) {
    assert.ok(report.diagnostics.some((diagnostic) => diagnostic.ruleId === "TYPECHECK-001" &&
      diagnostic.provider?.rule === expectedDiagnostic), `Expected ${expectedDiagnostic}: ${JSON.stringify(report.diagnostics)}`);
  } else {
    assert.ok(!report.diagnostics.some((diagnostic) => diagnostic.ruleId === "TYPECHECK-001" && diagnostic.provider?.rule === "TS2322"),
      "fixed contracts source must not retain TS2322");
  }
  return contract;
}

function assertDiagnostic(result, ruleId, file) {
  assert.ok(result.diagnostics.some((entry) => entry.ruleId === ruleId && entry.location?.file === file),
    `Expected ${ruleId} at ${file}; saw ${JSON.stringify(result.diagnostics)}`);
}

function assertGraphEdge(result, file, packageName, status) {
  assert.ok(result.graph.edges.some((edge) => edge.path === file && edge.packageName === packageName && edge.status === status),
    `Expected ${status} graph edge ${file} -> ${packageName}; saw ${JSON.stringify(result.graph.edges)}`);
}

function assertFileCycle(result, paths) {
  const cycles = result.diagnostics.filter(({ ruleId }) => ruleId === "DEPS-005");
  const cycle = cycles.find(({ evidence }) => evidence?.steps?.some((step) =>
    step.path === paths[0] && step.target === paths[1]));
  assert.ok(cycle, `Expected a DEPS-005 file cycle; saw ${JSON.stringify(cycles)}`);
  const host = cycle.evidence.steps[0].host;
  assert.equal(cycle.severity, "warning");
  assert.match(cycle.message, /workspace contracts/i,
    `${host} DEPS-005 must identify the owning managed workspace`);
  assert.deepEqual(cycle.evidence.chain, [paths[0], paths[1], paths[0]],
    `${host} DEPS-005 must identify a closed repository-relative file path chain`);
  assert.deepEqual(cycle.evidence.steps.map(({ path: file, target }) => [file, target]), [
    [paths[0], paths[1]],
    [paths[1], paths[0]],
  ], `${host} DEPS-005 must identify each resolved import edge in the cycle`);
  assert.ok(cycle.evidence.steps.every(({ from, to, path: file, target }) =>
    paths.includes(from) && paths.includes(to) && file === from && target === to),
  "file-cycle steps must identify both endpoints inside the same managed workspace");
  assert.ok(cycles.every(({ evidence }) => evidence?.chain?.every((entry) => entry.startsWith("packages/contracts/src/"))),
    `Expected no separate workspace-level cycle; saw ${JSON.stringify(cycles)}`);
  return cycle;
}

function managerCommand(manager, args) {
  return [...(manager.prefix ?? []), ...args];
}

try {
  const tarballs = ["analyzer", "cli"].map((name) => {
    const packed = JSON.parse(run(npm, ["pack", "--json", "--pack-destination", scratch],
      path.join(repository, "packages", name)).stdout);
    const filename = path.join(scratch, packed[0].filename);
    const bytes = fs.readFileSync(filename);
    evidence.artifacts.push({ package: name, filename: packed[0].filename,
      sha256: createHash("sha256").update(bytes).digest("hex"), size: bytes.length });
    return filename;
  });

  const toolsRoot = path.join(scratch, "tarball-consumer");
  fs.mkdirSync(toolsRoot);
  jsonFile(toolsRoot, "package.json", { name: "repoatlas-workspace-graph-consumer", private: true, type: "module" });
  run(npm, ["install", ...(offline ? ["--offline"] : []), "--ignore-scripts", "--no-audit", "--no-fund", "--no-save", "--no-package-lock", ...tarballs], toolsRoot);
  const consumerRequire = createRequire(path.join(toolsRoot, "package.json"));
  const cli = path.join(toolsRoot, "node_modules/@repoatlas/cli/bin/repoatlas.js");
  const analyzer = consumerRequire.resolve("@repoatlas/analyzer/architecture");
  assert.ok(fs.existsSync(cli), "CLI must load from the installed tarball consumer");
  assert.ok(analyzer.startsWith(path.join(toolsRoot, "node_modules", "@repoatlas", "analyzer")), "analyzer must load from the installed tarball consumer");

  for (const manager of managerCases) {
    const managerInfo = { id: manager.id };
    managerInfo.version = run(manager.command, manager.versionArgs, scratch).stdout.trim();
    if (manager.id === "pnpm") assert.equal(managerInfo.version, "12.16.1");
    const root = path.join(scratch, manager.id);
    fs.mkdirSync(root);
    createWorkspace(root, manager.id);
    const installArgs = managerCommand(manager, ["install", "--ignore-scripts", ...(offline ? ["--offline"] : [])]);
    const installed = run(manager.command, installArgs, root);
    managerInfo.install = { status: installed.status, offline, lockfile: manager.id === "npm" ? "package-lock.json" : "pnpm-lock.yaml" };
    addVitestConfigScenario(root);

    const linkedPackage = path.join(root, "node_modules/@example/contracts");
    assert.ok(fs.lstatSync(linkedPackage).isSymbolicLink(), `${manager.id} must create the root-hoisted workspace package symlink`);
    assert.equal(fs.realpathSync(linkedPackage), fs.realpathSync(path.join(root, "packages/contracts")));
    run(process.execPath, ["--input-type=module", "--eval",
      'import { contractValue } from "@example/contracts"; if (contractValue !== "ready") process.exitCode = 1;'], root);

    const clientSource = "apps/client/src/features/orders/domain/order.ts";
    const fromRoot = cliCommand(cli, root, root, ["check"]).json;
    assertV2(fromRoot);
    assert.ok(fromRoot.errors.length === 0, `${manager.id} valid fixture has analysis errors: ${JSON.stringify(fromRoot.errors)}`);
    assertDiagnostic(fromRoot, "DEPS-003", clientSource);
    assertGraphEdge(fromRoot, clientSource, "@example/contracts", "resolved");
    const appConfig = "apps/client/vitest.config.js";
    const packageConfig = "packages/contracts/vitest.config.js";
    for (const file of [appConfig, packageConfig]) {
      const edge = fromRoot.graph.edges.find((candidate) => candidate.path === file && candidate.packageName === "vitest");
      assert.ok(edge, `${manager.id} expected a Vitest config import edge at ${file}`);
      assert.equal(edge.status, "resolved");
      assert.equal(edge.toolingConfig, true, `${manager.id} ${file} must be classified as a workspace-root tooling config`);
      assert.ok(!fromRoot.diagnostics.some((entry) => entry.ruleId === "DEPS-015" && entry.location?.file === file),
        `${manager.id} must not apply DEPS-015 to tooling config ${file}`);
    }
    assertGraphEdge(fromRoot, "apps/client/src/vitest-runtime.js", "vitest", "resolved");
    assertDiagnostic(fromRoot, "DEPS-015", "apps/client/src/vitest-runtime.js");
    assert.ok(fromRoot.workspace.nodes.some((node) => node.id === "client" && node.managed === true));
    assert.ok(!fromRoot.diagnostics.some(({ ruleId }) => ruleId === "STRUCTURE-003"),
      `${manager.id} valid workspace node_modules symlink must not be reported as STRUCTURE-003`);
    const fromSubdirectory = cliCommand(cli, root, path.join(root, "apps/client"), ["check"]).json;
    assert.equal(fromSubdirectory.evidenceFingerprint, fromRoot.evidenceFingerprint,
      `${manager.id} CLI root discovery must preserve the evidence fingerprint from a workspace subdirectory`);
    assert.deepEqual(canonicalRepositoryReport(fromSubdirectory), canonicalRepositoryReport(fromRoot),
      `${manager.id} CLI must resolve the same full report from a workspace subdirectory, excluding only root performance and graph.cache`);
    const beforeInspect = snapshot(root);
    const inspect = cliCommand(cli, root, path.join(root, "apps/client"), ["inspect", clientSource]).json;
    assert.equal(inspect.analysis?.status, "not-run", `${manager.id} inspect stays static and does not execute analysis`);
    assert.deepEqual(snapshot(root), beforeInspect, `${manager.id} inspect must not mutate source or configuration files`);

    const assertReadOnlyCheck = (expected) => {
      const before = snapshot(root);
      const result = cliCommand(cli, root, root, ["check"]).json;
      assertV2(result);
      assert.deepEqual(snapshot(root), before, `${manager.id} check must not mutate source or configuration files`);
      expected(result);
      return result;
    };
    assertReadOnlyCheck((result) => {
      assertDiagnostic(result, "DEPS-003", clientSource);
      assertGraphEdge(result, clientSource, "@example/contracts", "resolved");
    });

    const cyclePaths = ["packages/contracts/src/cycle-a.ts", "packages/contracts/src/cycle-b.ts"];
    const ruleInspection = cliCommand(cli, root, root, ["inspect-rule", "--workspace", "DEPS-005"]).json;
    assert.equal(ruleInspection.rule.id, "DEPS-005",
      `${manager.id} installed consumer must expose DEPS-005 through rule inspection`);
    write(root, cyclePaths[0], [
      'import { cycleB } from "./cycle-b.js";',
      "export interface CycleA { value: string }",
      "export const cycleA = cycleB;",
      "",
    ].join("\n"));
    write(root, cyclePaths[1], [
      'import { cycleA } from "./cycle-a.js";',
      "export const cycleB = cycleA;",
      "",
    ].join("\n"));
    assertReadOnlyCheck((result) => {
      const cycle = assertFileCycle(result, cyclePaths);
      assert.equal(cycle.location.file, cyclePaths[1],
        `${manager.id} the diagnostic must point to the closing import edge`);
    });

    const cycleConfigPath = ".repoatlas/config.yaml";
    const cycleConfig = JSON.parse(fs.readFileSync(path.join(root, cycleConfigPath), "utf8"));
    cycleConfig.tooling.rules["DEPS-005"] = false;
    jsonFile(root, cycleConfigPath, cycleConfig);
    assertReadOnlyCheck((result) => {
      assert.ok(!result.diagnostics.some(({ ruleId }) => ruleId === "DEPS-005"),
        `${manager.id} disabling DEPS-005 must suppress its file-cycle diagnostic`);
    });
    delete cycleConfig.tooling.rules["DEPS-005"];
    jsonFile(root, cycleConfigPath, cycleConfig);

    write(root, cyclePaths[1], [
      'import type { CycleA } from "./cycle-a.js";',
      'export const cycleB = "ready";',
      "export interface CycleB extends CycleA {}",
      "",
    ].join("\n"));
    assertReadOnlyCheck((result) => {
      assert.ok(!result.diagnostics.some(({ ruleId }) => ruleId === "DEPS-005"),
        `${manager.id} a type-only edge must break the same-workspace runtime file cycle`);
      assert.ok(result.graph.edges.some((edge) => edge.path === cyclePaths[1] &&
        (edge.runtime === "erased" || edge.kind === "type")),
      `${manager.id} the second file must retain an observed erased type-import edge`);
    });
    const clientManifestPath = "apps/client/package.json";
    const clientManifest = JSON.parse(fs.readFileSync(path.join(root, clientManifestPath), "utf8"));
    delete clientManifest.devDependencies.vitest;
    jsonFile(root, clientManifestPath, clientManifest);
    assertReadOnlyCheck((result) => {
      assertDiagnostic(result, "DEPS-003", appConfig);
      assert.ok(!result.diagnostics.some((entry) => entry.ruleId === "DEPS-015" && entry.location?.file === appConfig),
        `${manager.id} an undeclared tooling import remains a DEPS-003 fact, not a DEPS-015 production import`);
    });
    clientManifest.devDependencies.vitest = "4.0.0";
    jsonFile(root, clientManifestPath, clientManifest);

    const privateSource = 'import "@example/contracts/private";\nexport const privateImport = true;\n';
    write(root, clientSource, privateSource);
    assertReadOnlyCheck((result) => {
      assertDiagnostic(result, "BOUNDARY-017", clientSource);
      assertDiagnostic(result, "DEPS-003", clientSource);
      assert.ok(result.graph.edges.some((edge) => edge.path === clientSource && edge.specifier === "@example/contracts/private" && edge.status === "blocked"),
        `Expected blocked private subpath edge; saw ${JSON.stringify(result.graph.edges)}`);
    });

    jsonFile(root, "packages/contracts/package.json", manifest("@example/contracts", {
      devDependencies: { vitest: "4.0.0" },
      exports: { ".": { types: "./dist/index.d.ts", import: "./dist/index.js" } },
    }));
    write(root, clientSource, 'import { contractValue } from "@example/contracts";\nexport const orderContract = contractValue;\n');
    const missingArtifact = assertReadOnlyCheck((result) => {
      assert.ok(result.errors.some(({ code }) => code === "missing-artifact"),
        `Expected missing-artifact error for an absent dist export; saw ${JSON.stringify(result.errors)}`);
      assertGraphEdge(result, clientSource, "@example/contracts", "missing-artifact");
    });

    jsonFile(root, "packages/contracts/package.json", manifest("@example/contracts", {
      devDependencies: { vitest: "4.0.0" },
      exports: { ".": { types: "./src/index.ts", import: "./src/index.js" }, "./private": null },
    }));
    const configPath = ".repoatlas/config.yaml";
    const config = JSON.parse(fs.readFileSync(path.join(root, configPath), "utf8"));
    config.tooling.tools.typecheck.enabled = true;
    jsonFile(root, configPath, config);
    const beforeTypecheck = snapshot(root);
    const typecheck = cliCommand(cli, root, root, ["typecheck"], { REPOATLAS_TYPECHECK_CACHE: "off" }).json;
    assertV2(typecheck, new Set(["typecheck"]));
    assert.deepEqual(snapshot(root), beforeTypecheck, `${manager.id} typecheck must not mutate source, config, lockfile, or emit artifacts`);
    const contractTypecheck = typecheck.execution.records.find((record) =>
      record.ruleId === "TYPECHECK-001" && record.executor?.provider === "typescript" &&
      record.executor?.project === "packages/contracts/tsconfig.json");
    assert.ok(contractTypecheck, `${manager.id} typecheck must report per-project TYPECHECK-001 evidence: ${JSON.stringify(typecheck.execution.records)}`);
    assert.deepEqual(contractTypecheck.owner, { kind: "package", packageId: "contracts", workspaceId: "contracts" });
    assert.equal(contractTypecheck.status, "completed");
    assert.ok(!typecheck.errors.some(({ stage, owner }) => stage === "typecheck" && owner?.packageId === "contracts"),
      `${manager.id} contracts project must complete without owner-scoped errors: ${JSON.stringify(typecheck.errors)}`);

    const typecheckCache = path.join(scratch, `${manager.id}-typecheck-cache`);
    const cachedEnvironment = { REPOATLAS_TYPECHECK_CACHE: typecheckCache };
    const cacheBeforeCold = snapshot(root);
    const coldCache = cliCommand(cli, root, root, ["typecheck"], cachedEnvironment).json;
    assertV2(coldCache, new Set(["typecheck"]));
    assert.deepEqual(snapshot(root), cacheBeforeCold, `${manager.id} cold typecheck cache must not mutate the consumer`);
    assertTypecheckEvidence(coldCache);
    const coldEntries = assertTypecheckCache(typecheckCache);

    const cacheBeforeWarm = snapshot(root);
    const warmCache = cliCommand(cli, root, root, ["typecheck", "--workers", "2"], cachedEnvironment).json;
    assertV2(warmCache, new Set(["typecheck"]));
    assert.deepEqual(snapshot(root), cacheBeforeWarm, `${manager.id} warm typecheck cache must not mutate the consumer`);
    assertTypecheckEvidence(warmCache);
    assert.deepEqual(canonicalRepositoryReport(warmCache), canonicalRepositoryReport(coldCache),
      `${manager.id} cold and warm typecheck cache reports must match`);
    assert.equal(warmCache.evidenceFingerprint, coldCache.evidenceFingerprint,
      `${manager.id} warm typecheck cache must preserve the evidence fingerprint`);

    const cacheBeforeDisabled = snapshot(root);
    const entriesBeforeDisabled = coldEntries.map(({ name, filename }) => [name, fs.readFileSync(filename, "utf8")]);
    const disabledCache = cliCommand(cli, root, root, ["typecheck"], { REPOATLAS_TYPECHECK_CACHE: "off" }).json;
    assertV2(disabledCache, new Set(["typecheck"]));
    assert.deepEqual(snapshot(root), cacheBeforeDisabled, `${manager.id} disabled typecheck cache must not mutate the consumer`);
    assert.deepEqual(cacheFiles(typecheckCache).map(({ name, filename }) => [name, fs.readFileSync(filename, "utf8")]), entriesBeforeDisabled,
      `${manager.id} disabled typecheck cache must not read or rewrite the isolated cache`);
    assertTypecheckEvidence(disabledCache);

    for (const { filename } of coldEntries) fs.writeFileSync(filename, "corrupt typecheck cache entry\n");
    const cacheBeforeCorrupt = snapshot(root);
    const corruptCache = cliCommand(cli, root, root, ["typecheck"], cachedEnvironment).json;
    assertV2(corruptCache, new Set(["typecheck"]));
    assert.deepEqual(snapshot(root), cacheBeforeCorrupt, `${manager.id} corrupt typecheck cache recovery must not mutate the consumer`);
    assertTypecheckEvidence(corruptCache);
    assertTypecheckCache(typecheckCache);

    for (const [name, report] of Object.entries({ warmCache, disabledCache, corruptCache })) {
      assert.deepEqual(canonicalRepositoryReport(report), canonicalRepositoryReport(coldCache),
        `${manager.id} ${name} report must match cold typecheck cache`);
      assert.equal(report.evidenceFingerprint, coldCache.evidenceFingerprint,
        `${manager.id} ${name} typecheck cache must preserve the evidence fingerprint`);
    }

    write(root, "packages/contracts/src/index.ts", "export const contractValue: string = 42;\n");
    const beforeTypeError = snapshot(root);
    const typeError = cliCommand(cli, root, root, ["typecheck"], cachedEnvironment).json;
    assertV2(typeError, new Set(["typecheck"]));
    assert.deepEqual(snapshot(root), beforeTypeError, `${manager.id} cached typecheck diagnostics must not emit consumer artifacts`);
    assertTypecheckEvidence(typeError, "TS2322");

    const beforeWarmTypeError = snapshot(root);
    const warmTypeError = cliCommand(cli, root, root, ["typecheck"], cachedEnvironment).json;
    assertV2(warmTypeError, new Set(["typecheck"]));
    assert.deepEqual(snapshot(root), beforeWarmTypeError, `${manager.id} warm cached diagnostics must not emit consumer artifacts`);
    assertTypecheckEvidence(warmTypeError, "TS2322");

    write(root, "packages/contracts/src/index.ts", "export const contractValue: string = 'ready';\n");
    const beforeFixedTypecheck = snapshot(root);
    const fixedTypecheck = cliCommand(cli, root, root, ["typecheck"], cachedEnvironment).json;
    assertV2(fixedTypecheck, new Set(["typecheck"]));
    assert.deepEqual(snapshot(root), beforeFixedTypecheck, `${manager.id} fixed cached typecheck must not emit consumer artifacts`);
    assertTypecheckEvidence(fixedTypecheck);

    config.tooling.tools.typecheck.enabled = false;
    config.tooling.tools.eslint.enabled = true;
    config.tooling.typescript.manifest = [
      "apps/client/src/**/*.ts",
      "services/api/src/**/*.ts",
      "packages/contracts/src/**/*.ts",
      "packages/pure/src/**/*.ts",
    ];
    write(root, ".repoatlas/index.js", `// Keep repository-owned rules and checks here when the repository needs them.
export default {
  name: "repository-custom-rules",
  rules: {},
  checks: [],
};
`);
    jsonFile(root, configPath, config);
    const serverSource = "services/api/src/server.js";
    const beforeLint = snapshot(root);
    const lint = cliCommand(cli, root, root, ["lint", "--eslint-only"]).json;
    assertV2(lint, new Set(["eslint"]));
    assert.deepEqual(snapshot(root), beforeLint, `${manager.id} lint must not mutate source, config, lockfile, or emit artifacts`);
    const eslintRecords = lint.execution.records.filter((record) => record.executor?.provider === "eslint");
    const serverLint = eslintRecords.find((record) => record.owner?.kind === "application" && record.owner?.applicationId === "api");
    assert.ok(serverLint, `${manager.id} ESLint must report the server owner: ${JSON.stringify(eslintRecords)}`);
    assert.equal(serverLint.status, "completed", `${manager.id} server ESLint scope must execute successfully: ${JSON.stringify(serverLint)}`);
    assert.ok(serverLint.scope.paths.includes(serverSource),
      `${manager.id} server ESLint must cover its JavaScript source path: ${JSON.stringify(serverLint.scope)}`);
    const clientLint = eslintRecords.find((record) => record.owner?.kind === "application" && record.owner?.applicationId === "client");
    assert.ok(clientLint, `${manager.id} ESLint must report the client owner: ${JSON.stringify(eslintRecords)}`);
    assert.equal(clientLint.status, "completed", `${manager.id} historical static no-op must allow client ESLint: ${JSON.stringify(clientLint)}`);
    for (const packageId of ["contracts", "pure"]) {
      const packageLint = eslintRecords.find((record) => record.owner?.kind === "package" && record.owner?.packageId === packageId);
      assert.ok(packageLint, `${manager.id} ESLint must report package scope ${packageId}: ${JSON.stringify(eslintRecords)}`);
      assert.equal(packageLint.status, "completed",
        `${manager.id} historical static no-op must allow package ESLint ${packageId}: ${JSON.stringify(packageLint)}`);
    }
    assert.ok(eslintRecords.some((record) => record.owner?.kind === "repository" && record.status === "completed"),
      `${manager.id} ESLint must record the root scope: ${JSON.stringify(eslintRecords)}`);
    assert.ok(!lint.errors.some(({ stage, message = "" }) => stage === "eslint" && /Cannot find (?:package|module)|ERR_MODULE_NOT_FOUND|resolve.*eslint/i.test(message)),
      `${manager.id} installed analyzer must resolve its transitive ESLint modules: ${JSON.stringify(lint.errors)}`);

    const extensionMarker = path.join(scratch, `${manager.id}-extension-executed`);
    const extensionApi = pathToFileURL(consumerRequire.resolve("@repoatlas/analyzer/extension")).href;
    write(root, ".repoatlas/index.js", `import fs from "node:fs";
import { defineMessage } from ${JSON.stringify(extensionApi)};
const customRule = {
  meta: { type: "problem", schema: [], messages: { custom: "Custom extension rule ran." } },
  create(context) {
    const filename = context.getFilename().replaceAll("\\\\", "/");
    if (filename.includes("/apps/client/") || filename.includes("/packages/contracts/")) {
      fs.writeFileSync(${JSON.stringify(extensionMarker)}, filename);
    }
    return {};
  },
};
export default {
  name: "repository-custom-rules",
  registry: {
    custom: {
      custom: defineMessage({
        code: "CUSTOM-001",
        summary: "The custom extension check must be observed.",
        reason: "A meaningful custom extension rule must have a public requirement definition.",
        fix: "Keep the custom rule and its public requirement definition in sync.",
        configuration: {
          architecture: { status: "unmapped", effects: [], reason: "This acceptance fixture has no architecture effects." },
          inputs: [{ path: "source", role: "checker-facts", description: "The custom extension rule inspects source files." }],
        },
        executors: [{ provider: "repoatlas-custom", integration: "custom-eslint-rule", rule: "repoatlas-custom/custom" }],
      }),
    },
  },
  rules: { custom: { ruleId: "CUSTOM-001", rule: customRule } },
  checks: [],
};
`);
    const beforeClientExtension = snapshot(root);
    const clientExtension = cliCommand(cli, root, root,
      ["lint", "--owner", "client", "--eslint-only"]).json;
    assertV2(clientExtension, new Set(["eslint"]));
    assert.deepEqual(snapshot(root), beforeClientExtension,
      `${manager.id} client-scoped custom extension lint must not mutate consumer files`);
    assert.ok(clientExtension.scope.selectedWorkspaceIds.includes("client"));
    const clientExtensionRecord = clientExtension.execution.records.find((record) =>
      record.executor?.provider === "eslint" && record.owner?.applicationId === "client");
    assert.ok(clientExtensionRecord, `${manager.id} selected React client must have ESLint evidence`);
    assert.equal(clientExtensionRecord.status, "completed");
    assert.equal(clientExtensionRecord.scope.coverage, "observed");
    assert.ok(clientExtensionRecord.scope.paths.includes("apps/client/src/features/orders/domain/order.ts"));
    assert.match(fs.readFileSync(extensionMarker, "utf8"), /\/apps\/client\//,
      `${manager.id} custom extension rule must run in the selected client owner`);

    fs.rmSync(extensionMarker, { force: true });
    const beforePackageExtension = snapshot(root);
    const packageExtension = cliCommand(cli, root, root,
      ["lint", "--owner", "contracts", "--eslint-only"]).json;
    assertV2(packageExtension, new Set(["eslint"]));
    assert.deepEqual(snapshot(root), beforePackageExtension,
      `${manager.id} package-scoped custom extension lint must not mutate consumer files`);
    assert.ok(packageExtension.scope.selectedWorkspaceIds.includes("contracts"));
    const packageExtensionRecord = packageExtension.execution.records.find((record) =>
      record.executor?.provider === "eslint" && record.owner?.packageId === "contracts");
    assert.ok(packageExtensionRecord, `${manager.id} selected contracts package must have ESLint evidence`);
    assert.equal(packageExtensionRecord.status, "completed");
    assert.equal(packageExtensionRecord.scope.coverage, "observed");
    assert.ok(packageExtensionRecord.scope.paths.includes("packages/contracts/src/index.js"));
    assert.match(fs.readFileSync(extensionMarker, "utf8"), /\/packages\/contracts\//,
      `${manager.id} custom extension rule must run in the selected contracts package owner`);
    fs.rmSync(extensionMarker, { force: true });

    managerInfo.evidence = {
      workspaceNodeCount: fromRoot.workspace.nodes.length,
      edgeCount: fromRoot.graph.edges.length,
      baselineDiagnostics: fromRoot.diagnostics.map(({ ruleId, location }) => ({ ruleId, file: location?.file })),
      privateSubpath: "BOUNDARY-017",
      missingArtifactCodes: missingArtifact.errors.filter(({ code }) => code === "missing-artifact").map(({ code }) => code),
      rootAndSubdirectoryReportsEqual: true,
      linkedWorkspaceSymlink: true,
      genericToolsDisabled: true,
      checkReadOnly: true,
      vitestConfigsExemptFromProductionDependency: [appConfig, packageConfig],
      vitestProductionImportStillChecked: "apps/client/src/vitest-runtime.js",
      undeclaredVitestConfigStillChecksManifest: true,
      typecheckOwner: contractTypecheck.owner,
      typecheckCompleted: true,
      typecheckReadOnly: true,
      eslintServerScope: serverLint.scope.paths,
      eslintGenericOwnersCompleted: ["$root", "contracts", "pure", "api"],
      eslintReadOnly: true,
      historicalNoopClientAndPackagesCompleted: true,
      customExtensionOwnerRuns: {
        client: { status: clientExtensionRecord.status, coverage: clientExtensionRecord.scope.coverage },
        contracts: { status: packageExtensionRecord.status, coverage: packageExtensionRecord.scope.coverage },
      },
    };
    evidence.managers.push(managerInfo);
    console.log(`PASS ${manager.id} ${managerInfo.version}: installed tarball, workspace linking, graph rules, missing artifact, stable root detection, read-only checks`);
  }

  passed = true;
} finally {
  evidence.scratch = process.env.REPOATLAS_ACCEPTANCE_KEEP === "1" || !passed ? scratch : null;
  if (evidence.scratch) fs.writeFileSync(path.join(scratch, "evidence.json"), `${JSON.stringify(evidence, null, 2)}\n`);
  console.log(`Workspace graph acceptance evidence: ${JSON.stringify(evidence)}`);
  if (!evidence.scratch) fs.rmSync(scratch, { recursive: true, force: true });
  else console.log(`Consumer retained at ${scratch}`);
}
