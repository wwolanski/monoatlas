import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const runtime = `
type Search = (request: string, signal?: AbortSignal) => AbortSignal | undefined;
const own = new AbortController();
const port = (_request: string, signal?: AbortSignal) => signal;
export const search: Search = (request) => port(request, own.signal);
export const linked: Search = (request, signal) =>
  port(request, signal ? AbortSignal.any([signal, own.signal]) : own.signal);
export function changeUser() { own.abort(); }
export function batch<T>(response: Response) { return response.json() as Promise<T>; }
type Request = { op: "list" } | { op: "ack" };
const success = { parse(value: unknown) { return value; } };
const listResponse = { parse(value: unknown) {
  if (!value || typeof value !== "object" || !("teams" in value) || !Array.isArray(value.teams)) {
    throw new TypeError("Expected teams");
  }
  return value;
} };
export function broad(request: Request, value: unknown) {
  switch (request.op) {
    case "list": return success.parse(value);
    default: return success.parse(value);
  }
}
export function specific(request: Request, value: unknown) {
  switch (request.op) {
    case "list": return listResponse.parse(value);
    case "ack": return success.parse(value);
  }
}
export async function checked(response: Response) {
  const value: unknown = await response.json();
  if (!Array.isArray(value)) throw new TypeError("Expected a batch");
  return value;
}
`;

const runtimeChecks = `
import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import * as probe from "./runtime.ts";

const before = AbortSignal.abort();
assert.equal(probe.search("before", before).aborted, false);
assert.equal(probe.linked("before", before).aborted, true);
const caller = new AbortController();
const dropped = probe.search("during", caller.signal);
const forwarded = probe.linked("during", caller.signal);
caller.abort();
assert.equal(dropped.aborted, false);
assert.equal(forwarded.aborted, true);
assert.deepEqual(getEventListeners(caller.signal, "abort"), []);
const pending = probe.linked("logout", new AbortController().signal);
probe.changeUser();
assert.equal(pending.aborted, true);
assert.deepEqual(await probe.batch(Response.json({})), {});
await assert.rejects(probe.checked(Response.json({})), /Expected a batch/);
assert.deepEqual(await probe.checked(Response.json([])), []);
assert.deepEqual(probe.broad({ op: "list" }, {}), {});
assert.throws(() => probe.specific({ op: "list" }, {}), /Expected teams/);
assert.deepEqual(probe.specific({ op: "list" }, { teams: [] }), { teams: [] });
assert.deepEqual(probe.specific({ op: "ack" }, {}), {});
await assert.rejects(import("./entry.ts"), { code: "ERR_UNKNOWN_FILE_EXTENSION" });
`;

export function checkOperationContracts({ root, appendRuleControl, readJsonOutput, run }) {
  const directory = "client/src/features/orders/application/operation-probe";
  const file = `${directory}/runtime.ts`;
  const entry = `${directory}/entry.ts`;
  const absolute = (name) => path.join(root, directory, name);
  fs.mkdirSync(absolute(""), { recursive: true });
  const restore = [];
  try {
    fs.writeFileSync(absolute("runtime.ts"), runtime);
    fs.writeFileSync(absolute("entry.ts"), 'export { caption } from "./surface.ts";\n');
    fs.writeFileSync(absolute("surface.ts"), 'import "./theme.css"; export const caption = "Orders";\n');
    fs.writeFileSync(absolute("theme.css"), ".orders { display: block; }\n");
    const dispatchers = ["broad", "specific"].map((dispatcher) => ({ file, requestFile: file, requestType: "Request", dispatcher }));
    const controls = {
      "API-013": [{ file, implementation: "search", operation: "port" }, { file, implementation: "linked", operation: "port" }],
      "API-014": [{ file, adapter: "batch" }, { file, adapter: "checked" }],
      "API-017": dispatchers,
      "API-018": dispatchers.map((target) => ({ ...target, operation: "list", expectedDecoder: "listResponse" })),
      "BOUNDARY-067": [{ file: entry, host: "node" }, { file, host: "node" }],
    };
    for (const [id, entries] of Object.entries(controls)) restore.push(appendRuleControl(id, { options: { entries } }));
    const inspect = readJsonOutput(["inspect", file]);
    assert.ok(inspect.ruleApplications.some(({ ruleId, applicability }) => ruleId === "API-013" && applicability === "applicable"));
    const check = (args) => {
      const report = readJsonOutput(["check", "--checks-only", ...args], { expectedStatus: 1 });
      assert.deepEqual(report.errors, []);
      const findings = report.diagnostics.filter(({ ruleId }) => Object.hasOwn(controls, ruleId));
      assert.deepEqual(findings.map(({ ruleId }) => ruleId).sort(), Object.keys(controls));
      assert.ok(findings.every(({ message }) => !message.includes("{{")));
      assert.match(findings.find(({ ruleId }) => ruleId === "BOUNDARY-067").message, /surface\.ts/);
      return findings;
    };
    const cold = check([]);
    assert.deepEqual(check([]), cold);
    assert.deepEqual(check(["--owner", "client"]), cold);
    assert.deepEqual(check(["--affected", file]), cold);

    run(process.execPath, ["--input-type=module", "-e", runtimeChecks], absolute(""));
    console.log("PASS installed operation contracts distinguish signal loss, unchecked decoding, request dispatch and transitive CSS across scopes");
  } finally {
    for (const undo of restore.reverse()) undo();
    fs.rmSync(absolute(""), { recursive: true, force: true });
  }
}

export function checkPublicExports({ root, config, write, command, projectInstalledConfiguration }) {
  const pkg = config.packages["workspace-routes"];
  const manifest = "packages/workspace-routes/package.json";
  const importer = "packages/cli/src/routes.js";
  const entry = { source: "src/index.js", capabilities: ["browser", "node"], kind: "runtime" };
  pkg.contract = { kind: "pure", distribution: "source", entries: { ".": entry } };
  const publish = () => write(".monoatlas/config.yaml", projectInstalledConfiguration(config).authored);
  publish();
  write(manifest, { name: pkg.name, version: "0.0.0", type: "module", exports: {
    ".": "./src/index.js", "./public": { default: "./src/public.js" }, "./closed": null,
  } });
  write("packages/workspace-routes/src/public.js", 'export const route = "orders";\n');
  write("packages/cli/package.json", { name: "fixture-cli", type: "module", dependencies: { [pkg.name]: "*" } });
  write(importer, 'export { route } from "fixture-workspace-routes/public";\n');
  const modules = path.join(root, "packages/cli/node_modules");
  fs.mkdirSync(modules, { recursive: true });
  fs.symlinkSync(path.join(root, "packages/workspace-routes"), path.join(modules, pkg.name), "junction");
  const rule = ({ ruleId }) => ruleId === "API-015";
  assert.ok(command(["inspect", manifest]).ruleApplications.some(rule));
  assert.ok(!command(["inspect", "packages/workspace-routes/src/public.js"]).ruleApplications.some(rule));
  const check = (args, status) => {
    const report = command(["check", "--checks-only", ...args], status);
    assert.deepEqual(report.errors, []);
    const records = report.execution.records.filter(rule);
    assert.equal(records.length, 1);
    assert.deepEqual(records[0].scope.paths, [manifest]);
    assert.equal(records[0].scope.coverage, "observed");
    return report.diagnostics.filter(rule);
  };
  const cold = check([], 1);
  assert.equal(cold.length, 1);
  assert.equal(cold[0].location.file, manifest);
  assert.match(cold[0].message, /\.\/public/);
  assert.match(cold[0].message, /packages\/cli\/src\/routes\.js/);
  assert.deepEqual(check([], 1), cold);
  assert.deepEqual(check(["--affected", manifest], 1), cold);
  pkg.contract.entries["./public"] = { ...entry, source: "src/public.js" };
  publish();
  assert.deepEqual(check([], 0), []);
  console.log("PASS installed package export checks report the provider once and retain the consuming import");
}

export function checkTestingInputs({ root, config, write, command, projectInstalledConfiguration }) {
  const owner = "technical:engine";
  config.workspaces.engine = { root: "engine", manifest: null };
  config.technical = { engine: { workspaceId: "engine", language: "javascript", reason: "Non-package runtime." } };
  config.tooling.ignores = [...config.tooling.ignores, "engine/**"];
  config.testingSystem = {
    apiVersion: "monoatlas.testing-system/v1", convention: "owner-mirror/v1",
    owners: [
      ...Object.keys(config.packages).map((id) => ({ owner: `package:${id}`, sourceRoots: ["src"], testRoot: "tests",
        management: "no-executable", reason: "Only the technical owner contains tests." })),
      { owner, management: "managed", reason: null, testRoot: "tests",
        sourceRoots: ["src", "entry.mjs"], sourceRootKinds: { src: "directory", "entry.mjs": "file" } },
    ],
    suites: [{ id: "capture", owner, kind: "unit", runner: "node-test", runnerVersion: "24.22.1",
      cwd: "engine", config: null, bridgeVersion: null, command: null, retryPolicy: { retries: 0 },
      requiredCapabilities: ["discovery", "results"], files: { include: ["engine/tests/src/**/*.unit.test.mjs"], exclude: [] },
      timeoutMs: 30000, environment: "node", participants: [], prerequisites: [],
      variants: [{ id: "local", required: true, project: null, platform: "any", shards: ["all"] }],
      coverage: { mode: "none", metrics: [], thresholds: {}, include: [], exclude: [] } }],
    gates: [], requirements: [], quarantine: [], deviations: [],
  };
  write(".monoatlas/config.yaml", projectInstalledConfiguration(config).authored);
  const candidate = "engine/tests/src/protocol/capture-unit.test.mjs";
  const valid = "engine/tests/src/application/capture.unit.test.mjs";
  write("engine/src/application/capture.mjs", "export const capture = true;");
  write("engine/tests/fixtures/capture.mjs", "export const sample = {};");
  write(candidate, 'import assert from "node:assert/strict";\nimport test from "node:test";\n' +
    'import { capture } from "../../../src/application/capture.mjs";\n' +
    Array.from({ length: 7 }, (_, index) => `test("capture ${index}", () => assert.equal(capture, true));`).join("\n"));
  const observe = (status) => {
    const report = command(["check", "--checks-only"], status);
    assert.deepEqual(report.errors, []);
    return report.diagnostics.filter(({ ruleId }) => ["TEST-009", "TEST-026", "TEST-037"].includes(ruleId))
      .map(({ ruleId, location }) => [ruleId, location.file]).sort();
  };
  assert.deepEqual(observe(1), [["TEST-009", candidate], ["TEST-026", candidate], ["TEST-037", "engine/entry.mjs"]]);
  assert.ok(command(["inspect", "engine/entry.mjs"]).ruleApplications.some(({ ruleId }) => ruleId === "TEST-037"));
  write("engine/entry.mjs", "export {};");
  fs.mkdirSync(path.dirname(path.join(root, valid)), { recursive: true });
  fs.renameSync(path.join(root, candidate), path.join(root, valid));
  assert.deepEqual(observe(0), []);
  console.log("PASS installed inventory checks cover ignored technical roots, out-of-suite tests and missing source files");
}
