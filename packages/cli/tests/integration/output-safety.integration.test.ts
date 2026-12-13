/*
 * @scenario-id monoatlas-cli-output-safety
 * @targets package:cli
 * @scenario selects and exports CLI results without changing the command outcome
 * @flow Run MonoAtlas on a temporary repository → request selection, a file export, or a saved report → inspect the result and files.
 * @expect Output errors leave planned writes untouched, and the result of a failing operation remains accessible.
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import { createCommandOutput } from "#cli/presentation/command-output.js";

const cliPath = fileURLToPath(new URL("../../bin/matlas.js", import.meta.url));
const dirs: string[] = [];

function workspace() {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-output-safety-"));
  dirs.push(parent);
  const root = path.join(parent, "repository");
  fs.mkdirSync(root);
  return { root, parent };
}

function cli(cwd: string, ...args: string[]) {
  const result = spawnSync(process.execPath, [cliPath, ...args], { cwd, encoding: "utf8", timeout: 10_000 });
  if (result.error) throw result.error;
  return result;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("CLI report safety", () => {
  it.each([
    ["seed", "--select", "/missing"],
    ["sync", "--offset", "0"],
    ["apply", "plan.json", "--limit", "1"],
    ["recover-plan", "plan.json", "--select", "/status"],
    ["plan", "request.json", "--save=plan.json", "--select", "/status"],
    ["lint", "--fix", "--select", "/diagnostics"],
    ["tests", "run", "--gate", "ci", "--select", "/status"],
    ["tests", "discover", "--suite", "unit", "--limit", "1"],
    ["tests", "import", "--evidence", "receipt.json", "--select", "/status"],
  ])("rejects selection before dispatching %s in write mode", (...args) => {
    const { root } = workspace();
    const result = cli(root, ...args);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Selection and paging require a read-only operation");
    expect(fs.readdirSync(root)).toEqual([]);
  });

  it("allows selection for dry runs and preserves failures from read-only operations", () => {
    const { root } = workspace();
    const preview = cli(root, "seed", "--dry-run", "--select", "/files", "--limit", "1");
    expect(preview.status).toBe(0);
    expect(JSON.parse(preview.stdout)).toMatchObject({
      apiVersion: "monoatlas.output-page/v1", pointer: "/files", nextOffset: 1, value: [expect.any(String)],
    });
    expect(fs.readdirSync(root)).toEqual([]);

    const inspect = cli(root, "tests", "inspect", "--select", "/inventory");
    expect(inspect.status).toBe(2);
    expect(inspect.stderr).toBe("");
    expect(JSON.parse(inspect.stdout)).toMatchObject({
      status: "configuration-error", errors: [{ code: "CONFIGURATION_ERROR" }],
    });
    const verify = cli(root, "tests", "verify", "--gate", "ci", "--select", "/status");
    expect(verify.status).toBe(2);
    expect(JSON.parse(verify.stdout)).toMatchObject({ pointer: "/status", value: "configuration-error" });
  });

  it("rejects seed, sync, and plan write collisions before creating the colliding file", () => {
    const { root } = workspace();
    const seed = cli(root, "seed", "--output", "package.json");
    expect(seed.status).toBe(1);
    expect(seed.stderr).toContain("--output conflicts with a generated seed path");
    const plan = cli(root, "plan", "request.json", "--save=plan.json", "--output", "./plan.json");
    expect(plan.status).toBe(1);
    expect(plan.stderr).toContain("--save and --output require different paths");
    expect(fs.readdirSync(root)).toEqual([]);

    expect(cli(root, "init", "--no-install-scripts").status).toBe(0);
    const syncState = path.join(root, ".monoatlas", "sync-state.json");
    fs.rmSync(syncState);
    const sync = cli(root, "sync", "--output", ".monoatlas/sync-state.json");
    expect(sync.status).toBe(1);
    expect(sync.stderr).toContain("--output conflicts with a file managed by sync");
    expect(fs.existsSync(syncState)).toBe(false);
  });

  it("exports failing analysis and preserves its status and saved contents", () => {
    const { root } = workspace();
    const result = cli(root, "check", "--output", "result.json");
    expect(result.status).toBe(1);
    expect(JSON.parse(result.stdout)).toMatchObject({
      apiVersion: "monoatlas.output-file/v1", ok: false, status: "error",
    });
    const stored = fs.readFileSync(path.join(root, "result.json"), "utf8");
    expect(JSON.parse(stored)).toMatchObject({
      apiVersion: "monoatlas.analysis/v2", status: "error", errors: [{ message: expect.stringContaining("is missing") }],
    });
    const secondRun = cli(root, "check", "--output", "result.json");
    expect(secondRun.status).toBe(1);
    expect(secondRun.stderr).toContain("--output requires a new file");
    expect(fs.readFileSync(path.join(root, "result.json"), "utf8")).toBe(stored);
    expect(fs.readdirSync(root)).toEqual(["result.json"]);
  });

  it("allows exports inside and outside the repository and rejects a plan target collision", () => {
    const { root, parent } = workspace();
    const inside = cli(root, "apply", "missing.json", "--output", "apply.json");
    expect(inside.status).toBe(1);
    expect(JSON.parse(inside.stdout)).toMatchObject({ ok: false });
    const plan = { operations: [{ kind: "create-file", path: "owned.js" }] };
    fs.writeFileSync(path.join(root, "plan.json"), JSON.stringify(plan));
    const collision = cli(root, "apply", "plan.json", "--output", "owned.js");
    expect(collision.status).toBe(1);
    expect(collision.stderr).toContain("--output conflicts with a plan");
    expect(fs.existsSync(path.join(root, "owned.js"))).toBe(false);
    const outside = path.join(parent, "apply.json");
    const failed = cli(root, "apply", "missing.json", "--output", outside);
    expect(failed.status).toBe(1);
    expect(JSON.parse(failed.stdout)).toMatchObject({ apiVersion: "monoatlas.output-file/v1", ok: false });
    expect(JSON.parse(fs.readFileSync(outside, "utf8"))).toMatchObject({ status: "failed" });
    expect(fs.readdirSync(root).sort()).toEqual(["apply.json", "plan.json"]);
  });

  it("preserves a file created after export preflight", () => {
    const { root } = workspace();
    const file = path.join(root, "report.json");
    const output = createCommandOutput({ root, command: "check", output: { output: file }, write: () => {} });
    fs.writeFileSync(file, "possibly written by another process");
    output.write.json({ ok: true });
    expect(() => output.finish({ ok: true, command: "check", errors: [] })).toThrow("EEXIST");
    expect(fs.readFileSync(file, "utf8")).toBe("possibly written by another process");
    expect(fs.readdirSync(root)).toEqual(["report.json"]);
  });

  it("validates and emits a deeply nested report in full mode", () => {
    const { root } = workspace();
    const nested = '{"child":'.repeat(9000) + "0" + "}".repeat(9000);
    fs.writeFileSync(path.join(root, "report.json"), nested);
    const result = cli(root, "report", "report.json", "--full");
    expect(result.status).toBe(0);
    expect(result.stdout.trimEnd()).toBe(nested);
  });

  it.skipIf(process.platform === "win32")("rejects special files and symlinks to them", () => {
    const { root } = workspace();
    fs.symlinkSync("/dev/null", path.join(root, "alias"));
    for (const file of ["/dev/null", "alias"]) {
      const result = cli(root, "report", file);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("Expected a regular file");
    }
  });
});
