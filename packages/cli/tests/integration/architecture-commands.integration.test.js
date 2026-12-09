/*
 * @scenario-id repoatlas-cli-architecture-commands
 * @targets package:cli
 * @scenario prints a complete preview without creating files and exposes versioned reference JSON
 * @flow Invoke the RepoAtlas CLI → pass arguments with a temporary repository → inspect output or filesystem changes.
 * @expect The CLI satisfies this scenario: prints a complete preview without creating files and exposes versioned reference JSON
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { createSystemSeedDesign } from "@repoatlas/analyzer/architecture";
import { loadConfig } from "@repoatlas/analyzer/config";
import { afterEach, describe, expect, it } from "vitest";

import { runRepoAtlas } from "#cli/run-cli.js";

import { repositoryModelConfig } from "../../../../scripts/acceptance/fixtures/repository-model.mjs";
import { prepareReactPlatformFixture } from "../support/react-platform-fixture.js";
import { expectSeedProviderOutcome } from "../support/seed-provider-outcome.js";

const roots = [];
function temporaryRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-seed-cli-"));
  roots.push(root);
  return root;
}
afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));
describe("architecture commands", () => {
  it("prints a complete preview without creating files and exposes versioned reference JSON", async () => {
    const root = temporaryRoot();
    const output = [];
    await runRepoAtlas({ root, argv: ["seed", "--dry-run", "--format=json", "--full"], write: (value) => output.push(value) });
    const preview = JSON.parse(output.join(""));
    expect(preview.files).toContain(".repoatlas/config.yaml");
    expect(fs.readdirSync(root)).toEqual([]);
    output.length = 0;
    await runRepoAtlas({ root, argv: ["reference", "--format", "json", "--full", "--extension", "backend-integration=true", "--decision", "api-contracts=dto", "--feature", "orders"], write: (value) => output.push(value) });
    const reference = JSON.parse(output.join(""));
    expect(reference.apiVersion).toBe("repoatlas.reference/v2");
    expect(reference.nodes.map((node) => node.path)).toContain("src/features/orders/infrastructure/api/dto");
    expect(fs.readdirSync(root)).toEqual([]);
  });
  it("prints the complete server profile schema and previews current system designs", async () => {
    const root = temporaryRoot();
    const schemaOutput = [];
    const schema = await runRepoAtlas({ root, argv: ["decisions", "--schema", "--profile", "node-server"], write: (line) => schemaOutput.push(line) });
    const parsedSchema = JSON.parse(schemaOutput[0]);
    expect(schema.ok).toBe(true);
    const httpSchema = parsedSchema.properties.extensions.properties.http.anyOf.find(({ type }) => type === "object");
    expect(httpSchema.properties.decisions.required).toContain("rate-limit");
    expect(httpSchema.properties.decisions.properties["rate-limit"].anyOf).toEqual(expect.any(Array));
    const packageSchemaOutput = [];
    const packageSchema = await runRepoAtlas({ root, argv: ["decisions", "--schema", "--profile", "package"], write: (line) => packageSchemaOutput.push(line) });
    expect(packageSchema.ok).toBe(true);
    expect(JSON.parse(packageSchemaOutput[0]).$schema).toBe("http://json-schema.org/draft-07/schema#");

    const design = createSystemSeedDesign();
    fs.writeFileSync(path.join(root, "system-design.json"), JSON.stringify(design));
    const designPreview = await runRepoAtlas({ root, argv: ["seed", "--design", "system-design.json", "--dry-run"], write() {} });
    expect(designPreview.ok).toBe(true);
    expect(designPreview.seed.design.applications.api.architecture.extensions.http.decisions["rate-limit"]).toBeNull();
    expect(fs.readdirSync(root)).toEqual(["system-design.json"]);

    const seededRoot = temporaryRoot();
    fs.writeFileSync(path.join(seededRoot, "system-design.json"), JSON.stringify(design));
    const seeded = await runRepoAtlas({ root: seededRoot, argv: ["seed", "--design", "system-design.json"], write() {} });
    expect(seeded.ok).toBe(true);
    const proposal = await runRepoAtlas({ root: seededRoot, argv: ["config", "--proposal", "--full"], write() {} });
    expect(proposal).toMatchObject({ apiVersion: "repoatlas.config-proposal/v1", ok: true, errors: [] });

    const profileRoot = temporaryRoot();
    const profilePreview = await runRepoAtlas({ root: profileRoot, argv: ["seed", "--profile", "full-system", "--dry-run"], write() {} });
    expect(profilePreview.ok).toBe(true);
    expect(profilePreview.seed.design.applications.api.architecture.extensions.http.decisions).toMatchObject({ "rate-limit": null, cors: null });
    expect(fs.readdirSync(profileRoot)).toEqual([]);
  });
  it("rejects legacy system seed fields before writing", async () => {
    const root = temporaryRoot();
    const legacy = { ...createSystemSeedDesign(), http: "proxy", persistence: "memory", integrations: {} };
    fs.writeFileSync(path.join(root, "legacy-design.json"), JSON.stringify(legacy));
    await expect(runRepoAtlas({ root, argv: ["seed", "--design", "legacy-design.json", "--dry-run"], write() {} }))
      .rejects.toThrow(/Legacy system seed fields are no longer supported/);
    expect(fs.readdirSync(root)).toEqual(["legacy-design.json"]);
  });
  it("previews one feature preset without dropping sibling presets or configured feature extensions", async () => {
    const root = temporaryRoot();
    fs.mkdirSync(path.join(root, ".repoatlas"));
    const config = repositoryModelConfig({
      apps: [{ id: "client", workspaceId: "client", root: "client", units: ["orders", "billing"] }],
      servers: [], packages: [], unmanaged: [],
    });
    const architecture = config.applications.client.architecture;
    architecture.extensions["backend-integration"] = true;
    architecture.decisions["api-operations"] = "flat";
    architecture.decisions["api-contracts"] = "colocated";
    for (const unit of Object.values(architecture.features)) {
      unit.decisions["api-operations"] = "flat";
      unit.decisions["api-contracts"] = "colocated";
    }
    architecture.features.orders.presets["backend-integration"] = { preset: "advanced", version: 1 };
    architecture.features.orders.extensions["backend-integration"] = true;
    architecture.features.billing.presets["backend-integration"] = { preset: "simple", version: 1 };
    architecture.features.billing.extensions["backend-integration"] = true;
    config.tooling.paths = { ...config.tooling.paths, source: "client/src", features: "client/src/features" };
    fs.writeFileSync(path.join(root, ".repoatlas/config.yaml"), JSON.stringify(config));
    const configPath = path.join(root, ".repoatlas/config.yaml");
    const before = fs.readFileSync(configPath, "utf8");
    const output = [];
    const result = await runRepoAtlas({ root, argv: ["reference", "--format", "json", "--full"], write: (line) => output.push(line) });
    const reference = JSON.parse(output[0]);
    const appReference = reference.applications.find(({ id }) => id === "client");
    expect(result.ok).toBe(true);
    expect(appReference.architecture.features.orders.presets["backend-integration"]).toEqual({ preset: "advanced", version: 1 });
    expect(appReference.architecture.features.billing.presets["backend-integration"]).toEqual({ preset: "simple", version: 1 });
    expect(appReference.architecture.features.billing.extensions["backend-integration"]).toBe(true);
    await expect(runRepoAtlas({ root, argv: ["reference", "--feature", "orders", "--preset", "backend-integration=simple@1"], write() {} }))
      .rejects.toThrow(/each declared application and unit/);
    expect(fs.readFileSync(configPath, "utf8")).toBe(before);
  });
  it.each([
    [],
    ["--extension", "backend-integration=true", "--decision", "api-contracts=dto", "--decision", "http-client=feature", "--decision", "ui-model=directory", "--feature", "orders"],
  ].map((options) => [options]))("generates a foundation that passes every enabled provider: %j", async (options) => {
    const root = temporaryRoot();
    const seeded = await runRepoAtlas({ root, argv: ["seed", ...options], write() {} });
    prepareReactPlatformFixture(root, "client/src");
    const config = loadConfig(root);
    const app = config.applications[Object.keys(config.applications)[0]];
    expect(app.architecture.profile).toBe("feature-layered");
    expect(config.tooling.tools.eslint.enabled).toBe(true);
    expect(config.tooling.tools.typecheck.enabled).toBe(true);
    expect(config.tooling.tools.knip.enabled).toBe(true);
    const result = await runRepoAtlas({ root, argv: ["check", "--format", "json"], write() {} });
    expectSeedProviderOutcome(result, seeded.seed.projection);
    const reference = await runRepoAtlas({ root, argv: ["reference"], write() {} });
    expect(reference.reference.applications.find(({ id }) => id === app.workspaceId).architecture).toEqual(app.architecture);
  }, 30000);
  it("keeps the UI layer name fixed and documents configurable layer renames", async () => {
    const root = temporaryRoot();
    const help = [];
    await runRepoAtlas({ root, argv: ["seed", "--help"], write: (line) => help.push(line) });
    expect(help.join("\n")).toContain("ui is fixed");
    expect(help.join("\n")).toContain("domain=model");
    await expect(runRepoAtlas({ root, argv: ["seed", "--layer", "ui=presentation"], write() {} }))
      .rejects.toThrow(/fixed|ui/i);
  });
  it("keeps template decisions global and saves explicit feature decisions locally with a preset", async () => {
    const root = temporaryRoot();
    await runRepoAtlas({ root, argv: ["seed", "--feature", "orders", "--extension", "backend-integration=true", "--decision", "api-contracts=dto", "--preset", "backend-integration=simple@1", "--feature-decision", "api-operations=read-write", "--decision", "http-client=feature"], write() {} });
    const config = loadConfig(root);
    const architecture = config.applications.client.architecture;
    expect(architecture.features.orders.presets["backend-integration"]).toEqual({ preset: "simple", version: 1 });
    expect(architecture.decisions["api-contracts"]).toBe("dto");
    expect(architecture.decisions["api-operations"]).toBe("flat");
    expect(architecture.features.orders.decisions["api-operations"]).toBe("read-write");
    expect(architecture.features.orders.decisions["http-client"]).toBeUndefined();
    expect(architecture.decisions?.["http-client"]).toBe("feature");
    expect(architecture.extensions?.["backend-integration"]).toBe(true);

    const reference = await runRepoAtlas({ root, argv: ["reference"], write() {} });
    expect(reference.reference.applications.find(({ id }) => id === "client").architecture).toEqual(architecture);

    const inspected = await runRepoAtlas({ root, argv: ["inspect", "client/src/features/orders"], write() {} });
    expect(inspected.inspection.context.presets).toContainEqual(expect.objectContaining({
      module: "backend-integration", preset: "simple", version: 1, status: "modified",
      deviations: [expect.objectContaining({ id: "api-operations", value: "read-write" })],
    }));
    expect(inspected.inspection.options.presets).toEqual(expect.arrayContaining([
      expect.objectContaining({ module: "backend-integration", options: expect.arrayContaining([
        expect.objectContaining({ value: "simple", version: 1 }),
        expect.objectContaining({ value: "standard", version: 1 }),
        expect.objectContaining({ value: "advanced", version: 1 }),
      ]) }),
    ]));
    const options = await runRepoAtlas({ root, argv: ["options", "client/src/features/orders/infrastructure/api"], write() {} });
    const featurePresetOptions = inspected.inspection.options.presets.find(({ module }) => module === "backend-integration");
    const apiPresetOptions = options.inspection.options.presets.find(({ module }) => module === "backend-integration");
    expect(featurePresetOptions.scope).toBe("feature");
    expect(apiPresetOptions).toEqual(featurePresetOptions);
    expect(apiPresetOptions.scope).toBe("feature");

    const output = [];
    await runRepoAtlas({ root, argv: ["inspect", "client/src/features/orders", "--format", "text", "--full"], write: (line) => output.push(line) });
    expect(output[0]).toContain("Module preset: backend-integration=simple@1");
    expect(output[0]).toContain("Preset deviation: api-operations=read-write");
    expect(output[0]).toContain("advanced@1:");
    expect(output[0]).toContain("maps api-operations=flat, api-contracts=dto");
  });
  it("accepts a feature decision without a preset and rejects missing feature or repository scope", async () => {
    const root = temporaryRoot();
    await runRepoAtlas({ root, argv: ["seed", "--feature", "orders", "--extension", "backend-integration=true", "--feature-decision", "api-operations=read-write"], write() {} });
    const config = loadConfig(root);
    const architecture = config.applications.client.architecture;
    expect(architecture.decisions?.["api-operations"]).toBe("flat");
    expect(architecture.features.orders.decisions["api-operations"]).toBe("read-write");
    await expect(runRepoAtlas({ root: temporaryRoot(), argv: ["seed", "--feature-decision", "api-operations=read-write"], write() {} })).rejects.toThrow(/--feature-decision requires an explicit --feature NAME/);
    await expect(runRepoAtlas({ root: temporaryRoot(), argv: ["seed", "--feature", "orders", "--feature-decision", "http-client=feature"], write() {} })).rejects.toThrow(/repository-scoped/);
  });
  it("keeps template and feature decisions separate in a reference preview", async () => {
    const root = temporaryRoot();
    const result = await runRepoAtlas({ root, argv: [
      "reference", "--feature", "orders", "--extension", "backend-integration=true",
      "--decision", "api-contracts=dto", "--preset", "backend-integration=simple@1",
      "--feature-decision", "api-operations=read-write",
    ], write() {} });

    expect(result.reference.architecture.decisions["api-contracts"]).toBe("dto");
    expect(result.reference.architecture.decisions["api-operations"]).toBeUndefined();
    expect(result.reference.architecture.features.orders.decisions["api-operations"]).toBe("read-write");
    expect(result.reference.decisionRecord.find(({ id }) => id === "api-contracts")).toMatchObject({
      value: "colocated", source: "preset",
    });
    expect(result.reference.decisionRecord.find(({ id }) => id === "api-operations")).toMatchObject({
      value: "read-write", source: "feature", deviation: true,
    });
    expect(result.reference.presetRecord[0]).toMatchObject({
      preset: "simple", status: "modified",
      deviations: [expect.objectContaining({ id: "api-operations", value: "read-write" })],
    });
    expect(fs.readdirSync(root)).toEqual([]);
  });
  it.each([
    ["--preset", "backend-integration=simple@1"],
    ["--feature", "orders", "--preset", "unknown=simple@1"],
    ["--feature", "orders", "--preset", "backend-integration=unknown@1"],
    ["--feature", "orders", "--preset", "backend-integration=simple"],
    ["--feature", "orders", "--preset", "backend-integration=simple@2"],
    ["--feature", "orders", "--preset", "backend-integration=simple@1", "--preset", "backend-integration=advanced@1"],
  ])("rejects invalid preset flags before writing: %j", async (...args) => {
    const root = temporaryRoot();
    await expect(runRepoAtlas({ root, argv: ["seed", ...args], write() {} })).rejects.toThrow();
    expect(fs.readdirSync(root)).toEqual([]);
  });
  it("does not implicitly enable a preset's required extension", async () => {
    const root = temporaryRoot();
    await expect(runRepoAtlas({ root, argv: ["seed", "--feature", "orders", "--preset", "backend-integration=simple@1"], write() {} })).rejects.toThrow(/requires enabled extension "backend-integration"/);
    expect(fs.readdirSync(root)).toEqual([]);
  });
  it.each([["--layer", "unknown=value"], ["--layer", "ui=domain"], ["--feature", "../escape"], ["--api-style", "dto"], ["--ui-style", "split"], ["--http-client", "shared"], ["--architecture-version", "2"], ["--unknown"]].map((args) => [args]))("rejects invalid seed options before writing: %j", async (args) => {
    const root = temporaryRoot();
    await expect(runRepoAtlas({ root, argv: ["seed", ...args], write() {} })).rejects.toThrow();
    expect(fs.readdirSync(root)).toEqual([]);
  });
  it("rejects a new unclassified source directory through the public repo command", async () => {
    const root = temporaryRoot();
    await runRepoAtlas({ root, argv: ["seed"], write() {} });
    fs.mkdirSync(path.join(root, "client/src/misc"));
    fs.writeFileSync(path.join(root, "client/src/misc/value.ts"), "export const value = 1;\n");
    const result = await runRepoAtlas({ root, argv: ["repo", "--format=json"], write() {} });
    expect(result.ok).toBe(false);
    expect(result.diagnostics).toContainEqual(expect.objectContaining({ ruleId: "STRUCTURE-006", location: { file: "client/src/misc" } }));
  });
});
