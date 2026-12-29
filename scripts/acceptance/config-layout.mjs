import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

import { installedSeedFixture, runNode } from "./fixtures/installed-seed.mjs";

const { scratch, install } = installedSeedFixture("config-layout");
const installer = path.join(scratch, "installer");
const consumer = path.join(scratch, "consumer");
const legacy = path.join(scratch, "legacy");
let passed = false;
try {
  fs.mkdirSync(installer);
  fs.mkdirSync(consumer);
  fs.mkdirSync(legacy);
  fs.writeFileSync(path.join(installer, "package.json"), '{"private":true}\n');
  install(installer);
  const cli = path.join(installer, "node_modules/@monoatlas/cli/bin/matlas.js");
  const require = createRequire(path.join(installer, "package.json"));
  const configEntry = pathToFileURL(require.resolve("@monoatlas/analyzer/config")).href;
  const { readRepositoryConfig } = await import(configEntry);
  const architecture = await import(pathToFileURL(require.resolve("@monoatlas/analyzer/architecture")).href);
  const command = (args, statuses, root = consumer) => {
    const result = runNode([cli, ...args, "--format", "json", "--full"], root, statuses);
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
    assert.equal(authored.architectureVersion, 4);
    assert.deepEqual(authored, project.authoredConfig);
    assert.deepEqual(architecture.readRepositoryConfiguration(authored), architecture.readRepositoryConfiguration(project.config));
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

  install(consumer);
  const lookup = () => command(["config", "resolve", "--application", "client", "--feature", "orders"]);
  const selected = (result) => result.choices.find(({ kind, id }) => kind === "decisions" && id === "ui-local-state");
  const inherited = selected(lookup());
  assert.equal(inherited.source.file, ".monoatlas/config.yaml");
  assert.equal(inherited.edit.file, ".monoatlas/config/applications/client.yaml");
  const ownerFile = path.join(consumer, inherited.edit.file);
  const pin = { kind: "edit-architecture-choice", edit: {
    target: { owner: { kind: "application", id: "client" }, scope: "feature", unit: "orders" },
    action: "set", choice: "decisions", id: inherited.id, value: inherited.value,
  } };
  const writePlan = (request) => {
    const planFile = `plan-${request.edit.action}.json`;
    fs.writeFileSync(path.join(consumer, "request.json"), JSON.stringify(request));
    const plan = command(["plan", "request.json", "--save", planFile]);
    assert.equal(plan.status, "reviewable");
    assert.equal(command(["validate-plan", planFile]).valid, true);
    return planFile;
  };
  assert.equal(command(["apply", writePlan(pin)]).ok, true);
  assert.equal(selected(lookup()).source.file, inherited.edit.file);
  assert.equal(fs.readFileSync(index, "utf8"), indexBefore);
  fs.appendFileSync(ownerFile, "# Reviewed local configuration\n");
  const ownerBeforeSync = fs.readFileSync(ownerFile, "utf8");
  command(["sync"]);
  assert.equal(fs.readFileSync(ownerFile, "utf8"), ownerBeforeSync);
  assert.equal(fs.readFileSync(index, "utf8"), indexBefore);
  const pinnedCheck = command(["check"]);
  assert.ok(pinnedCheck.diagnostics.some(({ ruleId, location }) => ruleId === "TOOLING-014" && location.file === inherited.edit.file));
  assert.equal(command(["inspect-rule", "TOOLING-014"]).rule.id, "TOOLING-014");
  assert.equal(command(["inspect-rule", "TOOLING-015"]).rule.id, "TOOLING-015");
  const inheritance = writePlan({ ...pin, edit: { ...pin.edit, action: "inherit", value: undefined } });
  assert.equal(command(["apply", inheritance]).ok, true);
  assert.deepEqual(selected(lookup()), inherited);
  assert.ok(fs.existsSync(ownerFile));

  const partialV3 = architecture.authorRepositoryConfiguration(architecture.readRepositoryConfiguration(before));
  const legacyIndex = path.join(legacy, ".monoatlas/config.yaml");
  const legacyTooling = path.join(legacy, ".monoatlas/config/tooling.yaml");
  fs.mkdirSync(path.dirname(legacyIndex), { recursive: true });
  const partial = JSON.stringify(partialV3, null, 2) + "\n";
  fs.writeFileSync(legacyIndex, partial);
  assert.deepEqual(readRepositoryConfig(legacy).authored, partialV3);
  assert.equal(command(["config", "layout"], [1], legacy).ok, false);
  const migration = command(["config", "migrate"], undefined, legacy);
  assert.equal(migration.applied, false);
  assert.ok(migration.writes.some(({ path: file, kind }) => file === ".monoatlas/config/tooling.yaml" && kind === "create"));
  assert.equal(fs.existsSync(legacyTooling), false);
  assert.equal(fs.readFileSync(legacyIndex, "utf8"), partial);
  fs.mkdirSync(path.dirname(legacyTooling), { recursive: true });
  fs.writeFileSync(legacyTooling, "different: true\n");
  runNode([cli, "config", "migrate", "--apply"], legacy, [1]);
  assert.equal(fs.readFileSync(legacyIndex, "utf8"), partial);
  assert.equal(fs.readFileSync(legacyTooling, "utf8"), "different: true\n");
  fs.rmSync(legacyTooling);
  assert.equal(command(["config", "migrate", "--apply"], undefined, legacy).applied, true);
  assert.deepEqual(readRepositoryConfig(legacy).authored, partialV3);
  assert.equal(command(["config", "layout"], undefined, legacy).ok, true);
  assert.deepEqual(command(["config", "migrate"], undefined, legacy).writes, []);

  const legacySplit = fs.readFileSync(legacyIndex, "utf8");
  const targetOwner = path.join(legacy, inherited.edit.file);
  const upgrade = command(["config", "migrate", "--to", "4"], undefined, legacy);
  assert.equal(upgrade.applied, false);
  assert.ok(upgrade.writes.some(({ path: file, kind }) => file === inherited.edit.file && kind === "create"));
  assert.equal(fs.readFileSync(legacyIndex, "utf8"), legacySplit);
  const interrupted = `import fs from 'node:fs'; const link = fs.linkSync; fs.linkSync = (from, to) => { link(from, to); if (to === ${JSON.stringify(targetOwner)}) process.exit(71); }; const api = await import(${JSON.stringify(configEntry)}); api.migrateConfigurationV4(${JSON.stringify(legacy)}, { apply: true });`;
  runNode(["--input-type=module", "-e", interrupted], legacy, [71]);
  assert.equal(command(["config", "migrate", "--to", "4", "--recover"], undefined, legacy).recovery, "rolled-back");
  assert.equal(fs.readFileSync(legacyIndex, "utf8"), legacySplit);
  assert.equal(fs.existsSync(targetOwner), false);
  assert.equal(command(["config", "migrate", "--to", "4", "--apply"], undefined, legacy).applied, true);
  const migrated = readRepositoryConfig(legacy).authored;
  assert.equal(migrated.architectureVersion, 4);
  assert.deepEqual(architecture.resolveRepositoryModel(migrated), architecture.resolveRepositoryModel(partialV3));
  assert.deepEqual(command(["config", "migrate", "--to", "4"], undefined, legacy).writes, []);
  assert.equal(command(["config", "layout"], undefined, legacy).ok, true);
  passed = true;
  console.log("PASS installed v4 seed, source inspection, edit, sync, legacy migration and interrupted upgrade recovery");
} finally {
  if (passed) fs.rmSync(scratch, { recursive: true, force: true });
  else console.error(`Consumer and evidence retained at ${scratch}`);
}
