/*
 * @scenario-id monoatlas-cli-system-seed
 * @targets package:cli
 * @scenario previews without filesystem writes and materializes the same project
 * @flow Invoke the MonoAtlas CLI → pass arguments with a temporary repository → inspect output or filesystem changes.
 * @expect The CLI satisfies this scenario: previews without filesystem writes and materializes the same project
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { isRecord } from "#cli/presentation/json-view.js";
import { runMonoAtlas } from "#cli/run-cli.js";

function projection(result: unknown): unknown[] {
  if (!isRecord(result) || !isRecord(result.seed) || !Array.isArray(result.seed.projection)) {
    throw new Error("Missing system seed projection");
  }
  return result.seed.projection;
}

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

describe("full-system seed CLI", () => {
  it("previews without filesystem writes and materializes the same project", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-system-cli-")); roots.push(root);
    const preview = await runMonoAtlas({ argv: ["seed", "--profile", "full-system", "--dry-run", "--format", "json"], root, write: () => {} });
    expect(preview.ok).toBe(true);
    expect(fs.readdirSync(root)).toEqual([]);
    const actual = await runMonoAtlas({ argv: ["seed", "--profile", "full-system", "--format", "json"], root, write: () => {} });
    expect(actual.ok).toBe(true);
    expect(projection(actual)).toEqual(projection(preview));
    expect(fs.existsSync(path.join(root, "apps/client/src/app/main.tsx"))).toBe(true);
    expect(fs.existsSync(path.join(root, "node_modules"))).toBe(false);
  });
});
