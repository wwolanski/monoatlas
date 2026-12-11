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

import { runMonoAtlas } from "../../src/run-cli.js";

const roots = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

describe("full-system seed CLI", () => {
  it("previews without filesystem writes and materializes the same project", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-system-cli-")); roots.push(root);
    const preview = await runMonoAtlas({ argv: ["seed", "--profile", "full-system", "--dry-run", "--format", "json"], root, write: () => {} });
    expect(preview.ok).toBe(true);
    expect(fs.readdirSync(root)).toEqual([]);
    const actual = await runMonoAtlas({ argv: ["seed", "--profile", "full-system", "--format", "json"], root, write: () => {} });
    expect(actual.ok).toBe(true);
    expect(actual.seed.projection).toEqual(preview.seed.projection);
    expect(fs.existsSync(path.join(root, "apps/client/src/app/main.tsx"))).toBe(true);
    expect(fs.existsSync(path.join(root, "node_modules"))).toBe(false);
  });
});
