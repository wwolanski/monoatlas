import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const syntax = {
  "IMPORT-003": ['import { type Order } from "./effect.js"; export type Id = Order;', 'import type { Order } from "./effect.js"; export type Id = Order;'],
  "API-026": ["export let current = 1;", "export const current = 1;"],
  "QUALITY-004": ['try { read() } catch(e) { throw new Error("failed") }', 'try { read() } catch(e) { throw new Error("failed", { cause: e }) }'],
  "QUALITY-005": ['new Error("bad");', 'throw new Error("bad");'],
  "QUALITY-006": ["xs.map(x => { if (x.ok) return x.id });", "xs.map(x => x.ok ? x.id : null);"],
  "QUALITY-007": ['fetch("/", { method: "HEAD", body: payload });', 'fetch("/", { method: "HEAD" });'],
  "QUALITY-008": ['el.removeEventListener("load", () => run());', 'el.removeEventListener("load", run);'],
  "QUALITY-009": ["Array(2).fill({});", "Array.from({ length: 2 }, () => ({}));"],
  "TYPESCRIPT-009": ["async function read(){try {return Promise.resolve(1)} catch {return 0}}", "async function read(){try {return await Promise.resolve(1)} catch {return 0}}"],
  "TYPESCRIPT-010": ["void Promise.resolve(1).catch(e => log(e.message));", "void Promise.resolve(1).catch((e: unknown) => { if (e instanceof Error) log(e.message) });"],
  "BOUNDARY-076": ['import "./effect.js";', 'import type { Order } from "./effect.js"; export type Id = Order;'],
  "TYPESCRIPT-011": ['export const x = JSON.parse(line) as string;', 'export const x: unknown = JSON.parse(line);'],
};

const limits = {
  "QUALITY-010": { max: 2 },
  "QUALITY-011": { max: 4, skipComments: true, skipBlankLines: true },
  "QUALITY-012": { max: 1 },
  "QUALITY-013": { max: 1, ignoreTypeImports: true },
};
const components = ["REACT-039", "REACT-040", "REACT-041", "REACT-042"];
const ids = [...Object.keys(syntax), ...Object.keys(limits), ...components];
const complexity = [
  `import { id } from "./id.js";
import { extra } from "./effect.js";
export function check(flag: boolean): number {
  if (flag) {
    if (id) return extra;
  }
  return 0;
}`,
  'import { id } from "./id.js"; export function check(): number { return id; }',
];
const react = [
  `export function List({items = []}) {
  return <Ctx.Provider value={{items}}>{items.map((item, index) => <button key={index}>{item.id}</button>)}</Ctx.Provider>
}`,
  `const empty = Object.freeze([]);
export function List({items = empty, value}) {
  return <Ctx.Provider value={value}>{items.map(item => <button type="button" key={item.id}>{item.id}</button>)}</Ctx.Provider>
}`,
];

function checkFile(report, { id, owner, bad, good, except }, status) {
  function verify(file, state, severity) {
    const records = report.execution.records.filter(item => item.ruleId === id && item.scope.paths.includes(file));
    const label = id + " in " + file;
    assert.deepEqual(records.map(item => item.status), [state], label);
    const [record] = records;
    assert.equal(record.owner.workspaceId, owner, label);
    assert.equal(record.executor.provider, "oxlint");
    assert.ok(record.executor.version);
    assert.equal(record.scope.coverage, state === "completed" ? "observed" : "unknown");
    const findings = report.diagnostics.filter(item => item.ruleId === id && item.location.file === file);
    assert.equal(findings.length, severity ? 1 : 0, label);
    if (!severity) return;
    const [item] = findings;
    assert.equal(item.provider.rule, record.executor.rule);
    assert.equal(item.severity, severity);
    assert.equal(item.evidence.ruleApplicationId, record.ruleApplicationId);
    assert.ok(item.location.line > 0 && item.location.column > 0);
    if (limits[id]) assert.ok(item.evidence.measurement.value > limits[id].max);
  }
  const enabled = status !== "disabled";
  verify(bad, enabled ? "completed" : status, enabled && (status === "excepted" ? "error" : "warning"));
  verify(good, enabled ? "completed" : status);
  verify(except, status, status === "completed" && "warning");
}

export async function verifySourceLint({ analyze, cliPath, configFor, consumer, json, run, sourcePath, workspaces, write }) {
  const config = configFor({ ports: true, selectReactQuery: true });
  const inspect = (...args) => JSON.parse(run(process.execPath, [cliPath, ...args, "--format", "json", "--full"]));
  for (const { root } of Object.values(workspaces)) {
    const filename = root + "/tsconfig.json";
    const project = JSON.parse(fs.readFileSync(path.join(consumer, filename), "utf8"));
    Object.assign(project.compilerOptions, { verbatimModuleSyntax: true, target: "ES2022", jsx: "react-jsx" });
    project.include.push("src/**/*.tsx");
    write(filename, json(project));
  }
  config.tooling.typescript.manifest.push("apps/*/src/**/*.tsx", "packages/*/src/**/*.tsx");
  const domain = sourcePath("web") + "/domain";
  write(domain + "/effect.ts", 'console.log("initialized"); export interface Order { id: number } export const extra = 1;');
  const cases = [];
  function add(owner, directory, name, rules, [negative, positive], extension = ".ts") {
    const create = (prefix, code) => write(directory + "/" + prefix + "-" + name + extension, code + "\n");
    const files = { bad: create("bad", negative), good: create("good", positive), except: create("except", negative) };
    for (const id of rules) cases.push({ id, owner, ...files });
  }
  for (const [id, pair] of Object.entries(syntax)) {
    if (id === "TYPESCRIPT-011") add("api", sourcePath("api") + "/infrastructure/adapters", "probe-adapter", [id], pair);
    else add("web", domain, id.toLowerCase(), [id], pair);
  }
  add("web", domain, "metrics", Object.keys(limits), complexity);
  for (const owner of ["web", "lib"]) add(owner, sourcePath(owner) + "/ui", "list", components, react, ".tsx");
  const control = (id, status) => ({
    enabled: status !== "disabled", severity: status === "excepted" ? "error" : "warning", options: limits[id] ?? {},
    exceptions: status === "excepted" ? cases.filter(item => item.id === id).map(item => item.except) : [],
  });
  // Recheck the same file against every active rule. A replacement failure from
  // another rule (including ESLint) would make the suggested repair incomplete.
  const repairPath = domain + "/repair.ts";
  const before = `export async function save(write: () => Promise<void>): Promise<void> {
  try { return write(); } catch { new Error("save failed"); }
}
export function publish(ids: number[], send: (id: number) => Promise<void>): void {
  ids.map(id => { void send(id); });
}`;
  const after = `export async function save(write: () => Promise<void>): Promise<void> {
  try { return await write(); } catch (cause) { throw new Error("save failed", { cause }); }
}
export async function publish(ids: number[], send: (id: number) => Promise<void>): Promise<void> {
  await Promise.all(ids.map(id => send(id)));
}`;
  for (const status of ["completed", "excepted", "disabled"]) {
    for (const id of ids) config.tooling.rules[id] = control(id, status);
    write(repairPath, status === "completed" ? before : after);
    write(".monoatlas/config.yaml", json(config));
    const { api, cli } = await analyze("lint", 1);
    for (const result of [api, cli]) {
      for (const item of cases) checkFile(result, item, status);
      const observed = result.diagnostics.filter(item => item.location?.file === repairPath).map(item => item.ruleId).sort();
      assert.deepEqual(observed, status === "completed" ? ["QUALITY-005", "QUALITY-006", "TYPESCRIPT-009"] : [], repairPath);
      const { bad, good } = cases.find(item => item.id === "IMPORT-003");
      const runtime = file => result.graph.edges.find(edge => edge.path === file && edge.specifier === "./effect.js")?.runtime;
      assert.equal(runtime(bad), "value");
      assert.equal(runtime(good), "erased");
    }
    if (status !== "completed") continue;
    for (const [prefix, stdout] of [["bad", "initialized"], ["good", ""]]) {
      const file = `apps/web/dist/features/orders/domain/${prefix}-import-003.js`;
      const emitted = fs.readFileSync(path.join(consumer, file), "utf8");
      assert.equal(emitted.includes("./effect.js"), Boolean(stdout));
      assert.equal(run(process.execPath, [file]).trim(), stdout);
    }
    for (const id of ids) {
      const { rule, configuration } = inspect("inspect-rule", id);
      assert.equal(rule.id, id);
      assert.ok(rule.reason && rule.fix && rule.details.length);
      assert.equal(rule.provider, "oxlint");
      assert.equal(configuration.examples[0].description, "Default control at tooling.rules." + id);
      assert.deepEqual(configuration.examples[0].config.options, configuration.options.schema.default);
    }
    for (const directory of new Set(cases.map(item => path.posix.dirname(item.bad)))) {
      const group = cases.filter(item => path.posix.dirname(item.bad) === directory);
      const { ruleApplications } = inspect("inspect", group[0].bad);
      const context = JSON.stringify(inspect("context", group[0].bad));
      for (const { id } of group) {
        const application = ruleApplications.find(item => item.ruleId === id);
        assert.equal(application?.execution.status, "not-run", id);
        assert.equal(application.controls.severity, "warning");
        assert.ok(context.includes('"' + id + '"'), id + " context at " + directory);
      }
    }
  }
}
