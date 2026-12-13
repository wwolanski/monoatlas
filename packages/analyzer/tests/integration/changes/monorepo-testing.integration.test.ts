/*
 * @scenario-id monoatlas-analyzer-changes-monorepo-testing
 * @targets package:analyzer
 * @scenario plans, dry-runs, and applies an explicit test contract without overwriting application source
 * @flow Open a temporary repository → plan or apply the declared change → inspect files and recovery evidence.
 * @expect The analyzer reports the verified result: plans, dry-runs, and applies an explicit test contract without overwriting application source
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";
import { stringify } from "yaml";

import { readFixtureYaml } from "#tests/support/changes-documents.js";
import { applyRepositoryChangePlan } from "@monoatlas/analyzer";
import { createServerSeedDesign, createServerSeedProject } from "@monoatlas/analyzer/architecture";
import { planRepositoryChange } from "@monoatlas/analyzer/workspace";

import { type FixtureConfig, repositoryModelConfig } from "../../../../../scripts/acceptance/fixtures/repository-model.mjs";

const roots: string[] = [];
const testing = { runner: "node-test", environment: "node", files: ["tests/**/*.test.js"] };

function write(root: string, relative: string, contents: string) {
  const filename = path.join(root, relative);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, contents);
}

function fixture({ configuredTesting = null } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-monorepo-testing-"));
  roots.push(root);
  const design = createServerSeedDesign({ applicationId: "api", root: "services/api", units: ["orders"], starters: false, example: false });
  const project = createServerSeedProject(design);
  const config = repositoryModelConfig({ apps: [], servers: [{ id: "api", workspaceId: "api", root: "services/api", units: ["orders"] }], packages: [], unmanaged: [] });
  Object.assign(config.applications.api, { architecture: structuredClone(project.architecture) });
  config.applications.api.testing = structuredClone(configuredTesting);

  write(root, ".monoatlas/config.yaml", stringify(config));
  write(root, "package.json", `${JSON.stringify({ name: "fixture", private: true, type: "module", workspaces: ["services/*"], scripts: {} }, null, 2)}\n`);
  write(root, "tsconfig.json", `${JSON.stringify({ files: [], references: [] }, null, 2)}\n`);
  write(root, "services/api/package.json", `${JSON.stringify({ name: "@example/api", private: true, type: "module" }, null, 2)}\n`);
  const knipEntry = project.entries.find((entry) => entry.path === ".monoatlas/knip.json");
  write(root, ".monoatlas/knip.json", knipEntry!.content!);
  for (const entry of project.entries) {
    if (entry.kind === "file" && entry.path.startsWith("services/api/")) write(root, entry.path, entry.content!);
  }
  const source = project.entries.find((entry) => entry.kind === "file" && entry.path.startsWith("services/api/src/modules/orders/"));
  if (!source) throw new Error("Missing generated orders source");
  return { root, config, source };
}

function plan(root: string, change: { kind: string; [key: string]: unknown }) {
  return planRepositoryChange({ root, change });
}

afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

describe("v2 monorepo testing changes", () => {
  it("plans, dry-runs, and applies an explicit test contract without overwriting application source", async () => {
    const { root, source } = fixture();
    const change = { kind: "configure-tests", scope: { kind: "application", applicationId: "api" }, testing };
    const result = plan(root, change);
    const configPath = path.join(root, ".monoatlas/config.yaml");
    const sourcePath = path.join(root, source.path);
    const configBefore = fs.readFileSync(configPath, "utf8");
    const sourceBefore = fs.readFileSync(sourcePath, "utf8");

    expect(result).toMatchObject({
      status: "requires-work",
      change,
      scope: { kind: "application", application: "api", module: "tests", path: `services/api/${(result.targetContract as FixtureConfig<never, "api">).applications.api.architecture.directories.tests}` },
      targetContract: { applications: { api: { testing } } },
    });
    expect(result.tasks.map(({ code }) => code)).toEqual(expect.arrayContaining(["wire-test-runner", "verify-test-behavior"]));
    expect(result.operations.map(({ kind, path: operationPath }) => [kind, operationPath])).toContainEqual(["update-config", ".monoatlas/config.yaml"]);
    expect(result.operations.some((operation) => operation.path === source.path)).toBe(false);

    const dryRun = await applyRepositoryChangePlan({ root, plan: result, dryRun: true });
    expect(dryRun).toMatchObject({ ok: true, status: "dry-run", verification: { status: "not-run" } });
    expect(fs.readFileSync(configPath, "utf8")).toBe(configBefore);
    expect(fs.readFileSync(sourcePath, "utf8")).toBe(sourceBefore);

    const applied = await applyRepositoryChangePlan({ root, plan: result });
    expect(applied).toMatchObject({ ok: true, status: "requires-work", verification: { status: "not-run" } });
    expect(readFixtureYaml<FixtureConfig<never, "api">>(fs.readFileSync(configPath, "utf8")).applications.api.testing).toEqual(testing);
    expect(fs.readFileSync(sourcePath, "utf8")).toBe(sourceBefore);
  });

  it("keeps an unchanged testing declaration manual and blocks unknown owners", () => {
    const { root } = fixture();
    const manual = plan(root, { kind: "configure-tests", scope: { kind: "application", applicationId: "api" }, testing: null });
    expect(manual.status).toBe("manual");
    expect(manual.operations).toEqual([]);
    expect(manual.tasks.map(({ code }) => code)).toEqual(expect.arrayContaining(["wire-test-runner", "verify-test-behavior"]));

    const unknown = plan(root, { kind: "configure-tests", scope: { kind: "application", applicationId: "missing" }, testing });
    expect(unknown.status).toBe("blocked");
    expect(unknown.blockers).toContainEqual(expect.objectContaining({ code: "application-unknown" }));
  });

  it("rejects open requests and keeps blocked contract writes unapplied", async () => {
    const { root, source } = fixture();
    expect(() => plan(root, { kind: "configure-tests", scope: { kind: "application", applicationId: "api", unit: "orders" }, testing }))
      .toThrow(/Unknown application field/);
    expect(() => plan(root, { kind: "configure-tests", scope: { kind: "application", applicationId: "api" }, testing: { runner: "node-test", environment: "node", files: [] } }))
      .toThrow(/non-empty list/);

    const configPath = path.join(root, ".monoatlas/config.yaml");
    const sourcePath = path.join(root, source.path);
    const configBefore = fs.readFileSync(configPath, "utf8");
    const sourceBefore = fs.readFileSync(sourcePath, "utf8");
    const invalidTarget = plan(root, { kind: "configure-tests", scope: { kind: "application", applicationId: "api" },
      testing: { ...testing, files: ["../outside.test.js"] } });
    expect(invalidTarget.status).toBe("blocked");
    expect(invalidTarget.blockers).toContainEqual(expect.objectContaining({ code: "target-contract-invalid" }));
    expect(invalidTarget.operations.every((operation) => operation.kind === "update-config")).toBe(true);

    const rejected = await applyRepositoryChangePlan({ root, plan: invalidTarget });
    expect(rejected).toMatchObject({ ok: false, status: "rejected" });
    expect(fs.readFileSync(configPath, "utf8")).toBe(configBefore);
    expect(fs.readFileSync(sourcePath, "utf8")).toBe(sourceBefore);
  });
});
