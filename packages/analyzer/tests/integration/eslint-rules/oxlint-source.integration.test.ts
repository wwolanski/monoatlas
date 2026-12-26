/*
 * @scenario-id monoatlas-native-source-requirements
 * @targets package:analyzer
 * @scenario Execute production source requirements through the real native linter.
 * @flow Compare owner projects and file controls against observed diagnostics and execution records.
 * @expect Only confirmed files carry positive evidence, including files with no findings.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, expect, it } from "vitest";

import type { SourceLintApplication } from "#src/features/analysis/domain/source-lint.types.js";
import { lintOwnerFiles } from "#src/features/analysis/infrastructure/eslint/oxlint-runner.js";
import { lintMessageRegistry } from "#src/features/rules/index.js";

import { typedConfig } from "./oxlint-parser.js";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function fixture(sources: Record<string, string>, ids: string[]) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-native-source-"));
  roots.push(root);
  const project = path.join(root, "tsconfig.json");
  const configure = (verbatimModuleSyntax: boolean) => fs.writeFileSync(project, JSON.stringify({
    compilerOptions: { strict: true, target: "ES2022", verbatimModuleSyntax, jsx: "react-jsx" },
  }));
  configure(true);
  for (const [file, text] of Object.entries(sources)) fs.writeFileSync(path.join(root, file), text);
  const files = Object.keys(sources);
  const applications: SourceLintApplication[] = ids.map(ruleId => ({
    id: "owner:" + ruleId, ruleId, parameters: {}, controls: { severity: "warning", enabled: true, exceptions: [], options: {} },
  }));
  const run = (typescriptProject: string | null = project) => lintOwnerFiles({
    root, files, registry: lintMessageRegistry, typescriptProject,
    sourceLint: { applications, byFile: Object.fromEntries(files.map(file => [file, ids.map((_, index) => index)])) },
    config: [{ ...typedConfig(project, root), files: ["**/*.ts", "**/*.tsx"] }],
  });
  return { applications, run, configure };
}

it("checks verbatim imports in a native-only batch and distinguishes a missing project from explicit erasure", async () => {
  const { run, configure } = fixture({
    "bad.ts": 'import { type X } from "x"; import { type Y } from "y";',
    "mixed.ts": 'import { type X, y } from "x"; import type { Y } from "y";',
    "value.ts": 'import { type X } from "x"; import { y } from "x";',
    "inline.ts": '// oxlint-disable-next-line\nimport { type X } from "x";',
  }, ["IMPORT-003"]);
  const result = await run();
  expect(result.errors).toEqual([]);
  const messages = result.results.flatMap(file => file.messages);
  expect(messages).toHaveLength(3);
  expect(new Set(messages.map(item => item.column)).size).toBe(2);
  expect(result.execution).toEqual(expect.arrayContaining([
    expect.objectContaining({ ruleId: "IMPORT-003", status: "completed", scope: expect.objectContaining({ paths: ["bad.ts", "mixed.ts", "value.ts"] }) }),
    expect.objectContaining({ ruleId: "IMPORT-003", status: "unknown", scope: expect.objectContaining({ paths: ["inline.ts"] }) }),
  ]));
  expect((await run(null)).execution.filter(record => record.ruleId === "IMPORT-003").map(record => record.status)).toEqual(["unknown"]);
  configure(false);
  const erased = await run();
  expect(erased.execution.find(record => record.ruleId === "IMPORT-003")?.status).toBe("not-applicable");
  expect(erased.results.flatMap(file => file.messages)).toEqual([]);
});

it("recognizes direct exports and global requests while preserving adjacent valid expressions", async () => {
  const ids = ["API-026", "QUALITY-004", "QUALITY-005", "QUALITY-006", "QUALITY-007", "QUALITY-008", "QUALITY-009"];
  const { run } = fixture({
    "bad.ts": `export let current = null;
      try { read() } catch (e) { throw new Error("failed") }
      new Error("bad");
      xs.map(x => { if (x.ok) return x.id });
      fetch("/", {method: "HEAD", body: payload});
      el.removeEventListener("change", () => onChange());
      Array(3).fill({});`,
    "good.ts": `export const options = { x: 0 }; options.x++;
      let a = 1; export { a };
      try { read() } catch (e) { throw new Error("failed", {cause: e}) }
      try { read() } catch (e) { throw e }
      try { read() } catch (e) { throw new CustomError("failed") }
      function make(){return new Error()}
      xs.forEach(x => { log(x) });
      function send(fetch) { fetch("/", {method:"GET", body:"ok"}); }
      fetch("/", {method:"POST", body:"ok"});
      el.removeEventListener("change", onChange);
      Array(3).fill(0);`,
  }, ids);
  const result = await run(null);
  expect(result.errors).toEqual([]);
  expect(result.results.find(file => file.filePath.endsWith("good.ts"))?.messages).toEqual([]);
  expect(result.results.flatMap(file => file.messages.map(item => item.sourceApplication))).toEqual(ids.map(id => "owner:" + id));
  expect(result.execution.filter(item => item.ruleId).map(item => item.scope.paths)).toEqual(ids.map(() => ["bad.ts", "good.ts"]));
});

it("checks promise handlers only with the selected project, without losing syntax results on a project gap", async () => {
  const { run } = fixture({
    "bad.ts": `export let x = 1;
      async function read(){ try { return Promise.resolve(1) } catch { return 0 } }
      void read().catch(e => log(e.message));`,
    "good.ts": `async function read(){ try { return await Promise.resolve(1) } catch { return 0 } }
      async function plain(){ return Promise.resolve(1) }
      void read().catch((e: unknown) => { if (e instanceof Error) log(e.message) });
      const handler = { catch(fn: (e: Error) => void){ fn(new Error()) } };
      handler.catch(e => log(e.message));`,
  }, ["TYPESCRIPT-009", "TYPESCRIPT-010", "API-026"]);
  const result = await run();
  expect(result.errors).toEqual([]);
  expect(result.results.flatMap(file => file.messages.map(item => item.sourceApplication))).toEqual([
    "owner:API-026", "owner:TYPESCRIPT-009", "owner:TYPESCRIPT-010",
  ]);
  const missing = await run(null);
  expect(missing.results.flatMap(file => file.messages.map(item => item.sourceApplication))).toEqual(["owner:API-026"]);
  expect(missing.execution.filter(item => item.status === "unknown").map(item => item.ruleId)).toEqual(["TYPESCRIPT-009", "TYPESCRIPT-010"]);
});

it("keeps the inverse return-await diagnostic out of the protected-promise requirement", async () => {
  const { run } = fixture({
    "return.ts": `async function plain() { return await 1; }
      async function protectedValue() { try { return await (1); } finally { cleanup(); } }
      async function choose(flag: boolean) {
        try { return flag ? Promise.resolve(1) : 0; } finally { cleanup(); }
      }
      async function repaired(flag: boolean) {
        try { return flag ? await Promise.resolve(1) : 0; } finally { cleanup(); }
      }`,
  }, ["TYPESCRIPT-009"]);
  const result = await run();
  expect(result.errors).toEqual([]);
  expect(result.results.flatMap(file => file.messages)).toMatchObject([
    { sourceApplication: "owner:TYPESCRIPT-009", line: 4 },
  ]);
});

it("does not mistake erasing a type with any for validating narrower adapter input", async () => {
  const { run } = fixture({
    "types.ts": `const erased = 1 as any;
      const widened = 1 as unknown;
      const narrowed = JSON.parse(input) as string;`,
  }, ["TYPESCRIPT-011"]);
  const result = await run();
  expect(result.errors).toEqual([]);
  expect(result.results.flatMap(file => file.messages)).toMatchObject([
    { sourceApplication: "owner:TYPESCRIPT-011", line: 3 },
  ]);
});

it("keeps delayed rejection and cleanup inside the intended protected region", async () => {
  async function observe(wait: boolean) {
    const events: string[] = [];
    async function read() {
      const promise = Promise.resolve().then(() => { events.push("reject"); throw new Error("read"); });
      try {
        if (wait) return await promise;
        return promise;
      } catch {
        events.push("local");
      } finally {
        events.push("cleanup");
      }
    }
    await read().catch(() => { events.push("outer"); });
    return events;
  }
  expect(await observe(false)).toEqual(["cleanup", "reject", "outer"]);
  expect(await observe(true)).toEqual(["reject", "local", "cleanup"]);
});

it("reports independent side effects and unsafe narrowing and accepts guarded input", async () => {
  const { run } = fixture({
    "bad.ts": 'import "./register.js"; const order = JSON.parse(line) as Order;',
    "good.ts": 'import type { Order } from "./order.js"; function read(x: unknown){ if(typeof x === "string") return x as unknown; }',
    "order.ts": 'export interface Order { id: string }',
    "register.ts": 'export const start = () => true;',
    "types.ts": 'interface Order { id: string }',
  }, ["BOUNDARY-076", "TYPESCRIPT-011"]);
  const result = await run();
  expect(result.errors).toEqual([]);
  expect(result.results.flatMap(file => file.messages.map(item => item.sourceApplication))).toEqual([
    "owner:BOUNDARY-076", "owner:TYPESCRIPT-011",
  ]);
});

it("measures four independent thresholds, including the first excess, comment, blank and type import switches", async () => {
  const ids = ["QUALITY-010", "QUALITY-011", "QUALITY-012", "QUALITY-013"];
  const { run, applications } = fixture({
    "test.ts": `import type { Foo } from "./a.js";
import { A } from "./b.js";
import { B } from "./c.js";
function test(x: boolean) {
  // comment

  if (x) {
    if (x) { return 1; }
  }
}
function next(x: boolean) { if (x) return 1; if (!x) return 2; }`,
  }, ids);
  const atLimit = [{ max: 3 }, { max: 5, skipComments: true, skipBlankLines: true }, { max: 2 }, { max: 2, ignoreTypeImports: true }];
  async function measure(parameters: Record<string, unknown>[]) {
    for (const [index, item] of parameters.entries()) applications[index] = { ...applications[index], parameters: item };
    const result = await run(null);
    expect(result.errors).toEqual([]);
    return result.results.flatMap(file => file.messages.map(item => [item.sourceApplication, item.measurement]));
  }
  expect(await measure(atLimit)).toEqual([]);
  const lower = atLimit.map(item => ({ ...item, max: item.max - 1 }));
  const items = await measure(lower);
  expect(items).toHaveLength(5);
  for (const [index, id] of ids.entries()) {
    expect(items).toContainEqual(["owner:" + id, { value: atLimit[index].max, max: lower[index].max }]);
  }
  for (const key of ["skipComments", "skipBlankLines", "ignoreTypeImports"]) {
    const index = key === "ignoreTypeImports" ? 3 : 1;
    const changed = atLimit.map((item, position) => position === index ? { ...item, [key]: false } : item);
    expect(await measure(changed)).toEqual([["owner:" + ids[index], { max: atLimit[index].max, value: atLimit[index].max + 1 }]]);
  }
  applications[0] = { ...applications[0], controls: { ...applications[0].controls, enabled: false } };
  expect(await measure(lower)).toEqual(items.filter(([id]) => id !== "owner:QUALITY-010"));
});

it("recognizes JSX index keys, implicit submit and new references while preserving stable inputs and wrappers", async () => {
  const ids = ["REACT-039", "REACT-040", "REACT-041", "REACT-042"];
  const { run } = fixture({
    "bad.tsx": `function Row({id}) { const [draft] = useState(id); return <span>{draft}</span> }
function List({ items = [] }) {
  return <form><button>Remove</button><Ctx.Provider value={{ items }}>
    {items.toReversed().map((item, index) => <Row key={index} id={item.id} />)}
  </Ctx.Provider></form>
}`,
    "good.tsx": `const empty = Object.freeze([]);
function List({ items = empty, value }) {
  return <form><Button>Remove</Button><button type="button" /><button type="submit" /><button type="reset" />
    <Ctx.Provider value={value}>{items.toReversed().map(item => <Row key={item.id} id={item.id} />)}</Ctx.Provider>
  </form>
}`,
  }, ids);
  const result = await run(null);
  expect(result.errors).toEqual([]);
  expect(result.results.flatMap(file => file.messages.map(item => [path.basename(file.filePath), item.sourceApplication])).sort())
    .toEqual(ids.map(id => ["bad.tsx", "owner:" + id]));
});

it("preserves forwarded button actions and still reports missing and invalid literal types", async () => {
  const { run } = fixture({
    "Button.tsx": `function Action({ type = "button" }: { type?: "button" | "submit" }) {
        return <button type={type} />;
      }
      const missing = <button />;
      const invalid = <button type="save" />;
      const absent = <button type={undefined} />;`,
  }, ["REACT-040"]);
  const result = await run(null);
  expect(result.errors).toEqual([]);
  expect(result.results.flatMap(file => file.messages.map(item => item.line))).toEqual([4, 5, 6]);
});

it("allows complexity 50 by default, flags 51 and honors an explicit lower limit", async () => {
  const source = (branches: number) => [
    "function decide(input: number) {",
    ...Array.from({ length: branches }, (_, i) => `  if (input === ${i}) return ${i};`),
    "  return -1;",
    "}",
  ].join("\n");
  const { run, applications } = fixture({ "limit.ts": source(49), "over.ts": source(50) }, ["QUALITY-010"]);
  const { optionsSchema } = lintMessageRegistry.quality.complexity.configuration;
  async function measure(parameters: Record<string, unknown>) {
    applications[0] = { ...applications[0], parameters };
    const result = await run(null);
    expect(result.errors).toEqual([]);
    return result.results.flatMap(file => file.messages.map(item => [path.basename(file.filePath), item.measurement]));
  }
  expect(await measure(optionsSchema.default as Record<string, unknown>)).toEqual([
    ["over.ts", { max: 50, value: 51 }],
  ]);
  expect(await measure({ max: 49 })).toEqual([
    ["limit.ts", { max: 49, value: 50 }],
    ["over.ts", { max: 49, value: 51 }],
  ]);
});

it("checks twenty distinct bound dependencies and two hundred function lines at the actual registry defaults", async () => {
  const imports = Array.from({ length: 20 }, (_, i) => `import { x${i} } from "./m${i}.js";`).join("\n");
  const body = (count: number) => ["function work() {", ...Array<string>(count - 2).fill("  workStep();"), "}"].join("\n");
  const { run, applications } = fixture({
    "limit.ts": imports + `
      import { a, b } from "./m1.js";
      import type { T } from "types";
      import { type U } from "more-types";
      import "init";
      export { c } from "other";
      ${body(200)}`,
    "over.ts": imports + '\nimport { a, b } from "./other.js";\n' + body(201),
  }, ["QUALITY-011", "QUALITY-013"]);
  const { functionLines, dependencies } = lintMessageRegistry.quality;
  for (const [index, rule] of [functionLines, dependencies].entries()) {
    applications[index] = { ...applications[index], parameters: rule.configuration.optionsSchema.default as Record<string, unknown> };
  }
  const result = await run(null);
  expect(result.errors).toEqual([]);
  expect(result.results.flatMap(file => file.messages.map(item => [path.basename(file.filePath), item.measurement])))
    .toEqual(expect.arrayContaining([["over.ts", { max: 20, value: 21 }], ["over.ts", { max: 200, value: 201 }]]));
  expect(result.results.flatMap(file => file.messages)).toHaveLength(2);
});
