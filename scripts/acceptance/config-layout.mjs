import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

import { installedSeedFixture, runNode } from "./fixtures/installed-seed.mjs";

const { scratch, install } = installedSeedFixture("config-layout");
const installer = path.join(scratch, "installer");
const consumer = path.join(scratch, "consumer");
let passed = false;
try {
  fs.mkdirSync(installer);
  fs.mkdirSync(consumer);
  fs.writeFileSync(path.join(installer, "package.json"), '{"private":true}\n');
  install(installer);
  const cli = path.join(installer, "node_modules/@monoatlas/cli/bin/matlas.js");
  const require = createRequire(path.join(installer, "package.json"));
  const { readRepositoryConfig } = await import(pathToFileURL(require.resolve("@monoatlas/analyzer/config")).href);
  const architecture = await import(pathToFileURL(require.resolve("@monoatlas/analyzer/architecture")).href);
  const command = (args, statuses) => {
    const result = runNode([cli, ...args, "--format", "json", "--full"], consumer, statuses);
    return JSON.parse(result);
  };
  for (const [label, project] of [
    ["server", architecture.createServerSeedProject(architecture.createServerSeedDesign())],
    ["system", architecture.createSystemSeedProject(architecture.createSystemSeedDesign())],
  ]) {
    const root = path.join(scratch, label);
    fs.mkdirSync(root);
    for (const entry of project.entries) {
      if (entry.kind !== "file") continue;
      const file = path.join(root, entry.path);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, entry.content);
    }
    assert.ok(fs.existsSync(path.join(root, ".monoatlas/config/applications.yaml")));
    assert.equal(JSON.parse(runNode([cli, "config", "layout", "--format", "json", "--full"], root)).ok, true);
    const authored = readRepositoryConfig(root).authored;
    if (project.config) assert.deepEqual(authored, project.config);
  }
  const preview = command(["seed", "--feature", "orders", "--dry-run"]);
  const seed = command(["seed", "--feature", "orders"]);
  assert.deepEqual(seed.projection, preview.projection);
  const index = path.join(consumer, ".monoatlas/config.yaml");
  const tooling = path.join(consumer, ".monoatlas/config/tooling.yaml");
  assert.ok(fs.existsSync(tooling));
  assert.equal(command(["config", "layout"]).ok, true);
  assert.deepEqual(command(["seed", "--feature", "orders"]).files, []);
  const seeded = readRepositoryConfig(consumer).authored;
  const indexBefore = fs.readFileSync(index, "utf8");
  command(["sync"]);
  const before = readRepositoryConfig(consumer).authored;
  assert.deepEqual(before.applications, seeded.applications);
  assert.deepEqual(before.packages, seeded.packages);
  assert.equal(fs.readFileSync(index, "utf8"), indexBefore);

  const partial = indexBefore.replace(/^tooling: !include config\/tooling\.yaml$/m, `tooling: ${JSON.stringify(before.tooling)}`);
  assert.notEqual(partial, indexBefore);
  fs.writeFileSync(index, partial);
  fs.rmSync(tooling);
  assert.deepEqual(readRepositoryConfig(consumer).authored, before);
  assert.equal(command(["config", "layout"], [1]).ok, false);
  const migration = command(["config", "migrate"]);
  assert.equal(migration.applied, false);
  assert.ok(migration.writes.some(({ path: file, kind }) => file === ".monoatlas/config/tooling.yaml" && kind === "create"));
  assert.equal(fs.existsSync(tooling), false);
  assert.equal(fs.readFileSync(index, "utf8"), partial);
  fs.writeFileSync(tooling, "different: true\n");
  runNode([cli, "config", "migrate", "--apply"], consumer, [1]);
  assert.equal(fs.readFileSync(index, "utf8"), partial);
  assert.equal(fs.readFileSync(tooling, "utf8"), "different: true\n");
  fs.rmSync(tooling);
  assert.equal(command(["config", "migrate", "--apply"]).applied, true);
  assert.deepEqual(readRepositoryConfig(consumer).authored, before);
  assert.equal(command(["config", "layout"]).ok, true);
  assert.deepEqual(command(["config", "migrate"]).writes, []);
  passed = true;
  console.log("PASS installed seed, layout validation, sync and partial configuration migration");
} finally {
  if (passed) fs.rmSync(scratch, { recursive: true, force: true });
  else console.error(`Consumer and evidence retained at ${scratch}`);
}
