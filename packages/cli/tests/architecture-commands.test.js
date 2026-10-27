import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runRepoAtlas } from "@cli/run-cli.js";
import { loadConfig, materializeRepositoryConfig } from "@repoatlas/analyzer/config";
import { prepareReactPlatformFixture } from "./helpers/react-platform-fixture.js";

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
    await runRepoAtlas({ root, argv: ["seed", "--dry-run", "--format=json"], write: (value) => output.push(value) });
    const preview = JSON.parse(output.join(""));
    expect(preview.files).toContain(".repoatlas/config.yaml");
    expect(fs.readdirSync(root)).toEqual([]);
    output.length = 0;
    await runRepoAtlas({ root, argv: ["reference", "--format", "json", "--extension", "backend-integration=true", "--decision", "api-contracts=dto", "--feature", "orders"], write: (value) => output.push(value) });
    const reference = JSON.parse(output.join(""));
    expect(reference.apiVersion).toBe("repoatlas.reference/v2");
    expect(reference.nodes.map((node) => node.path)).toContain("src/features/orders/infrastructure/api/dto");
    expect(fs.readdirSync(root)).toEqual([]);
  });
  it("previews one feature preset without dropping sibling presets or configured feature extensions", async () => {
    const root = temporaryRoot();
    fs.mkdirSync(path.join(root, ".repoatlas"));
    fs.writeFileSync(path.join(root, ".repoatlas/config.yaml"), JSON.stringify(materializeRepositoryConfig({
      paths: { source: "src", features: "src/features", packages: null, tests: null },
      architecture: { version: 2, extensions: { "backend-integration": true }, features: {
        orders: { presets: { "backend-integration": { preset: "standard", version: 1 } } },
        billing: { presets: { "backend-integration": { preset: "simple", version: 1 } }, extensions: { "backend-integration": true } },
      } },
    }, { featureNames: ["orders", "billing"] })));
    const configPath = path.join(root, ".repoatlas/config.yaml");
    const before = fs.readFileSync(configPath, "utf8");
    const output = [];
    const result = await runRepoAtlas({ root, argv: ["reference", "--feature", "orders", "--preset", "backend-integration=advanced@1", "--format", "json"], write: (line) => output.push(line) });
    const reference = JSON.parse(output[0]);
    expect(result.ok).toBe(true);
    expect(reference.architecture.features.orders.presets["backend-integration"]).toEqual({ preset: "advanced", version: 1 });
    expect(reference.architecture.features.billing.presets["backend-integration"]).toEqual({ preset: "simple", version: 1 });
    expect(reference.architecture.features.billing.extensions["backend-integration"]).toBe(true);
    expect(reference.presetRecord).toContainEqual(expect.objectContaining({ module: "backend-integration", preset: "advanced", status: "modified" }));
    expect(fs.readFileSync(configPath, "utf8")).toBe(before);
  });
  it.each([
    [],
    ["--extension", "backend-integration=true", "--decision", "api-contracts=dto", "--decision", "http-client=feature", "--decision", "ui-model=directory", "--feature", "orders"],
  ].map((options) => [options]))("generates a foundation that passes every enabled provider: %j", async (options) => {
    const root = temporaryRoot();
    await runRepoAtlas({ root, argv: ["seed", ...options], write() {} });
    prepareReactPlatformFixture(root);
    const config = loadConfig(root);
    expect(config.architecture.profile).toBe("feature-layered");
    expect(config.tools.eslint.enabled).toBe(true);
    expect(config.tools.typecheck.enabled).toBe(true);
    expect(config.tools.knip.enabled).toBe(true);
    const result = await runRepoAtlas({ root, argv: ["check", "--format", "json"], write() {} });
    expect(result.errors).toEqual([]);
    expect(result.diagnostics).toEqual([]);
    expect(result.ok, JSON.stringify(result)).toBe(true);
    const reference = await runRepoAtlas({ root, argv: ["reference"], write() {} });
    expect(reference.reference.architecture).toEqual(config.architecture);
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
    expect(config.architecture.features.orders.presets["backend-integration"]).toEqual({ preset: "simple", version: 1 });
    expect(config.architecture.decisions["api-contracts"]).toBe("dto");
    expect(config.architecture.decisions["api-operations"]).toBe("flat");
    expect(config.architecture.features.orders.decisions["api-operations"]).toBe("read-write");
    expect(config.architecture.features.orders.decisions["http-client"]).toBeUndefined();
    expect(config.architecture.decisions?.["http-client"]).toBe("feature");
    expect(config.architecture.extensions?.["backend-integration"]).toBe(true);

    const orders = await runRepoAtlas({ root, argv: ["reference", "--feature", "orders"], write() {} });
    const billing = await runRepoAtlas({ root, argv: ["reference", "--feature", "billing"], write() {} });
    expect(orders.reference.decisionRecord.find(({ id }) => id === "api-contracts")).toMatchObject({ value: "colocated", source: "feature" });
    expect(orders.reference.decisionRecord.find(({ id }) => id === "api-operations")).toMatchObject({ value: "read-write", source: "feature", deviation: true });
    expect(billing.reference.decisionRecord.find(({ id }) => id === "api-contracts")).toMatchObject({ value: "dto", source: "configuration" });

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
    await runRepoAtlas({ root, argv: ["inspect", "client/src/features/orders", "--format", "text"], write: (line) => output.push(line) });
    expect(output[0]).toContain("Module preset: backend-integration=simple@1");
    expect(output[0]).toContain("Preset deviation: api-operations=read-write");
    expect(output[0]).toContain("advanced@1:");
    expect(output[0]).toContain("maps api-operations=flat, api-contracts=dto");
  });
  it("accepts a feature decision without a preset and rejects missing feature or repository scope", async () => {
    const root = temporaryRoot();
    await runRepoAtlas({ root, argv: ["seed", "--feature", "orders", "--extension", "backend-integration=true", "--feature-decision", "api-operations=read-write"], write() {} });
    const config = loadConfig(root);
    expect(config.architecture.decisions?.["api-operations"]).toBe("flat");
    expect(config.architecture.features.orders.decisions["api-operations"]).toBe("read-write");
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
