/*
 * @scenario-id monoatlas-cli-decision-commands
 * @targets package:cli
 * @scenario explains the full seed projection in JSON and text, and the simplest seed passes check
 * @flow Invoke the MonoAtlas CLI → pass arguments with a temporary repository → inspect output or filesystem changes.
 * @expect The CLI satisfies this scenario: explains the full seed projection in JSON and text, and the simplest seed passes check
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { loadConfig } from "@monoatlas/analyzer/config";
import { seedWorkspace } from "@monoatlas/analyzer/workspace";
import { afterEach, describe, expect, it } from "vitest";

import { runMonoAtlas } from "#cli/run-cli.js";

import { prepareReactPlatformFixture } from "../support/react-platform-fixture.js";
import { expectSeedProviderOutcome } from "../support/seed-provider-outcome.js";

const roots = [];
function rootDirectory() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-decisions-cli-"));
  roots.push(root);
  return root;
}
afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));
const choices = ["--extension", "backend-integration=true",
  "--decision", "api-operations=read-write", "--decision", "api-contracts=dto"];

describe("decision architecture public commands", () => {
  it("explains the full seed projection in JSON and text, and the simplest seed passes check", async () => {
    const root = rootDirectory();
    const json = [];
    await runMonoAtlas({ root, argv: ["seed", "--feature", "orders", "--dry-run", "--format=json", "--full"], write: (value) => json.push(value) });
    const plan = JSON.parse(json.join(""));
    expect(plan.apiVersion).toBe("monoatlas.seed/v2");
    expect(plan.entries).toContainEqual(expect.objectContaining({ path: "client/src/features/orders/index.ts", reason: expect.objectContaining({ code: "feature-entrypoint" }) }));
    expect(plan.directories).toContain("client/src/features/orders/application");
    expect(plan.directories).toContain("client/src/features/orders/infrastructure/storage");
    expect(plan.files).toContain("client/src/app/main.ts");
    expect(plan.files).toContain("client/src/features/orders/domain/model.ts");
    const text = [];
    await runMonoAtlas({ root, argv: ["seed", "--feature", "orders", "--dry-run", "--full"], write: (value) => text.push(value) });
    expect(text.join("\n")).toContain("explicitly selected feature");
    expect(fs.readdirSync(root)).toEqual([]);
    const seeded = await runMonoAtlas({ root, argv: ["seed", "--feature", "orders"], write() {} });
    prepareReactPlatformFixture(root, "client/src");
    const checked = await runMonoAtlas({ root, argv: ["check", "--format=json"], write() {} });
    expectSeedProviderOutcome(checked, seeded.seed.projection);
  }, 30000);

  it("discovers supported decisions and schema without initializing a workspace", async () => {
    const root = rootDirectory();
    const catalog = await runMonoAtlas({ root, argv: ["decisions"], write() {} });
    expect(catalog.discovery.decisions["api-contracts"].requires).toBe("backend-integration");
    const schema = await runMonoAtlas({ root, argv: ["decisions", "--schema"], write() {} });
    expect(schema.discovery.properties.version.const).toBe(2);
    expect(fs.readdirSync(root)).toEqual([]);
  });

  it("previews composed decisions and provenance without writes", async () => {
    const root = rootDirectory();
    const output = [];
    const result = await runMonoAtlas({ root, argv: ["reference", "--format=json", "--full", "--feature", "orders", ...choices], write: (text) => output.push(text) });
    expect(JSON.parse(output.join("")).apiVersion).toBe("monoatlas.reference/v2");
    expect(result.reference.nodes.map((node) => node.path)).toEqual(expect.arrayContaining([
      "src/features/orders/infrastructure/api/read", "src/features/orders/infrastructure/api/dto",
    ]));
    expect(result.reference.decisionRecord).toContainEqual(expect.objectContaining({ id: "api-contracts", value: "dto", source: "configuration" }));
    expect(fs.readdirSync(root)).toEqual([]);
  });

  it("seeds a composed workspace, round-trips YAML, and passes every enabled provider", async () => {
    const root = rootDirectory();
    const seeded = await runMonoAtlas({ root, argv: ["seed", "--feature", "orders", ...choices], write() {} });
    prepareReactPlatformFixture(root, "client/src");
    const config = loadConfig(root);
    const serializedConfig = JSON.parse(fs.readFileSync(path.join(root, ".monoatlas/config.yaml"), "utf8"));
    const app = Object.values(config.applications)[0];
    expect(app.architecture).toMatchObject({ version: 2, extensions: { "backend-integration": true }, decisions: { "api-operations": "read-write", "api-contracts": "dto" } });
    expect(serializedConfig.applications[app.workspaceId].architecture).toEqual(app.architecture);
    expect(Object.values(serializedConfig.applications).find(({ workspaceId }) => workspaceId === app.workspaceId)?.scaffolding)
      .toMatchObject({ version: 1, selection: { excluded: [], examples: [] } });
    expect(fs.existsSync(path.join(root, "client/src/features/orders/infrastructure/api/gateway.ts"))).toBe(true);
    const result = await runMonoAtlas({ root, argv: ["check", "--format=json"], write() {} });
    expectSeedProviderOutcome(result, seeded.seed.projection);
    const reference = await runMonoAtlas({ root, argv: ["reference"], write() {} });
    const referencedApp = reference.reference.applications.find(({ id }) => id === app.workspaceId);
    expect(referencedApp.architecture).toEqual(app.architecture);
  }, 30000);

  it("persists feature-specific selections through the library seed API", () => {
    const root = rootDirectory();
    seedWorkspace(root, { featureName: "billing", applications: { client: { kind: "react-client", root: "client" } }, architecture: { version: 2, features: {
      billing: { extensions: { "client-state": true }, decisions: { "state-selectors": "directory" } },
    } } });
    prepareReactPlatformFixture(root, "client/src");
    expect(Object.values(loadConfig(root).applications)[0].architecture.features.billing.decisions["state-selectors"]).toBe("directory");
    expect(fs.existsSync(path.join(root, "client/src/features/billing/application/state/selectors"))).toBe(true);
  });

  it("seeds the cross-module event-invalidation example while keeping required feature boundaries independent", async () => {
    const root = rootDirectory();
    const seeded = await runMonoAtlas({ root, argv: ["seed", "--feature", "orders", "--extension", "backend-integration=true",
      "--extension", "server-cache=true", "--decision", "cache-invalidation=events"], write() {} });
    prepareReactPlatformFixture(root, "client/src");
    const result = await runMonoAtlas({ root, argv: ["check", "--format=json"], write() {} });
    expectSeedProviderOutcome(result, seeded.seed.projection);
    const reference = await runMonoAtlas({ root, argv: ["reference"], write() {} });
    const flows = reference.reference.applications.flatMap(({ references }) => references.flatMap(({ flows }) => flows ?? []));
    expect(flows).toContainEqual(expect.objectContaining({ from: "application", via: "composition", to: "server-cache" }));
    fs.rmSync(path.join(root, "client/src/features/orders/index.ts"));
    const invalid = await runMonoAtlas({ root, argv: ["repo", "--format=json"], write() {} });
    expect(invalid.ok).toBe(false);
    expect(invalid.diagnostics).toContainEqual(expect.objectContaining({
      ruleId: "STRUCTURE-005", location: { file: "client/src/features/orders" },
      evidence: expect.objectContaining({ feature: "orders", expectedEntrypoints: expect.arrayContaining(["index.ts"]) }),
    }));
  }, 30000);

  it.each([
    ["--architecture-version", "2"],
    ["--api-style", "dto"],
    ["--ui-style", "split"],
    ["--http-client", "feature"],
    ["--architecture-version", "1", "--extension", "backend-integration=true"],
    ["--decision", "api-contracts=dto"],
    ["--extension", "backend-integration=maybe"],
    ["--decision", "unknown=flat"],
    ["--decision", "use-case-organization=flat", "--decision", "use-case-organization=read-write"],
  ])("rejects invalid or ambiguous selections before seed writes: %j", async (...args) => {
    const root = rootDirectory();
    await expect(runMonoAtlas({ root, argv: ["seed", ...args], write() {} })).rejects.toThrow();
    expect(fs.readdirSync(root)).toEqual([]);
  });
});
