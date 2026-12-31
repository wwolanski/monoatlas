import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { loadSeedConfiguration, writeSeedConfiguration } from "./fixtures/seeded-configuration.mjs";
import { packageArchive } from "./package-archive.mjs";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-semantic-ports-"));
const consumer = path.join(scratch, "consumer");
const feature = "client/src/features/orders";
let cli = path.join(repository, "packages/cli/bin/matlas.js");
let passed = false;

function run(executable, args, expectedStatus = 0) {
  const result = spawnSync(executable, args, {
    cwd: consumer, encoding: "utf8", timeout: 180_000, maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, CI: "1", NO_COLOR: "1" },
  });
  if (result.error) throw result.error;
  assert.equal(result.status, expectedStatus, `${executable} ${args.join(" ")}\n${result.stdout.slice(0, 12000)}\n${result.stderr}`);
  return result.stdout;
}

function command(args, status = 0) {
  return JSON.parse(run(process.execPath, [cli, ...args, "--format", "json", "--full"], status));
}

function write(file, text) {
  const absolute = path.join(consumer, file);
  fs.mkdirSync(path.dirname(absolute), { recursive: true });
  fs.writeFileSync(absolute, text);
}

function api006(report, file, coverage, reason) {
  const records = report.execution.records.filter((record) => record.ruleId === "API-006" && record.scope.paths.includes(file));
  assert.equal(records.length, 1, file);
  assert.equal(records[0].status, "completed");
  assert.equal(records[0].scope.coverage, coverage);
  if (reason) assert.ok(records[0].scope.description.includes(reason));
}

try {
  fs.mkdirSync(consumer);
  run("git", ["init", "--quiet"]);
  command(["seed", "--feature", "orders"]);
  const archives = ["analyzer", "cli"].map((name) => packageArchive(name, scratch).filename);
  run(process.platform === "win32" ? "npm.cmd" : "npm",
    ["install", ...(process.env.MONOATLAS_ACCEPTANCE_OFFLINE === "1" ? ["--offline"] : []), "--no-audit", "--no-fund", "--no-save", "--no-package-lock", ...archives, "zod@4.6.2"]);
  cli = path.join(consumer, "node_modules/@monoatlas/cli/bin/matlas.js");

  const configApi = createRequire(path.join(consumer, "package.json"))("@monoatlas/analyzer/config");
  const configuration = loadSeedConfiguration(configApi, consumer);
  const declared = structuredClone(configuration.authored);
  declared.applications.client.architecture.features.orders.extensions ??= {};
  declared.applications.client.architecture.features.orders.decisions ??= {};
  declared.applications.client.architecture.features.orders.extensions["ports-and-adapters"] = true;
  declared.applications.client.architecture.features.orders.decisions["ports-and-adapters-layout"] = "flat";
  writeSeedConfiguration(consumer, configuration, declared);

  const port = `${feature}/application/ports/inferred-order-port.ts`;
  const good = `${feature}/infrastructure/adapters/inferred-order-adapter.ts`;
  const data = `${feature}/infrastructure/adapters/inferred-data-adapter.ts`;
  const anonymous = `${feature}/infrastructure/adapters/inferred-anonymous-adapter.ts`;
  write(port, "export type InferredOrderPort = () => string;\n");
  write(good, `
    import { z as schema } from "zod";

    import type { InferredOrderPort } from "@/features/orders/application/ports/inferred-order-port.js";
    const contract = schema.string().transform((id): InferredOrderPort => () => id);
    export function createInferredOrderAdapter(): schema.infer<typeof contract> { return contract.parse(""); }
  `);
  write(data, `
    import * as z from "zod";
    const contract = z.object({ id: z.string() });
    export function createInferredDataAdapter(): z.infer<typeof contract> { return contract.parse({ id: "" }); }
  `);
  write(anonymous, `
    import { z } from "zod";
    const contract = z.string().transform((id) => () => id);
    export function createInferredAnonymousAdapter(): z.infer<typeof contract> { return contract.parse(""); }
  `);
  const report = command(["lint", "--eslint-only"], 1);
  assert.deepEqual(report.errors, []);
  assert.deepEqual(report.diagnostics.filter(({ ruleId }) => ruleId === "API-006").map(({ location }) => location.file), [data]);
  api006(report, good, "observed");
  api006(report, data, "observed");
  api006(report, anonymous, "unknown", "unresolved-semantic-callable-owner");
  const context = command(["context", good]);
  assert.ok(context.portsAndAdapters.adapterPoints.some(({ name, status, ports }) =>
    name === "createInferredOrderAdapter" && status === "declared" && ports.some((id) => id.endsWith("#InferredOrderPort"))));
  for (const control of [{ enabled: false }, { enabled: true, exceptions: [data] }]) {
    const changed = structuredClone(declared);
    changed.tooling.rules["API-006"] = { enabled: true, severity: "error", options: {}, exceptions: [], ...changed.tooling.rules["API-006"], ...control };
    writeSeedConfiguration(consumer, configuration, changed);
    const controlled = command(["lint", "--eslint-only"]);
    assert.deepEqual(controlled.errors, []);
    assert.ok(!controlled.diagnostics.some(({ ruleId, location }) => ruleId === "API-006" && location.file === data));
  }
  console.log("PASS installed Zod result types preserve named ports, distinguish data, retain anonymous callable uncertainty, and honor API-006 controls");
  passed = true;
} finally {
  if (passed) fs.rmSync(scratch, { recursive: true, force: true });
  else console.log(`Consumer retained at ${scratch}`);
}
