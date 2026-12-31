/*
 * @scenario-id monoatlas-cli-architecture-commands
 * @targets package:cli
 * @scenario prints a complete preview without creating files and exposes versioned reference JSON
 * @flow Invoke the MonoAtlas CLI → pass arguments with a temporary repository → inspect output or filesystem changes.
 * @expect The CLI satisfies this scenario: prints a complete preview without creating files and exposes versioned reference JSON
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { createSystemSeedDesign } from "@monoatlas/analyzer/architecture";
import { loadConfig } from "@monoatlas/analyzer/config";
import { afterEach, describe, expect, it } from "vitest";

import { isRecord } from "#cli/presentation/json-view.js";
import { runMonoAtlas } from "#cli/run-cli.js";

import { repositoryModelConfig } from "../../../../scripts/acceptance/fixtures/repository-model.mjs";
import { prepareReactPlatformFixture } from "../support/react-platform-fixture.js";
import { expectSeedProviderOutcome } from "../support/seed-provider-outcome.js";

type Fields = Record<string, unknown>;

function objectAt(value: unknown, ...keys: string[]): Fields {
  for (const key of keys) {
    if (!isRecord(value) || Array.isArray(value)) throw new TypeError(`Expected an object before ${key}`);
    value = value[key];
  }
  if (!isRecord(value) || Array.isArray(value)) throw new TypeError(`Expected an object at ${keys.join(".")}`);
  return value;
}

function records(value: unknown): Fields[] {
  if (!Array.isArray(value)) throw new TypeError("Expected an array of records");
  return value.map((item: unknown) => objectAt(item));
}

interface FeatureSettings {
  decisions: Fields;
  extensions: Fields;
  presets: Fields;
}

function featureSettings(value: unknown): FeatureSettings {
  return { decisions: objectAt(value, "decisions"), extensions: objectAt(value, "extensions"), presets: objectAt(value, "presets") };
}

function referencedArchitecture(result: unknown, workspaceId: unknown): Fields {
  const apps = records(objectAt(result, "reference").applications);
  return objectAt(apps.find(({ id }) => id === workspaceId), "architecture");
}

function httpDecisions(result: unknown): Fields {
  return objectAt(result, "seed", "design", "applications", "api", "architecture", "extensions", "http", "decisions");
}

const roots: string[] = [];
function temporaryRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-seed-cli-"));
  roots.push(root);
  return root;
}
afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));
describe("architecture commands", () => {
  it("prints a complete preview without creating files and exposes versioned reference JSON", async () => {
    const root = temporaryRoot();
    const output: string[] = [];
    await runMonoAtlas({ root, argv: ["seed", "--dry-run", "--format=json", "--full"], write: (value) => output.push(value) });
    const preview = objectAt(JSON.parse(output.join("")));
    expect(preview.files).toContain(".monoatlas/config.yaml");
    expect(fs.readdirSync(root)).toEqual([]);
    output.length = 0;
    await runMonoAtlas({ root, argv: ["reference", "--format", "json", "--full", "--extension", "backend-integration=true", "--decision", "api-contracts=dto", "--feature", "orders"], write: (value) => output.push(value) });
    const reference = objectAt(JSON.parse(output.join("")));
    expect(reference.apiVersion).toBe("monoatlas.reference/v2");
    expect(records(reference.nodes).map((node) => node.path)).toContain("src/features/orders/infrastructure/api/dto");
    expect(fs.readdirSync(root)).toEqual([]);
  });
  it("prints the complete server profile schema and previews current system designs", async () => {
    const root = temporaryRoot();
    const schemaOutput: string[] = [];
    const schema = await runMonoAtlas({ root, argv: ["decisions", "--schema", "--profile", "node-server", "--full"], write: (line) => schemaOutput.push(line) });
    const parsedSchema: unknown = JSON.parse(schemaOutput[0]);
    expect(schema.ok).toBe(true);
    const http = objectAt(parsedSchema, "properties", "extensions", "properties", "http");
    const httpSchema = records(http.anyOf).find(({ type }) => type === "object");
    const decisions = objectAt(httpSchema, "properties", "decisions");
    expect(decisions.required).toContain("rate-limit");
    expect(objectAt(decisions, "properties", "rate-limit").anyOf).toEqual(expect.any(Array));
    const packageSchemaOutput: string[] = [];
    const packageSchema = await runMonoAtlas({ root, argv: ["decisions", "--schema", "--profile", "package", "--full"], write: (line) => packageSchemaOutput.push(line) });
    expect(packageSchema.ok).toBe(true);
    expect(objectAt(JSON.parse(packageSchemaOutput[0])).$schema).toBe("http://json-schema.org/draft-07/schema#");

    const design = createSystemSeedDesign();
    fs.writeFileSync(path.join(root, "system-design.json"), JSON.stringify(design));
    const designPreview = await runMonoAtlas({ root, argv: ["seed", "--design", "system-design.json", "--dry-run"], write() {} });
    expect(designPreview.ok).toBe(true);
    expect(httpDecisions(designPreview)["rate-limit"]).toBeNull();
    expect(fs.readdirSync(root)).toEqual(["system-design.json"]);

    const seededRoot = temporaryRoot();
    fs.writeFileSync(path.join(seededRoot, "system-design.json"), JSON.stringify(design));
    const seeded = await runMonoAtlas({ root: seededRoot, argv: ["seed", "--design", "system-design.json"], write() {} });
    expect(seeded.ok).toBe(true);
    const proposal = await runMonoAtlas({ root: seededRoot, argv: ["config", "--proposal", "--full"], write() {} });
    expect(proposal).toMatchObject({ apiVersion: "monoatlas.config-proposal/v1", ok: true, errors: [] });

    const profileRoot = temporaryRoot();
    const profilePreview = await runMonoAtlas({ root: profileRoot, argv: ["seed", "--profile", "full-system", "--dry-run"], write() {} });
    expect(profilePreview.ok).toBe(true);
    expect(httpDecisions(profilePreview)).toMatchObject({ "rate-limit": null, cors: null });
    expect(fs.readdirSync(profileRoot)).toEqual([]);
  });
  it("rejects legacy system seed fields before writing", async () => {
    const root = temporaryRoot();
    const legacy = { ...createSystemSeedDesign(), http: "proxy", persistence: "memory", integrations: {} };
    fs.writeFileSync(path.join(root, "legacy-design.json"), JSON.stringify(legacy));
    await expect(runMonoAtlas({ root, argv: ["seed", "--design", "legacy-design.json", "--dry-run"], write() {} }))
      .rejects.toThrow(/Legacy system seed fields are no longer supported/);
    expect(fs.readdirSync(root)).toEqual(["legacy-design.json"]);
  });
  it("previews one feature preset without dropping sibling presets or configured feature extensions", async () => {
    const root = temporaryRoot();
    fs.mkdirSync(path.join(root, ".monoatlas"));
    const config = repositoryModelConfig({
      apps: [{ id: "client", workspaceId: "client", root: "client", units: ["orders", "billing"] }],
      servers: [], packages: [], unmanaged: [],
    });
    const architecture = objectAt(config, "applications", "client", "architecture");
    objectAt(architecture, "extensions")["backend-integration"] = true;
    objectAt(architecture, "decisions")["api-operations"] = "flat";
    objectAt(architecture, "decisions")["api-contracts"] = "colocated";
    const features = objectAt(architecture, "features");
    for (const unit of Object.values(features).map(featureSettings)) {
      unit.decisions["api-operations"] = "flat";
      unit.decisions["api-contracts"] = "colocated";
    }
    const orders = featureSettings(features.orders);
    orders.presets["backend-integration"] = { preset: "advanced", version: 1 };
    orders.extensions["backend-integration"] = true;
    const billing = featureSettings(features.billing);
    billing.presets["backend-integration"] = { preset: "simple", version: 1 };
    billing.extensions["backend-integration"] = true;
    const tooling = objectAt(config, "tooling");
    tooling.paths = { ...objectAt(tooling, "paths"), source: "client/src", features: "client/src/features" };
    fs.writeFileSync(path.join(root, ".monoatlas/config.yaml"), JSON.stringify(config));
    const configPath = path.join(root, ".monoatlas/config.yaml");
    const before = fs.readFileSync(configPath, "utf8");
    const output: string[] = [];
    const result = await runMonoAtlas({ root, argv: ["reference", "--format", "json", "--full"], write: (line) => output.push(line) });
    const apps = records(objectAt(JSON.parse(output[0])).applications);
    const projected = objectAt(apps.find(({ id }) => id === "client"), "architecture", "features");
    expect(result.ok).toBe(true);
    expect(featureSettings(projected.orders).presets["backend-integration"]).toEqual({ preset: "advanced", version: 1 });
    expect(featureSettings(projected.billing).presets["backend-integration"]).toEqual({ preset: "simple", version: 1 });
    expect(featureSettings(projected.billing).extensions["backend-integration"]).toBe(true);
    await expect(runMonoAtlas({ root, argv: ["reference", "--feature", "orders", "--preset", "backend-integration=simple@1"], write() {} }))
      .rejects.toThrow(/each declared application and unit/);
    expect(fs.readFileSync(configPath, "utf8")).toBe(before);
  });
  function assertBackendMissing(result: Awaited<ReturnType<typeof runMonoAtlas>>) {
    expect(result.diagnostics).toContainEqual(expect.objectContaining({ ruleId: "API-029" }));
  }
  function assertBackendRepaired(result: Awaited<ReturnType<typeof runMonoAtlas>>) {
    expect(result.ok, JSON.stringify({ errors: result.errors, diagnostics: result.diagnostics })).toBe(true);
    expect(result.errors).toEqual([]);
    expect(objectAt(result).unknown).toEqual([]);
    for (const ruleId of ["API-029", "API-030"]) expect(result.diagnostics).not.toContainEqual(expect.objectContaining({ ruleId }));
  }
  it.each([
    [],
    ["--extension", "backend-integration=true", "--decision", "api-contracts=dto", "--decision", "http-client=feature", "--decision", "ui-model=directory", "--feature", "orders"],
  ].map((options) => [options]))("generates a foundation that passes every enabled provider: %j", async (options) => {
    const root = temporaryRoot();
    const seeded = await runMonoAtlas({ root, argv: ["seed", ...options], write() {} });
    prepareReactPlatformFixture(root, "client/src");
    const config = loadConfig(root);
    const app = objectAt(Object.values(objectAt(config, "applications"))[0]);
    const tools = objectAt(config, "tooling", "tools");
    expect(objectAt(app, "architecture").profile).toBe("feature-layered");
    expect(objectAt(tools, "eslint").enabled).toBe(true);
    expect(objectAt(tools, "typecheck").enabled).toBe(true);
    expect(objectAt(tools, "knip").enabled).toBe(true);
    const initial = await runMonoAtlas({ root, argv: ["check", "--format", "json"], write() {} });
    if (options.length) {
      assertBackendMissing(initial);
      fs.mkdirSync(path.join(root, "client/src/features/orders/infrastructure/http"), { recursive: true });
      fs.mkdirSync(path.join(root, "client/src/features/orders/infrastructure/api"), { recursive: true });
      fs.mkdirSync(path.join(root, "client/src/features/orders/composition"), { recursive: true });
      fs.writeFileSync(path.join(root, "client/src/features/orders/infrastructure/http/client.ts"), 'export function request(path: string): Promise<Response> { return fetch(path); }\n');
      fs.writeFileSync(path.join(root, "client/src/features/orders/infrastructure/api/orders-api.ts"), 'import { request } from "@/features/orders/infrastructure/http/client.js";\nexport function loadOrdersApi(): Promise<Response> { return request("/orders"); }\n');
      fs.writeFileSync(path.join(root, "client/src/features/orders/composition/orders.ts"), 'import { createElement, useEffect, type ReactElement } from "react";\n\nimport { loadOrdersApi } from "@/features/orders/infrastructure/api/orders-api.js";\nexport function OrdersView(): ReactElement { useEffect(() => { void loadOrdersApi(); }, []); return createElement("p", null, "Orders"); }\n');
      fs.writeFileSync(path.join(root, "client/src/features/orders/index.ts"), 'export { OrdersView } from "@/features/orders/composition/orders.js";\n');
      fs.appendFileSync(path.join(root, "client/src/app/main.ts"), '\nimport { OrdersView } from "@/features/orders/index.js";\nvoid OrdersView;\n');
      const repaired = await runMonoAtlas({ root, argv: ["check", "--format", "json"], write() {} });
      assertBackendRepaired(repaired);
    } else {
      expectSeedProviderOutcome(initial, objectAt(seeded, "seed").projection);
    }
    const reference = await runMonoAtlas({ root, argv: ["reference"], write() {} });
    expect(referencedArchitecture(reference, app.workspaceId)).toEqual(app.architecture);
  });
  it("keeps the UI layer name fixed and documents configurable layer renames", async () => {
    const root = temporaryRoot();
    const help: string[] = [];
    await runMonoAtlas({ root, argv: ["seed", "--help"], write: (line) => help.push(line) });
    expect(help.join("\n")).toContain("ui is fixed");
    expect(help.join("\n")).toContain("domain=model");
    await expect(runMonoAtlas({ root, argv: ["seed", "--layer", "ui=presentation"], write() {} }))
      .rejects.toThrow(/fixed|ui/i);
  });
  it("keeps template decisions global and saves explicit feature decisions locally with a preset", async () => {
    const root = temporaryRoot();
    await runMonoAtlas({ root, argv: ["seed", "--feature", "orders", "--extension", "backend-integration=true", "--decision", "api-contracts=dto", "--preset", "backend-integration=simple@1", "--feature-decision", "api-operations=read-write", "--decision", "http-client=feature"], write() {} });
    const config = loadConfig(root);
    const architecture = objectAt(config, "applications", "client", "architecture");
    expect(featureSettings(objectAt(architecture, "features", "orders")).presets["backend-integration"]).toEqual({ preset: "simple", version: 1 });
    expect(objectAt(architecture, "decisions")["api-contracts"]).toBe("dto");
    expect(objectAt(architecture, "decisions")["api-operations"]).toBe("flat");
    expect(featureSettings(objectAt(architecture, "features", "orders")).decisions["api-operations"]).toBe("read-write");
    expect(featureSettings(objectAt(architecture, "features", "orders")).decisions["http-client"]).toBeUndefined();
    expect(objectAt(architecture, "decisions")["http-client"]).toBe("feature");
    expect(objectAt(architecture, "extensions")["backend-integration"]).toBe(true);

    const reference = await runMonoAtlas({ root, argv: ["reference"], write() {} });
    expect(referencedArchitecture(reference, "client")).toEqual(architecture);

    const inspected = await runMonoAtlas({ root, argv: ["inspect", "client/src/features/orders"], write() {} });
    expect(objectAt(inspected, "inspection", "context").presets).toContainEqual(expect.objectContaining({
      module: "backend-integration", preset: "simple", version: 1, status: "modified",
      deviations: [expect.objectContaining({ id: "api-operations", value: "read-write" })],
    }));
    const presets = records(objectAt(inspected, "inspection", "options").presets);
    expect(presets).toEqual(expect.arrayContaining([
      expect.objectContaining({ module: "backend-integration", options: expect.arrayContaining([
        expect.objectContaining({ value: "simple", version: 1 }),
        expect.objectContaining({ value: "standard", version: 1 }),
        expect.objectContaining({ value: "advanced", version: 1 }),
      ]) }),
    ]));
    const options = await runMonoAtlas({ root, argv: ["options", "client/src/features/orders/infrastructure/api"], write() {} });
    const featurePresetOptions = presets.find(({ module }) => module === "backend-integration");
    const apiPresetOptions = records(objectAt(options, "inspection", "options").presets).find(({ module }) => module === "backend-integration");
    expect(featurePresetOptions?.scope).toBe("feature");
    expect(apiPresetOptions).toEqual(featurePresetOptions);
    expect(apiPresetOptions?.scope).toBe("feature");

    const output: string[] = [];
    await runMonoAtlas({ root, argv: ["inspect", "client/src/features/orders", "--format", "text", "--full"], write: (line) => output.push(line) });
    expect(output[0]).toContain("Module preset: backend-integration=simple@1");
    expect(output[0]).toContain("Preset deviation: api-operations=read-write");
    expect(output[0]).toContain("advanced@1:");
    expect(output[0]).toContain("maps api-operations=flat, api-contracts=dto");
  });
  it("accepts a feature decision without a preset and rejects missing feature or repository scope", async () => {
    const root = temporaryRoot();
    await runMonoAtlas({ root, argv: ["seed", "--feature", "orders", "--extension", "backend-integration=true", "--feature-decision", "api-operations=read-write"], write() {} });
    const config = loadConfig(root);
    const architecture = objectAt(config, "applications", "client", "architecture");
    expect(objectAt(architecture, "decisions")["api-operations"]).toBe("flat");
    expect(featureSettings(objectAt(architecture, "features", "orders")).decisions["api-operations"]).toBe("read-write");
    await expect(runMonoAtlas({ root: temporaryRoot(), argv: ["seed", "--feature-decision", "api-operations=read-write"], write() {} })).rejects.toThrow(/--feature-decision requires an explicit --feature NAME/);
    await expect(runMonoAtlas({ root: temporaryRoot(), argv: ["seed", "--feature", "orders", "--feature-decision", "http-client=feature"], write() {} })).rejects.toThrow(/repository-scoped/);
  });
  it("keeps template and feature decisions separate in a reference preview", async () => {
    const root = temporaryRoot();
    const result = await runMonoAtlas({ root, argv: [
      "reference", "--feature", "orders", "--extension", "backend-integration=true",
      "--decision", "api-contracts=dto", "--preset", "backend-integration=simple@1",
      "--feature-decision", "api-operations=read-write",
    ], write() {} });

    const reference = objectAt(result, "reference");
    const architecture = objectAt(reference, "architecture");
    const decisions = objectAt(architecture, "decisions");
    const decisionRecord = records(reference.decisionRecord);
    expect(decisions["api-contracts"]).toBe("dto");
    expect(decisions["api-operations"]).toBeUndefined();
    expect(objectAt(architecture, "features", "orders", "decisions")["api-operations"]).toBe("read-write");
    expect(decisionRecord.find(({ id }) => id === "api-contracts")).toMatchObject({
      value: "colocated", source: "preset",
    });
    expect(decisionRecord.find(({ id }) => id === "api-operations")).toMatchObject({
      value: "read-write", source: "feature", deviation: true,
    });
    expect(records(reference.presetRecord)[0]).toMatchObject({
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
    await expect(runMonoAtlas({ root, argv: ["seed", ...args], write() {} })).rejects.toThrow(/preset|extension/i);
    expect(fs.readdirSync(root)).toEqual([]);
  });
  it("does not implicitly enable a preset's required extension", async () => {
    const root = temporaryRoot();
    await expect(runMonoAtlas({ root, argv: ["seed", "--feature", "orders", "--preset", "backend-integration=simple@1"], write() {} })).rejects.toThrow(/requires enabled extension "backend-integration"/);
    expect(fs.readdirSync(root)).toEqual([]);
  });
  it.each([["--layer", "unknown=value"], ["--layer", "ui=domain"], ["--feature", "../escape"], ["--api-style", "dto"], ["--ui-style", "split"], ["--http-client", "shared"], ["--architecture-version", "2"], ["--unknown"]].map((args) => [args]))("rejects invalid seed options before writing: %j", async (args) => {
    const root = temporaryRoot();
    await expect(runMonoAtlas({ root, argv: ["seed", ...args], write() {} })).rejects.toThrow(/invalid|unknown|must|unsupported|expected|fixed/i);
    expect(fs.readdirSync(root)).toEqual([]);
  });
  it("rejects a new unclassified source directory through the public repo command", async () => {
    const root = temporaryRoot();
    await runMonoAtlas({ root, argv: ["seed"], write() {} });
    fs.mkdirSync(path.join(root, "client/src/misc"));
    fs.writeFileSync(path.join(root, "client/src/misc/value.ts"), "export const value = 1;\n");
    const result = await runMonoAtlas({ root, argv: ["repo", "--format=json"], write() {} });
    expect(result.ok).toBe(false);
    expect(result.diagnostics).toContainEqual(expect.objectContaining({ ruleId: "STRUCTURE-006", location: { file: "client/src/misc" } }));
  });
});
