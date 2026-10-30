import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { repositoryModelConfig } from "./fixtures/repository-model.mjs";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-repository-model-"));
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
  const result = run(process.execPath, [cli, ...args, "--format", "json"], consumer, acceptedStatuses);
  return { result, json: JSON.parse(result.stdout) };
}

try {
  fs.mkdirSync(consumer);
  fs.writeFileSync(path.join(consumer, "package.json"), JSON.stringify({
    name: "repoatlas-repository-model-consumer", private: true, type: "module",
  }));

  const tarballs = ["analyzer", "cli"].map((name) => {
    const packed = JSON.parse(run(npm, ["pack", "--json", "--pack-destination", scratch],
      path.join(repository, "packages", name)).stdout);
    return path.join(scratch, packed[0].filename);
  });
  run(npm, ["install", "--no-audit", "--no-fund", "--no-save", "--no-package-lock",
    ...(process.env.REPOATLAS_ACCEPTANCE_OFFLINE === "1" ? ["--offline"] : []), ...tarballs]);

  const consumerRequire = createRequire(path.join(consumer, "package.json"));
  const architectureEntry = consumerRequire.resolve("@repoatlas/analyzer/architecture");
  const expectedEntry = path.join(consumer, "node_modules/@repoatlas/analyzer/src/public/architecture.js");
  assert.equal(architectureEntry, expectedEntry, "the consumer must use the installed analyzer tarball");
  const architecture = await import(pathToFileURL(architectureEntry).href);
  const config = repositoryModelConfig();
  const serialized = `${JSON.stringify(config, null, 2)}\n`;
  fs.mkdirSync(path.join(consumer, ".repoatlas"));
  fs.writeFileSync(path.join(consumer, ".repoatlas/config.yaml"), serialized);
  const sourcePath = path.join(consumer, "apps/storefront/src/features/orders/domain/order.ts");
  fs.mkdirSync(path.dirname(sourcePath), { recursive: true });
  fs.writeFileSync(sourcePath, "export const orderStatus = 'created';\n");
  const cli = path.join(consumer, "node_modules/@repoatlas/cli/bin/repoatlas.js");
  assert.ok(fs.existsSync(cli), "the consumer must use the installed CLI tarball");

  const apiReference = architecture.getRepositoryModelReference(config);
  const apiInspection = architecture.inspectRepositoryModelPath(config,
    "apps/storefront/src/features/orders/domain/order.ts");
  assert.equal(apiInspection.apiVersion, "repoatlas.repository-path-inspection/v1");
  assert.deepEqual(apiInspection.scope, { kind: "business-unit", applicationId: "storefront", unitId: "orders" });
  assert.deepEqual(apiInspection.analysis, { status: "not-run" });

  const reference = command(cli, ["reference"]);
  assert.equal(reference.json.apiVersion, "repoatlas.repository-model/v1");
  assert.equal(reference.json.analysis?.status ?? "not-run", "not-run");
  assert.ok(reference.json.applications?.some(({ id, units }) => id === "storefront" && units.some(({ id: unitId }) => unitId === "orders"))
    || reference.json.repository?.applications?.some(({ id, units }) => id === "storefront" && units.some(({ id: unitId }) => unitId === "orders")),
  `reference must expose the v2 model identity: ${JSON.stringify(reference.json).slice(0, 1000)}`);
  assert.deepEqual(reference.json.applications.map(({ id, root, profile, units }) => ({ id, root, profile, units })),
    apiReference.applications.map(({ id, root, profile, units }) => ({ id, root, profile, units })),
    "installed CLI and analyzer API must project the same application and unit identities");

  const inspect = command(cli, ["inspect", "apps/storefront/src/features/orders/domain/order.ts"]);
  assert.equal(inspect.json.apiVersion, "repoatlas.repository-path-inspection/v1");
  assert.deepEqual(inspect.json.scope, apiInspection.scope);
  assert.deepEqual(inspect.json.owner, apiInspection.owner);
  assert.equal(inspect.json.applicationId, "storefront");
  assert.equal(inspect.json.unitId, "orders");

  const options = command(cli, ["options", "apps/admin/src/features/orders/domain/order.ts"]);
  assert.equal(options.json.apiVersion, "repoatlas.repository-path-inspection/v1");
  assert.deepEqual(options.json.scope, { kind: "business-unit", applicationId: "admin", unitId: "orders" });
  assert.equal(options.json.analysis?.status ?? "not-run", "not-run");

  const proposal = command(cli, ["config", "--proposal"]);
  assert.equal(proposal.json.apiVersion, "repoatlas.config-proposal/v1");
  assert.equal(proposal.json.ok, true);
  assert.equal(proposal.json.proposal.configVersion, 2);

  const bytesBeforeCheck = fs.readFileSync(path.join(consumer, ".repoatlas/config.yaml"));
  const sourceBeforeCheck = fs.readFileSync(sourcePath);
  const check = command(cli, ["check"], [0, 1]);
  assert.equal(check.json.apiVersion, "repoatlas.analysis/v2");
  assert.equal(check.json.status, "error");
  assert.equal(check.json.ok, false);
  assert.ok(check.json.errors.some(({ code }) => code === "manifest-error"),
    "a v2 analysis without declared workspace manifests must fail inventory before running tools");
  assert.deepEqual(check.json.diagnostics, []);
  assert.deepEqual(check.json.execution.records, []);
  assert.equal(check.json.coverage, null,
    "analysis that stops during workspace inventory has not measured coverage");
  assert.deepEqual(fs.readFileSync(path.join(consumer, ".repoatlas/config.yaml")), bytesBeforeCheck,
    "v2 check must not rewrite its configuration when workspace inventory fails");
  assert.deepEqual(fs.readFileSync(sourcePath), sourceBeforeCheck,
    "v2 check must not rewrite source files when workspace inventory fails");
  assert.deepEqual(apiReference.analysis, { status: "not-run" }, "the public reference API remains a static projection");

  console.log("PASS installed consumer v2 reference, owner inspection, options, proposal, and inventory failure contract");
  passed = true;
} finally {
  if (process.env.REPOATLAS_ACCEPTANCE_KEEP === "1" || !passed) console.log(`Consumer retained at ${scratch}`);
  else fs.rmSync(scratch, { recursive: true, force: true });
}
