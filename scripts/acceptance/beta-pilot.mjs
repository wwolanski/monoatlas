import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { resolvePackageManager } from "./package-manager.mjs";
import { inputEvidence } from "../release/input-evidence.mjs";
import { assertIsolatedTemporaryRoot } from "./isolated-scratch.mjs";
import { packageArchive } from "./package-archive.mjs";
import { nativeTypeScriptDevDependencies } from "./fixtures/typescript.mjs";

const repository = fileURLToPath(new URL("../../", import.meta.url));
let scratch;
const offline = process.env.MONOATLAS_ACCEPTANCE_OFFLINE !== "0";
const npm = resolvePackageManager("npm");
const receiptPath = process.env.MONOATLAS_BETA_RECEIPT;
const inputs = inputEvidence(repository);
const evidence = {
  apiVersion: "monoatlas.r11-receipt/v1", pilotApiVersion: "monoatlas.beta-pilot/v1",
  kind: "installed-consumer", status: "running", offline,
  commit: inputs.commit, inputFingerprint: inputs.inputFingerprint, recordedAt: new Date().toISOString(),
  environment: { os: process.platform, arch: process.arch, runtime: process.version },
  artifacts: [], commands: [], pilots: [],
  limits: ["Automated synthetic consumers; human pilot and other OS require separate receipts.",
    "Completed semantic tasks, full regression and production PostgreSQL remain separately evidenced by their acceptance suites."],
};
const hash = (value) => createHash("sha256").update(value).digest("hex");
const readJson = (filename) => JSON.parse(fs.readFileSync(filename, "utf8"));
function write(root, relative, contents) {
  const filename = path.join(root, relative);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, contents);
  return filename;
}
const jsonFile = (root, relative, value) => write(root, relative, JSON.stringify(value, null, 2) + "\n");

function run(command, args, cwd, accepted = [0]) {
  const descriptor = typeof command === "string" ? { executable: command, args: [] } : command;
  const started = Date.now();
  const result = spawnSync(descriptor.executable, [...descriptor.args, ...args], {
    cwd, encoding: "utf8", timeout: 600_000, maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, CI: "1", NO_COLOR: "1", npm_config_audit: "false", npm_config_fund: "false" },
  });
  evidence.commands.push({ command: [descriptor.executable, ...descriptor.args, ...args],
    cwd: path.relative(scratch, cwd).split(path.sep).join("/"), exitCode: result.status,
    elapsedMs: Date.now() - started, outputSha256: hash((result.stdout ?? "") + (result.stderr ?? "")),
    outputTail: ((result.stdout ?? "") + (result.stderr ?? "")).slice(-2000) });
  if (result.error) throw result.error;
  assert.ok(accepted.includes(result.status), `${args.join(" ")} exited ${result.status}\n${result.stdout}\n${result.stderr}`);
  return result;
}

function snapshot(root) {
  const files = [];
  const visit = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, "en"))) {
      if (["node_modules", "dist", ".git"].includes(entry.name)) continue;
      const filename = path.join(directory, entry.name);
      const relative = path.relative(root, filename).split(path.sep).join("/");
      if (entry.isSymbolicLink()) files.push([relative, "link", fs.readlinkSync(filename)]);
      else if (entry.isDirectory()) visit(filename);
      else files.push([relative, hash(fs.readFileSync(filename))]);
    }
  };
  visit(root);
  return hash(JSON.stringify(files));
}

function cliJson(cli, root, args, accepted = [0]) {
  return JSON.parse(run(process.execPath, [cli, ...args, "--format", "json", "--full"], root, accepted).stdout);
}

function analysis(cli, root, args = []) {
  const result = cliJson(cli, root, ["check", ...args], [0, 1]);
  assert.equal(result.apiVersion, "monoatlas.analysis/v2");
  assert.deepEqual(result.errors, [], "a semantic finding must not conceal a provider failure");
  assert.match(result.evidenceFingerprint, /^[a-f0-9]{64}$/);
  assert.ok(result.execution.records.length > 0);
  return result;
}

function install(manager, root, { clean = false } = {}) {
  const args = manager.id === "npm" ? [clean ? "ci" : "install", "--no-audit", "--no-fund"]
    : ["install", clean ? "--frozen-lockfile" : "--no-frozen-lockfile"];
  if (offline) args.push("--offline");
  return run(manager.command, [...manager.prefix, ...args], root);
}

function packTools() {
  const root = path.join(scratch, "installed-tools");
  jsonFile(root, "package.json", { name: "beta-tools", private: true, type: "module" });
  const tarballs = ["analyzer", "cli"].map((name) => {
    const { filename } = packageArchive(name, scratch);
    evidence.artifacts.push({ name, filename: path.basename(filename), sha256: hash(fs.readFileSync(filename)), size: fs.statSync(filename).size });
    return filename;
  });
  run(npm, ["install", "--ignore-scripts", "--no-audit", "--no-fund", ...(offline ? ["--offline"] : []), ...tarballs], root);
  const require = createRequire(path.join(root, "package.json"));
  const architecture = require.resolve("@monoatlas/analyzer/architecture");
  assert.ok(fs.realpathSync(architecture).startsWith(fs.realpathSync(root) + path.sep));
  return { root, tarballs, architecture, configuration: require.resolve("@monoatlas/analyzer/config"), workspace: require.resolve("@monoatlas/analyzer/workspace"),
    cli: path.join(root, "node_modules/@monoatlas/cli/bin/matlas.js") };
}

function configureTarballs(root, tarballs, manager) {
  const manifest = readJson(path.join(root, "package.json"));
  manifest.devDependencies ??= {};
  for (const [index, name] of ["analyzer", "cli"].entries()) manifest.devDependencies[`@monoatlas/${name}`] = `file:${tarballs[index].split(path.sep).join("/")}`;
  jsonFile(root, "package.json", manifest);
  if (manager.id === "pnpm") {
    write(root, "pnpm-workspace.yaml", `packages:\n  - apps/*\n  - packages/*\nlinkWorkspacePackages: true\npreferWorkspacePackages: true\nallowBuilds:\n  esbuild: true\noverrides:\n  '@monoatlas/analyzer': ${JSON.stringify(manifest.devDependencies["@monoatlas/analyzer"])}\n`);
  }
}

function runtimeProbe(root) {
  const probe = write(root, "beta-runtime.mjs", `import assert from 'node:assert/strict';
import { buildApp } from './apps/api/dist/src/app/assembly/build-app.js';
const app = buildApp();
let origin;
try {
  origin = await app.listen({ host: '127.0.0.1', port: 0 });
  assert.equal((await fetch(origin + '/health')).status, 200);
  const created = await fetch(origin + '/api/v1/notes', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'beta note' }) });
  assert.equal(created.status, 201);
  const list = await fetch(origin + '/api/v1/notes');
  assert.equal(list.status, 200);
  assert.match(await list.text(), /beta note/);
} finally { await app.close(); }
await assert.rejects(() => fetch(origin + '/health'));
console.log('health/create/list/shutdown passed');
`);
  try { run(process.execPath, [probe], root); }
  finally { fs.rmSync(probe); }
}

async function dailyChanges(api, cli, root) {
  const changes = [
    { kind: "add-module", application: "api", unit: "billing", starters: false },
    { kind: "rename-owner", owner: { kind: "unit", application: "api", id: "billing" }, id: "invoicing" },
    { kind: "add-package", packageId: "money", workspaceId: "money", name: "@example/money", root: "packages/money",
      blueprint: "pure", distribution: "publishable", examples: false, consumers: [] },
  ];
  const results = [];
  for (const change of changes) {
    const filename = `${change.kind}.request.json`;
    const planFile = `${change.kind}.plan.json`;
    jsonFile(root, filename, change);
    const planned = cliJson(cli, root, ["plan", filename, "--save", planFile]);
    assert.ok(["reviewable", "requires-work"].includes(planned.status), JSON.stringify(planned.blockers));
    assert.equal(cliJson(cli, root, ["validate-plan", planFile]).valid, true);
    if (change.kind === "add-module") {
      const target = planned.operations.find((operation) => operation.kind === "create-file");
      assert.ok(target, "the module plan must include an observed file creation");
      write(root, target.path, "// User content created after reviewing the plan.\n");
      const changedSnapshot = snapshot(root);
      const stale = cliJson(cli, root, ["apply", planFile], [1]);
      assert.equal(stale.ok, false, "a stale plan must be refused");
      assert.equal(snapshot(root), changedSnapshot, "refusal must preserve the user's edit");
      fs.rmSync(path.join(root, "apps/api/src/modules/billing"), { recursive: true });
      assert.equal(cliJson(cli, root, ["validate-plan", planFile]).valid, true);
    }
    const before = snapshot(root);
    assert.equal(cliJson(cli, root, ["apply", planFile, "--dry-run"]).ok, true);
    assert.equal(snapshot(root), before, "preview must preserve all consumer files");
    const applied = cliJson(cli, root, ["apply", planFile]);
    assert.equal(applied.ok, true, JSON.stringify(applied));
    const recovered = api.recoverRepositoryChangePlan({ root, plan: planned });
    assert.ok(["completed", "requires-work"].includes(recovered.status), JSON.stringify(recovered));
    results.push({ kind: change.kind, status: applied.status, verification: applied.verification, tasks: planned.tasks });
  }
  assert.ok(fs.existsSync(path.join(root, "apps/api/src/modules/invoicing")));
  assert.ok(fs.existsSync(path.join(root, "packages/money/package.json")));
  assert.equal(fs.existsSync(path.join(root, ".monoatlas/changes/active.json")), false);
  return results;
}

async function greenfield(installed, api, workspace, manager) {
  const root = path.join(scratch, `greenfield-${manager.id}`);
  fs.mkdirSync(root);
  const design = api.createSystemSeedDesign();
  jsonFile(root, "design.json", design);
  const before = snapshot(root);
  const preview = cliJson(installed.cli, root, ["seed", "--design", "design.json", "--dry-run"]);
  assert.equal(snapshot(root), before);
  const seeded = cliJson(installed.cli, root, ["seed", "--design", "design.json"]);
  assert.deepEqual(seeded.projection, preview.projection);
  configureTarballs(root, installed.tarballs, manager);
  install(manager, root);
  const lockfile = manager.id === "npm" ? "package-lock.json" : "pnpm-lock.yaml";
  const lockHash = hash(fs.readFileSync(path.join(root, lockfile)));
  for (const relative of [".", "apps/api", "apps/client", "packages/contracts", "packages/core"]) {
    fs.rmSync(path.join(root, relative, "node_modules"), { recursive: true, force: true });
  }
  install(manager, root, { clean: true });
  assert.equal(hash(fs.readFileSync(path.join(root, lockfile))), lockHash);
  const cli = path.join(root, "node_modules/@monoatlas/cli/bin/matlas.js");
  assert.ok(fs.existsSync(cli));
  run(npm, ["run", "build"], root);
  run(npm, ["run", "typecheck"], root);
  run(npm, ["test"], root);
  runtimeProbe(root);
  const initial = analysis(cli, root);
  for (const provider of ["typescript", "knip"]) {
    assert.ok(initial.execution.records.some((record) => record.executor?.provider === provider && record.status === "completed"), `${provider} must actually execute`);
  }
  assert.ok(initial.execution.records.some((record) => record.executor?.provider === "eslint" && record.status === "disabled"),
    "the full-system seed's disabled ESLint must remain explicit");
  evidence.pilots.push({ id: `greenfield-${manager.id}`, status: "passed", manager: manager.id, managerVersion: manager.version, lockfile, lockSha256: lockHash,
    fingerprint: initial.evidenceFingerprint, findings: initial.diagnostics.length, unknown: initial.unknown?.length ?? 0,
    tools: { eslint: "disabled-by-seed", typecheck: "completed", knip: "completed" } });
  evidence.pilots.at(-1).analysis = { status: initial.status, ok: initial.ok,
    diagnostics: initial.diagnostics, unknown: initial.unknown,
    limit: "Runtime/build success does not turn warnings or static unknown into semantic pass." };

  const configFile = path.join(root, ".monoatlas/config.yaml");
  const config = fs.readFileSync(configFile);
  fs.renameSync(configFile, `${configFile}.review`);
  try {
    const beforeProposal = snapshot(root);
    const proposal = cliJson(cli, root, ["init", "--proposal"]);
    assert.equal(proposal.apiVersion, "monoatlas.workspace-adoption-proposal/v1");
    assert.equal(proposal.configCandidate, null);
    assert.equal(snapshot(root), beforeProposal);
  } finally { fs.renameSync(`${configFile}.review`, configFile); }
  const violationPath = "apps/client/src/features/notes/infrastructure/beta-forbidden.ts";
  const domainDirectory = path.dirname(path.join(root, violationPath));
  const domainExisted = fs.existsSync(domainDirectory);
  write(root, violationPath, 'import "@example/core/private";\nexport const forbidden = true;\n');
  const violated = analysis(cli, root);
  const finding = violated.diagnostics.find((entry) => entry.ruleId === "BOUNDARY-017" && entry.location?.file === violationPath);
  assert.ok(finding, "the injected private package subpath must be diagnosed");
  assert.ok(finding.message.length > 0);
  fs.rmSync(path.join(root, violationPath));
  if (!domainExisted) fs.rmdirSync(domainDirectory);
  const repaired = analysis(cli, root);
  assert.equal(repaired.evidenceFingerprint, initial.evidenceFingerprint, "manual repair must restore the original evidence");
  const changes = await dailyChanges(workspace, cli, root);
  evidence.pilots.push({ id: `existing-code-${manager.id}`, status: "passed", adoption: "explicit-config-restored-after-read-only-proposal",
    injectedRule: finding.ruleId, repaired: true, changes,
    limit: "Synthetic existing code. Requires-work tasks remain explicit; this is not a human pilot or completed semantic migration." });
  return JSON.parse(config.toString());
}

function mixedWorkspace(installed, sourceConfig, manager) {
  const root = path.join(scratch, `mixed-${manager.id}`);
  const count = 16;
  const config = structuredClone(sourceConfig);
  config.applications = {}; config.packages = {}; config.workspaces = {}; config.unmanaged = {};
  delete config.system;
  // This is a new typecheck-only package graph, not the seeded application's
  // testing model. Keep each package explicitly unmanaged instead of retaining
  // stale suites whose owners were removed from the graph.
  config.testingSystem = {
    apiVersion: "monoatlas.testing-system/v1",
    convention: "owner-mirror/v1",
    owners: [],
    suites: [],
    gates: [],
    requirements: [],
    quarantine: [],
    deviations: [],
  };
  const packageArchitecture = structuredClone(sourceConfig.packages.core.architecture);
  // These private Node packages have no publishable browser surface.
  packageArchitecture.decisions.contract = null;
  for (const [name, tool] of Object.entries(config.tooling.tools)) if (name !== "output") tool.enabled = false;
  config.tooling.tools.typecheck.enabled = true;
  const projects = [];
  jsonFile(root, "package.json", { name: "mixed-beta", version: "1.0.0", private: true, type: "module", workspaces: ["packages/*"],
    devDependencies: { ...nativeTypeScriptDevDependencies } });
  for (let index = 0; index < count; index++) {
    const id = `unit-${index}`;
    const directory = `packages/${id}`;
    config.workspaces[id] = { root: directory, manifest: `${directory}/package.json` };
    config.packages[id] = { workspaceId: id, name: `@beta/${id}`, capabilities: ["node"], architecture: structuredClone(packageArchitecture) };
    config.testingSystem.owners.push({
      owner: `package:${id}`,
      sourceRoots: ["src"],
      testRoot: "tests",
      management: "unmanaged",
      reason: "Beta pilot typecheck-only package graph; this generated package has no executable package-owned test suite.",
    });
    jsonFile(root, `${directory}/package.json`, { name: `@beta/${id}`, version: "1.0.0", private: true, type: "module",
      dependencies: index ? { [`@beta/unit-${index - 1}`]: "1.0.0" } : {},
      exports: { ".": { types: "./src/index.ts", import: "./src/index.js" } } });
    write(root, `${directory}/src/index.js`, index ? `import { value as previous } from '@beta/unit-${index - 1}';\nexport const result = previous;\nexport const value = ${index};\n` : "export const value = 0;\n");
    write(root, `${directory}/src/index.ts`, `export interface UnitValue { readonly id: '${id}' }\n`);
    jsonFile(root, `${directory}/tsconfig.json`, { compilerOptions: { noEmit: true, skipLibCheck: true }, include: ["src/**/*.ts"] });
    projects.push(`${directory}/tsconfig.json`);
  }
  config.tooling.typescript.projects = projects;
  config.tooling.tools.typecheck.projects = projects;
  config.tooling.paths.tsconfig = projects[0];
  config.tooling.typescript.lintProject = projects[0];
  jsonFile(root, ".monoatlas/config.yaml", config);
  configureTarballs(root, installed.tarballs, manager);
  install(manager, root);
  const initial = analysis(installed.cli, root, ["--affected", "packages/unit-0/src/index.js"]);
  assert.ok(initial.scope.selectedWorkspaceIds.includes("unit-15"), "affected includes transitive reverse consumers");
  assert.equal(initial.scope.omittedWorkspaceIds.length, 0);
  const manifest = readJson(path.join(root, "packages/unit-0/package.json"));
  manifest.version = "1.0.1";
  jsonFile(root, "packages/unit-0/package.json", manifest);
  const consumer = readJson(path.join(root, "packages/unit-1/package.json"));
  consumer.dependencies["@beta/unit-0"] = "1.0.1";
  jsonFile(root, "packages/unit-1/package.json", consumer);
  install(manager, root);
  const changed = analysis(installed.cli, root, ["--affected", "packages/unit-0/package.json", "--affected", "packages/unit-1/package.json"]);
  assert.equal(changed.scope.full, true, "manifest/version changes must use conservative full analysis");
  assert.notEqual(changed.evidenceFingerprint, initial.evidenceFingerprint);
  evidence.pilots.push({ id: `mixed-workspace-${manager.id}`, status: "passed", manager: manager.id, managerVersion: manager.version, workspaceCount: count,
    languages: ["JavaScript", "TypeScript"], tools: { typecheck: "enabled", eslint: "disabled", knip: "disabled" },
    beforeFingerprint: initial.evidenceFingerprint, afterFingerprint: changed.evidenceFingerprint,
    limit: "Scope and mixed-source consumer; performance budgets and all-tool execution use separate R10 corpora." });
}

try {
  assertIsolatedTemporaryRoot();
  scratch = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-beta space-ąż-"));
  const installed = packTools();
  const configuration = await import(pathToFileURL(installed.configuration).href);
  const exampleRoot = path.join(scratch, "public-config-example");
  jsonFile(exampleRoot, "package.json", { name: "beta-config-example", private: true });
  fs.mkdirSync(path.join(exampleRoot, ".monoatlas"));
  fs.copyFileSync(path.join(installed.root, "node_modules/@monoatlas/analyzer/config.example.yaml"), path.join(exampleRoot, ".monoatlas/config.yaml"));
  const example = configuration.loadConfig(exampleRoot);
  assert.equal(example.tooling.paths.features, "client/src/features");
  assert.equal(fs.existsSync(path.join(exampleRoot, example.tooling.paths.features)), false);
  evidence.publicExample = { status: "passed", consumer: "installed-tarball", file: "config.example.yaml", loader: "@monoatlas/analyzer/config#loadConfig" };
  const architecture = await import(pathToFileURL(installed.architecture).href);
  const workspace = await import(pathToFileURL(installed.workspace).href);
  evidence.environment.npm = run(npm, ["--version"], installed.root).stdout.trim();
  for (const manager of [
    { id: "npm", command: npm, prefix: [] },
    { id: "pnpm", command: resolvePackageManager("corepack"), prefix: ["pnpm@12.16.1"] },
  ]) {
    manager.version = run(manager.command, [...manager.prefix, "--version"], installed.root).stdout.trim();
    const config = await greenfield(installed, architecture, workspace, manager);
    mixedWorkspace(installed, config, manager);
  }
  assert.equal(inputEvidence(repository).inputFingerprint, inputs.inputFingerprint, "implementation inputs changed during the pilot; rerun before accepting evidence");
  evidence.status = "passed";
} catch (error) {
  evidence.status = "failed";
  evidence.failure = { message: error.message, stack: error.stack, scratch };
  process.exitCode = 1;
} finally {
  evidence.result = evidence.status;
  if (receiptPath) jsonFile(path.dirname(path.resolve(receiptPath)), path.basename(receiptPath), evidence);
  console.log(JSON.stringify(evidence, null, 2));
  if (evidence.status === "passed" && process.env.MONOATLAS_BETA_KEEP !== "1") fs.rmSync(scratch, { recursive: true, force: true });
}
