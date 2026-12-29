import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

import { installedSeedFixture, runNode, runNpm } from "./fixtures/installed-seed.mjs";
import { loadSeedConfiguration } from "./fixtures/seeded-configuration.mjs";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const { scratch, install } = installedSeedFixture("custom-system");
const installer = path.join(scratch, "installer");
const consumer = path.join(scratch, "consumer");
let passed = false;
try {
  fs.mkdirSync(installer);
  fs.mkdirSync(consumer);
  fs.writeFileSync(path.join(installer, "package.json"), '{"private":true}\n');
  install(installer);
  const cli = path.join(installer, "node_modules/@monoatlas/cli/bin/matlas.js");
  const configApi = createRequire(path.join(installer, "package.json"))("@monoatlas/analyzer/config");
  const design = path.join(repository, "examples/custom-system.design.json");
  const command = (args) => JSON.parse(runNode([cli, ...args, "--format", "json", "--full"], consumer));
  const help = runNode([cli, "help", "seed"], consumer);
  assert.match(help, /full-system v3 design generates Notes/);
  assert.match(help, /monoatlas\.repository-design\/v2/);
  assert.match(help, /--list-presets/);
  const recipes = command(["seed", "--list-presets"]);
  assert.ok(recipes.presets.some(({ id, version }) => id === "warehouse-management" && version === 1));
  const preview = command(["seed", "--design", design, "--dry-run"]);
  assert.deepEqual(fs.readdirSync(consumer), [], "preview must not write files");
  const seed = command(["seed", "--design", design]);
  assert.deepEqual(seed.projection, preview.projection);
  for (const file of ["apps/client/src/app/main.ts", "apps/api/src/app/bootstrap/main.ts", "packages/contracts/src/index.ts"]) {
    assert.ok(fs.existsSync(path.join(consumer, file)), file);
  }
  const config = loadSeedConfiguration(configApi, consumer).authored;
  assert.ok(config.applications.client.architecture.features.sessions);
  assert.ok(config.applications.api.architecture.modules.sessions);
  assert.equal(config.packages.contracts.name, "@example/contracts");
  assert.equal(config.system, undefined, "custom composition must not claim generated business integration");
  install(consumer);
  runNpm(["run", "build"], consumer);
  runNpm(["test", "--workspaces", "--if-present"], consumer);
  passed = true;
  console.log("PASS installed custom repository design previews, writes, installs, builds and tests");
} finally {
  if (passed) fs.rmSync(scratch, { recursive: true, force: true });
  else console.error(`Custom system acceptance files retained at ${scratch}`);
}
