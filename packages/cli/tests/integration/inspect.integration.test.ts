/*
 * @scenario-id monoatlas-cli-inspect
 * @targets package:cli
 * @scenario explains effective UI effects and disabled controls without executing extensions
 * @flow Invoke the MonoAtlas CLI → pass arguments with a temporary repository → inspect output or filesystem changes.
 * @expect The CLI satisfies this scenario: explains effective UI effects and disabled controls without executing extensions
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { inspectRepositoryPath } from "@monoatlas/analyzer";
import { createSeedDesign, createServerArchitecture, createServerHttp, getDisabledHttpRuntimeOptions } from "@monoatlas/analyzer/architecture";
import { afterEach, describe, expect, it, vi } from "vitest";

import { runMonoAtlas } from "#cli/run-cli.js";

import { repositoryModelConfig } from "../../../../scripts/acceptance/fixtures/repository-model.mjs";
import { explicitFixtureConfig } from "../../../../tests/support/explicit-fixture-config.js";

type DocumentObject = Record<string, unknown>;

function isObject(value: unknown): value is DocumentObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function objectAt(value: unknown, ...keys: string[]): DocumentObject {
  for (const key of keys) {
    if (!isObject(value)) throw new TypeError(`Expected an object containing ${key}`);
    value = value[key];
  }
  if (!isObject(value)) throw new TypeError(`Expected an object at ${keys.join(".")}`);
  return value;
}

function objectsAt(value: unknown, key: string): DocumentObject[] {
  const entries = objectAt(value)[key];
  if (!Array.isArray(entries) || !entries.every(isObject)) throw new TypeError(`Expected an array of objects in ${key}`);
  return entries;
}

function parseDocument(text: string): DocumentObject {
  return objectAt(JSON.parse(text));
}

const roots: string[] = [];
const cliPath = fileURLToPath(new URL("../../bin/matlas.js", import.meta.url));
function temporaryRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-inspect-cli-"));
  roots.push(root);
  return root;
}
function fixture() {
  const root = temporaryRoot();
  fs.mkdirSync(path.join(root, ".monoatlas"));
  fs.mkdirSync(path.join(root, "src/features/orders/adapters/api"), { recursive: true });
  fs.writeFileSync(path.join(root, ".monoatlas/config.yaml"), JSON.stringify(explicitFixtureConfig({
    paths: { source: "src", features: "src/features", packages: null, tests: null },
    architecture: { version: 2, layers: { infrastructure: "adapters" },
      extensions: { "backend-integration": true },
      features: { orders: { decisions: { "api-operations": "read-write" } } } },
  }, { featureNames: ["orders"] })));
  fs.writeFileSync(path.join(root, ".monoatlas/index.js"), 'throw new Error("Inspection must not load extensions");\n');
  return root;
}
function snapshot(root: string) {
  return fs.readdirSync(root, { recursive: true, withFileTypes: true }).map((entry) => {
    const absolute = path.join(entry.parentPath, entry.name);
    return [path.relative(root, absolute), entry.isDirectory() ? "directory" : fs.readFileSync(absolute).toString("base64")];
  }).sort(([a], [b]) => a.localeCompare(b));
}
afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

describe("inspect command", () => {
  it("explains effective UI effects and disabled controls without executing extensions", async () => {
    const root = fixture();
    const configPath = path.join(root, ".monoatlas/config.yaml");
    const config = parseDocument(fs.readFileSync(configPath, "utf8"));
    const orders = objectAt(config, "applications", "client", "architecture", "features", "orders");
    objectAt(orders, "decisions")["ui-hooks"] = "directory";
    objectAt(orders, "decisions")["ui-local-state"] = "components-and-hooks";
    objectAt(config, "tooling", "rules")["STATE-011"] = { enabled: false, severity: null, exceptions: [], options: {} };
    fs.writeFileSync(configPath, JSON.stringify(config));
    const target = "src/features/orders/ui/components/View.tsx";
    fs.mkdirSync(path.dirname(path.join(root, target)), { recursive: true });
    fs.writeFileSync(path.join(root, target), "export {};\n");
    const before = snapshot(root);
    const output: string[] = [];
    const result = await runMonoAtlas({ root, argv: ["inspect", target, "--full"], write: (line) => output.push(line) });

    expect(result.ok).toBe(true);
    const inspection = parseDocument(output[0]);
    const local = objectsAt(inspection.policy, "effects").find(({ effect }) => objectAt(effect).definitionId === "ui-local-state");
    if (!local) throw new Error("Missing ui-local-state effect");
    expect(local).toMatchObject({
      effect: { owner: "orders", parameters: { hooks: "directory" } },
      evaluation: { permission: "conditional" }, execution: null,
    });
    expect(local.coverage).toContainEqual(expect.objectContaining({ ruleId: "STATE-011", status: "disabled" }));
    expect(objectAt(local.effect).origins).toContainEqual(expect.objectContaining({ parameter: "hooks",
      decision: expect.objectContaining({ id: "ui-hooks", source: "feature", owner: "orders" }) }));
    expect(snapshot(root)).toEqual(before);

    const text: string[] = [];
    await runMonoAtlas({ root, argv: ["inspect", target, "--format=text", "--full"], write: (line) => text.push(line) });
    expect(text[0]).toContain("Effect: ui-local-state");
    expect(text[0]).toContain("Effective parameters:");
    expect(text[0]).toContain("ui-hooks=directory");
    expect(text[0]).toContain("STATE-011 — disabled");
  });

  it("inspects static rule dependencies without loading a throwing repository extension", async () => {
    const root = fixture();
    const before = snapshot(root);
    const output: string[] = [];
    const result = await runMonoAtlas({ root, argv: ["inspect-rule", "STATE-012", "--full"], write: (line) => output.push(line) });
    expect(result.ok).toBe(true);
    const inspection = parseDocument(output[0]);
    expect(inspection).toMatchObject({ apiVersion: "monoatlas.rule-inspection/v4", rule: { id: "STATE-012" } });
    const architecture = objectAt(inspection, "architecture");
    const [effect] = objectsAt(architecture, "effects");
    const inputs = objectsAt(effect, "inputs");
    const mode = inputs.find(({ parameter }) => parameter === "mode");
    expect(objectsAt(mode?.decision, "options").map(({ value }) => value)).toEqual(["components", "components-and-hooks"]);
    expect(mode?.decision).not.toHaveProperty("value");
    expect(objectAt(architecture.projection).support).toBe("spatial");
    expect(architecture.apiVersion).toBe("monoatlas.rule-architecture-metadata/v3");
    expect(objectAt(effect.projection).support).toBe("spatial");
    const state = inputs.find(({ source }) => source === "state-contract");
    const uiState = objectsAt(state, "contracts").find(({ module }) => module === "ui-state");
    const engine = objectAt(uiState, "decisions", "engineDecision");
    expect(objectsAt(engine, "options").find(({ value }) => value === "react")?.requiresDecisions)
      .toEqual({ "ui-state-binding": ["hooks"], "ui-state-access": ["actions"] });
    expect(engine).not.toHaveProperty("value");
    expect(snapshot(root)).toEqual(before);

    await expect(runMonoAtlas({ root, argv: ["inspect-rule", "CUSTOM-101"], write() {} }))
      .rejects.toThrow(/Unknown MonoAtlas rule ID/);
    expect(snapshot(root)).toEqual(before);

    const text: string[] = [];
    await runMonoAtlas({ root, argv: ["inspect-rule", "STATE-012", "--format=text", "--full"], write: (line) => text.push(line) });
    expect(text[0]).toContain("Decision dependency: ui-local-state");
    expect(text[0]).toContain("effective value requires repository context");
    expect(text[0]).toContain("Candidate state contract: ui-state");
    expect(text[0]).toContain("Candidate decision: ui-state-engine; values: react, custom, zustand; effective value requires repository context.");
    expect(text[0]).toContain("If candidate ui-state-engine=react is selected: require nodes feature.ui-state-root, feature.ui-providers, ui-state-binding=hooks, ui-state-access=actions.");
  });

  it("offers the same read-only options through the options command", async () => {
    const root = fixture();
    const before = snapshot(root);
    const output: string[] = [];
    const result = await runMonoAtlas({ root, argv: ["options", "src/features/orders/adapters/api", "--full"], write: (line) => output.push(line) });
    expect(result.ok).toBe(true);
    expect(parseDocument(output[0])).toEqual(inspectRepositoryPath({ root, target: "src/features/orders/adapters/api" }));
    expect(objectsAt(objectAt(result, "inspection", "options"), "decisions").some((decision) => decision.id === "api-operations")).toBe(true);
    expect(snapshot(root)).toEqual(before);
  });
  it("lists and previews typed HTTP runtime options for a qualified application owner", async () => {
    const root = temporaryRoot();
    fs.mkdirSync(path.join(root, ".monoatlas"));
    const config = repositoryModelConfig({ apps: [], servers: [{ id: "api", workspaceId: "api", root: "services/api", units: ["orders"] }], packages: [], unmanaged: [] });
    const architecture = createServerArchitecture({ units: ["orders"] });
    const fastify = createServerHttp(architecture, {
      ...getDisabledHttpRuntimeOptions(), rateLimit: { max: 100, timeWindowMs: 60_000 },
    });
    objectAt(config.applications, "api").architecture = { ...architecture, fastify };
    const configPath = path.join(root, ".monoatlas/config.yaml");
    fs.writeFileSync(configPath, JSON.stringify(config));
    const before = snapshot(root);

    const output: string[] = [];
    const listing = await runMonoAtlas({ root, argv: ["options", "--owner", "application:api"], write: (line) => output.push(line) });
    expect(listing.ok).toBe(true);
    expect(parseDocument(output[0])).toMatchObject({
      apiVersion: "monoatlas.http-runtime-options/v1",
      owner: { kind: "application", id: "api" },
      current: { "rate-limit": { max: 100, timeWindowMs: 60_000 } },
      ownerChoices: {
        apiVersion: "monoatlas.owner-architecture-choices/v1",
        owner: { kind: "application", applicationId: "api" },
        choices: expect.arrayContaining([
          expect.objectContaining({ kind: "extension", id: "http" }),
          expect.objectContaining({ kind: "extension", id: "schedule" }),
          expect.objectContaining({ kind: "extension", id: "workers" }),
        ]),
      },
    });
    expect(objectsAt(parseDocument(output[0]).ownerChoices, "choices").map(({ id }) => id)).toEqual(expect.arrayContaining(["http", "schedule", "workers"]));

    const previewOutput: string[] = [];
    const preview = await runMonoAtlas({ root, argv: ["options", "--owner", "application:api", "--set", 'rate-limit={"max":25,"timeWindowMs":120000}', "--full"], write: (line) => previewOutput.push(line) });
    expect(preview.ok).toBe(true);
    expect(parseDocument(previewOutput[0]).preview).toMatchObject({
      version: 1,
      changes: [{ id: "rate-limit", before: { max: 100, timeWindowMs: 60_000 }, after: { max: 25, timeWindowMs: 120_000 } }],
      target: { entry: "services/api/src/app/assembly/build-app.ts", manifest: "services/api/package.json" },
      ruleApplications: { change: expect.arrayContaining([
        expect.objectContaining({ ruleId: "HTTP-014" }), expect.objectContaining({ ruleId: "HTTP-015" }),
      ]) },
      issues: [],
    });
    const text: string[] = [];
    await runMonoAtlas({ root, argv: ["options", "--owner", "application:api", "--set", 'rate-limit={"max":25,"timeWindowMs":120000}', "--format=text"], write: (line) => text.push(line) });
    expect(text[0]).toContain("Expected entry: services/api/src/app/assembly/build-app.ts");
    expect(text[0]).toContain("Owner architecture choices:");
    expect(text[0]).toContain("extension schedule:");
    expect(text[0]).toContain('Rule change: HTTP-014 — parameters {"activation":"rate-limit","max":25}');
    expect(snapshot(root)).toEqual(before);
  });
  it("keeps server owner choices visible while HTTP is inactive", async () => {
    const root = temporaryRoot();
    const config = repositoryModelConfig({ apps: [], servers: [{ id: "api", workspaceId: "api", root: "services/api", units: [] }], packages: [], unmanaged: [] });
    fs.mkdirSync(path.join(root, ".monoatlas"));
    fs.writeFileSync(path.join(root, ".monoatlas/config.yaml"), JSON.stringify(config));
    const output: string[] = [];

    const result = await runMonoAtlas({ root, argv: ["options", "--owner", "application:api"], write: (line) => output.push(line) });

    expect(result.ok).toBe(true);
    expect(parseDocument(output[0])).toMatchObject({
      apiVersion: "monoatlas.http-runtime-options/v1",
      http: "disabled",
      ownerChoices: { choices: expect.arrayContaining([
        expect.objectContaining({ kind: "extension", id: "http", enabled: false }),
        expect.objectContaining({ kind: "extension", id: "schedule" }),
        expect.objectContaining({ kind: "extension", id: "workers" }),
      ]) },
    });
  });
  it("routes qualified React and package owners independently even when their IDs collide", async () => {
    const root = temporaryRoot();
    const config = repositoryModelConfig({
      apps: [{ id: "api", workspaceId: "react-api", root: "apps/api", units: ["orders"] }],
      servers: [],
      packages: [{ id: "api", workspaceId: "package-api", root: "packages/api", name: "@example/api", capabilities: ["browser", "node"] }],
      unmanaged: [],
    });
    const api = objectAt(config.packages, "api");
    objectAt(api.policy).layout = "auto";
    api.contract = { kind: "pure", distribution: "source", entries: {
      ".": { source: "src/index.js", capabilities: ["browser", "node"], kind: "runtime" },
    } };
    fs.mkdirSync(path.join(root, "apps/api"), { recursive: true });
    fs.mkdirSync(path.join(root, "packages/api/src/domain"), { recursive: true });
    fs.mkdirSync(path.join(root, "packages/api/src/application"), { recursive: true });
    fs.mkdirSync(path.join(root, ".monoatlas"));
    fs.writeFileSync(path.join(root, ".monoatlas/config.yaml"), JSON.stringify(config));

    const reactSummary: string[] = [];
    const reactDefault = await runMonoAtlas({ root, argv: ["options", "--owner", "application:api"], write: (line) => reactSummary.push(line) });
    expect(reactDefault.ok, JSON.stringify(reactDefault.errors)).toBe(true);
    expect(parseDocument(reactSummary[0]).ownerChoices).toMatchObject({
      apiVersion: "monoatlas.owner-architecture-choices/v1",
      owner: { kind: "application", applicationId: "api", workspaceId: "react-api" },
    });

    const packageSummary: string[] = [];
    const packageDefault = await runMonoAtlas({ root, argv: ["options", "--owner", "package:api"], write: (line) => packageSummary.push(line) });
    expect(packageDefault.ok).toBe(true);
    expect(parseDocument(packageSummary[0]).ownerChoices).toMatchObject({
      apiVersion: "monoatlas.owner-architecture-choices/v1",
      owner: { kind: "package", packageId: "api", workspaceId: "package-api" },
    });

    const reactOutput: string[] = [];
    const react = await runMonoAtlas({ root, argv: ["options", "--owner", "application:api", "--full"], write: (line) => reactOutput.push(line) });
    expect(react.ok).toBe(true);
    expect(parseDocument(reactOutput[0])).toMatchObject({
      apiVersion: "monoatlas.repository-path-inspection/v1",
      owner: { kind: "application", applicationId: "api", workspaceId: "react-api" },
      profile: { id: "react-client" },
    });

    const packageOutput: string[] = [];
    const pkg = await runMonoAtlas({ root, argv: ["options", "--owner", "package:api", "--full"], write: (line) => packageOutput.push(line) });
    expect(pkg.ok).toBe(true);
    expect(parseDocument(packageOutput[0])).toMatchObject({
      apiVersion: "monoatlas.repository-path-inspection/v1",
      owner: { kind: "package", packageId: "api", workspaceId: "package-api" },
      package: {
        layout: "auto",
        roleResolution: { status: "resolved", observedRoles: expect.arrayContaining(["domain", "application"]) },
        contract: { kind: "pure", entries: { ".": { source: "src/index.js", capabilities: ["browser", "node"], kind: "runtime" } } },
      },
    });

    const setReact = await runMonoAtlas({ root, argv: ["options", "--owner", "application:api", "--set", "rate-limit=null"], write() {} });
    expect(setReact.ok).toBe(false);
    expect(objectAt(setReact.errors[0]).message).toContain("only supported for HTTP server options");
    const setPackage = await runMonoAtlas({ root, argv: ["options", "--owner", "package:api", "--set", "rate-limit=null"], write() {} });
    expect(setPackage.ok).toBe(false);
    expect(objectAt(setPackage.errors[0]).message).toContain("only supported for HTTP server options");
    await expect(runMonoAtlas({ root, argv: ["options", "--owner", "workspace:api"], write() {} }))
      .rejects.toThrow(/application:<id> or package:<id>/);
    const mismatched = await runMonoAtlas({ root, argv: ["options", "--owner", "application:missing"], write() {} });
    expect(mismatched.ok).toBe(false);
    expect(objectAt(mismatched.errors[0]).message).toContain("Application owner application:missing is not declared");
  });
  it("reports portable package choices and unavailable options in CLI inspection", async () => {
    const root = temporaryRoot();
    const config = repositoryModelConfig({ apps: [], servers: [], packages: [
      { id: "workflows", workspaceId: "workflows", root: "packages/workflows", name: "@example/workflows", capabilities: ["browser", "node"] },
    ], unmanaged: [] });
    const pkg = objectAt(config.packages, "workflows");
    objectAt(pkg.policy).layout = "flat";
    objectAt(pkg.policy).portable = { extensions: { ui: false, react: false, "client-state": false, "server-cache": false,
      "ui-state": false, "workflow-state": true, "backend-integration": false }, decisions: { "workflow-engine": "xstate" }, sourceRoots: ["src/workflows"] };
    pkg.contract = { kind: "pure", distribution: "source", entries: {
      ".": { source: "src/index.ts", capabilities: ["browser", "node"], kind: "runtime" },
    } };
    fs.mkdirSync(path.join(root, "packages/workflows/src/workflows"), { recursive: true });
    fs.mkdirSync(path.join(root, ".monoatlas"), { recursive: true });
    fs.writeFileSync(path.join(root, ".monoatlas/config.yaml"), JSON.stringify(config));

    const output: string[] = [];
    const result = await runMonoAtlas({ root, argv: ["options", "packages/workflows/src/workflows", "--format=json", "--full"], write: (line) => output.push(line) });
    expect(result.ok, JSON.stringify(result.errors)).toBe(true);
    expect(objectAt(parseDocument(output[0]), "portableOptions")).toMatchObject({
      apiVersion: "monoatlas.portable-architecture-options/v1", profile: "package", layout: "flat", issue: null,
      decisions: expect.arrayContaining([expect.objectContaining({ id: "workflow-engine", current: "xstate" })]),
    });

    const text: string[] = [];
    await runMonoAtlas({ root, argv: ["options", "packages/workflows/src/workflows", "--format=text"], write: (line) => text.push(line) });
    expect(text[0]).toContain("Portable architecture (package; flat)");
    expect(text[0]).toContain("Portable workflow-engine: xstate");
  });
  it("reports portable choices for an owner-specific server module", async () => {
    const root = temporaryRoot();
    const config = repositoryModelConfig({ apps: [], servers: [
      { id: "api", workspaceId: "api", root: "services/api", units: ["orders"] },
    ], packages: [], unmanaged: [] });
    objectAt(config.applications, "api", "architecture", "modules", "orders").portable = {
      extensions: { ui: false, react: false, "client-state": false, "server-cache": false,
        "ui-state": false, "workflow-state": true, "backend-integration": true },
      decisions: { "workflow-engine": "xstate", "api-operations": "flat", "api-contracts": "colocated" }, sourceRoots: [],
    };
    fs.mkdirSync(path.join(root, "services/api/src/modules/orders/application"), { recursive: true });
    fs.mkdirSync(path.join(root, ".monoatlas"), { recursive: true });
    fs.writeFileSync(path.join(root, ".monoatlas/config.yaml"), JSON.stringify(config));

    const output: string[] = [];
    const result = await runMonoAtlas({ root, argv: ["options", "services/api/src/modules/orders/application", "--format=json", "--full"], write: (line) => output.push(line) });
    expect(result.ok, JSON.stringify(result.errors)).toBe(true);
    expect(objectAt(parseDocument(output[0]), "portableOptions")).toMatchObject({
      apiVersion: "monoatlas.portable-architecture-options/v1", profile: "node-server", layout: "layered", issue: null,
      extensions: expect.arrayContaining([expect.objectContaining({ id: "workflow-state", current: true })]),
    });
  });
  it("keeps global-state choices discoverable from app/state while the extension is disabled", () => {
    const root = fixture();
    const result = objectAt(inspectRepositoryPath({ root, target: "src/app/state" }));
    expect(result.status).toBe("declared");
    const decisions = objectsAt(result.options, "decisions");
    expect(objectsAt(result.options, "extensions").map(({ id }) => id)).toContain("global-state");
    expect(decisions.map(({ id }) => id)).toContain("global-state-engine");
    const engine = decisions.find(({ id }) => id === "global-state-engine");
    expect(objectsAt(engine, "options").every(({ available }) => !available)).toBe(true);
  });
  it("renders options even when the disabled global-state extension has no node", async () => {
    const output: string[] = [];
    await runMonoAtlas({ root: fixture(), argv: ["options", "src/app/state", "--format=text", "--full"], write: (line) => output.push(line) });
    expect(output[0]).toContain("Options: global-state-engine");
    expect(output[0]).toContain("Extension option: global-state=true");
    expect(output[0]).toContain("unavailable");
  });

  it("explains application scope, parameters, controls and real origins in both formats", async () => {
    const root = fixture();
    const configPath = path.join(root, ".monoatlas/config.yaml");
    const config = parseDocument(fs.readFileSync(configPath, "utf8"));
    const orders = objectAt(config, "applications", "client", "architecture", "features", "orders");
    objectAt(orders, "extensions")["ui-state"] = true;
    Object.assign(objectAt(orders, "decisions"), {
      "ui-state-engine": "zustand", "ui-state-binding": "hooks", "ui-state-access": "actions", "ui-state-selectors": "directory",
      "ui-state-actions": "colocated", "ui-state-subscriptions": "selected",
    });
    objectAt(config, "tooling", "rules")["PURITY-001"] = { enabled: false, severity: null, exceptions: [], options: {} };
    fs.writeFileSync(configPath, JSON.stringify(config));
    const output: string[] = [];
    const result = await runMonoAtlas({ root, argv: ["inspect", "src/features/orders/ui/state/selectors", "--format=json"], write() {} });
    expect(result.errors).toEqual([]);
    expect(objectAt(result, "inspection").ruleApplications).toContainEqual(expect.objectContaining({
      ruleId: "PURITY-001", repositoryOwner: { kind: "business-unit", applicationId: "client", unitId: "orders", workspaceId: "client" },
      repositoryScope: { kind: "business-unit", applicationId: "client", unitId: "orders" }, applicability: "applicable", controls: expect.objectContaining({ enabled: false }), execution: { status: "not-run" },
    }));
    await runMonoAtlas({ root, argv: ["inspect", "src/features/orders/ui/state/selectors", "--format=text", "--full"], write: (line) => output.push(line) });
    for (const text of ["Requirement: PURITY-001", "enabled: false", "Decision: ui-state-selectors=directory", "Checks: not run; policies describe declared intent."])
      expect(output[0]).toContain(text);
  });
  it.each([[], ["--format", "json"], ["--format=json"]].map((options) => [options]))("prints the public versioned result as one JSON document: %j", async (options) => {
    const root = fixture();
    const target = "src/features/orders/adapters/api";
    const output: string[] = [];
    const before = snapshot(root);
    const writeOutput = vi.fn();

    const result = await runMonoAtlas({ root, argv: ["inspect", target, ...options, "--full"], write: (line) => output.push(line), writeOutput });

    expect(result).toMatchObject({ ok: true, command: "inspect", errors: [], diagnostics: [] });
    expect(output).toHaveLength(1);
    const json = parseDocument(output[0]);
    expect(json).toEqual(inspectRepositoryPath({ root, target }));
    expect(json).toMatchObject({ apiVersion: "monoatlas.repository-path-inspection/v1", status: "declared",
      owner: { kind: "business-unit", applicationId: "client", unitId: "orders", workspaceId: "client" },
      scope: { kind: "business-unit", applicationId: "client", unitId: "orders" }, analysis: { status: "not-run" } });
    expect(objectAt(json.context).decisions).toContainEqual(expect.objectContaining({ id: "api-operations", value: "read-write", source: "feature", owner: "orders" }));
    expect(writeOutput).not.toHaveBeenCalled();
    expect(snapshot(root)).toEqual(before);
  });

  it("renders architectural context, provenance, presence and declared policies as text", async () => {
    const root = fixture();
    const output: string[] = [];
    const result = await runMonoAtlas({ root, argv: ["inspect", "src/features/orders/adapters/api", "--format=text", "--full"], write: (line) => output.push(line) });
    expect(result.ok).toBe(true);
    expect(output).toHaveLength(1);
    for (const text of ["declared", 'Owner: {"kind":"business-unit","applicationId":"client","unitId":"orders","workspaceId":"client"}',
      'Scope: {"kind":"business-unit","applicationId":"client","unitId":"orders"}', "Profile: react-client@1", "Role: infrastructure",
      "Decision: api-operations=read-write", "Requirement:", "Options: api-operations", "Checks: not run; policies describe declared intent."]) {
      expect(output[0]).toContain(text);
    }
    const styleOutput: string[] = [];
    const style = await runMonoAtlas({ root, argv: ["inspect", "src/features/orders/ui/components/View.tsx", "--format=text"], write: (line) => styleOutput.push(line) });
    expect(objectsAt(objectAt(style, "inspection", "policy"), "effects").some(({ effect }) => objectAt(effect).definitionId === "style-placement")).toBe(true);
  });

  it.each([
    ["src/features/orders/adapters/api/read", "declared"],
    ["src/features/orders/domain/custom.ts", "declared"],
    ["src/features/orders/infrastructure/api", "declared"],
  ])("reports %s as %s without running checks or writing files", async (target, status) => {
    const root = fixture();
    const before = snapshot(root);
    const output: string[] = [];
    const result = await runMonoAtlas({ root, argv: ["inspect", target, "--full"], write: (line) => output.push(line) });
    expect(result).toMatchObject({ ok: true, inspection: { status, analysis: { status: "not-run" } } });
    expect(parseDocument(output[0]).status).toBe(status);
    expect(snapshot(root)).toEqual(before);
  });

  it("returns a configuration error for an entirely unprepared root", async () => {
    const root = temporaryRoot();
    const output: string[] = [];
    const result = await runMonoAtlas({ root, argv: ["inspect", "src/api"], write: (line) => output.push(line) });
    expect(result).toMatchObject({ ok: false, errors: [expect.objectContaining({ stage: "configuration" })] });
    expect(objectsAt(parseDocument(output[0]), "errors")[0].message).toContain("Repository configuration is missing");
    expect(fs.readdirSync(root)).toEqual([]);
  });

  it.each([1, 3])("returns an unsupported v%s contract without migration", async (version) => {
    const root = fixture();
    const config = objectAt(explicitFixtureConfig({ architecture: null }));
    objectAt(config, "applications", "client").architecture = { profile: "feature-layered", version };
    fs.writeFileSync(path.join(root, ".monoatlas/config.yaml"), JSON.stringify(config));
    const before = snapshot(root);
    const result = await runMonoAtlas({ root, argv: ["inspect", "src"], write() {} });
    expect(result.ok).toBe(false);
    expect(objectAt(result.errors[0]).stage).toBe("configuration");
    expect(snapshot(root)).toEqual(before);
    const text: string[] = [];
    await runMonoAtlas({ root, argv: ["inspect", "src", "--format=text"], write: (line) => text.push(line) });
    expect(text[0]).toContain("MonoAtlas configuration is invalid");
  });

  it("finds the root configuration and interprets the path from a nested cwd", async () => {
    const root = fixture();
    fs.mkdirSync(path.join(root, ".git"));
    const nested = path.join(root, "src/features/orders");
    const before = snapshot(root);
    const result = await runMonoAtlas({ root: nested, argv: ["inspect", "adapters/api"], write() {} });
    expect(result).toMatchObject({ ok: true, inspection: { root, path: "src/features/orders/adapters/api", status: "declared" } });
    expect(snapshot(root)).toEqual(before);
  });

  it("inspects an explicitly seeded consumer", async () => {
    const root = temporaryRoot();
    const design = createSeedDesign({
      featureNames: ["orders"],
      architecture: { extensions: { "backend-integration": true }, decisions: { "api-operations": "read-write" } },
      selection: { starters: true, examples: [] },
    });
    fs.writeFileSync(path.join(root, "design.json"), `${JSON.stringify(design, null, 2)}\n`);
    await runMonoAtlas({ root, argv: ["seed", "--design", "design.json"], write() {} });
    const before = snapshot(root);
    const result = await runMonoAtlas({ root, argv: ["inspect", "client/src/features/orders/infrastructure/api/read"], write() {} });
    expect(result).toMatchObject({ ok: true, inspection: { status: "declared", existence: { exists: true }, node: { presence: "optional" } } });
    expect(snapshot(root)).toEqual(before);
  });

  it.each([[], ["src", "extra"], ["--unknown"]].map((options) => [options]))("rejects invalid arguments before writing: %j", async (options) => {
    const root = temporaryRoot();
    await expect(runMonoAtlas({ root, argv: ["inspect", ...options], write() {} })).rejects.toThrow(/Usage: matlas inspect <path>/);
    expect(fs.readdirSync(root)).toEqual([]);
  });

  it.each(["outside", "symlink", "yaml"])("returns structured refusal/error and a failing executable status for %s", async (scenario) => {
    const root = fixture();
    let target = "../outside";
    if (scenario === "symlink") {
      fs.symlinkSync(os.tmpdir(), path.join(root, "linked"));
      target = "linked/missing";
    } else if (scenario === "yaml") {
      fs.writeFileSync(path.join(root, ".monoatlas/config.yaml"), "paths: [");
      target = "src";
    }
    const output: string[] = [];
    const result = await runMonoAtlas({ root, argv: ["inspect", target], write: (line) => output.push(line) });
    expect(result.ok).toBe(false);
    expect(output).toHaveLength(1);
    expect(parseDocument(output[0]).errors).toMatchObject([{ stage: scenario === "yaml" ? "configuration" : "inspection" }]);
    const processResult = spawnSync(process.execPath, [cliPath, "inspect", target, "--format", "json"], { cwd: root, encoding: "utf8" });
    expect(processResult.status).toBe(1);
    expect(processResult.stderr).toBe("");
    expect(parseDocument(processResult.stdout).errors).toEqual(result.errors);
  });

  it("returns exit status 0 and one JSON document for a successful executable query", () => {
    const root = fixture();
    const before = snapshot(root);
    const result = spawnSync(process.execPath, [cliPath, "inspect", "src/features/orders/adapters/api", "--full"], { cwd: root, encoding: "utf8" });
    expect(result.status).toBe(0);
    expect(result.stderr).toBe("");
    expect(parseDocument(result.stdout)).toMatchObject({ apiVersion: "monoatlas.repository-path-inspection/v1", status: "declared" });
    expect(snapshot(root)).toEqual(before);
  });
});
