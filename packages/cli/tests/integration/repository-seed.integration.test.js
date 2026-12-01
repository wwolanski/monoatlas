/*
 * @scenario-id repoatlas-cli-repository-seed
 * @targets package:cli
 * @scenario uses one projection for --design dry-run and write, and preserves changed files
 * @flow Invoke the RepoAtlas CLI → pass arguments with a temporary repository → inspect output or filesystem changes.
 * @expect The CLI satisfies this scenario: uses one projection for --design dry-run and write, and preserves changed files
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { createRepositoryDesign } from "@repoatlas/analyzer/architecture";
import { afterEach, describe, expect, it } from "vitest";

import { repositoryModelConfig } from "../../../../scripts/acceptance/fixtures/repository-model.mjs";

const roots = [];
const cli = fileURLToPath(new URL("../../bin/repoatlas.js", import.meta.url));

function rootDirectory() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-repository-seed-"));
  roots.push(root);
  return root;
}

function runCli(root, args) {
  return spawnSync(globalThis.process.execPath, [cli, ...args], { cwd: root, encoding: "utf8" });
}

afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

describe("repository design seed CLI transport", () => {
  it("uses one projection for --design dry-run and write, and preserves changed files", () => {
    const root = rootDirectory();
    const config = repositoryModelConfig({
      apps: [{ id: "storefront", workspaceId: "storefront", root: "apps/storefront", units: ["orders"] }],
      servers: [], packages: [], unmanaged: [],
    });
    const design = createRepositoryDesign(config);
    fs.writeFileSync(path.join(root, "design.json"), JSON.stringify(design, null, 2) + "\n");

    const preview = runCli(root, ["seed", "--design", "design.json", "--dry-run", "--format=json", "--full"]);
    expect(preview.status, preview.stderr).toBe(0);
    const previewResult = JSON.parse(preview.stdout);
    expect(previewResult.dryRun).toBe(true);
    expect(previewResult.projection.some((entry) => entry.path === "apps/storefront/src/app/main.ts")).toBe(true);
    expect(fs.readdirSync(root)).toEqual(["design.json"]);

    const written = runCli(root, ["seed", "--design", "design.json", "--format=json", "--full"]);
    expect(written.status, written.stderr).toBe(0);
    const writeResult = JSON.parse(written.stdout);
    expect(writeResult.dryRun).toBe(false);
    expect(writeResult.projection).toEqual(previewResult.projection);
    expect(fs.readFileSync(path.join(root, ".repoatlas/config.yaml"), "utf8")).toBe(
      previewResult.projection.find((entry) => entry.path === ".repoatlas/config.yaml").content,
    );

    const changedFile = path.join(root, "apps/storefront/src/app/main.ts");
    fs.writeFileSync(changedFile, "// user-owned change\n");
    const rerun = runCli(root, ["seed", "--design", "design.json", "--format=json"]);
    expect(rerun.status).toBe(1);
    expect(fs.readFileSync(changedFile, "utf8")).toBe("// user-owned change\n");
  }, 30000);

  it("rejects a dot tooling target during preview before touching the repository root", () => {
    const root = rootDirectory();
    const config = repositoryModelConfig({ apps: [], servers: [], packages: [], unmanaged: [] });
    config.tooling.tools.knip.config = ".";
    fs.writeFileSync(path.join(root, "design.json"), JSON.stringify(createRepositoryDesign(config), null, 2) + "\n");

    const preview = runCli(root, ["seed", "--design", "design.json", "--dry-run", "--format=json"]);
    expect(preview.status).toBe(1);
    expect(preview.stderr).toMatch(/entry path "\." must be a normalized repository-relative path/i);
    expect(fs.readdirSync(root)).toEqual(["design.json"]);
  });
});
