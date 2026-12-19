import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { packageArchive } from "./package-archive.mjs";

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-composition-bindings-"));
const consumer = path.join(scratch, "consumer");
const feature = "client/src/features/orders";
const rule = "BOUNDARY-063";
const configPath = path.join(consumer, ".monoatlas/config.yaml");
const analyzerRequire = createRequire(path.resolve(import.meta.dirname, "../../packages/analyzer/package.json"));
const { parse, stringify } = analyzerRequire("yaml");
let cli = path.resolve(import.meta.dirname, "../../packages/cli/bin/matlas.js");
let passed = false;

function run(executable, args, statuses = [0]) {
  const result = spawnSync(executable, args, {
    cwd: consumer, encoding: "utf8", maxBuffer: 16 * 1024 * 1024, timeout: 180_000,
    env: { ...process.env, CI: "1", NO_COLOR: "1" },
  });
  if (result.error) throw result.error;
  assert.ok(statuses.includes(result.status), `${executable} ${args.join(" ")}\n${result.stdout}\n${result.stderr}`);
  return result.stdout;
}

function command(args, statuses) {
  return JSON.parse(run(process.execPath, [cli, ...args, "--full", "--format", "json"], statuses));
}

function write(relative, contents) {
  const filename = path.join(consumer, relative);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, contents);
}

function configure(entries, enabled = true, exceptions = []) {
  const config = parse(fs.readFileSync(configPath, "utf8"));
  const architecture = config.applications.client.architecture.features.orders;
  architecture.extensions["ports-and-adapters"] = true;
  architecture.decisions["ports-and-adapters-layout"] = "flat";
  config.tooling.rules[rule] = { enabled, severity: "error", options: { entries }, exceptions };
  fs.writeFileSync(configPath, stringify(config));
}

function observe() {
  const report = command(["lint", "--checks-only"], [0, 1]);
  assert.deepEqual(report.errors, []);
  return {
    diagnostics: report.diagnostics.filter(({ ruleId }) => ruleId === rule),
    records: report.execution.records.filter(({ ruleId }) => ruleId === rule),
  };
}

function binding(symbol, port, kind, provider, composition) {
  const { portsAndAdapters: graph } = command(["context", "--symbol", symbol]);
  const id = graph.symbols.find(item => item.name === port)?.id;
  assert.ok(id, port);
  const observed = graph.bindings.filter(item => item.ports.includes(id) &&
    (!composition || item.composition.endsWith(`#${composition}`)));
  assert.equal(observed.length, 1, JSON.stringify(observed));
  const [item] = observed;
  assert.equal(item.status, "bound");
  assert.equal(item.candidates.length, 1);
  assert.equal(item.candidates[0].kind, kind);
  const source = graph.symbols.find(entry => entry.id === item.candidates[0].symbolId);
  assert.equal(source?.name, provider);
  if (kind === "composition") {
    assert.ok(source.responsibilities.includes("composition"));
    assert.deepEqual(item.candidates[0].location, source.location);
  }
  return item;
}

try {
  fs.mkdirSync(consumer);
  run("git", ["init", "--quiet"]);
  command(["seed", "--feature", "orders"]);
  const archives = ["analyzer", "cli"].map(name => packageArchive(name, scratch).filename);
  run(process.platform === "win32" ? "npm.cmd" : "npm", [
    "install", "--offline", "--no-audit", "--no-fund", "--no-save", "--no-package-lock", ...archives,
  ]);
  cli = path.join(consumer, "node_modules/@monoatlas/cli/bin/matlas.js");

  write(`${feature}/application/ports/order-port.ts`, `
export type Deliver = () => void;
export type Start = (input: string, deliver: Deliver) => void;
export interface SavePort { run(): void }
export interface RestorePort { run(): void }
export interface Runtime {
  save(port: SavePort): void;
  restore(port: RestorePort): void;
}
`);
  write(`${feature}/application/operations.ts`, `
import type { Deliver, SavePort, RestorePort, Start, Runtime } from "./ports/order-port.js";
export function publish(deliver: Deliver) { deliver(); }
export function saveOrder(port: SavePort) { port.run(); }
export function restoreOrder(port: RestorePort) { port.run(); }
export function createApplication(deps: { start: Start; runtime: Runtime }) { return deps; }
`);
  const providers = `${feature}/composition/providers.ts`;
  write(providers, `
import type { Start, Runtime } from "../application/ports/order-port.js";
import { publish, saveOrder, restoreOrder } from "../application/operations.js";
export const start: Start = (input, deliver) => publish(deliver);
export function createRuntime(): Runtime {
  const runtime: Runtime = {
    save(port) { saveOrder(port); },
    restore(port) { restoreOrder(port); },
  };
  return runtime;
}
`);
  const wire = `${feature}/composition/wire.ts`;
  write(wire, `
import { createApplication } from "../application/operations.js";
import { start, createRuntime } from "./providers.js";
export function wire() { return createApplication({ start, runtime: createRuntime() }); }
`);
  const missing = `${feature}/composition/missing.ts`;
  write(missing, `
import { publish } from "../application/operations.js";
export function missing() { publish(); }
`);

  configure([]);
  const inactive = observe();
  assert.deepEqual(inactive.diagnostics, []);
  assert.ok(inactive.records.some(record => record.status === "not-applicable"));
  binding("publish", "Deliver", "forwarded", "Deliver", "start");
  binding("saveOrder", "SavePort", "forwarded", "SavePort");
  binding("restoreOrder", "RestorePort", "forwarded", "RestorePort");
  binding("wire", "Start", "composition", "start");
  binding("wire", "Runtime", "composition", "createRuntime");

  const selected = [{ file: providers, export: "start" }, { file: wire, export: "wire" }];
  configure(selected);
  const positive = observe();
  assert.deepEqual(positive.diagnostics, []);
  for (const { file } of selected) {
    assert.ok(positive.records.some(record => record.status === "completed" &&
      record.scope.coverage === "observed" && record.scope.paths.includes(file)));
  }
  assert.ok(!positive.records.some(record => record.scope.paths.includes(missing)));
  const inspection = command(["inspect", wire]);
  assert.ok(inspection.ruleApplications.some(application => application.ruleId === rule &&
    application.applicability === "applicable"));

  const negative = [{ file: missing, export: "missing" }];
  configure(negative);
  const rejected = observe();
  assert.equal(rejected.diagnostics.length, 1);
  assert.equal(rejected.diagnostics[0].evidence.status, "missing");
  configure(negative, true, [missing]);
  const excepted = observe();
  assert.deepEqual(excepted.diagnostics, []);
  assert.ok(excepted.records.some(record => record.status === "excepted" && record.scope.paths.includes(missing)));
  configure(negative, false);
  const disabled = observe();
  assert.deepEqual(disabled.diagnostics, []);
  assert.ok(disabled.records.some(record => record.status === "disabled"));

  passed = true;
  console.log("PASS installed composition port bindings, context, configured execution, and controls");
} finally {
  if (passed) fs.rmSync(scratch, { recursive: true, force: true });
  else console.error(`Consumer and evidence retained at ${scratch}`);
}
