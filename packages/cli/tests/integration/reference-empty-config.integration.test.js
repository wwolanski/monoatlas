/*
 * @scenario-id repoatlas-cli-reference-empty-config
 * @targets package:cli
 * @scenario shows the default reference without requiring or creating config
 * @flow Invoke the RepoAtlas CLI → pass arguments with a temporary repository → inspect output or filesystem changes.
 * @expect The CLI satisfies this scenario: shows the default reference without requiring or creating config
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { runRepoAtlas } from "#cli/run-cli.js";

const roots = [];
function temporaryRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-reference-empty-"));
  roots.push(root);
  return root;
}

afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

describe("informational reference on an uninitialized repository", () => {
  it("shows the default reference without requiring or creating config", async () => {
    const root = temporaryRoot();
    const output = [];
    const result = await runRepoAtlas({ root, argv: ["reference", "--format=json", "--full"], write: (value) => output.push(value) });
    expect(result.ok).toBe(true);
    expect(result.reference.profile).toBe("feature-layered");
    expect(JSON.parse(output.join("")).nodes.length).toBeGreaterThan(0);
    expect(fs.existsSync(path.join(root, ".repoatlas/config.yaml"))).toBe(false);
  });

  it("keeps strict validation when a config file exists but is incomplete", async () => {
    const root = temporaryRoot();
    fs.mkdirSync(path.join(root, ".repoatlas"));
    fs.writeFileSync(path.join(root, ".repoatlas/config.yaml"), "configVersion: 1\n");
    await expect(runRepoAtlas({ root, argv: ["reference"], write() {} })).rejects.toThrow(/Invalid repository model/);
  });

  it("switches from a pure catalog reference to the canonical owner model when config exists", async () => {
    const root = temporaryRoot();
    await runRepoAtlas({ root, argv: ["seed", "--feature", "orders"], write() {} });

    const output = [];
    const result = await runRepoAtlas({ root, argv: ["reference", "--format=json", "--full"], write: (value) => output.push(value) });

    expect(result.ok).toBe(true);
    expect(result.reference.catalogVersion).toBe(1);
    expect(result.reference.applications).toContainEqual(expect.objectContaining({ id: "client", root: "client",
      units: expect.arrayContaining([expect.objectContaining({ id: "orders" })]) }));
    expect(result.reference).not.toHaveProperty("nodes");
    expect(JSON.parse(output.join(""))).toEqual(result.reference);
    await expect(runRepoAtlas({ root, argv: ["reference", "--feature", "orders"], write() {} }))
      .rejects.toThrow(/each declared application and unit/);
  });
});
