/*
 * @scenario-id monoatlas-cli-seed-presets
 * @targets package:cli
 * @scenario lists recipe IDs, versions, and initial examples in JSON and help
 * @flow Invoke the MonoAtlas CLI → pass arguments with a temporary repository → inspect output or filesystem changes.
 * @expect The CLI satisfies this scenario: lists recipe IDs, versions, and initial examples in JSON and help
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import { isRecord } from "#cli/presentation/json-view.js";

function fields(input: unknown): Record<string, unknown> {
  if (!isRecord(input) || Array.isArray(input)) throw new Error("Expected seed object");
  return input;
}

function records(input: unknown): Record<string, unknown>[] {
  if (!Array.isArray(input)) throw new Error("Expected a list of presets or examples");
  return input.map(fields);
}

function exampleIds(selection: unknown) {
  return records(fields(selection).examples).map(({ id }) => id);
}

const roots: string[] = [];
const cli = fileURLToPath(new URL("../../bin/matlas.js", import.meta.url));

function rootDirectory() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-seed-presets-"));
  roots.push(root);
  return root;
}

function runCli(root: string, args: string[]) {
  return spawnSync(process.execPath, [cli, ...args], { cwd: root, encoding: "utf8" });
}

afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

describe("seed preset CLI", () => {
  it("lists recipe IDs, versions, and initial examples in JSON and help", () => {
    const root = rootDirectory();
    const listed = runCli(root, ["seed", "--list-presets", "--format", "json"]);
    expect(listed.status, listed.stderr).toBe(0);
    const result = fields(JSON.parse(listed.stdout));
    const presets = records(result.presets);
    expect(result.apiVersion).toBe("monoatlas.seed-presets/v1");
    expect(presets.map(({ id, version }) => {
      if (typeof id !== "string" || typeof version !== "number") throw new Error("Invalid recipe identity");
      return `${id}@${version}`;
    })).toEqual(["warehouse-management@1", "point-of-sale@1"]);
    expect(exampleIds(presets[0].selection)).toContain("inventory-reservation");

    const help = runCli(root, ["seed", "--help"]);
    expect(help.status, help.stderr).toBe(0);
    expect(help.stdout).toContain("--seed-preset ID[@VERSION]");
    expect(help.stdout).toContain("warehouse-management@1");
  });

  it("previews a recipe through the ordinary seed design and workspace flow", () => {
    const root = rootDirectory();
    const preview = runCli(root, ["seed", "--seed-preset", "warehouse-management@1", "--dry-run", "--format", "json", "--full"]);
    expect(preview.status, preview.stderr).toBe(0);
    const seed = fields(JSON.parse(preview.stdout));
    const design = fields(seed.design);
    expect(seed.dryRun).toBe(true);
    expect(design.apiVersion).toBe("monoatlas.seed-design/v2");
    expect(Object.keys(fields(fields(design.architecture).features))).toEqual(["inventory"]);
    expect(exampleIds(design.selection)).toEqual(expect.arrayContaining(["inventory-reservation", "order-fulfillment"]));
    expect(fs.readdirSync(root)).toEqual([]);
  }, 30000);

  it("keeps seed recipes separate from feature-local presets and complete designs", () => {
    const root = rootDirectory();
    const localPreset = runCli(root, ["seed", "--seed-preset", "point-of-sale@1", "--feature", "checkout", "--preset", "backend-integration=simple@1", "--dry-run", "--format", "json", "--full"]);
    expect(localPreset.status, localPreset.stderr).toBe(0);
    expect(JSON.parse(localPreset.stdout)).toHaveProperty("design.architecture.features.checkout.presets.backend-integration",
      { preset: "simple", version: 1 });

    const conflict = runCli(root, ["seed", "--design", "design.json", "--seed-preset", "point-of-sale@1"]);
    expect(conflict.status).toBe(1);
    expect(conflict.stdout + conflict.stderr).toMatch(/--design cannot be combined/i);
  });
});
