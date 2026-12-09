/*
 * @scenario-id repoatlas-cli-inspect
 * @targets package:cli
 * @scenario explains effective UI effects and disabled controls without executing extensions
 * @flow Invoke the RepoAtlas CLI → pass arguments with a temporary repository → inspect output or filesystem changes.
 * @expect The CLI satisfies this scenario: explains effective UI effects and disabled controls without executing extensions
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { inspectRepositoryPath } from "@repoatlas/analyzer";
import { createServerArchitecture, createServerHttp, getDisabledHttpRuntimeOptions } from "@repoatlas/analyzer/architecture";
import { afterEach, describe, expect, it, vi } from "vitest";

import { runRepoAtlas } from "#cli/run-cli.js";

import { repositoryModelConfig } from "../../../../scripts/acceptance/fixtures/repository-model.mjs";
import { explicitFixtureConfig } from "../../../../tests/support/explicit-fixture-config.js";

const roots = [];
const cliPath = fileURLToPath(new URL("../../bin/repoatlas.js", import.meta.url));
function temporaryRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-inspect-cli-"));
  roots.push(root);
  return root;
}
function fixture() {
  const root = temporaryRoot();
  fs.mkdirSync(path.join(root, ".repoatlas"));
  fs.mkdirSync(path.join(root, "src/features/orders/adapters/api"), { recursive: true });
  fs.writeFileSync(path.join(root, ".repoatlas/config.yaml"), JSON.stringify(explicitFixtureConfig({
    paths: { source: "src", features: "src/features", packages: null, tests: null },
    architecture: { version: 2, layers: { infrastructure: "adapters" },
      extensions: { "backend-integration": true },
      features: { orders: { decisions: { "api-operations": "read-write" } } } },
  }, { featureNames: ["orders"] })));
  fs.writeFileSync(path.join(root, ".repoatlas/index.js"), 'throw new Error("Inspection must not load extensions");\n');
  return root;
}
function snapshot(root) {
  return fs.readdirSync(root, { recursive: true, withFileTypes: true }).map((entry) => {
    const absolute = path.join(entry.parentPath, entry.name);
    return [path.relative(root, absolute), entry.isDirectory() ? "directory" : fs.readFileSync(absolute).toString("base64")];
  }).sort(([a], [b]) => a.localeCompare(b));
}
afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

describe("inspect command", () => {
  it("explains effective UI effects and disabled controls without executing extensions", async () => {
    const root = fixture();
    const configPath = path.join(root, ".repoatlas/config.yaml");
    const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
    config.applications.client.architecture.features.orders.decisions["ui-hooks"] = "directory";
    config.applications.client.architecture.features.orders.decisions["ui-local-state"] = "components-and-hooks";
    config.tooling.rules["STATE-011"] = { enabled: false, severity: null, exceptions: [], options: {} };
    fs.writeFileSync(configPath, JSON.stringify(config));
    const target = "src/features/orders/ui/components/View.tsx";
    fs.mkdirSync(path.dirname(path.join(root, target)), { recursive: true });
    fs.writeFileSync(path.join(root, target), "export {};\n");
    const before = snapshot(root);
    const output = [];
    const result = await runRepoAtlas({ root, argv: ["inspect", target, "--full"], write: (line) => output.push(line) });

    expect(result.ok).toBe(true);
    const inspection = JSON.parse(output[0]);
    const local = inspection.policy.effects.find(({ effect }) => effect.definitionId === "ui-local-state");
    expect(local).toMatchObject({
      effect: { owner: "orders", parameters: { hooks: "directory" } },
      evaluation: { permission: "conditional" }, execution: null,
    });
    expect(local.coverage).toContainEqual(expect.objectContaining({ ruleId: "STATE-011", status: "disabled" }));
    expect(local.effect.origins).toContainEqual(expect.objectContaining({ parameter: "hooks",
      decision: expect.objectContaining({ id: "ui-hooks", source: "feature", owner: "orders" }) }));
    expect(snapshot(root)).toEqual(before);

    const text = [];
    await runRepoAtlas({ root, argv: ["inspect", target, "--format=text", "--full"], write: (line) => text.push(line) });
    expect(text[0]).toContain("Effect: ui-local-state");
    expect(text[0]).toContain("Effective parameters:");
    expect(text[0]).toContain("ui-hooks=directory");
    expect(text[0]).toContain("STATE-011 — disabled");
  });

  it("inspects static rule dependencies without loading a throwing repository extension", async () => {
    const root = fixture();
    const before = snapshot(root);
    const output = [];
    const result = await runRepoAtlas({ root, argv: ["inspect-rule", "STATE-012", "--full"], write: (line) => output.push(line) });
    expect(result.ok).toBe(true);
    const inspection = JSON.parse(output[0]);
    expect(inspection).toMatchObject({ apiVersion: "repoatlas.rule-inspection/v4", rule: { id: "STATE-012" } });
    const mode = inspection.architecture.effects[0].inputs.find(({ parameter }) => parameter === "mode");
    expect(mode.decision.options.map(({ value }) => value)).toEqual(["components", "components-and-hooks"]);
    expect(mode.decision).not.toHaveProperty("value");
    expect(inspection.architecture.projection.support).toBe("spatial");
    expect(inspection.architecture.apiVersion).toBe("repoatlas.rule-architecture-metadata/v3");
    expect(inspection.architecture.effects[0].projection.support).toBe("spatial");
    const uiState = inspection.architecture.effects[0].inputs.find(({ source }) => source === "state-contract")
      .contracts.find(({ module }) => module === "ui-state");
    expect(uiState.decisions.engineDecision.options.find(({ value }) => value === "react").requiresDecisions)
      .toEqual({ "ui-state-binding": ["hooks"], "ui-state-access": ["actions"] });
    expect(uiState.decisions.engineDecision).not.toHaveProperty("value");
    expect(snapshot(root)).toEqual(before);

    await expect(runRepoAtlas({ root, argv: ["inspect-rule", "CUSTOM-101"], write() {} }))
      .rejects.toThrow(/Unknown RepoAtlas rule ID/);
    expect(snapshot(root)).toEqual(before);

    const text = [];
    await runRepoAtlas({ root, argv: ["inspect-rule", "STATE-012", "--format=text", "--full"], write: (line) => text.push(line) });
    expect(text[0]).toContain("Decision dependency: ui-local-state");
    expect(text[0]).toContain("effective value requires repository context");
    expect(text[0]).toContain("Candidate state contract: ui-state");
    expect(text[0]).toContain("Candidate decision: ui-state-engine; values: react, custom, zustand; effective value requires repository context.");
    expect(text[0]).toContain("If candidate ui-state-engine=react is selected: require nodes feature.ui-state-root, feature.ui-providers, ui-state-binding=hooks, ui-state-access=actions.");
  });

  it("offers the same read-only options through the options command", async () => {
    const root = fixture();
    const before = snapshot(root);
    const output = [];
    const result = await runRepoAtlas({ root, argv: ["options", "src/features/orders/adapters/api", "--full"], write: (line) => output.push(line) });
    expect(result.ok).toBe(true);
    expect(JSON.parse(output[0])).toEqual(inspectRepositoryPath({ root, target: "src/features/orders/adapters/api" }));
    expect(result.inspection.options.decisions.some((decision) => decision.id === "api-operations")).toBe(true);
    expect(snapshot(root)).toEqual(before);
  });
  it("lists and previews typed HTTP runtime options for a qualified application owner", async () => {
    const root = temporaryRoot();
    fs.mkdirSync(path.join(root, ".repoatlas"));
    const config = repositoryModelConfig({ apps: [], servers: [{ id: "api", workspaceId: "api", root: "services/api", units: ["orders"] }], packages: [], unmanaged: [] });
    const architecture = createServerArchitecture({ units: ["orders"] });
    architecture.fastify = createServerHttp(architecture, {
      ...getDisabledHttpRuntimeOptions(), rateLimit: { max: 100, timeWindowMs: 60_000 },
    });
    config.applications.api.architecture = architecture;
    const configPath = path.join(root, ".repoatlas/config.yaml");
    fs.writeFileSync(configPath, JSON.stringify(config));
    const before = snapshot(root);

    const output = [];
    const listing = await runRepoAtlas({ root, argv: ["options", "--owner", "application:api"], write: (line) => output.push(line) });
    expect(listing.ok).toBe(true);
    expect(JSON.parse(output[0])).toMatchObject({
      apiVersion: "repoatlas.http-runtime-options/v1",
      owner: { kind: "application", id: "api" },
      current: { "rate-limit": { max: 100, timeWindowMs: 60_000 } },
      ownerChoices: {
        apiVersion: "repoatlas.owner-architecture-choices/v1",
        owner: { kind: "application", applicationId: "api" },
        choices: expect.arrayContaining([
          expect.objectContaining({ kind: "extension", id: "http" }),
          expect.objectContaining({ kind: "extension", id: "schedule" }),
          expect.objectContaining({ kind: "extension", id: "workers" }),
        ]),
      },
    });
    expect(JSON.parse(output[0]).ownerChoices.choices.map(({ id }) => id)).toEqual(expect.arrayContaining(["http", "schedule", "workers"]));

    const previewOutput = [];
    const preview = await runRepoAtlas({ root, argv: ["options", "--owner", "application:api", "--set", 'rate-limit={"max":25,"timeWindowMs":120000}', "--full"], write: (line) => previewOutput.push(line) });
    expect(preview.ok).toBe(true);
    expect(JSON.parse(previewOutput[0]).preview).toMatchObject({
      version: 1,
      changes: [{ id: "rate-limit", before: { max: 100, timeWindowMs: 60_000 }, after: { max: 25, timeWindowMs: 120_000 } }],
      target: { entry: "services/api/src/app/assembly/build-app.ts", manifest: "services/api/package.json" },
      ruleApplications: { change: expect.arrayContaining([
        expect.objectContaining({ ruleId: "HTTP-014" }), expect.objectContaining({ ruleId: "HTTP-015" }),
      ]) },
      issues: [],
    });
    const text = [];
    await runRepoAtlas({ root, argv: ["options", "--owner", "application:api", "--set", 'rate-limit={"max":25,"timeWindowMs":120000}', "--format=text"], write: (line) => text.push(line) });
    expect(text[0]).toContain("Expected entry: services/api/src/app/assembly/build-app.ts");
    expect(text[0]).toContain("Owner architecture choices:");
    expect(text[0]).toContain("extension schedule:");
    expect(text[0]).toContain('Rule change: HTTP-014 — parameters {"activation":"rate-limit","max":25}');
    expect(snapshot(root)).toEqual(before);
  });
  it("keeps server owner choices visible while HTTP is inactive", async () => {
    const root = temporaryRoot();
    const config = repositoryModelConfig({ apps: [], servers: [{ id: "api", workspaceId: "api", root: "services/api", units: [] }], packages: [], unmanaged: [] });
    fs.mkdirSync(path.join(root, ".repoatlas"));
    fs.writeFileSync(path.join(root, ".repoatlas/config.yaml"), JSON.stringify(config));
    const output = [];

    const result = await runRepoAtlas({ root, argv: ["options", "--owner", "application:api"], write: (line) => output.push(line) });

    expect(result.ok).toBe(true);
    expect(JSON.parse(output[0])).toMatchObject({
      apiVersion: "repoatlas.http-runtime-options/v1",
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
    config.packages.api.policy.layout = "auto";
    config.packages.api.contract = { kind: "pure", distribution: "source", entries: {
      ".": { source: "src/index.js", capabilities: ["browser", "node"], kind: "runtime" },
    } };
    fs.mkdirSync(path.join(root, "apps/api"), { recursive: true });
    fs.mkdirSync(path.join(root, "packages/api/src/domain"), { recursive: true });
    fs.mkdirSync(path.join(root, "packages/api/src/application"), { recursive: true });
    fs.mkdirSync(path.join(root, ".repoatlas"));
    fs.writeFileSync(path.join(root, ".repoatlas/config.yaml"), JSON.stringify(config));

    const reactSummary = [];
    const reactDefault = await runRepoAtlas({ root, argv: ["options", "--owner", "application:api"], write: (line) => reactSummary.push(line) });
    expect(reactDefault.ok).toBe(true);
    expect(JSON.parse(reactSummary[0]).ownerChoices).toMatchObject({
      apiVersion: "repoatlas.owner-architecture-choices/v1",
      owner: { kind: "application", applicationId: "api", workspaceId: "react-api" },
    });

    const packageSummary = [];
    const packageDefault = await runRepoAtlas({ root, argv: ["options", "--owner", "package:api"], write: (line) => packageSummary.push(line) });
    expect(packageDefault.ok).toBe(true);
    expect(JSON.parse(packageSummary[0]).ownerChoices).toMatchObject({
      apiVersion: "repoatlas.owner-architecture-choices/v1",
      owner: { kind: "package", packageId: "api", workspaceId: "package-api" },
    });

    const reactOutput = [];
    const react = await runRepoAtlas({ root, argv: ["options", "--owner", "application:api", "--full"], write: (line) => reactOutput.push(line) });
    expect(react.ok).toBe(true);
    expect(JSON.parse(reactOutput[0])).toMatchObject({
      apiVersion: "repoatlas.repository-path-inspection/v1",
      owner: { kind: "application", applicationId: "api", workspaceId: "react-api" },
      profile: { id: "react-client" },
    });

    const packageOutput = [];
    const pkg = await runRepoAtlas({ root, argv: ["options", "--owner", "package:api", "--full"], write: (line) => packageOutput.push(line) });
    expect(pkg.ok).toBe(true);
    expect(JSON.parse(packageOutput[0])).toMatchObject({
      apiVersion: "repoatlas.repository-path-inspection/v1",
      owner: { kind: "package", packageId: "api", workspaceId: "package-api" },
      package: {
        layout: "auto",
        roleResolution: { status: "resolved", observedRoles: expect.arrayContaining(["domain", "application"]) },
        contract: { kind: "pure", entries: { ".": { source: "src/index.js", capabilities: ["browser", "node"], kind: "runtime" } } },
      },
    });

    const setReact = await runRepoAtlas({ root, argv: ["options", "--owner", "application:api", "--set", "rate-limit=null"], write() {} });
    expect(setReact.ok).toBe(false);
    expect(setReact.errors[0].message).toContain("only supported for HTTP server options");
    const setPackage = await runRepoAtlas({ root, argv: ["options", "--owner", "package:api", "--set", "rate-limit=null"], write() {} });
    expect(setPackage.ok).toBe(false);
    expect(setPackage.errors[0].message).toContain("only supported for HTTP server options");
    await expect(runRepoAtlas({ root, argv: ["options", "--owner", "workspace:api"], write() {} }))
      .rejects.toThrow(/application:<id> or package:<id>/);
    const mismatched = await runRepoAtlas({ root, argv: ["options", "--owner", "application:missing"], write() {} });
    expect(mismatched.ok).toBe(false);
    expect(mismatched.errors[0].message).toContain("Application owner application:missing is not declared");
  });
  it("keeps global-state choices discoverable from app/state while the extension is disabled", () => {
    const root = fixture();
    const result = inspectRepositoryPath({ root, target: "src/app/state" });
    expect(result.status).toBe("declared");
    expect(result.options.extensions.map(({ id }) => id)).toContain("global-state");
    expect(result.options.decisions.map(({ id }) => id)).toContain("global-state-engine");
    expect(result.options.decisions.find(({ id }) => id === "global-state-engine").options.every(({ available }) => !available)).toBe(true);
  });
  it("renders options even when the disabled global-state extension has no node", async () => {
    const output = [];
    await runRepoAtlas({ root: fixture(), argv: ["options", "src/app/state", "--format=text", "--full"], write: (line) => output.push(line) });
    expect(output[0]).toContain("Options: global-state-engine");
    expect(output[0]).toContain("Extension option: global-state=true");
    expect(output[0]).toContain("unavailable");
  });

  it("explains application scope, parameters, controls and real origins in both formats", async () => {
    const root = fixture();
    const configPath = path.join(root, ".repoatlas/config.yaml");
    const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
    config.applications.client.architecture.features.orders.extensions["ui-state"] = true;
    Object.assign(config.applications.client.architecture.features.orders.decisions, {
      "ui-state-engine": "zustand", "ui-state-binding": "hooks", "ui-state-access": "actions", "ui-state-selectors": "directory",
      "ui-state-actions": "colocated", "ui-state-subscriptions": "selected",
    });
    config.tooling.rules["PURITY-001"] = { enabled: false, severity: null, exceptions: [], options: {} };
    fs.writeFileSync(configPath, JSON.stringify(config));
    const output = [];
    const result = await runRepoAtlas({ root, argv: ["inspect", "src/features/orders/ui/state/selectors", "--format=json"], write() {} });
    expect(result.errors).toEqual([]);
    expect(result.inspection.ruleApplications).toContainEqual(expect.objectContaining({
      ruleId: "PURITY-001", repositoryOwner: { kind: "business-unit", applicationId: "client", unitId: "orders", workspaceId: "client" },
      repositoryScope: { kind: "business-unit", applicationId: "client", unitId: "orders" }, applicability: "applicable", controls: expect.objectContaining({ enabled: false }), execution: { status: "not-run" },
    }));
    await runRepoAtlas({ root, argv: ["inspect", "src/features/orders/ui/state/selectors", "--format=text", "--full"], write: (line) => output.push(line) });
    for (const text of ["Requirement: PURITY-001", "enabled: false", "Decision: ui-state-selectors=directory", "Checks: not run; policies describe declared intent."])
      expect(output[0]).toContain(text);
  });
  it.each([[], ["--format", "json"], ["--format=json"]].map((options) => [options]))("prints the public versioned result as one JSON document: %j", async (options) => {
    const root = fixture();
    const target = "src/features/orders/adapters/api";
    const output = [];
    const before = snapshot(root);
    const writeOutput = vi.fn();

    const result = await runRepoAtlas({ root, argv: ["inspect", target, ...options, "--full"], write: (line) => output.push(line), writeOutput });

    expect(result).toMatchObject({ ok: true, command: "inspect", errors: [], diagnostics: [] });
    expect(output).toHaveLength(1);
    const json = JSON.parse(output[0]);
    expect(json).toEqual(inspectRepositoryPath({ root, target }));
    expect(json).toMatchObject({ apiVersion: "repoatlas.repository-path-inspection/v1", status: "declared",
      owner: { kind: "business-unit", applicationId: "client", unitId: "orders", workspaceId: "client" },
      scope: { kind: "business-unit", applicationId: "client", unitId: "orders" }, analysis: { status: "not-run" } });
    expect(json.context.decisions).toContainEqual(expect.objectContaining({ id: "api-operations", value: "read-write", source: "feature", owner: "orders" }));
    expect(writeOutput).not.toHaveBeenCalled();
    expect(snapshot(root)).toEqual(before);
  });

  it("renders architectural context, provenance, presence and declared policies as text", async () => {
    const root = fixture();
    const output = [];
    const result = await runRepoAtlas({ root, argv: ["inspect", "src/features/orders/adapters/api", "--format=text", "--full"], write: (line) => output.push(line) });
    expect(result.ok).toBe(true);
    expect(output).toHaveLength(1);
    for (const text of ["declared", 'Owner: {"kind":"business-unit","applicationId":"client","unitId":"orders","workspaceId":"client"}',
      'Scope: {"kind":"business-unit","applicationId":"client","unitId":"orders"}', "Profile: react-client@1", "Role: infrastructure",
      "Decision: api-operations=read-write", "Requirement:", "Options: api-operations", "Checks: not run; policies describe declared intent."]) {
      expect(output[0]).toContain(text);
    }
    const styleOutput = [];
    const style = await runRepoAtlas({ root, argv: ["inspect", "src/features/orders/ui/components/View.tsx", "--format=text"], write: (line) => styleOutput.push(line) });
    expect(style.inspection.policy.effects.some(({ effect }) => effect.definitionId === "style-placement")).toBe(true);
  });

  it.each([
    ["src/features/orders/adapters/api/read", "declared"],
    ["src/features/orders/domain/custom.ts", "declared"],
    ["src/features/orders/infrastructure/api", "declared"],
  ])("reports %s as %s without running checks or writing files", async (target, status) => {
    const root = fixture();
    const before = snapshot(root);
    const output = [];
    const result = await runRepoAtlas({ root, argv: ["inspect", target, "--full"], write: (line) => output.push(line) });
    expect(result).toMatchObject({ ok: true, inspection: { status, analysis: { status: "not-run" } } });
    expect(JSON.parse(output[0]).status).toBe(status);
    expect(snapshot(root)).toEqual(before);
  });

  it("returns a configuration error for an entirely unprepared root", async () => {
    const root = temporaryRoot();
    const output = [];
    const result = await runRepoAtlas({ root, argv: ["inspect", "src/api"], write: (line) => output.push(line) });
    expect(result).toMatchObject({ ok: false, errors: [expect.objectContaining({ stage: "configuration" })] });
    expect(JSON.parse(output[0]).errors[0].message).toContain("Repository configuration is missing");
    expect(fs.readdirSync(root)).toEqual([]);
  });

  it.each([1, 3])("returns an unsupported v%s contract without migration", async (version) => {
    const root = fixture();
    const config = explicitFixtureConfig({ architecture: null });
    config.applications.client.architecture = { profile: "feature-layered", version };
    fs.writeFileSync(path.join(root, ".repoatlas/config.yaml"), JSON.stringify(config));
    const before = snapshot(root);
    const result = await runRepoAtlas({ root, argv: ["inspect", "src"], write() {} });
    expect(result.ok).toBe(false);
    expect(result.errors[0].stage).toBe("configuration");
    expect(snapshot(root)).toEqual(before);
    const text = [];
    await runRepoAtlas({ root, argv: ["inspect", "src", "--format=text"], write: (line) => text.push(line) });
    expect(text[0]).toContain("RepoAtlas configuration is invalid");
  });

  it("finds the root configuration and interprets the path from a nested cwd", async () => {
    const root = fixture();
    fs.mkdirSync(path.join(root, ".git"));
    const nested = path.join(root, "src/features/orders");
    const before = snapshot(root);
    const result = await runRepoAtlas({ root: nested, argv: ["inspect", "adapters/api"], write() {} });
    expect(result).toMatchObject({ ok: true, inspection: { root, path: "src/features/orders/adapters/api", status: "declared" } });
    expect(snapshot(root)).toEqual(before);
  });

  it("inspects an explicitly seeded consumer", async () => {
    const root = temporaryRoot();
    await runRepoAtlas({ root, argv: ["seed", "--feature", "orders", "--extension", "backend-integration=true", "--decision", "api-operations=read-write"], write() {} });
    const before = snapshot(root);
    const result = await runRepoAtlas({ root, argv: ["inspect", "client/src/features/orders/infrastructure/api/read"], write() {} });
    expect(result).toMatchObject({ ok: true, inspection: { status: "declared", existence: { exists: true }, node: { presence: "optional" } } });
    expect(snapshot(root)).toEqual(before);
  });

  it.each([[], ["src", "extra"], ["--unknown"]].map((options) => [options]))("rejects invalid arguments before writing: %j", async (options) => {
    const root = temporaryRoot();
    await expect(runRepoAtlas({ root, argv: ["inspect", ...options], write() {} })).rejects.toThrow(/Usage: repoatlas inspect <path>/);
    expect(fs.readdirSync(root)).toEqual([]);
  });

  it.each(["outside", "symlink", "yaml"])("returns structured refusal/error and a failing executable status for %s", async (scenario) => {
    const root = fixture();
    let target = "../outside";
    if (scenario === "symlink") {
      fs.symlinkSync(os.tmpdir(), path.join(root, "linked"));
      target = "linked/missing";
    } else if (scenario === "yaml") {
      fs.writeFileSync(path.join(root, ".repoatlas/config.yaml"), "paths: [");
      target = "src";
    }
    const output = [];
    const result = await runRepoAtlas({ root, argv: ["inspect", target], write: (line) => output.push(line) });
    expect(result.ok).toBe(false);
    expect(output).toHaveLength(1);
    expect(JSON.parse(output[0]).errors).toMatchObject([{ stage: scenario === "yaml" ? "configuration" : "inspection" }]);
    const processResult = spawnSync(process.execPath, [cliPath, "inspect", target, "--format", "json"], { cwd: root, encoding: "utf8" });
    expect(processResult.status).toBe(1);
    expect(processResult.stderr).toBe("");
    expect(JSON.parse(processResult.stdout).errors).toEqual(result.errors);
  });

  it("returns exit status 0 and one JSON document for a successful executable query", () => {
    const root = fixture();
    const before = snapshot(root);
    const result = spawnSync(process.execPath, [cliPath, "inspect", "src/features/orders/adapters/api", "--full"], { cwd: root, encoding: "utf8" });
    expect(result.status).toBe(0);
    expect(result.stderr).toBe("");
    expect(JSON.parse(result.stdout)).toMatchObject({ apiVersion: "repoatlas.repository-path-inspection/v1", status: "declared" });
    expect(snapshot(root)).toEqual(before);
  });
});
