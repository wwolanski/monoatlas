import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { repositoryModelConfig } from "./fixtures/repository-model.mjs";
import { nativeTypeScriptDevDependencies } from "./fixtures/typescript.mjs";
import { packageArchive } from "./package-archive.mjs";

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-repository-model-"));
const consumer = path.join(scratch, "consumer");
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
let passed = false;

function run(executable, args, cwd = consumer, acceptedStatuses = [0]) {
  const result = spawnSync(executable, args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    timeout: 180_000,
    env: { ...process.env, CI: "1", NO_COLOR: "1" },
  });
  if (result.error) throw result.error;
  assert.ok(acceptedStatuses.includes(result.status),
    `${executable} ${args.join(" ")} exited ${result.status}\n${result.stdout}\n${result.stderr}`);
  return result;
}

function command(cli, args, acceptedStatuses = [0]) {
  const result = run(process.execPath, [cli, ...args, "--format", "json", "--full"], consumer, acceptedStatuses);
  return { result, json: JSON.parse(result.stdout) };
}

function snapshot(root) {
  const entries = [];
  const visit = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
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

const fingerprint = (value) => createHash("sha256").update(value).digest("hex");

function assertSyncPreservedConfig(before, after) {
  for (const key of ["catalogVersion", "workspaces", "applications", "packages", "unmanaged", "rules"]) {
    assert.deepEqual(after[key], before[key], `sync must preserve authored ${key}`);
  }
  const managedTooling = structuredClone(before.tooling);
  const managedAfter = structuredClone(after.tooling);
  if (managedTooling.testing) delete managedTooling.testing.roots;
  if (managedAfter.testing) delete managedAfter.testing.roots;
  for (const target of [
    ["paths"], ["testing", "roots"], ["typescript", "projects"], ["typescript", "manifest"],
    ["typescript", "lintProject"], ["tools", "typecheck", "projects"],
    ["tools", "knip", "directory"], ["tools", "knip", "project"],
  ]) {
    const remove = (object, keys) => {
      let cursor = object;
      for (const key of keys.slice(0, -1)) cursor = cursor?.[key];
      if (cursor) delete cursor[keys.at(-1)];
    };
    remove(managedTooling, target);
    remove(managedAfter, target);
  }
  assert.deepEqual(managedAfter, managedTooling, "sync may change only declared tooling metadata fields");
}

function verifyInstalledSync(cli, consumerRequire, architecture) {
  const root = path.join(scratch, "sync-consumer");
  fs.mkdirSync(root);
  const invoke = (args, statuses = [0]) => run(process.execPath, [cli, ...args, "--format", "json", "--full"], root, statuses);
  const seeded = invoke(["seed", "--feature", "orders"]);
  assert.equal(seeded.status, 0, "the installed CLI must seed the sync fixture");
  const configPath = path.join(root, ".monoatlas/config.yaml");
  const yaml = consumerRequire("yaml");
  // Resolve generated includes before updating the independently mounted
  // workspace, owner and testing fragments in the sync fixture.
  const configApi = consumerRequire("@monoatlas/analyzer/config");
  const authored = structuredClone(configApi.readRepositoryConfig(root).authored);
  assert.equal(authored.catalogVersion, 1);
  assert.equal(Object.hasOwn(authored, "configVersion"), false);
  assert.ok(authored.applications?.client?.architecture, "seed must author an application architecture contract");
  const packageId = "contracts";
  const packageRoot = `packages/${packageId}`;
  const packageName = "@example/contracts";
  const renderedPackage = architecture.renderPackageBlueprint({
    name: packageName, blueprint: "contracts", distribution: "source", examples: true,
  });
  authored.workspaces[packageId] = { root: packageRoot, manifest: `${packageRoot}/package.json` };
  authored.packages[packageId] = {
    workspaceId: packageId,
    name: packageName,
    capabilities: [...renderedPackage.capabilities],
    architecture: {
      extensions: {
        "package-policy": renderedPackage.policy.enabled,
        "source-lint": renderedPackage.policy.sourceLint ?? renderedPackage.policy.enabled,
        "public-imports": renderedPackage.policy.enforcePublicImports,
      },
      decisions: {
        facade: null, portable: null,
        layout: renderedPackage.policy.layout,
        layers: renderedPackage.policy.layers,
        "source-entrypoints": renderedPackage.policy.sourceEntrypoints,
        "allowed-dependencies": renderedPackage.policy.allowedDependencies,
        contract: renderedPackage.contract,
      },
    },
  };
  authored.testingSystem.owners.push({
    owner: `package:${packageId}`,
    sourceRoots: ["src"],
    testRoot: "tests",
    management: "unmanaged",
    reason: "Repository sync acceptance fixture for package contract preservation; this package fixture does not define an executable package test suite.",
  });
  fs.writeFileSync(path.join(root, ".monoatlas/config/workspaces.yaml"), yaml.stringify(authored.workspaces));
  fs.writeFileSync(path.join(root, ".monoatlas/config/testing.yaml"), yaml.stringify(authored.testingSystem));
  fs.mkdirSync(path.join(root, ".monoatlas/config/packages"), { recursive: true });
  fs.writeFileSync(path.join(root, ".monoatlas/config/packages.yaml"), "contracts: !include config/packages/contracts.yaml\n");
  fs.writeFileSync(path.join(root, ".monoatlas/config/packages/contracts.yaml"), yaml.stringify(authored.packages[packageId]));
  const rootManifestPath = path.join(root, "package.json");
  const rootManifest = JSON.parse(fs.readFileSync(rootManifestPath, "utf8"));
  rootManifest.workspaces = ["client", "packages/*"];
  fs.writeFileSync(rootManifestPath, `${JSON.stringify(rootManifest, null, 2)}\n`);
  const packageRootPath = path.join(root, packageRoot);
  for (const file of renderedPackage.files.filter(({ path: relative }) =>
    ["package.json", "tsconfig.json", "src/index.ts"].includes(relative))) {
    const target = path.join(packageRootPath, file.path);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, file.contents);
  }
  const packageManifestSource = renderedPackage.files.find(({ path: relative }) => relative === "package.json").contents;
  const packageTsconfigSource = renderedPackage.files.find(({ path: relative }) => relative === "tsconfig.json").contents;
  const packageSource = renderedPackage.files.find(({ path: relative }) => relative === "src/index.ts").contents;
  const packageManifest = JSON.parse(packageManifestSource);
  const packageTsconfig = JSON.parse(packageTsconfigSource);

  const generalHelp = run(process.execPath, [cli, "--help"], root).stdout;
  assert.match(generalHelp, /matlas help setup/);
  const setupHelp = run(process.execPath, [cli, "help", "setup"], root).stdout;
  assert.match(setupHelp, /matlas help setup sync\s+Reconcile declared tooling metadata with detected paths, TypeScript projects and Knip workspaces/);
  assert.match(setupHelp, /\.monoatlas\/config\.yaml/);
  const metadataHelp = run(process.execPath, [cli, "sync", "--help"], root).stdout;
  const aliasHelp = run(process.execPath, [cli, "help", "sync"], root).stdout;
  assert.equal(metadataHelp, aliasHelp, "both installed sync help surfaces must report the same current contract");
  assert.match(metadataHelp, /Reconcile declared tooling metadata with detected paths, TypeScript projects and Knip workspaces/);
  assert.match(metadataHelp, /preserving authored values and owner assignments/);

  const beforeDryRun = snapshot(root);
  const treeFingerprintBeforeDryRun = fingerprint(JSON.stringify(beforeDryRun));
  const configBeforeSync = configApi.readRepositoryConfig(root).authored;
  assert.deepEqual(configBeforeSync.workspaces[packageId], authored.workspaces[packageId],
    "the package workspace must be explicitly declared before sync");
  assert.deepEqual(configBeforeSync.packages[packageId], authored.packages[packageId],
    "the complete package owner contract must be explicitly declared before sync");
  const configFingerprintBefore = fingerprint(JSON.stringify(configBeforeSync));
  const dryRun = JSON.parse(invoke(["sync", "--dry-run"]).stdout);
  assert.equal(dryRun.command, "sync");
  assert.equal(dryRun.dryRun, true);
  assert.ok(dryRun.changes.length > 0, "new package TypeScript metadata must produce a positive sync proposal");
  assert.ok(dryRun.changes.some(({ field, after }) => field === "tooling.typescript.projects" &&
    Array.isArray(after) && after.includes("packages/contracts/tsconfig.json")),
  `sync must discover the explicitly owned package TypeScript project: ${JSON.stringify(dryRun.changes)}`);
  assert.deepEqual(snapshot(root), beforeDryRun, "sync dry-run must leave every generated and authored file unchanged");

  const applied = JSON.parse(invoke(["sync"]).stdout);
  assert.equal(applied.command, "sync");
  assert.equal(applied.dryRun, false);
  assert.ok(applied.changes.length > 0);
  const configAfterSync = configApi.readRepositoryConfig(root).authored;
  assertSyncPreservedConfig(configBeforeSync, configAfterSync);
  assert.ok(configAfterSync.tooling.typescript.projects.includes("packages/contracts/tsconfig.json"),
    "sync must apply discovered tooling metadata");
  assert.ok(applied.files.includes(".monoatlas/sync-state.json"),
    "sync must persist its metadata baseline for subsequent reconciliations");
  const configFingerprintAfter = fingerprint(JSON.stringify(configAfterSync));
  assert.notEqual(configFingerprintAfter, configFingerprintBefore,
    "positive metadata synchronization must update the canonical tooling projection");

  const malformed = `${fs.readFileSync(configPath, "utf8")}\nconfigVersion: 2\n`;
  fs.writeFileSync(configPath, malformed);
  const malformedSnapshot = snapshot(root);
  const rejected = run(process.execPath, [cli, "sync", "--format", "json"], root, [1]);
  assert.match(`${rejected.stdout}\n${rejected.stderr}`, /configVersion|unknown|unsupported/i,
    "canonical sync must reject a legacy or unknown configuration field");
  assert.deepEqual(snapshot(root), malformedSnapshot, "invalid canonical configuration must be rejected before sync writes");

  return {
    fixture: "installed CLI seed with explicit packages/contracts TypeScript workspace",
    inputs: {
      seedCommand: ["seed", "--feature", "orders"],
      authoredWorkspacePatterns: rootManifest.workspaces,
      declaredWorkspace: configBeforeSync.workspaces[packageId],
      declaredPackageOwner: configBeforeSync.packages[packageId],
      declaredPackageOwnerFingerprint: fingerprint(JSON.stringify(configBeforeSync.packages[packageId])),
      declaredPackage: packageManifest,
      declaredPackageManifestFingerprint: fingerprint(packageManifestSource),
      declaredPackageTsconfig: packageTsconfig,
      declaredPackageTsconfigFingerprint: fingerprint(packageTsconfigSource),
      declaredPackageSourceFingerprint: fingerprint(packageSource),
      initialConfigFingerprint: configFingerprintBefore,
      preDryRunTreeFingerprint: treeFingerprintBeforeDryRun,
    },
    seed: { command: "matlas seed --feature orders", status: seeded.status },
    help: { generalHelp: "passed", syncHelp: "passed", helpSync: "passed", sameOutput: true },
    dryRun: { status: dryRun.dryRun ? "dry-run" : "unexpected-write", changeCount: dryRun.changes.length,
      changes: dryRun.changes,
      configFingerprint: configFingerprintBefore, treePreserved: true },
    apply: { status: applied.dryRun ? "unexpected-dry-run" : "applied", changeCount: applied.changes.length,
      changedFields: applied.changes.map(({ file, field }) => `${file}:${field}`),
      files: applied.files, baselineMissing: applied.baselineMissing,
      packageOwnerPreserved: JSON.stringify(configAfterSync.packages[packageId]) === JSON.stringify(configBeforeSync.packages[packageId]),
      packageOwnerFingerprint: fingerprint(JSON.stringify(configAfterSync.packages[packageId])),
      configFingerprint: configFingerprintAfter, syncStateWritten: true },
    preservedDeclarations: ["workspaces", "applications", "packages", "unmanaged", "rules", "tooling.testing"],
    malformedConfig: { status: rejected.status, codeMentioned: true, writes: false },
    malformedInputFingerprint: fingerprint(malformed),
    malformedTreeFingerprint: fingerprint(JSON.stringify(malformedSnapshot)),
  };
}

try {
  fs.mkdirSync(consumer);
  fs.writeFileSync(path.join(consumer, "package.json"), JSON.stringify({
    name: "monoatlas-repository-model-consumer", private: true, type: "module",
    devDependencies: nativeTypeScriptDevDependencies,
  }));

  const tarballs = ["analyzer", "cli"].map(name => packageArchive(name, scratch).filename);
  run(npm, ["install", "--no-audit", "--no-fund", "--no-save", "--no-package-lock",
    ...(process.env.MONOATLAS_ACCEPTANCE_OFFLINE === "1" ? ["--offline"] : []), ...tarballs]);

  const consumerRequire = createRequire(path.join(consumer, "package.json"));
  const architectureEntry = consumerRequire.resolve("@monoatlas/analyzer/architecture");
  const expectedEntry = path.join(consumer, "node_modules/@monoatlas/analyzer/dist/public/architecture.js");
  assert.equal(architectureEntry, expectedEntry, "the consumer must use the installed analyzer tarball");
  const architecture = await import(pathToFileURL(architectureEntry).href);
  const config = repositoryModelConfig();
  const serialized = `${JSON.stringify(config, null, 2)}\n`;
  fs.mkdirSync(path.join(consumer, ".monoatlas"));
  fs.writeFileSync(path.join(consumer, ".monoatlas/config.yaml"), serialized);
  const sourcePath = path.join(consumer, "apps/storefront/src/features/orders/domain/order.ts");
  fs.mkdirSync(path.dirname(sourcePath), { recursive: true });
  fs.writeFileSync(sourcePath, "export const orderStatus = 'created';\n");
  const cli = path.join(consumer, "node_modules/@monoatlas/cli/bin/matlas.js");
  assert.ok(fs.existsSync(cli), "the consumer must use the installed CLI tarball");
  const syncReceipt = verifyInstalledSync(cli, consumerRequire, architecture);

  const apiReference = architecture.getRepositoryModelReference(config);
  const apiInspection = architecture.inspectRepositoryModelPath(config,
    "apps/storefront/src/features/orders/domain/order.ts");
  assert.equal(apiInspection.apiVersion, "monoatlas.repository-path-inspection/v1");
  assert.deepEqual(apiInspection.scope, { kind: "business-unit", applicationId: "storefront", unitId: "orders" });
  assert.deepEqual(apiInspection.analysis, { status: "not-run" });

  const reference = command(cli, ["reference"]);
  assert.equal(reference.json.apiVersion, "monoatlas.repository-model/v1");
  assert.equal(reference.json.analysis?.status ?? "not-run", "not-run");
  assert.ok(reference.json.applications?.some(({ id, units }) => id === "storefront" && units.some(({ id: unitId }) => unitId === "orders"))
    || reference.json.repository?.applications?.some(({ id, units }) => id === "storefront" && units.some(({ id: unitId }) => unitId === "orders")),
    `reference must expose the canonical repository model: ${JSON.stringify(reference.json).slice(0, 1000)}`);
  assert.deepEqual(reference.json.applications.map(({ id, root, profile, units }) => ({ id, root, profile, units })),
    apiReference.applications.map(({ id, root, profile, units }) => ({ id, root, profile, units })),
    "installed CLI and analyzer API must project the same application and unit identities");

  const inspect = command(cli, ["inspect", "apps/storefront/src/features/orders/domain/order.ts"]);
  assert.equal(inspect.json.apiVersion, "monoatlas.repository-path-inspection/v1");
  assert.deepEqual(inspect.json.scope, apiInspection.scope);
  assert.deepEqual(inspect.json.owner, apiInspection.owner);
  assert.equal(inspect.json.applicationId, "storefront");
  assert.equal(inspect.json.unitId, "orders");

  const options = command(cli, ["options", "apps/admin/src/features/orders/domain/order.ts"]);
  assert.equal(options.json.apiVersion, "monoatlas.repository-path-inspection/v1");
  assert.deepEqual(options.json.scope, { kind: "business-unit", applicationId: "admin", unitId: "orders" });
  assert.equal(options.json.analysis?.status ?? "not-run", "not-run");

  const proposal = command(cli, ["config", "--proposal"]);
  assert.equal(proposal.json.apiVersion, "monoatlas.config-proposal/v1");
  assert.equal(proposal.json.ok, true);
  assert.ok(Object.hasOwn(proposal.json.proposal, "catalogVersion"),
    "the canonical public proposal must declare its catalog version");
  assert.equal(Object.hasOwn(proposal.json.proposal, "configVersion"), false,
    "the public configuration contract has no configVersion compatibility field");

  const bytesBeforeCheck = fs.readFileSync(path.join(consumer, ".monoatlas/config.yaml"));
  const sourceBeforeCheck = fs.readFileSync(sourcePath);
  const check = command(cli, ["check"], [0, 1]);
  assert.equal(check.json.apiVersion, "monoatlas.analysis/v2");
  assert.equal(check.json.status, "error");
  assert.equal(check.json.ok, false);
  assert.ok(check.json.errors.some(({ code }) => code === "manifest-error"),
    "analysis without declared workspace manifests must fail inventory before running tools");
  assert.deepEqual(check.json.diagnostics, []);
  assert.deepEqual(check.json.execution.records, []);
  assert.equal(check.json.coverage, null,
    "analysis that stops during workspace inventory has not measured coverage");
  assert.deepEqual(fs.readFileSync(path.join(consumer, ".monoatlas/config.yaml")), bytesBeforeCheck,
    "check must not rewrite its configuration when workspace inventory fails");
  assert.deepEqual(fs.readFileSync(sourcePath), sourceBeforeCheck,
    "check must not rewrite source files when workspace inventory fails");
  assert.deepEqual(apiReference.analysis, { status: "not-run" }, "the public reference API remains a static projection");

  const configurationDirectory = path.join(consumer, ".monoatlas/config");
  fs.mkdirSync(configurationDirectory);
  const { applications, ...mainConfig } = config;
  const applicationsSource = `${JSON.stringify(applications, null, 2)}\n`;
  fs.writeFileSync(path.join(configurationDirectory, "applications.yaml"), applicationsSource);
  fs.writeFileSync(path.join(consumer, ".monoatlas/config.yaml"), [
    ...Object.entries(mainConfig).map(([key, value]) => `${key}: ${JSON.stringify(value)}`),
    "applications: !include config/applications.yaml", "",
  ].join("\n"));
  const configurationApi = await import(pathToFileURL(consumerRequire.resolve("@monoatlas/analyzer/config")).href);
  assert.deepEqual(configurationApi.readRepositoryConfig(consumer).parsed, config);
  assert.deepEqual(command(cli, ["reference"]).json, reference.json);
  assert.deepEqual(command(cli, ["check"], [0, 1]).json.errors, check.json.errors);
  assert.equal(fs.readFileSync(path.join(configurationDirectory, "applications.yaml"), "utf8"), applicationsSource);

  console.log(JSON.stringify({ id: "installed-canonical-sync-lifecycle", ...syncReceipt }, null, 2));
  console.log("PASS installed consumer canonical repository model, owner inspection, options, proposal, sync and inventory failure contracts");
  passed = true;
} finally {
  if (process.env.MONOATLAS_ACCEPTANCE_KEEP === "1" || !passed) console.log(`Consumer retained at ${scratch}`);
  else fs.rmSync(scratch, { recursive: true, force: true });
}
