// Installed-consumer regression for architecture and testing ownership projections.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { assertIsolatedTemporaryRoot } from "./isolated-scratch.mjs";
import { packageArchive } from "./package-archive.mjs";
import { resolvePackageManager } from "./package-manager.mjs";

const scratch = fs.mkdtempSync(path.join(assertIsolatedTemporaryRoot(), "monoatlas-testing-context-"));
const consumer = path.join(scratch, "consumer");
const artifacts = path.join(scratch, "artifacts");
const keep = process.env.MONOATLAS_KEEP_TESTING_CONTEXT_ACCEPTANCE === "1";
const write = (file, value) => {
  const target = path.join(consumer, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, typeof value === "string" ? value : JSON.stringify(value, null, 2));
};
function run(executable, args, accepted = [0]) {
  const result = spawnSync(executable, args, { cwd: consumer, encoding: "utf8", timeout: 600_000,
    maxBuffer: 64 * 1024 * 1024, env: { ...process.env, CI: "1", NO_COLOR: "1", npm_config_audit: "false", npm_config_fund: "false" } });
  if (result.error) throw result.error;
  assert.ok(accepted.includes(result.status), `${executable} ${args.join(" ")} exited ${result.status}\n${result.stdout}\n${result.stderr}`);
  return result.stdout;
}
try {
  fs.mkdirSync(consumer, { recursive: true });
  fs.mkdirSync(artifacts, { recursive: true });
  write("package.json", { name: "testing-context-consumer", version: "1.0.0", private: true, type: "module" });
  const analyzer = packageArchive("analyzer", artifacts).filename;
  const cliPackage = packageArchive("cli", artifacts).filename;
  const npm = resolvePackageManager("npm");
  run(npm.executable, [...npm.args, "install", "--no-audit", "--no-fund",
    ...(process.env.MONOATLAS_ACCEPTANCE_OFFLINE === "1" ? ["--offline"] : []), analyzer, cliPackage]);
  const cli = path.join(consumer, "node_modules/@monoatlas/cli/bin/matlas.js");
  for (const name of ["testing-system", "repository-model"]) {
    fs.copyFileSync(new URL(`./fixtures/${name}.mjs`, import.meta.url), path.join(consumer, `${name}.mjs`));
  }
  const { testingSystemFixture, testingSystemSources } = await import(pathToFileURL(path.join(consumer, "testing-system.mjs")).href);
  const { repositoryModelConfig } = await import(pathToFileURL(path.join(consumer, "repository-model.mjs")).href);
  const config = testingSystemFixture({ pythonVersion: "3.14.4", dotnetVersion: "10.0.0" });
  const packageConfig = repositoryModelConfig({ apps: [], servers: [], unmanaged: [], packages: [
    { id: "core", workspaceId: "core", root: "packages/core", name: "@example/core", capabilities: ["node"] },
  ] });
  Object.assign(config.workspaces, packageConfig.workspaces);
  Object.assign(config.packages, packageConfig.packages);
  config.workspaces.sandbox = { root: "tools/sandbox", manifest: null };
  config.technical.sandbox = { workspaceId: "sandbox", language: "javascript", reason: "An explicitly unmanaged test owner." };
  config.testingSystem.owners.push(
    { owner: "package:core", sourceRoots: ["src"], testRoot: "tests", management: "managed", reason: null },
    { owner: "technical:sandbox", sourceRoots: ["src"], testRoot: "tests", management: "unmanaged", reason: "No suite is declared." },
  );
  const technical = config.testingSystem.owners.find(({ owner }) => owner === "technical:execbook");
  technical.management = "managed";
  technical.reason = null;
  const template = config.testingSystem.suites.find(({ id }) => id === "repository-unit");
  for (const [id, owner, root] of [["technical-unit", "technical:execbook", "pilots/execbook"], ["package-unit", "package:core", "packages/core"]]) {
    config.testingSystem.suites.push({ ...structuredClone(template), id, owner, cwd: root,
      files: { include: [`${root}/tests/**/*.unit.test.mjs`], exclude: [] } });
    config.testingSystem.gates[0].scopeOwners.push(owner);
    config.testingSystem.gates[0].requiredSuites.push({ suite: id, variants: ["node"] });
  }
  write(".monoatlas/config.yaml", config);
  for (const [file, contents] of Object.entries(testingSystemSources())) write(file, contents);
  write("packages/core/package.json", { name: "@example/core", version: "1.0.0", private: true, type: "module" });
  write("packages/core/src/index.js", "export const value = 1;\n");
  write("tests/support/helper.js", "export const helper = 1;\n");
  for (const file of ["pilots/execbook/tests/example.unit.test.mjs", "packages/core/tests/example.unit.test.mjs"]) {
    write(file, 'import test from "node:test"; test("example", () => {});\n');
  }
  write("tools/sandbox/tests/helper.js", "export const helper = 1;\n");
  write("unowned.js", "export const unowned = 1;\n");
  const json = (args, statuses = [0, 1]) => JSON.parse(run(process.execPath, [cli, ...args, "--format", "json", "--full"], statuses));
  const cases = [
    { file: "tests/support/helper.js", owner: "repository", role: "support", executable: false, suite: "repository-unit", provenance: "owner-candidate", architecture: "unmanaged" },
    { file: "tests/scripts/identity.unit.test.mjs", owner: "repository", role: "test", executable: true, suite: "repository-unit", provenance: "linked-test", architecture: "unmanaged" },
    { file: "pilots/execbook/tests/example.unit.test.mjs", owner: "technical:execbook", role: "test", executable: true, suite: "technical-unit", provenance: "linked-test", architecture: "technical" },
    { file: "apps/storefront/tests/src/features/orders/total.unit.test.js", owner: "application:storefront", role: "test", executable: true, suite: "client-unit", provenance: "linked-test", architecture: "application" },
    { file: "packages/core/tests/example.unit.test.mjs", owner: "package:core", role: "test", executable: true, suite: "package-unit", provenance: "linked-test", architecture: "package" },
    { file: "tools/sandbox/tests/helper.js", owner: "technical:sandbox", role: "support", executable: false, status: "unmanaged", architecture: "technical" },
  ];
  for (const expected of cases) {
    const context = json(["context", expected.file]);
    const inspection = json(["tests", "inspect", "--file", expected.file], [0, 1, 3]);
    assert.equal(inspection.file?.owner, expected.owner, `${expected.file}: inspect owner`);
    assert.equal(inspection.file?.role, expected.role, `${expected.file}: inspect role`);
    assert.equal(inspection.file?.executable, expected.executable, `${expected.file}: inspect executable`);
    assert.equal(context.owner?.owner?.kind ?? context.owner?.status, expected.architecture, `${expected.file}: architecture owner`);
    const testing = context.verification.testing;
    assert.equal(testing.owner?.owner, inspection.file.owner, `${expected.file}: testing owner`);
    assert.equal(testing.status, expected.status ?? "managed", `${expected.file}: management`);
    if (expected.suite) {
      assert.ok(testing.suites.some(({ id, provenance }) => id === expected.suite && provenance === expected.provenance), `${expected.file}: suite provenance`);
      assert.ok(testing.gates.some(({ id }) => id === "required-tests"), `${expected.file}: gate`);
      if (expected.executable) {
        assert.ok(inspection.file.assignedSuites.includes(expected.suite), `${expected.file}: assigned suite`);
        assert.ok(inspection.suitePlans.some(({ id, suiteId }) => (id ?? suiteId) === expected.suite), `${expected.file}: inspect suite`);
      } else assert.deepEqual(inspection.file.assignedSuites ?? [], [], `${expected.file}: support is not executable`);
    } else {
      assert.deepEqual(testing.suites, []);
      assert.deepEqual(testing.gates, []);
    }
  }
  const unowned = json(["context", "unowned.js"]);
  assert.equal(unowned.verification.testing.status, "owner-not-declared");
  assert.equal(unowned.verification.testing.owner, null);
  assert.deepEqual(unowned.verification.testing.suites, []);
  assert.deepEqual(unowned.verification.testing.gates, []);
  delete config.testingSystem;
  write(".monoatlas/config.yaml", config);
  const absent = json(["context", "unowned.js"]);
  assert.equal(absent.verification.testing.status, "not-declared");
  assert.equal(absent.verification.testing.owner, null);
  assert.deepEqual(absent.verification.testing.suites, []);
  assert.deepEqual(absent.verification.testing.gates, []);
  process.stdout.write("Installed testing context ownership regression passed.\n");
} finally {
  if (keep) process.stdout.write(`Scratch retained: ${scratch}\n`);
  else fs.rmSync(scratch, { recursive: true, force: true });
}
