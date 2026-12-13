/*
 * @scenario-id monoatlas-cli-server-seed
 * @targets package:cli
 * @scenario previews the minimal server profile without writing or installing
 * @flow Invoke the MonoAtlas CLI → pass arguments with a temporary repository → inspect output or filesystem changes.
 * @expect The CLI satisfies this scenario: previews the minimal server profile without writing or installing
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { createServerSeedDesign, createServerSeedProject, createSystemSeedDesign } from "@monoatlas/analyzer/architecture";
import { seedWorkspace } from "@monoatlas/analyzer/workspace";
import { afterEach, expect, it } from "vitest";

import { isRecord } from "#cli/presentation/json-view.js";

type ProjectEntry = { path: string } & ({ kind: "directory" } | { kind: "file"; content: string });

function isEntry(entry: unknown): entry is ProjectEntry {
  return isRecord(entry) && typeof entry.path === "string" && (entry.kind === "directory"
    || (entry.kind === "file" && typeof entry.content === "string"));
}

function readSeed(text: string) {
  const seed: unknown = JSON.parse(text);
  if (!isRecord(seed) || !Array.isArray(seed.projection) || !seed.projection.every(isEntry)) {
    throw new Error("Invalid server seed projection");
  }
  return { design: seed.design, projection: seed.projection, architecture: seed.architecture };
}

const roots: string[] = [];
const cli = fileURLToPath(new URL("../../bin/matlas.js", import.meta.url));
const directory = () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-cli-server-seed-"));
  roots.push(root);
  return root;
};
const run = (root: string, args: string[], input?: string) => spawnSync(process.execPath, [cli, "seed", ...args], { cwd: root, encoding: "utf8", input });
const options = (root: string, target: string, ...args: string[]) =>
  spawnSync(process.execPath, [cli, "options", target, ...args], { cwd: root, encoding: "utf8" });
afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

it("previews the minimal server profile without writing or installing", () => {
  const root = directory();
  const result = run(root, ["--profile", "node-server", "--dry-run", "--format", "json", "--full"]);
  expect(result.status, result.stderr).toBe(0);
  const seed = readSeed(result.stdout);
  expect(seed.design).toEqual(createServerSeedDesign());
  expect(seed.projection).toEqual(createServerSeedProject(createServerSeedDesign()).entries);
  expect(seed.architecture).toHaveProperty("profile", "module-layered");
  expect(fs.readdirSync(root)).toEqual([]);
});

it("materializes a complete server design through stdin and preserves its exact projection", () => {
  const root = directory();
  const design = createServerSeedDesign({
    applicationId: "backend", root: "services/backend", units: ["orders"], starters: false, http: false, schedule: true, workers: true,
  });
  const result = run(root, ["--design", "-", "--format", "json", "--full"], JSON.stringify(design));
  expect(result.status, result.stderr).toBe(0);
  const seed = readSeed(result.stdout);
  for (const entry of seed.projection.filter((row) => row.kind === "file")) expect(fs.readFileSync(path.join(root, entry.path), "utf8")).toBe(entry.content);
  expect(seed.design).toEqual(design);
  const resultOptions = options(root, "services/backend", "--format", "text");
  expect(resultOptions.status, resultOptions.stderr).toBe(0);
  expect(resultOptions.stdout).toContain("http = false");
  expect(resultOptions.stdout).toContain("schedule = true");
  expect(resultOptions.stdout).toContain("workers = true");
});

it("explains the HTTP requirement of a system scaffold and points preview requests to the server plan", () => {
  const root = directory();
  seedWorkspace(root, { design: createSystemSeedDesign() });
  const result = options(root, "apps/api", "--format", "text", "--full");
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout).toContain("system-http-required: HTTP serves system operations owned by this application.");
  expect(result.stdout).not.toContain("undefined");

  const preview = options(root, "apps/api", "--decision", "fastify", "--value", "false", "--format", "json", "--full");
  expect(preview.status).toBe(1);
  const response: unknown = JSON.parse(preview.stdout);
  if (!isRecord(response)) throw new Error("Expected server options response");
  expect(response.errors).toContainEqual(expect.objectContaining({
    code: "SERVER_DECISION_PREVIEW_UNSUPPORTED", message: expect.stringContaining("matlas help plan configure-server"),
  }));
});

it.each([["--profile", "node-server", "--feature", "orders"], ["--profile", "node-server", "--design", "-"], ["--profile", "unknown"]])("rejects conflicting profile flags %j before writing", (...args) => {
  const root = directory();
  expect(run(root, args).status).toBe(1);
  expect(fs.readdirSync(root)).toEqual([]);
});
