import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { packageArchive } from "./package-archive.mjs";

import { repositoryModelConfig } from "./fixtures/repository-model.mjs";
import { nativeTypeScriptDevDependencies } from "./fixtures/typescript.mjs";
import { assertIsolatedTemporaryRoot } from "./isolated-scratch.mjs";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-monorepo-changes-"));
const consumer = path.join(scratch, "consumer");
const receiptPath = process.env.MONOATLAS_MONOREPO_ACCEPTANCE_RECEIPT
  ? path.resolve(process.env.MONOATLAS_MONOREPO_ACCEPTANCE_RECEIPT)
  : path.join(assertIsolatedTemporaryRoot(), "monoatlas-monorepo-changes-acceptance.json");
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const offline = process.env.MONOATLAS_ACCEPTANCE_OFFLINE !== "0";
const timeout = Number(process.env.MONOATLAS_ACCEPTANCE_TIMEOUT_MS ?? 240_000);
const sourceRevision = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repository, encoding: "utf8" }).trim();
const dirtyPaths = execFileSync("git", ["status", "--porcelain"], { cwd: repository, encoding: "utf8" })
  .split("\n").filter(Boolean);
const evidence = {
  acceptance: "R8 installed monorepo change planning and adoption",
  command: "npm run test:acceptance -- monorepo-changes",
  capturedAt: new Date().toISOString(),
  sourceRevision,
  workingTree: { dirty: dirtyPaths.length > 0, changedPathCount: dirtyPaths.length,
    note: "The installed consumer was packed from the shared working tree; HEAD identifies its base revision, while working-tree edits are represented only by the tarball hashes." },
  publicationOrAdoption: "not performed",
  offline,
  artifacts: [],
  outcomes: [],
  verification: [],
};
let passed = false;

function prepareReceiptDirectory(filename) {
  let directory = path.dirname(filename);
  while (!fs.existsSync(directory)) {
    const parent = path.dirname(directory);
    assert.notEqual(parent, directory, `Receipt directory does not exist: ${filename}`);
    directory = parent;
  }
  assertIsolatedTemporaryRoot(directory);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  assertIsolatedTemporaryRoot(path.dirname(filename));
}

function run(executable, args, cwd, acceptedStatuses = [0]) {
  const result = spawnSync(executable, args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
    timeout,
    env: { ...process.env, CI: "1", NO_COLOR: "1", npm_config_audit: "false", npm_config_fund: "false" },
  });
  if (result.error) throw result.error;
  assert.ok(acceptedStatuses.includes(result.status),
    `${executable} ${args.join(" ")} exited ${result.status}\nstdout:\n${result.stdout ?? ""}\nstderr:\n${result.stderr ?? ""}`);
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

function write(root, relative, value) {
  const filename = path.join(root, relative);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, value);
  return filename;
}

function writeJson(root, relative, value) {
  return write(root, relative, `${JSON.stringify(value, null, 2)}\n`);
}

function writeCanonicalConfig(root, config, architecture) {
  for (const { policy } of Object.values(config.packages)) policy.sourceLint ??= policy.enabled;
  const authored = architecture.authorRepositoryConfiguration(config);
  assert.deepEqual(architecture.readRepositoryConfiguration(authored), config,
    "canonical fixture configuration must preserve its private profile projection on read");
  writeJson(root, ".monoatlas/config.yaml", authored);
}

function snapshot(root) {
  const entries = [];
  const visit = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name === "node_modules") continue;
      const absolute = path.join(directory, entry.name);
      const relative = path.relative(root, absolute).split(path.sep).join("/");
      if (entry.isSymbolicLink()) entries.push([relative, "symlink", fs.readlinkSync(absolute)]);
      else if (entry.isDirectory()) { entries.push([relative, "directory"]); visit(absolute); }
      else if (entry.isFile()) entries.push([relative, "file", fs.readFileSync(absolute)]);
    }
  };
  visit(root);
  return entries;
}

function jsonOutput(result, label) {
  try { return JSON.parse(result.stdout); }
  catch (error) { throw new Error(`${label} did not emit JSON.\n${result.stdout}\n${result.stderr}`, { cause: error }); }
}

function packAndInstall() {
  fs.mkdirSync(consumer, { recursive: true });
  writeJson(consumer, "package.json", {
    name: "monoatlas-monorepo-change-consumer", version: "1.0.0", private: true, type: "module",
    devDependencies: nativeTypeScriptDevDependencies,
  });
  const tarballs = ["analyzer", "cli"].map((name) => {
    const { filename, metadata } = packageArchive(name, scratch);
    assert.ok(fs.existsSync(filename), `npm pack did not create ${name}`);
    const tarball = fs.readFileSync(filename);
    evidence.artifacts.push({ name, filename: metadata.filename, size: tarball.length,
      sha256: createHash("sha256").update(tarball).digest("hex"), files: metadata.files.length });
    return filename;
  });
  run(npm, ["install", "--ignore-scripts", "--no-audit", "--no-fund", "--no-save", "--no-package-lock",
    ...(offline ? ["--offline"] : []), ...tarballs], consumer);
  const installedRequire = createRequire(path.join(consumer, "package.json"));
  const workspaceEntry = installedRequire.resolve("@monoatlas/analyzer/workspace");
  const analyzerEntry = installedRequire.resolve("@monoatlas/analyzer");
  const architectureEntry = installedRequire.resolve("@monoatlas/analyzer/architecture");
  const cliPath = path.join(consumer, "node_modules/@monoatlas/cli/bin/matlas.js");
  assert.ok(workspaceEntry.includes(`${path.sep}node_modules${path.sep}@monoatlas${path.sep}analyzer${path.sep}`),
    "workspace API must resolve from the installed analyzer tarball");
  assert.ok(fs.existsSync(cliPath), "CLI must resolve from its installed tarball");
  return { workspaceEntry, analyzerEntry, architectureEntry, cliPath };
}

function writeRepositoryFixture(root, architecture) {
  const config = repositoryModelConfig({
    apps: [{ id: "storefront", workspaceId: "storefront", root: "apps/storefront", units: ["orders"] }],
    servers: [],
    packages: [{ id: "contracts", workspaceId: "contracts", root: "packages/contracts", name: "@example/contracts", capabilities: ["browser", "node"] }],
    unmanaged: [],
  });
  config.packages.contracts.contract = {
    kind: "contracts",
    distribution: "source",
    entries: { ".": { source: "src/index.ts", capabilities: ["browser", "node"], kind: "types" } },
  };
  config.tooling.tools.knip.config = ".monoatlas/knip.json";
  writeCanonicalConfig(root, config, architecture);
  writeJson(root, ".monoatlas/knip.json", { $schema: "https://unpkg.com/knip@6/schema.json", workspaces: {} });
  writeJson(root, "package.json", {
    name: "existing-shop", version: "1.0.0", private: true, type: "module", packageManager: "npm@10.0.0",
    workspaces: ["apps/*", "services/*", "packages/*"], scripts: {},
  });
  writeJson(root, "tsconfig.json", { files: [], references: [] });
  writeJson(root, "apps/storefront/package.json", { name: "@example/storefront", private: true, type: "module" });
  writeJson(root, "apps/storefront/tsconfig.json", { compilerOptions: { composite: true }, files: [] });
  write(root, "apps/storefront/src/features/orders/index.ts", "export {};\n");
  writeJson(root, "packages/contracts/package.json", {
    name: "@example/contracts", private: true, type: "module",
    exports: { ".": { types: "./src/index.ts", import: "./src/index.ts", default: "./src/index.ts" } },
  });
  write(root, "packages/contracts/src/index.ts", "export type ContractId = string;\n");
  write(root, "packages/contracts/src/http.ts", "export const httpContract = true;\n");
}

function writeScopedFeatureFixture(root, architecture) {
  const config = repositoryModelConfig({
    apps: [
      { id: "storefront", workspaceId: "storefront", root: "apps/storefront", units: ["orders"] },
      { id: "admin", workspaceId: "admin", root: "apps/admin", units: ["users"] },
    ],
    servers: [],
    packages: [{ id: "contracts", workspaceId: "contracts", root: "packages/contracts", name: "@example/contracts", capabilities: ["browser", "node"] }],
    unmanaged: [],
  });
  config.applications.storefront.architecture.features.orders.decisions["ui-local-state"] = "components-and-hooks";
  config.packages.contracts.contract = {
    kind: "contracts",
    distribution: "source",
    entries: { ".": { source: "src/index.ts", capabilities: ["browser", "node"], kind: "types" } },
  };
  config.tooling.tools.knip.config = ".monoatlas/knip.json";
  writeCanonicalConfig(root, config, architecture);
  writeJson(root, ".monoatlas/knip.json", { $schema: "https://unpkg.com/knip@6/schema.json", workspaces: {} });
  writeJson(root, "package.json", {
    name: "scoped-feature-consumer", version: "1.0.0", private: true, type: "module", packageManager: "npm@10.0.0",
    workspaces: ["apps/*", "packages/*"], scripts: {},
  });
  writeJson(root, "tsconfig.json", { files: [], references: [] });
  for (const app of [
    { id: "storefront", root: "apps/storefront", feature: "orders" },
    { id: "admin", root: "apps/admin", feature: "users" },
  ]) {
    writeJson(root, `${app.root}/package.json`, { name: `@example/${app.id}`, private: true, type: "module" });
    writeJson(root, `${app.root}/tsconfig.json`, { compilerOptions: { composite: true, jsx: "react-jsx" }, files: [] });
    write(root, `${app.root}/src/app/main.ts`, "export {};\n");
    write(root, `${app.root}/src/shared/ui/styles/globals.css`, "/* app styles */\n");
    write(root, `${app.root}/src/features/${app.feature}/index.ts`, "export {};\n");
  }
  writeJson(root, "packages/contracts/package.json", {
    name: "@example/contracts", private: true, type: "module",
    exports: { ".": { types: "./src/index.ts", import: "./src/index.ts", default: "./src/index.ts" } },
  });
  write(root, "packages/contracts/src/index.ts", "export type ContractId = string;\n");
}

function verifyInstalledChangeRequestTypes() {
  const fixture = [
    'import type { ArchitectureChangeRequest } from "@monoatlas/analyzer/architecture";',
    'const addFeature: ArchitectureChangeRequest = { kind: "add-feature", feature: "billing", scope: { kind: "application", applicationId: "storefront" } };',
    'const configureState: ArchitectureChangeRequest = { kind: "configure-state", feature: "orders", scope: { kind: "application", applicationId: "storefront" }, decisions: { "state-engine": "zustand" } };',
    'const configureTests: ArchitectureChangeRequest = { kind: "configure-tests", scope: { kind: "application", applicationId: "storefront" }, testing: { runner: "vitest", layout: "mirrored", environment: "jsdom", coverage: "v8" } };',
    'const configureLibrary: ArchitectureChangeRequest = { kind: "configure-library", feature: "orders", scope: { kind: "application", applicationId: "storefront" }, decisions: { "server-cache-library": "tanstack-query" } };',
    'const organizeApi: ArchitectureChangeRequest = { kind: "organize-api", feature: "orders", scope: { kind: "application", applicationId: "storefront" }, decisions: { "api-operations": "read-write" }, moves: [] };',
    '// @ts-expect-error planner requests require an explicit application scope.',
    'const unscopedFeature: ArchitectureChangeRequest = { kind: "add-feature", feature: "billing" };',
    '// @ts-expect-error application scope uses applicationId.',
    'const invalidScopeAlias: ArchitectureChangeRequest = { kind: "add-feature", feature: "billing", scope: { kind: "application", application: "storefront" } };',
    'void [addFeature, configureState, configureTests, configureLibrary, organizeApi, unscopedFeature, invalidScopeAlias];',
    "",
  ].join("\n");
  write(consumer, "change-request-types.ts", fixture);
  const tsc = path.join(consumer, "node_modules/@typescript/native/bin/tsc");
  const result = run(process.execPath, [tsc, "--noEmit", "--strict", "--skipLibCheck", "false", "--target", "ES2022",
    "--module", "NodeNext", "--moduleResolution", "NodeNext", "change-request-types.ts"], consumer);
  evidence.verification.push({ id: "installed-change-request-types", status: "passed", output: result.stdout.trim() });
}

async function verifyCleanExtraction({ workspace, architecture, cliPath }) {
  const root = path.join(scratch, "clean-extraction-repository");
  fs.mkdirSync(root, { recursive: true });
  write(root, ".gitignore", "!**/application/ports/out/\n!**/infrastructure/adapters/out/\n");
  const renderedDomain = architecture.renderPackageBlueprint({ name: "@example/domain", blueprint: "pure",
    distribution: "publishable", examples: false });
  const config = repositoryModelConfig({
    apps: [], servers: [], unmanaged: [],
    packages: [{ id: "domain", workspaceId: "domain", root: "packages/domain", name: "@example/domain",
      capabilities: renderedDomain.capabilities }],
  });
  config.tooling.paths.packages = "packages";
  config.tooling.tools.knip.config = ".monoatlas/knip.json";
  config.tooling.tools.knip.project = "auto";
  config.tooling.tools.typecheck.enabled = true;
  config.tooling.tools.typecheck.projects = ["packages/domain/tsconfig.json"];
  config.tooling.typescript.projects = [".monoatlas/tsconfig.json", "packages/domain/tsconfig.json"];
  config.tooling.typescript.lintProject = ".monoatlas/tsconfig.json";
  config.tooling.typescript.manifest = ["packages/**/*.ts"];
  config.packages.domain.contract = renderedDomain.contract;
  config.packages.domain.policy = renderedDomain.policy;
  writeCanonicalConfig(root, config, architecture);
  writeJson(root, ".monoatlas/tsconfig.json", { files: [], references: [{ path: "../packages/domain" }] });
  writeJson(root, ".monoatlas/knip.json", { $schema: "https://unpkg.com/knip@6/schema.json", workspaces: {
    "packages/domain": { entry: ["src/index.ts"], project: ["src/**/*.ts", "tests/**/*.mjs"] },
  } });
  writeJson(root, "package.json", { name: "clean-extraction", version: "1.0.0", private: true, type: "module",
    workspaces: ["packages/*"], devDependencies: { knip: "6.44.0" } });
  for (const file of renderedDomain.files) write(root, `packages/domain/${file.path}`, file.contents);
  write(root, "packages/domain/src/math.ts", "export const sum = (left: number, right: number): number => left + right;\n");
  write(root, "packages/domain/src/index.ts", "export { sum } from \"./math.js\";\n");
  const domainContractTest = path.join(root, "packages/domain/tests/src/public-entry.unit.test.mjs");
  fs.writeFileSync(domainContractTest, fs.readFileSync(domainContractTest, "utf8").replace("Object.keys(entry), []", "Object.keys(entry), [\"sum\"]"));
  write(root, "packages/domain/tests/extraction.test.mjs", "import assert from \"node:assert/strict\";\nimport test from \"node:test\";\n\nimport { sum } from \"@example/domain\";\n\ntest(\"domain package public behavior\", () => assert.equal(sum(19, 23), 42));\n");
  const seedInstall = run(npm, ["install", "--no-audit", "--no-fund", ...(offline ? ["--offline"] : [])], root);
  const seedBuild = run(npm, ["run", "build", "--workspace", "@example/domain"], root);
  const behaviorCommand = ["--input-type=module", "-e", "import { sum } from '@example/domain'; process.stdout.write(String(sum(19, 23)))"];
  const before = run(process.execPath, behaviorCommand, root).stdout.trim();
  const seedCheckResult = run(process.execPath, [cliPath, "check", "--format", "json", "--full"], root);
  const seedCheck = jsonOutput(seedCheckResult, "domain package pre-extraction check");
  assert.equal(seedCheck.errors?.length ?? 0, 0, JSON.stringify(seedCheck.errors));
  assert.equal(seedCheck.diagnostics?.length ?? 0, 0, JSON.stringify(seedCheck.diagnostics));

  const change = {
    kind: "extract-package",
    source: { kind: "package", id: "domain" },
    package: { packageId: "math", workspaceId: "math", name: "@example/math", root: "packages/math",
      blueprint: "pure", distribution: "publishable", examples: false, consumers: ["domain"] },
    files: [{ from: "packages/domain/src/math.ts", to: "src/math.ts" }],
    entry: "packages/domain/src/math.ts",
  };
  const plan = workspace.planRepositoryChange({ root, change });
  assert.equal(plan.status, "requires-work", JSON.stringify({ blockers: plan.blockers, tasks: plan.tasks }, null, 2));
  assert.ok(plan.tasks.length > 0);
  const applied = await workspace.applyRepositoryChangePlan({ root, plan });
  assert.equal(applied.status, "requires-work");
  assert.equal(applied.verification.status, "not-run");
  assert.equal(fs.existsSync(path.join(root, "packages/domain/src/math.ts")), false);
  const consumerAfter = fs.readFileSync(path.join(root, "packages/domain/src/index.ts"), "utf8");
  assert.match(consumerAfter, /@example\/math/);
  // The planner leaves a generated local forwarding shim for review; completing
  // the package wiring replaces it with the consumer's actual public entrypoint.
  fs.rmSync(path.join(root, "packages/domain/src/packages/math.ts"), { force: true });
  const mathContractTest = path.join(root, "packages/math/tests/src/public-entry.unit.test.mjs");
  fs.writeFileSync(mathContractTest, fs.readFileSync(mathContractTest, "utf8").replace("Object.keys(entry), []", "Object.keys(entry), [\"sum\"]"));

  const install = run(npm, ["install", "--no-audit", "--no-fund", ...(offline ? ["--offline"] : [])], root);
  const projectRefs = JSON.parse(fs.readFileSync(path.join(root, ".monoatlas/tsconfig.json"), "utf8"));
  if (!projectRefs.references.some(({ path: reference }) => reference === "../packages/math")) {
    projectRefs.references.push({ path: "../packages/math" });
    writeJson(root, ".monoatlas/tsconfig.json", projectRefs);
  }
  const knip = JSON.parse(fs.readFileSync(path.join(root, ".monoatlas/knip.json"), "utf8"));
  knip.workspaces["packages/math"] = { entry: ["src/index.ts"], project: ["src/**/*.ts", "tests/**/*.mjs"] };
  writeJson(root, ".monoatlas/knip.json", knip);
  const build = run(npm, ["run", "build", "--workspace", "@example/math"], root);
  const appBuild = run(npm, ["run", "build", "--workspace", "@example/domain"], root);
  const packageTest = run(npm, ["test", "--workspace", "@example/math"], root);
  const consumerTest = run(npm, ["test", "--workspace", "@example/domain"], root);
  const after = run(process.execPath, behaviorCommand, root).stdout.trim();
  assert.equal(after, before, "consumer behavior must match before and after package extraction");

  const checkResult = run(process.execPath, [cliPath, "check", "--format", "json", "--full"], root, [0]);
  const check = jsonOutput(checkResult, "clean extracted consumer check");
  assert.equal(check.errors?.length ?? 0, 0);
  assert.equal(check.diagnostics?.length ?? 0, 0);
  evidence.verification.push(
    { id: "clean-seed-install-and-build", status: "passed", install: seedInstall.stdout.trim().slice(-300),
      build: seedBuild.stdout.trim().slice(-300), check: "passed" },
    { id: "clean-extraction-install", status: "passed", output: install.stdout.trim().slice(-300) },
    { id: "clean-extraction-build", status: "passed", app: appBuild.stdout.trim().slice(-300), package: build.stdout.trim().slice(-300) },
    { id: "clean-extraction-package-tests", status: "passed", package: packageTest.stdout.trim().slice(-300), consumer: consumerTest.stdout.trim().slice(-300) },
    { id: "clean-extraction-runtime-parity", status: "passed", before: before.slice(-300), after: after.slice(-300) },
    { id: "clean-extraction-installed-check", status: "passed", exitCode: checkResult.status,
      errorCount: check.errors?.length ?? 0, diagnosticCount: check.diagnostics?.length ?? 0 },
  );
  evidence.outcomes.push({ id: "clean-extraction-reviewed-tasks-finished", plannedStatus: plan.status,
    taskCodes: plan.tasks.map(({ code }) => code), completed: ["install-dependencies", "wire-package-consumer",
      "behavior-parity-and-public-contract-tests", "package-build", "typescript-project-reference", "knip-workspace",
      "installed-repository-check"] });
}

async function applyChange(api, root, change, label) {
  const plan = api.planRepositoryChange({ root, change });
  assert.equal(plan.status, "requires-work", `${label} must remain explicitly incomplete until semantic tasks are done`);
  const beforeDryRun = snapshot(root);
  const preview = await api.applyRepositoryChangePlan({ root, plan, dryRun: true });
  assert.equal(preview.status, "dry-run", `${label} dry-run must not apply writes: ${JSON.stringify({ preview, monorepoChange: plan.monorepoChange, change: plan.change, taskCount: plan.tasks?.length })}`);
  assert.deepEqual(snapshot(root), beforeDryRun, `${label} dry-run must preserve repository files`);
  const result = await api.applyRepositoryChangePlan({ root, plan });
  assert.equal(result.ok, true, `${label} reviewed plan should apply its safe automatic operations`);
  assert.equal(result.status, "requires-work", `${label} must report remaining manual work`);
  assert.deepEqual(result.verification, { status: "not-run", reason: "The plan still has semantic integration tasks.", tasks: plan.tasks });
  evidence.outcomes.push({ id: label, status: plan.status, operationCount: plan.operations.length, taskCodes: plan.tasks.map(({ code }) => code) });
  return { plan, result };
}

async function verifyInterruptedStateRecovery(api, root, plan) {
  const before = snapshot(root);
  const configPath = path.join(root, ".monoatlas/config.yaml");
  const originalConfig = fs.readFileSync(configPath, "utf8");
  const analyzerEntry = createRequire(path.join(consumer, "package.json")).resolve("@monoatlas/analyzer");
  const probe = `import fs from "node:fs";
const rename = fs.renameSync;
fs.renameSync = (from, to) => {
  const result = rename(from, to);
  if (to === ${JSON.stringify(configPath)}) process.exit(71);
  return result;
};
const api = await import(${JSON.stringify(pathToFileURL(analyzerEntry).href)});
await api.applyRepositoryChangePlan({ root: ${JSON.stringify(root)}, plan: ${JSON.stringify(plan)} });`;
  const probePath = write(scratch, `interrupt-state-${plan.id.slice(7)}.mjs`, probe);
  run(process.execPath, [probePath], root, [71]);
  assert.notEqual(fs.readFileSync(configPath, "utf8"), originalConfig,
    "the installed process must actually commit configuration before interruption");
  const deadLease = ".monoatlas/.change-execution.lock";
  const interrupted = snapshot(root).filter(([file]) => file !== deadLease && !file.startsWith(`${deadLease}/`));
  const resumed = await api.applyRepositoryChangePlan({ root, plan });
  assert.equal(resumed.status, "recovery-required");
  assert.equal(fs.existsSync(path.join(root, deadLease)), false, "apply reclaims the dead process lease");
  assert.deepEqual(snapshot(root), interrupted, "apply must preserve an interrupted transaction for recovery");
  const preview = api.recoverRepositoryChangePlan({ root, plan, dryRun: true });
  assert.equal(preview.status, "dry-run");
  assert.deepEqual(snapshot(root), interrupted, "recovery dry-run must preserve interrupted writes");
  const recovered = api.recoverRepositoryChangePlan({ root, plan });
  assert.equal(recovered.status, "rolled-back", JSON.stringify(recovered));
  assert.deepEqual(snapshot(root), before, "recovery must restore the full repository and all owners");
  evidence.outcomes.push({ id: "installed-interrupted-configure-state-recovery",
    scope: plan.change.scope, feature: plan.change.feature ?? null, planId: plan.id,
    interruptedExitCode: 71, resumedApply: resumed.status, dryRun: preview.status,
    recovery: recovered.status, fullTreeRestored: true });
}

async function verifyScopedStateLifecycle(api, root, parseYaml, architecture) {
  const change = {
    kind: "configure-state",
    scope: { kind: "application", applicationId: "storefront" },
    feature: "orders",
    extensions: { "ui-state": true },
    decisions: { "ui-state-engine": "react", "ui-local-state": "components" },
  };
  const initialSnapshot = snapshot(root);
  const configBefore = parseYaml(fs.readFileSync(path.join(root, ".monoatlas/config.yaml"), "utf8"));
  const adminManifestBefore = fs.readFileSync(path.join(root, "apps/admin/package.json"), "utf8");
  const packageManifestBefore = fs.readFileSync(path.join(root, "packages/contracts/package.json"), "utf8");
  const plan = api.planRepositoryChange({ root, change });
  assert.equal(plan.status, "requires-work", JSON.stringify({ blockers: plan.blockers, tasks: plan.tasks }, null, 2));
  assert.deepEqual(plan.change, change);
  assert.equal(plan.scope.application, "storefront");
  assert.equal(plan.targetContract.catalogVersion, 1);
  assert.equal(Object.hasOwn(plan.targetContract, "configVersion"), false);
  assert.equal(plan.targetContract.architectureVersion, 3);
  assert.equal(plan.targetContract.applications.storefront.architecture.features.orders.decisions["ui-local-state"], "components");
  assert.equal(Object.hasOwn(plan.targetContract.applications.storefront, "units"), false,
    "canonical target applications omit the private top-level units projection");
  assert.deepEqual(plan.targetContract.applications.admin, configBefore.applications.admin);
  assert.deepEqual(plan.targetContract.packages, configBefore.packages);
  assert.equal(api.validateRepositoryChangePlan({ root, plan }).valid, true,
    "installed application-scoped state plan must pass public revalidation");

  for (const [label, invalidChange] of [
    ["missing scope", { kind: "configure-state", feature: "orders", decisions: { "ui-local-state": "components" } }],
    ["invalid scope", { ...change, scope: { kind: "package", packageId: "contracts" } }],
  ]) {
    assert.throws(() => api.planRepositoryChange({ root, change: invalidChange }), undefined, label);
    assert.deepEqual(snapshot(root), initialSnapshot, label + " request must not write files");
  }
  for (const [label, invalidChange] of [
    ["unknown application", { ...change, scope: { kind: "application", applicationId: "missing" } }],
    ["unknown feature", { ...change, feature: "missing" }],
  ]) {
    const invalidPlan = api.planRepositoryChange({ root, change: invalidChange });
    assert.equal(invalidPlan.status, "blocked", label + " request must remain blocked");
    assert.deepEqual(snapshot(root), initialSnapshot, label + " request must not write files");
  }

  await verifyInterruptedStateRecovery(api, root, plan);
  const beforePreview = snapshot(root);
  const preview = await api.applyRepositoryChangePlan({ root, plan, dryRun: true });
  assert.equal(preview.status, "dry-run");
  assert.deepEqual(snapshot(root), beforePreview, "state plan dry-run must preserve every owner");

  const directory = plan.operations.find(({ kind }) => kind === "create-directory")?.path;
  assert.ok(directory, "state plan must include a safe directory operation for collision coverage");
  write(root, directory, "user-owned file blocks planned directory creation\n");
  const beforeCollisionApply = snapshot(root);
  const collision = await api.applyRepositoryChangePlan({ root, plan });
  assert.equal(collision.status, "rejected", "a file colliding with a planned directory must reject apply");
  assert.deepEqual(snapshot(root), beforeCollisionApply, "collision rejection must preserve the colliding file and owners");
  fs.rmSync(path.join(root, directory));

  const sourcePath = "apps/storefront/src/features/orders/index.ts";
  const originalSource = fs.readFileSync(path.join(root, sourcePath), "utf8");
  write(root, sourcePath, "// Changed after review.\n" + originalSource);
  const afterUserEdit = snapshot(root);
  const stale = await api.applyRepositoryChangePlan({ root, plan });
  assert.equal(stale.status, "rejected", "a changed observed source file must reject stale apply");
  assert.ok(stale.issues.length > 0);
  assert.deepEqual(snapshot(root), afterUserEdit, "stale apply must preserve the user's edited source and every owner");

  const reviewedAgain = api.planRepositoryChange({ root, change });
  assert.equal(reviewedAgain.status, "requires-work");
  assert.equal(api.validateRepositoryChangePlan({ root, plan: reviewedAgain }).valid, true);
  const beforeReviewedPreview = snapshot(root);
  const reviewedPreview = await api.applyRepositoryChangePlan({ root, plan: reviewedAgain, dryRun: true });
  assert.equal(reviewedPreview.status, "dry-run");
  assert.deepEqual(snapshot(root), beforeReviewedPreview);
  const applied = await api.applyRepositoryChangePlan({ root, plan: reviewedAgain });
  assert.equal(applied.ok, true);
  assert.equal(applied.status, "requires-work");
  const configAfter = parseYaml(fs.readFileSync(path.join(root, ".monoatlas/config.yaml"), "utf8"));
  assert.equal(configAfter.architectureVersion, 3);
  assert.equal(configAfter.catalogVersion, 1);
  assert.equal(Object.hasOwn(configAfter, "configVersion"), false);
  assert.equal(configAfter.applications.storefront.architecture.features.orders.decisions["ui-local-state"], "components");
  assert.equal(configAfter.applications.storefront.architecture.features.orders.extensions["ui-state"], true);
  assert.equal(Object.hasOwn(configAfter.applications.storefront, "units"), false,
    "canonical client application config must omit its private unit projection");
  assert.equal(architecture.readRepositoryConfiguration(configAfter).applications.storefront.architecture.features.orders.decisions["ui-local-state"], "components");
  assert.deepEqual(configAfter.applications.admin, configBefore.applications.admin);
  assert.deepEqual(configAfter.packages, configBefore.packages);
  assert.equal(fs.readFileSync(path.join(root, "apps/admin/package.json"), "utf8"), adminManifestBefore);
  assert.equal(fs.readFileSync(path.join(root, "packages/contracts/package.json"), "utf8"), packageManifestBefore);
  assert.ok(fs.existsSync(path.join(root, "apps/storefront/src/features/orders/ui/state/store")));

  const beforeRecovery = snapshot(root);
  const recovery = await api.recoverRepositoryChangePlan({ root, plan: reviewedAgain });
  assert.equal(recovery.status, "requires-work");
  assert.deepEqual(snapshot(root), beforeRecovery,
    "recovery recognizes a completed requires-work plan without treating it as proof of interrupted rollback");
  evidence.outcomes.push({
    id: "installed-scoped-configure-state-lifecycle",
    selectedApplication: "storefront",
    feature: "orders",
    requestedPolicy: "components",
    validation: "passed",
    dryRunPreserved: true,
    collisionApply: collision.status,
    staleApply: stale.status,
    apply: applied.status,
    recovery: recovery.status,
    preservedOwners: ["admin", "contracts"],
    interruptedRecovery: "rolled-back; full repository restored",
    limitation: "Semantic integration tasks remain explicitly unverified at runtime.",
  });
}

async function verifyApplicationStateLifecycle(api, root, parseYaml) {
  const change = {
    kind: "configure-state",
    scope: { kind: "application", applicationId: "storefront" },
    extensions: { "global-state": true },
    decisions: {
      "global-state-engine": "react",
      "global-state-access": "actions",
      "global-state-binding": "hooks",
      "global-state-subscriptions": "selected",
      "global-state-selectors": "directory",
    },
  };
  const beforeSnapshot = snapshot(root);
  const before = parseYaml(fs.readFileSync(path.join(root, ".monoatlas/config.yaml"), "utf8"));
  const adminManifest = fs.readFileSync(path.join(root, "apps/admin/package.json"), "utf8");
  const packageManifest = fs.readFileSync(path.join(root, "packages/contracts/package.json"), "utf8");
  const requestFingerprint = createHash("sha256").update(JSON.stringify(change)).digest("hex");
  const plan = api.planRepositoryChange({ root, change });
  assert.equal(plan.status, "requires-work", JSON.stringify({ blockers: plan.blockers, tasks: plan.tasks }, null, 2));
  assert.ok(plan.tasks.length > 0, "application-wide state changes must disclose their semantic integration work");
  assert.deepEqual(plan.change, change);
  assert.equal(Object.hasOwn(plan.change, "feature"), false, "the request must target the application-wide catalog owner");
  assert.equal(plan.scope.application, "storefront");
  assert.equal(plan.targetContract.architectureVersion, 3);
  assert.equal(Object.hasOwn(plan.targetContract.applications.storefront, "units"), false,
    "canonical target applications omit the private top-level units projection");
  const expectedStorefront = structuredClone(before.applications.storefront);
  expectedStorefront.architecture.extensions["global-state"] = true;
  Object.assign(expectedStorefront.architecture.decisions, change.decisions);
  assert.deepEqual(plan.targetContract.applications.storefront, expectedStorefront,
    "the plan must preserve every other authored choice for its selected application");
  assert.deepEqual(plan.targetContract.applications.admin, before.applications.admin);
  assert.deepEqual(plan.targetContract.packages, before.packages);
  assert.equal(api.validateRepositoryChangePlan({ root, plan }).valid, true,
    "installed application-wide state plan must pass public revalidation");

  await verifyInterruptedStateRecovery(api, root, plan);
  const dryRun = await api.applyRepositoryChangePlan({ root, plan, dryRun: true });
  assert.equal(dryRun.status, "dry-run");
  assert.deepEqual(snapshot(root), beforeSnapshot, "application-wide state dry-run must not write");
  const applied = await api.applyRepositoryChangePlan({ root, plan });
  assert.equal(applied.ok, true);
  assert.equal(applied.status, "requires-work");
  assert.equal(applied.verification.status, "not-run",
    "semantic integration tasks remain; configuration application does not claim runtime verification");
  const after = parseYaml(fs.readFileSync(path.join(root, ".monoatlas/config.yaml"), "utf8"));
  assert.deepEqual(after.applications.storefront, expectedStorefront);
  assert.deepEqual(after.applications.admin, before.applications.admin);
  assert.deepEqual(after.packages, before.packages);
  assert.deepEqual(fs.readFileSync(path.join(root, "apps/admin/package.json"), "utf8"), adminManifest);
  assert.deepEqual(fs.readFileSync(path.join(root, "packages/contracts/package.json"), "utf8"), packageManifest);

  const afterSnapshot = snapshot(root);
  const recovery = await api.recoverRepositoryChangePlan({ root, plan });
  assert.equal(recovery.status, "requires-work");
  assert.deepEqual(snapshot(root), afterSnapshot,
    "recovery preserves the completed global-state contract while semantic work remains");
  evidence.outcomes.push({
    id: "installed-application-global-state-lifecycle",
    request: change,
    requestFingerprint,
    planId: plan.id,
    planFingerprints: plan.fingerprints,
    planStatus: plan.status,
    validation: "valid",
    dryRun: dryRun.status,
    apply: applied.status,
    verification: applied.verification.status,
    recovery: recovery.status,
    preservedOwners: ["admin", "contracts"],
    preservedApplicationUnits: true,
    semanticRuntimeVerified: false,
    limitation: "The public lifecycle applies and recovers the application-wide configuration; remaining semantic integration tasks are explicitly not runtime verification.",
  });
}

async function main() {
  const installed = packAndInstall();
  verifyInstalledChangeRequestTypes();
  const { parse: parseYaml } = createRequire(path.join(consumer, "package.json"))("yaml");
  const workspace = await import(pathToFileURL(installed.workspaceEntry).href);
  const analyzer = await import(pathToFileURL(installed.analyzerEntry).href);
  const architecture = await import(pathToFileURL(installed.architectureEntry).href);
  const changes = { ...workspace, ...analyzer };
  await verifyCleanExtraction({ workspace: changes, architecture, cliPath: installed.cliPath });
  const featureRoot = path.join(scratch, "scoped-feature-repository");
  fs.mkdirSync(featureRoot, { recursive: true });
  writeScopedFeatureFixture(featureRoot, architecture);
  const featureConfigBefore = parseYaml(fs.readFileSync(path.join(featureRoot, ".monoatlas/config.yaml"), "utf8"));
  const adminManifestBefore = fs.readFileSync(path.join(featureRoot, "apps/admin/package.json"), "utf8");
  const rootManifestBefore = fs.readFileSync(path.join(featureRoot, "package.json"), "utf8");
  const featureChange = { kind: "add-feature", feature: "billing",
    scope: { kind: "application", applicationId: "storefront" }, decisions: { "ui-state-engine": "zustand" } };
  const featurePlan = changes.planRepositoryChange({ root: featureRoot, change: featureChange });
  assert.equal(featurePlan.status, "requires-work", JSON.stringify({ blockers: featurePlan.blockers, tasks: featurePlan.tasks }, null, 2));
  assert.deepEqual(featurePlan.change, featureChange);
  assert.equal(featurePlan.scope.application, "storefront");
  assert.ok(featurePlan.operations.some(({ kind, path: item }) => kind === "update-file" && item === "apps/storefront/package.json"),
    "selected UI-state dependency must be declared by the selected application");
  assert.equal(changes.validateRepositoryChangePlan({ root: featureRoot, plan: featurePlan }).valid, true,
    "installed scoped add-feature plan must pass public revalidation");
  const beforeFeaturePreview = snapshot(featureRoot);
  const featurePreview = await changes.applyRepositoryChangePlan({ root: featureRoot, plan: featurePlan, dryRun: true });
  assert.equal(featurePreview.status, "dry-run", JSON.stringify({ featurePreview, planStatus: featurePlan.status,
    blockers: featurePlan.blockers, tasks: featurePlan.tasks, operations: featurePlan.operations }, null, 2));
  assert.deepEqual(snapshot(featureRoot), beforeFeaturePreview, "installed scoped add-feature preview must not write");
  const featureApplied = await changes.applyRepositoryChangePlan({ root: featureRoot, plan: featurePlan });
  assert.equal(featureApplied.ok, true);
  assert.equal(featureApplied.status, "requires-work");
  const featureConfigAfter = parseYaml(fs.readFileSync(path.join(featureRoot, ".monoatlas/config.yaml"), "utf8"));
  const storefrontManifestAfter = JSON.parse(fs.readFileSync(path.join(featureRoot, "apps/storefront/package.json"), "utf8"));
  assert.equal(featureConfigAfter.architectureVersion, 3);
  assert.equal(Object.hasOwn(featureConfigAfter.applications.storefront, "units"), false,
    "canonical client application config must omit its private unit projection");
  assert.equal(featureConfigAfter.applications.storefront.architecture.features.billing.decisions["ui-state-engine"], "zustand");
  assert.ok(architecture.readRepositoryConfiguration(featureConfigAfter).applications.storefront.units.includes("billing"),
    "the installed reader retains the private units projection for application consumers");
  assert.equal(architecture.readRepositoryConfiguration(featureConfigAfter)
    .applications.storefront.architecture.features.billing.decisions["ui-state-engine"], "zustand");
  assert.deepEqual(featureConfigAfter.applications.admin, featureConfigBefore.applications.admin);
  assert.deepEqual(featureConfigAfter.packages, featureConfigBefore.packages);
  assert.deepEqual(fs.readFileSync(path.join(featureRoot, "apps/admin/package.json"), "utf8"), adminManifestBefore);
  assert.deepEqual(fs.readFileSync(path.join(featureRoot, "package.json"), "utf8"), rootManifestBefore);
  assert.equal(storefrontManifestAfter.dependencies.zustand, "5.0.15");
  assert.ok(fs.existsSync(path.join(featureRoot, "apps/storefront/src/features/billing")));
  await verifyScopedStateLifecycle(changes, featureRoot, parseYaml, architecture);
  await verifyApplicationStateLifecycle(changes, featureRoot, parseYaml);
  evidence.outcomes.push({ id: "installed-scoped-add-feature-application", status: featurePlan.status,
    selectedApplication: "storefront", validate: "passed", preview: featurePreview.status, apply: featureApplied.status,
    preservedOwners: ["admin", "contracts"] });

  const root = path.join(scratch, "adoption-repository");
  fs.mkdirSync(path.join(root, "apps/web/src"), { recursive: true });
  fs.mkdirSync(path.join(root, "packages/shared/src"), { recursive: true });
  const authoredManifest = '{\n  "name": "adoption-fixture",\n  "workspaces": ["apps/*", "packages/*"]\n}\n';
  write(root, "package.json", authoredManifest);
  writeJson(root, "apps/web/package.json", { name: "@example/web", dependencies: { react: "^19.0.0" } });
  writeJson(root, "packages/shared/package.json", { name: "@example/shared" });
  write(root, "apps/web/src/main.js", "export {};\n");
  const beforeProposal = snapshot(root);
  const adoption = workspace.proposeWorkspaceAdoption({ root });
  assert.equal(adoption.apiVersion, "monoatlas.workspace-adoption-proposal/v1");
  assert.equal(adoption.configCandidate, null);
  assert.equal(adoption.suggestedWorkspaces["apps/web"].assignment, null);
  assert.equal(adoption.suggestedWorkspaces["apps/web"].hints.profileCandidate, "react-client");
  assert.equal(adoption.inventory.customRoots.source, "apps/web/src");
  const cliJson = jsonOutput(run(process.execPath, [installed.cliPath, "init", "--proposal", "--format", "json", "--full"], root), "init --proposal JSON");
  assert.equal(cliJson.apiVersion, adoption.apiVersion);
  assert.equal(cliJson.configCandidate, null);
  const cliText = run(process.execPath, [installed.cliPath, "init", "--proposal", "--format", "text"], root).stdout;
  assert.match(cliText, /configuration candidate remains incomplete/);
  assert.deepEqual(snapshot(root), beforeProposal, "public adoption API and CLI proposal must not write files");
  evidence.outcomes.push({ id: "read-only-adoption", apiVersion: adoption.apiVersion, candidateCount: adoption.inventory.candidates.length, preserved: true });

  const changeRoot = path.join(scratch, "monorepo-consumer");
  fs.mkdirSync(changeRoot, { recursive: true });
  writeRepositoryFixture(changeRoot, architecture);
  const serverDesign = architecture.createServerSeedDesign({
    applicationId: "api", root: "services/api", units: ["orders"], starters: true, example: false, registration: "explicit",
  });
  await applyChange(changes, changeRoot, { kind: "add-server", design: serverDesign, name: "@example/api" }, "add-server");
  await applyChange(changes, changeRoot, { kind: "add-module", application: "api", unit: "billing", starters: false }, "add-module");
  await applyChange(changes, changeRoot, { kind: "configure-tests", scope: { kind: "application", applicationId: "api" },
    testing: { runner: "node-test", environment: "node", files: ["tests/**/*.spec.ts"] } }, "configure-tests-application-scope");
  const subpath = await applyChange(changes, changeRoot, { kind: "add-subpath", packageId: "contracts", subpath: "./http",
    entry: { source: "src/http.ts", capabilities: ["browser", "node"], kind: "runtime" } }, "add-subpath");
  assert.ok(subpath.plan.operations.some(({ path: item }) => item === "packages/contracts/package.json"));
  const unknownOwner = changes.planRepositoryChange({ root: changeRoot,
    change: { kind: "add-module", application: "missing", unit: "billing", starters: true } });
  assert.equal(unknownOwner.status, "blocked");
  assert.ok(unknownOwner.blockers.some(({ code }) => code === "application-unknown"));
  assert.throws(() => changes.planRepositoryChange({ root: changeRoot,
    change: { kind: "add-module", application: "api", unit: "billing", starters: false, force: true } }), /unsupported add-module change field/);
  assert.throws(() => changes.planRepositoryChange({ root: changeRoot,
    change: { kind: "add-server", design: { apiVersion: "monoatlas.server-seed-design/v2" }, name: "@example/incomplete" } }), /requires "applicationId"/);
  evidence.outcomes.push({ id: "unknown-and-incomplete", blockedStatus: unknownOwner.status, incompleteServerRejected: true });

  await applyChange(changes, changeRoot, { kind: "rename-owner", owner: { kind: "application", id: "storefront" },
    id: "web", root: "apps/web" }, "rename-application");
  await applyChange(changes, changeRoot, { kind: "rename-owner", owner: { kind: "unit", application: "web", id: "orders" },
    id: "sales" }, "rename-unit");

  const sourceFile = "apps/web/src/shared/math.ts";
  write(changeRoot, sourceFile, "export const sum = (left: number, right: number): number => left + right;\n");
  write(changeRoot, "apps/web/src/app/run.ts", "import { sum } from \"../shared/math.ts\";\nconsole.log(sum(19, 23));\n");
  const beforeBehavior = run(process.execPath, ["--experimental-strip-types", "apps/web/src/app/run.ts"], changeRoot).stdout.trim();
  assert.equal(beforeBehavior, "42");
  const extraction = {
    kind: "extract-package",
    source: { kind: "application", id: "web" },
    package: { packageId: "math", workspaceId: "math", name: "@example/math", root: "packages/math",
      blueprint: "pure", distribution: "publishable", examples: false, consumers: ["storefront"] },
    files: [{ from: sourceFile, to: "src/math.ts" }],
    entry: sourceFile,
  };
  const stalePlan = changes.planRepositoryChange({ root: changeRoot, change: extraction });
  assert.equal(stalePlan.status, "requires-work");
  const beforeExtractDryRun = snapshot(changeRoot);
  const extractDryRun = await changes.applyRepositoryChangePlan({ root: changeRoot, plan: stalePlan, dryRun: true });
  assert.equal(extractDryRun.status, "dry-run");
  assert.deepEqual(snapshot(changeRoot), beforeExtractDryRun);

  write(changeRoot, sourceFile, "// User edit made after reviewing the first plan.\nexport const sum = (left: number, right: number): number => left + right;\n");
  const afterUserEdit = snapshot(changeRoot);
  const staleApply = await changes.applyRepositoryChangePlan({ root: changeRoot, plan: stalePlan });
  assert.equal(staleApply.status, "rejected");
  assert.ok(staleApply.issues.length > 0, "stale plan must explain the changed observation");
  assert.deepEqual(snapshot(changeRoot), afterUserEdit, "stale apply must preserve the user's edited source");

  const reviewedAgain = changes.planRepositoryChange({ root: changeRoot, change: extraction });
  assert.equal(reviewedAgain.status, "requires-work");
  const extracted = await changes.applyRepositoryChangePlan({ root: changeRoot, plan: reviewedAgain });
  assert.equal(extracted.status, "requires-work");
  assert.equal(fs.existsSync(path.join(changeRoot, sourceFile)), false);
  const extractedSource = fs.readFileSync(path.join(changeRoot, "packages/math/src/math.ts"), "utf8");
  assert.match(extractedSource, /User edit made after reviewing/);
  const recovered = changes.recoverRepositoryChangePlan({ root: changeRoot, plan: reviewedAgain });
  assert.equal(recovered.status, "requires-work", "recovery recognizes completed requires-work migrations without rolling them back");

  const install = run(npm, ["install", "--ignore-scripts", "--no-audit", "--no-fund", "--no-package-lock",
    ...(offline ? ["--offline"] : [])], changeRoot);
  evidence.verification.push({ id: "explicit-workspace-install", status: "passed", output: install.stdout.trim().slice(-300) });
  const packageBuild = run(npm, ["run", "build", "--workspace", "@example/math"], changeRoot);
  evidence.verification.push({ id: "extracted-package-build", status: "passed", output: packageBuild.stdout.trim().slice(-300) });
  const afterBehavior = run(process.execPath, ["--experimental-strip-types", "apps/web/src/app/run.ts"], changeRoot).stdout.trim();
  assert.equal(afterBehavior, beforeBehavior, "the extracted package consumer must retain runtime behavior");
  evidence.verification.push({ id: "extraction-runtime-parity", status: "passed", before: beforeBehavior, after: afterBehavior });

  const checkResult = run(process.execPath, [installed.cliPath, "check", "--format", "json", "--full"], changeRoot, [0, 1]);
  const check = jsonOutput(checkResult, "installed consumer check");
  evidence.verification.push({ id: "installed-consumer-check", status: checkResult.status === 0 ? "passed" : "reported-work",
    exitCode: checkResult.status, errorCount: check.errors?.length ?? 0, diagnosticCount: check.diagnostics?.length ?? 0 });
  assert.equal(fs.existsSync(path.join(changeRoot, ".monoatlas/changes/active.json")), false,
    "completed migration must close its active recovery journal");
  evidence.limitations = reviewedAgain.tasks.map(({ code, message }) => ({ code, message }));
  evidence.result = "passed-with-review-tasks";
  prepareReceiptDirectory(receiptPath);
  evidence.receiptPath = receiptPath;
  fs.writeFileSync(receiptPath, `${JSON.stringify(evidence, null, 2)}\n`);
  console.log(JSON.stringify(evidence, null, 2));
  passed = true;
}

try {
  await main();
} catch (error) {
  console.error(error.stack ?? String(error));
  if (process.env.MONOATLAS_ACCEPTANCE_KEEP_ON_FAILURE === "1") console.error(`Consumer retained at ${scratch}`);
  process.exitCode = 1;
} finally {
  if (passed && process.env.MONOATLAS_ACCEPTANCE_KEEP === "1") console.error(`Consumer retained at ${scratch}`);
  else if (passed || process.env.MONOATLAS_ACCEPTANCE_KEEP_ON_FAILURE !== "1") fs.rmSync(scratch, { recursive: true, force: true });
}
