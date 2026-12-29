import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

import { installedSeedFixture, runNode } from "./fixtures/installed-seed.mjs";
import { repositoryModelConfig } from "./fixtures/repository-model.mjs";

const { scratch, install } = installedSeedFixture("empty-boundaries");
const consumer = path.join(scratch, "consumer");
const unit = "apps/api/src/modules/orders";
let passed = false;
function write(file, contents) {
  const target = path.join(consumer, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, contents);
}
try {
  fs.mkdirSync(consumer);
  write("package.json", JSON.stringify({ name: "empty-boundaries-consumer", private: true, type: "module", workspaces: ["apps/*"] }));
  write("apps/api/package.json", JSON.stringify({ name: "@example/api", private: true, type: "module" }));
  install(consumer);
  const require = createRequire(path.join(consumer, "package.json"));
  const { stringify } = require("yaml");
  const { authorRepositoryConfiguration, createServerArchitecture } = await import(pathToFileURL(require.resolve("@monoatlas/analyzer/architecture")).href);
  const config = repositoryModelConfig({ apps: [], servers: [{ id: "api", workspaceId: "api", root: "apps/api", units: ["orders"] }], packages: [], unmanaged: [] });
  config.applications.api.architecture = createServerArchitecture({ units: ["orders"], modules: { orders: { portsAndAdapters: true, portsAndAdaptersLayout: "directional" } } });
  for (const name of ["eslint", "typecheck", "knip"]) config.tooling.tools[name].enabled = false;
  for (const rule of ["TYPE-001", "TYPE-003", "TYPE-004"]) config.tooling.rules[rule] = false;
  write(".monoatlas/config.yaml", stringify(authorRepositoryConfiguration(config)));
  write(`${unit}/presentation/view.ts`, "export const view = 1;\n");
  const cli = path.join(consumer, "node_modules/@monoatlas/cli/bin/matlas.js");
  const observe = () => JSON.parse(runNode([cli, "lint", "--checks-only", "--full", "--format", "json"], consumer, [0, 1]));
  const find = (report, rule) => report.execution.records.find(record => record.ruleId === rule && record.owner?.unitId === "orders");
  const empty = observe();
  for (const rule of ["API-010", "BOUNDARY-041"]) {
    const record = find(empty, rule);
    assert.equal(record?.status, "not-applicable", JSON.stringify(record));
    assert.deepEqual(record.scope.paths, []);
    assert.match(record.scope.description, /No eligible/);
  }
  const source = `${unit}/infrastructure/api/route.ts`;
  write(source, "export const route = 1;\n");
  const present = find(observe(), "BOUNDARY-041");
  assert.equal(present?.status, "completed", JSON.stringify(present));
  assert.ok(present.scope.paths.includes(source));
  passed = true;
  console.log("PASS installed server empty boundaries and eligible source");
} finally {
  if (passed) fs.rmSync(scratch, { recursive: true, force: true });
  else console.error(`Consumer and evidence retained at ${scratch}`);
}
