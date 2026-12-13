/*
 * @scenario-id monoatlas-analyzer-providers-workspace-typecheck-cache
 * @targets package:analyzer
 * @scenario reuses compiler state but invokes TypeScript on every run and replays current errors and controls
 * @flow Create bounded repository fixtures → run the provider adapter → inspect facts, results, and evidence.
 * @expect The analyzer reports the verified result: reuses compiler state but invokes TypeScript on every run and replays current errors and controls
 */

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, expect, it, vi } from "vitest";

import { linkConsumerTypeScript } from "../../../../../scripts/acceptance/fixtures/typescript.mjs";
import { runWorkspaceTypecheck } from "../../../src/features/analysis/infrastructure/typescript/workspace-typecheck.js";

import type * as ChildProcessModule from "node:child_process";

const { compilerInputs } = vi.hoisted(() => ({ compilerInputs: new Array<string | null>() }));
vi.mock("node:child_process", async (original) => {
  const actual = await original<typeof ChildProcessModule>();
  const filesystem = await import("node:fs");
  return { ...actual, spawnSync: vi.fn((executable: string, args: string[], options: ChildProcessModule.SpawnSyncOptionsWithStringEncoding) => {
    const index = args.indexOf("--tsBuildInfoFile");
    const filename = index >= 0 ? args[index + 1] : null;
    compilerInputs.push(filename && filesystem.existsSync(filename) ? filesystem.readFileSync(filename, "utf8") : null);
    return actual.spawnSync(executable, args, options);
  }) };
});

const roots: string[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  vi.mocked(spawnSync).mockClear();
  compilerInputs.length = 0;
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function write(root: string, filename: string, content: string) {
  const target = path.join(root, filename);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content);
}

function fixture() {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-ts-cache-test-"));
  roots.push(scratch);
  const root = path.join(scratch, "repository");
  linkConsumerTypeScript(root);
  const cache = path.join(scratch, "cache");
  vi.stubEnv("MONOATLAS_TYPECHECK_CACHE", cache);
  write(root, "pkg/src/index.ts", "export const value: number = 1;\n");
  write(root, "pkg/tsconfig.json", JSON.stringify({ compilerOptions: {
    target: "ES2022", module: "ESNext", moduleResolution: "Bundler", strict: true,
    types: [], lib: ["ES2022"], skipLibCheck: true, assumeChangesOnlyAffectDirectDependencies: true,
  }, include: ["src/**/*.ts"] }));
  const inventory = { nodes: [{ id: "pkg", workspaceId: "pkg", root: "pkg", managed: true,
    owner: { kind: "package", packageId: "pkg", workspaceId: "pkg" } }], files: new Array<{ path: string; workspaceId: string }>(), issues: [], excluded: [] };
  const config = { tooling: { tools: { typecheck: { enabled: true, projects: ["pkg/tsconfig.json"] } }, rules: {} as Record<string, unknown> } };
  const run = (toolchain?: Parameters<typeof runWorkspaceTypecheck>[5]) => {
    inventory.files = fs.readdirSync(path.join(root, "pkg/src")).filter((file) => file.endsWith(".ts"))
      .map((file) => ({ path: `pkg/src/${file}`, workspaceId: "pkg" }));
    return runWorkspaceTypecheck(root, config, inventory, 30_000, null, toolchain);
  };
  return { root, scratch, cache, inventory, config, run };
}

const entries = (directory: string) => fs.existsSync(directory)
  ? fs.readdirSync(directory).filter((file) => file.endsWith(".json")) : [];
const codes = (result: ReturnType<typeof runWorkspaceTypecheck>) => result.diagnostics.map((diagnostic) => diagnostic.provider.rule);

it("reuses compiler state but invokes TypeScript on every run and replays current errors and controls", () => {
  const { root, cache, config, run } = fixture();
  write(root, "pkg/src/index.ts", "export const value: string = 1;\n");
  const cold = run();
  expect(codes(cold)).toContain("TS2322");
  expect(cold.errors).toEqual([]);
  expect(entries(cache)).toHaveLength(1);
  expect(compilerInputs).toEqual([null]);
  expect(run()).toEqual(cold);
  const buildInfo: unknown = JSON.parse(compilerInputs[1] ?? "");
  expect(buildInfo && typeof buildInfo === "object" && "version" in buildInfo ? buildInfo.version : undefined).toBe("7.0.2");
  config.tooling.rules["TYPECHECK-001"] = { enabled: true, severity: "warning" };
  expect(run().diagnostics[0].severity).toBe("warning");
  config.tooling.rules["TYPECHECK-001"] = { enabled: true, exceptions: ["pkg/src/index.ts"] };
  expect(run().diagnostics).toEqual([]);
  config.tooling.rules = {};
  write(root, "pkg/src/index.ts", "export const value: string = 'fixed';\n");
  const fixed = run();
  expect(fixed.errors).toEqual([]);
  expect(fixed.diagnostics).toEqual([]);
  expect(fixed.records[0]).toMatchObject({ status: "completed", executor: { project: "pkg/tsconfig.json" } });
  expect(spawnSync).toHaveBeenCalledTimes(5);
  expect(fs.existsSync(path.join(root, "pkg/tsconfig.tsbuildinfo"))).toBe(false);
});

it("signals suspect restored state and runs the cold attempt without restoring it", () => {
  const { run } = fixture();
  expect(run().errors).toEqual([]);
  vi.mocked(spawnSync).mockImplementationOnce(() => ({ status: 2, stdout: "", stderr: "", signal: null, pid: 1, output: [] }));

  const cold = run();
  expect(cold).toMatchObject({ diagnostics: [], errors: [], records: [expect.objectContaining({ status: "completed" })] });
  expect(compilerInputs.at(-1)).toBeNull();
  expect(spawnSync).toHaveBeenCalledTimes(3);
});

it("rechecks transitive types and external declarations while preserving full-check diagnostics", () => {
  const { root, run } = fixture();
  write(root, "node_modules/cache-fixture/package.json", JSON.stringify({ name: "cache-fixture", types: "index.d.ts" }));
  write(root, "node_modules/cache-fixture/index.d.ts", "export declare const external: number;\n");
  write(root, "pkg/src/model.d.ts", "export interface Model { value: number }\n");
  write(root, "pkg/src/middle.ts", "export type { Model } from './model.js';\n");
  write(root, "pkg/src/index.ts", "import type { Model } from './middle.js';\nimport { external } from 'cache-fixture';\nexport const value: Model = { value: external };\n");
  expect(run().diagnostics).toEqual([]);
  write(root, "pkg/src/model.d.ts", "export interface Model { value: string }\n");
  const changed = run();
  expect(codes(changed)).toContain("TS2322");
  vi.stubEnv("MONOATLAS_TYPECHECK_CACHE", "off");
  expect(run()).toEqual(changed);
  vi.stubEnv("MONOATLAS_TYPECHECK_CACHE", path.join(path.dirname(root), "cache"));
  write(root, "node_modules/cache-fixture/index.d.ts", "export declare const external: string;\n");
  expect(run().diagnostics).toEqual([]);
  expect(compilerInputs[1]).not.toBeNull();
  expect(vi.mocked(spawnSync).mock.calls[1][1]).toEqual(expect.arrayContaining(["--assumeChangesOnlyAffectDirectDependencies", "false"]));
});

it("invalidates inherited compiler options and accounts for added, deleted and renamed sources", () => {
  const { root, cache, run } = fixture();
  const configuration: unknown = JSON.parse(fs.readFileSync(path.join(root, "pkg/tsconfig.json"), "utf8"));
  assert.ok(configuration && typeof configuration === "object" && !Array.isArray(configuration));
  const tsconfig = configuration as Record<string, unknown>;
  tsconfig.extends = "./base.json";
  write(root, "pkg/tsconfig.json", JSON.stringify(tsconfig));
  write(root, "pkg/base.json", JSON.stringify({ compilerOptions: { strictNullChecks: false } }));
  write(root, "pkg/src/index.ts", "export const value: string = null;\n");
  expect(run().diagnostics).toEqual([]);
  write(root, "pkg/base.json", JSON.stringify({ compilerOptions: { strictNullChecks: true } }));
  expect(codes(run())).toContain("TS2322");
  expect(compilerInputs[1]).toBeNull();
  expect(entries(cache)).toHaveLength(2);
  write(root, "pkg/src/index.ts", "export const value: string = 'ready';\n");
  write(root, "pkg/src/added.ts", "export const bad: string = 1;\n");
  expect(codes(run())).toContain("TS2322");
  fs.rmSync(path.join(root, "pkg/src/added.ts"));
  expect(run().diagnostics).toEqual([]);
  write(root, "pkg/src/index.ts", "export { value } from './other.js';\n");
  write(root, "pkg/src/other.ts", "export const value = 1;\n");
  expect(run().diagnostics).toEqual([]);
  fs.renameSync(path.join(root, "pkg/src/other.ts"), path.join(root, "pkg/src/renamed.ts"));
  expect(codes(run())).toContain("TS2307");
  write(root, "pkg/src/index.ts", "export { value } from './renamed.js';\n");
  expect(run().diagnostics).toEqual([]);
});

it("separates compiler identities and falls back for corrupt, unavailable or in-repository caches", () => {
  const { root, scratch, cache, run } = fixture();
  const identity = (contentFingerprint: string) => ({ providers: [{ name: "typescript", project: "pkg/tsconfig.json", contentFingerprint }] });
  const expected = run(identity("first-compiler"));
  expect(run(identity("second-compiler"))).toEqual(expected);
  expect(compilerInputs).toEqual([null, null]);
  expect(entries(cache)).toHaveLength(2);
  for (const filename of entries(cache)) write(cache, filename, "{truncated");
  expect(run(identity("second-compiler"))).toEqual(expected);
  expect(compilerInputs.at(-1)).toBeNull();
  const unavailable = path.join(scratch, "not-a-directory");
  fs.writeFileSync(unavailable, "occupied");
  vi.stubEnv("MONOATLAS_TYPECHECK_CACHE", unavailable);
  expect(run()).toEqual(expected);
  const inside = path.join(root, "state");
  vi.stubEnv("MONOATLAS_TYPECHECK_CACHE", inside);
  expect(run()).toEqual(expected);
  expect(fs.existsSync(inside)).toBe(false);
  const link = path.join(scratch, "cache-link");
  fs.symlinkSync(root, link, process.platform === "win32" ? "junction" : "dir");
  vi.stubEnv("MONOATLAS_TYPECHECK_CACHE", path.join(link, "state"));
  expect(run()).toEqual(expected);
  expect(fs.existsSync(inside)).toBe(false);
});

it("does not replace state or report completion when a warm compiler times out", () => {
  const { cache, run } = fixture();
  expect(run().errors).toEqual([]);
  const filename = path.join(cache, entries(cache)[0]);
  const before = fs.readFileSync(filename, "utf8");
  vi.mocked(spawnSync).mockReturnValueOnce({ status: null, signal: "SIGTERM", stdout: "", stderr: "", error: Object.assign(new Error("Timed out"), { code: "ETIMEDOUT" }), pid: 1, output: [] });
  const result = run();
  expect(result.records[0].status).toBe("timed-out");
  expect(result.errors).toHaveLength(1);
  expect(fs.readFileSync(filename, "utf8")).toBe(before);
  expect(fs.readdirSync(cache).some((name) => name.startsWith(".work-"))).toBe(false);
  expect(run().errors).toEqual([]);
});

it("isolates concurrent compiler writes and leaves reusable state for another process", async () => {
  const { root, cache, inventory, config, run } = fixture();
  const expected = run();
  const moduleUrl = new URL("../../../dist/features/analysis/infrastructure/typescript/workspace-typecheck.js", import.meta.url).href;
  const source = `import { runWorkspaceTypecheck } from ${JSON.stringify(moduleUrl)};
    const { root, config, inventory } = JSON.parse(process.argv[1]);
    process.stdout.write(JSON.stringify(runWorkspaceTypecheck(root, config, inventory, 30000)));`;
  const execute = () => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--input-type=module", "-e", source, JSON.stringify({ root, config, inventory })],
      { env: { ...process.env, MONOATLAS_TYPECHECK_CACHE: cache }, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (data) => { stdout += data; });
    child.stderr.on("data", (data) => { stderr += data; });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) reject(new Error(stderr || `Compiler worker exited ${code}`));
      else { try { resolve(JSON.parse(stdout)); } catch (error) { reject(error instanceof Error ? error : new Error(String(error))); } }
    });
  });
  for (const result of await Promise.all([execute(), execute()])) expect(result).toEqual(expected);
  expect(entries(cache)).toHaveLength(1);
  expect(fs.readdirSync(cache).some((name) => name.startsWith(".work-") || name.startsWith(".publish-"))).toBe(false);
  expect(run()).toEqual(expected);
  expect(compilerInputs.at(-1)).not.toBeNull();
}, 30_000);
