/*
 * @scenario-id repoatlas-cli-server-seed
 * @targets package:cli
 * @scenario previews the minimal server profile without writing or installing
 * @flow Invoke the RepoAtlas CLI → pass arguments with a temporary repository → inspect output or filesystem changes.
 * @expect The CLI satisfies this scenario: previews the minimal server profile without writing or installing
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { createServerSeedDesign, createServerSeedProject } from "@repoatlas/analyzer/architecture";
import { afterEach, expect, it } from "vitest";

const roots = [];
const cli = fileURLToPath(new URL("../../bin/repoatlas.js", import.meta.url));
const directory = () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-cli-server-seed-"));
  roots.push(root);
  return root;
};
const run = (root, args, input) => spawnSync(process.execPath, [cli, "seed", ...args], { cwd: root, encoding: "utf8", input });
afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

it("previews the minimal server profile without writing or installing", () => {
  const root = directory();
  const result = run(root, ["--profile", "node-server", "--dry-run", "--format", "json", "--full"]);
  expect(result.status, result.stderr).toBe(0);
  const seed = JSON.parse(result.stdout);
  expect(seed.design).toEqual(createServerSeedDesign());
  expect(seed.projection).toEqual(createServerSeedProject(createServerSeedDesign()).entries);
  expect(seed.architecture.profile).toBe("module-layered");
  expect(fs.readdirSync(root)).toEqual([]);
});

it("materializes a complete server design through stdin and preserves its exact projection", () => {
  const root = directory();
  const design = createServerSeedDesign({ applicationId: "backend", root: "services/backend", units: ["orders"], starters: false });
  const result = run(root, ["--design", "-", "--format", "json", "--full"], JSON.stringify(design));
  expect(result.status, result.stderr).toBe(0);
  const seed = JSON.parse(result.stdout);
  for (const entry of seed.projection.filter(({ kind }) => kind === "file")) expect(fs.readFileSync(path.join(root, entry.path), "utf8")).toBe(entry.content);
  expect(seed.design).toEqual(design);
});

it.each([["--profile", "node-server", "--feature", "orders"], ["--profile", "node-server", "--design", "-"], ["--profile", "unknown"]])("rejects conflicting profile flags %j before writing", (...args) => {
  const root = directory();
  expect(run(root, args).status).toBe(1);
  expect(fs.readdirSync(root)).toEqual([]);
});
