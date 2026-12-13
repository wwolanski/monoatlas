/*
 * @scenario-id monoatlas-cli-reference-empty-config
 * @targets package:cli
 * @scenario shows the default reference without requiring or creating config
 * @flow Invoke the MonoAtlas CLI → pass arguments with a temporary repository → inspect output or filesystem changes.
 * @expect The CLI satisfies this scenario: shows the default reference without requiring or creating config
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { isRecord } from "#cli/presentation/json-view.js";
import { runMonoAtlas } from "#cli/run-cli.js";

function commandReference(result: unknown): Record<string, unknown> {
  if (!isRecord(result) || !isRecord(result.reference) || Array.isArray(result.reference)) {
    throw new TypeError("Expected CLI reference data");
  }
  return result.reference;
}

const roots: string[] = [];
function temporaryRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-reference-empty-"));
  roots.push(root);
  return root;
}

afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

describe("informational reference on an uninitialized repository", () => {
  it("shows the default reference without requiring or creating config", async () => {
    const root = temporaryRoot();
    const output: string[] = [];
    const result = await runMonoAtlas({ root, argv: ["reference", "--format=json", "--full"], write: (value) => output.push(value) });
    expect(result.ok).toBe(true);
    expect(commandReference(result).profile).toBe("feature-layered");
    const parsed: unknown = JSON.parse(output.join(""));
    if (!isRecord(parsed) || !Array.isArray(parsed.nodes)) throw new TypeError("Expected reference nodes");
    expect(parsed.nodes.length).toBeGreaterThan(0);
    expect(fs.existsSync(path.join(root, ".monoatlas/config.yaml"))).toBe(false);
  });

  it("keeps strict validation when a config file exists but is incomplete", async () => {
    const root = temporaryRoot();
    fs.mkdirSync(path.join(root, ".monoatlas"));
    fs.writeFileSync(path.join(root, ".monoatlas/config.yaml"), "configVersion: 1\n");
    await expect(runMonoAtlas({ root, argv: ["reference"], write() {} })).rejects.toThrow(/Invalid repository model/);
  });

  it("switches from a pure catalog reference to the canonical owner model when config exists", async () => {
    const root = temporaryRoot();
    await runMonoAtlas({ root, argv: ["seed", "--feature", "orders"], write() {} });

    const output: string[] = [];
    const result = await runMonoAtlas({ root, argv: ["reference", "--format=json", "--full"], write: (value) => output.push(value) });

    expect(result.ok).toBe(true);
    const reference = commandReference(result);
    expect(reference.catalogVersion).toBe(1);
    expect(reference.applications).toContainEqual(expect.objectContaining({ id: "client", root: "client",
      units: expect.arrayContaining([expect.objectContaining({ id: "orders" })]) }));
    expect(reference).not.toHaveProperty("nodes");
    expect(JSON.parse(output.join(""))).toEqual(reference);
    await expect(runMonoAtlas({ root, argv: ["reference", "--feature", "orders"], write() {} }))
      .rejects.toThrow(/each declared application and unit/);
  });
});
