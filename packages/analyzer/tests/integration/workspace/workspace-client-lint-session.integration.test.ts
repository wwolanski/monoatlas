/*
 * @scenario-id monoatlas-analyzer-workspace-workspace-client-lint-session
 * @targets package:analyzer
 * @scenario reuses one worker while preserving separate owner/project controls and standalone evidence
 * @flow Create a bounded repository fixture → invoke the declared analyzer responsibility → inspect its result and evidence.
 * @expect The analyzer reports the verified result: reuses one worker while preserving separate owner/project controls and standalone evidence
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { resolveRepositoryModel } from "@monoatlas/analyzer/architecture";

import { repositoryModelConfig } from "../../../../../scripts/acceptance/fixtures/repository-model.mjs";
import { sourceLintInputs } from "../../../src/features/analysis/composition/source-lint-inputs.js";
import { createWorkspaceClientLintSession, runWorkspaceClientLint } from "../../../src/features/analysis/infrastructure/eslint/workspace-client-lint.js";

import type * as childProcess from "node:child_process";

const children = vi.hoisted<ReturnType<typeof childProcess.spawn>[]>(() => []);
vi.mock("node:child_process", async (importOriginal) => {
  const original = await importOriginal<typeof childProcess>();
  return { ...original, spawn(...args: Parameters<typeof childProcess.spawn>) {
    const child = original.spawn(...args);
    children.push(child);
    return child;
  } };
});

const roots: string[] = [];
const sessions: ReturnType<typeof createWorkspaceClientLintSession>[] = [];
afterEach(async () => {
  await Promise.all(sessions.splice(0).map((session) => session.close()));
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
  children.length = 0;
  vi.unstubAllEnvs();
});

function put(root: string, file: string, content: string) {
  const absolute = path.join(root, file);
  fs.mkdirSync(path.dirname(absolute), { recursive: true });
  fs.writeFileSync(absolute, content);
  return absolute;
}

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-eslint-session-"));
  roots.push(root);
  put(root, "package.json", JSON.stringify({ name: "eslint-session-fixture", private: true, type: "module" }));
  const authored = repositoryModelConfig({ apps: ["storefront", "admin"].map((id) =>
    ({ id, workspaceId: id, root: `apps/${id}`, units: ["orders"] })), servers: [], packages: [], unmanaged: [] });
  authored.tooling.typescript.manifest = ["apps/**/*.tsx"];
  authored.tooling.typescript.lintProject = null;
  authored.tooling.rules["REACT-017"] = { enabled: true, severity: "warning", exceptions: ["apps/storefront/src/Except.jsx"], options: {} };
  authored.applications.admin.rules = { "REACT-017": false };
  const config = { ...authored, model: resolveRepositoryModel(authored) };
  for (const id of ["storefront", "admin"]) {
    put(root, `apps/${id}/package.json`, JSON.stringify({ name: `@example/${id}`, private: true, type: "module" }));
    put(root, `apps/${id}/tsconfig.json`, JSON.stringify({ compilerOptions: {
      target: "ES2022", module: "ESNext", jsx: "preserve", strict: true, noEmit: true,
    }, include: ["src/**/*.tsx"] }));
  }
  return { root, config };
}

function sessionFor(root: string, config: Parameters<typeof createWorkspaceClientLintSession>[0]["config"]) {
  const session = createWorkspaceClientLintSession({ root, config, timeoutMs: 30_000 });
  sessions.push(session);
  return session;
}

const hookViolation = [
  "function useState() { return []; }",
  "export function Widget({ enabled }) {",
  "  if (enabled) useState();",
  "  return null;",
  "}",
].join("\n");

describe("workspace ESLint session", () => {
  it("identifies a child heap failure and retains the configured heap limit for both lint stages", async () => {
    const { root, config } = fixture();
    vi.stubEnv("NODE_OPTIONS", "--max-old-space-size=512");
    put(root, ".monoatlas/index.js", `import fs from "node:fs";
      import v8 from "node:v8";
      export default { name: "heap-probe", extendConfig({ config }) {
        return [...config, { files: ["**/*.jsx"], plugins: { probe: { rules: { crash: {
          meta: { schema: [] }, create() { return { Program() {
            fs.writeFileSync(new URL("../heap.json", import.meta.url), JSON.stringify({ limit: v8.getHeapStatistics().heap_size_limit, execArgv: process.execArgv, options: process.env.NODE_OPTIONS }));
            fs.writeSync(2, "FATAL ERROR: JavaScript heap out of memory\\n"); process.exit(23);
          } }; }
        } } } }, rules: { "probe/crash": "error" } }];
      } };`);
    const file = put(root, "apps/storefront/src/probe.jsx", "export const value = 1;\n");
    const session = sessionFor(root, config);
    for (const fix of [false, true]) {
      const result = await session.lint({ applicationId: "storefront", files: [file], typescriptProject: null, fix, eslintOnly: true });
      expect(result.paths).toEqual([]);
      expect(result.errors[0]).toContain(`${fix ? "eslint-fix" : "eslint"} for application:storefront`);
      expect(result.errors[0]).toContain("configured old-space limit: 512 MiB");
      expect(result.errors[0]).toContain("Coverage is incomplete");
    }
    const observed: unknown = JSON.parse(fs.readFileSync(path.join(root, "heap.json"), "utf8"));
    if (typeof observed !== "object" || observed === null || !("options" in observed) ||
        !("execArgv" in observed) || !("limit" in observed)) throw new Error("Heap probe returned invalid JSON.");
    expect(observed.options).toBe("--max-old-space-size=512");
    expect(observed.execArgv).toEqual([]);
    const probe = spawnSync(process.execPath, ["-e", 'process.stdout.write(String(require("node:v8").getHeapStatistics().heap_size_limit))'],
      { encoding: "utf8", env: { ...process.env, NODE_OPTIONS: "--max-old-space-size=512" } });
    expect(probe.status).toBe(0);
    expect(observed.limit).toBe(Number(probe.stdout));
    const batched = await session.lintBatch([{ applicationId: "storefront", files: [file], typescriptProject: null }]);
    expect(batched[0].errors[0]).toContain("eslint for application:storefront");
  });

  it("reuses one worker while preserving separate owner/project controls and standalone evidence", async () => {
    const { root, config } = fixture();
    const typed = hookViolation.replace("{ enabled })", "{ enabled }: { enabled: boolean })");
    const storefront = put(root, "apps/storefront/src/Widget.tsx", typed);
    const excepted = put(root, "apps/storefront/src/Except.jsx", hookViolation);
    const admin = put(root, "apps/admin/src/Widget.tsx", typed);
    const inputs = [
      { applicationId: "storefront", typescriptProject: "apps/storefront/tsconfig.json", files: [storefront] },
      { applicationId: "storefront", typescriptProject: null, files: [excepted] },
      { applicationId: "admin", typescriptProject: "apps/admin/tsconfig.json", files: [admin] },
      { applicationId: "storefront", typescriptProject: "apps/storefront/tsconfig.json", files: [storefront] },
    ];
    const expected = inputs.map((input) => runWorkspaceClientLint({ root, config, timeoutMs: 30_000, ...input }));
    for (const result of expected) expect(result.errors).toEqual([]);
    expect(expected[0].diagnostics).toContainEqual(expect.objectContaining({ ruleId: "REACT-017", severity: "warning" }));
    expect(expected[1].diagnostics.some(({ ruleId }) => ruleId === "REACT-017")).toBe(false);
    expect(expected[2].diagnostics.some(({ ruleId }) => ruleId === "REACT-017")).toBe(false);

    const session = sessionFor(root, config);
    // The session owns its input snapshot, even if the caller later edits its object.
    config.applications.storefront.rules = { "REACT-017": false };
    const actual = await Promise.all(inputs.map((input) => session.lint(input)));
    expect(actual).toEqual(expected);
    expect(await session.lintBatch(inputs.slice(0, 3))).toEqual(expected.slice(0, 3));
    expect(await session.lintBatch(inputs)).toEqual(expected);
    expect(children).toHaveLength(1);
    await session.close();
    expect(children[0].exitCode !== null || children[0].signalCode !== null).toBe(true);
  });

  it("observes edits and recovers after a parser failure without leaking earlier file evidence", async () => {
    const { root, config } = fixture();
    const file = put(root, "apps/storefront/src/main.tsx", "export const value = 42;\n");
    const input = { applicationId: "storefront", typescriptProject: "apps/storefront/tsconfig.json", files: [file] };
    const session = sessionFor(root, config);
    const initial = await session.lint(input);
    expect(initial.errors).toEqual([]);
    fs.writeFileSync(file, "export const value = ;\n");
    const broken = await session.lint(input);
    expect(broken.errors).toEqual(expect.arrayContaining([expect.stringContaining("Parsing error")]));
    expect(broken.paths).toEqual([]);
    fs.writeFileSync(file, "export const value = 42;\n");
    expect(await session.lint(input)).toEqual(initial);
    const second = put(root, "apps/storefront/src/second.tsx", "export const second = 7;\n");
    const added = await session.lint({ ...input, files: [second] });
    expect(added.errors).toEqual([]);
    expect(added.paths).toEqual([second]);
    expect(added.execution.every((entry) => !entry.scope.paths.includes("apps/storefront/src/main.tsx"))).toBe(true);
    fs.writeFileSync(file, "export const value = ;\n");
    expect(await session.lintBatch([input, { ...input, files: [second] }])).toEqual([broken, added]);
    expect(children).toHaveLength(1);
  });

  it("reports all parseable siblings before and after a syntax repair", async () => {
    const { root, config } = fixture();
    const paths = ["apps/storefront/src/Broken.tsx", "apps/storefront/src/Review.tsx"];
    const broken = put(root, paths[0], "export const broken = ;");
    const sibling = put(root, paths[1], hookViolation + '\nexport const Action = () => <button />;');
    const sourceLint = sourceLintInputs(config.model, paths.map(path => ({ path, workspaceId: "storefront" })));
    const input = { applicationId: "storefront", typescriptProject: "apps/storefront/tsconfig.json", files: [broken, sibling], sourceLint };
    const session = sessionFor(root, config);
    const before = await session.lint(input);
    expect(before.errors).toContainEqual(expect.stringContaining("Parsing error"));
    expect(before.paths).toEqual([sibling]);
    expect(before.diagnostics.map(item => item.ruleId)).toEqual(expect.arrayContaining(["REACT-017", "REACT-040"]));
    expect(before.diagnostics.every(item => item.location?.file === paths[1])).toBe(true);
    fs.writeFileSync(broken, "export const fixed = 1;");
    const after = await session.lint(input);
    expect(after.errors).toEqual([]);
    expect(after.diagnostics).toEqual(before.diagnostics);
  });

  it("isolates extension module state and recovers after a timeout or crash", async () => {
    const { root, config } = fixture();
    put(root, ".monoatlas/index.js", `import fs from "node:fs";
    let configurations = 0;
    export default { name: "session-probe", extendConfig({ config }) {
      if (++configurations !== 1) throw new Error("Extension state leaked between jobs.");
      return [...config, { files: ["**/*.jsx"], plugins: { probe: { rules: { lifecycle: {
        meta: { schema: [] }, create(context) { return { Program() {
          const text = context.sourceCode.text;
          if (text.includes("HANG")) {
            fs.writeFileSync(new URL("../hang-entered", import.meta.url), "yes");
            for (;;) { /* Deliberately block the child. */ }
          }
          if (text.includes("CRASH")) process.exit(23);
        } }; }
      } } } }, rules: { "probe/lifecycle": "error" } }];
    } };`);
    const file = put(root, "apps/storefront/src/probe.jsx", "export const clean = 1;\n");
    const input = { applicationId: "storefront", typescriptProject: null, files: [file] };
    const session = sessionFor(root, config);
    const initial = await session.lint(input);
    expect(initial.errors).toEqual([]);
    fs.writeFileSync(file, "// HANG\nexport const clean = 1;\n");
    const timedOut = await session.lint({ ...input, timeoutMs: 5_000 });
    expect(timedOut.errors).toEqual(["ESLint exceeded 5000 ms."]);
    expect(fs.existsSync(path.join(root, "hang-entered"))).toBe(true);
    expect(timedOut.paths).toEqual([]);
    expect(children[1].exitCode !== null || children[1].signalCode !== null).toBe(true);
    fs.writeFileSync(file, "export const clean = 1;\n");
    expect(await session.lint(input)).toEqual(initial);
    fs.writeFileSync(file, "// CRASH\nexport const clean = 1;\n");
    const crashed = await session.lint(input);
    expect(crashed.errors).toEqual([expect.stringContaining("23")]);
    expect(crashed.paths).toEqual([]);
    fs.writeFileSync(file, "export const clean = 1;\n");
    expect(await session.lint(input)).toEqual(initial);
    expect(children).toHaveLength(5);
    expect(session.canBatch()).toBe(false);
    expect(await session.lintBatch([input, input])).toEqual([initial, initial]);
    expect(children).toHaveLength(7);
  });
});
