/*
 * @scenario-id monoatlas-analyzer-analysis-inspect-repository-path
 * @targets package:analyzer
 * @scenario returns effective parameters and their real feature origins independently of execution coverage
 * @flow Read a configured repository → run analyzer stages → inspect diagnostics and execution evidence.
 * @expect The analyzer reports the verified result: returns effective parameters and their real feature origins independently of execution coverage
 */

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { inspectRepositoryPath } from "@monoatlas/analyzer";
import { createReferenceArchitecture, getNodeInspection } from "@monoatlas/analyzer/architecture";

import { explicitFixtureConfig } from "../../../../../tests/support/explicit-fixture-config.js";

const roots: string[] = [];
function temporaryRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-inspection-"));
  roots.push(root);
  return root;
}
function fixture() {
  const root = temporaryRoot();
  const config = explicitFixtureConfig({
    paths: { source: "client/src", features: "client/src/features", packages: null, tests: null, tsconfig: null },
    architecture: { profile: "feature-layered", version: 2, layers: { infrastructure: "adapters", ui: "ui" },
      extensions: { "backend-integration": true },
      features: { orders: { decisions: { "api-operations": "read-write", "api-contracts": "dto" } } } },
  }, { featureNames: ["orders", "billing"] });
  fs.mkdirSync(path.join(root, ".monoatlas"));
  fs.writeFileSync(path.join(root, ".monoatlas/config.yaml"), JSON.stringify(config));
  fs.writeFileSync(path.join(root, ".monoatlas/index.js"), 'throw new Error("Inspection must not execute repository code");\n');
  for (const directory of ["orders/adapters/api/read", "orders/domain", "billing/adapters/api"]) {
    fs.mkdirSync(path.join(root, "client/src/features", directory), { recursive: true });
  }
  const architecture = config.applications.client.architecture;
  assert.ok(architecture && "features" in architecture);
  return { root, config, architecture };
}
function symlinkRoot(root: string) {
  const alias = `${root}-alias`;
  roots.push(alias);
  fs.symlinkSync(root, alias, "dir");
  return alias;
}
function snapshot(root: string) {
  return fs.readdirSync(root, { recursive: true, withFileTypes: true }).map((entry) => {
    const absolute = path.join(entry.parentPath, entry.name);
    return [path.relative(root, absolute), entry.isDirectory() ? "directory" : fs.readFileSync(absolute).toString("base64")];
  }).sort(([a], [b]) => a.localeCompare(b));
}
afterEach(() => {
  vi.restoreAllMocks();
  roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true }));
});

describe("public repository path inspection", () => {
  it("reports Git exclusion and tracked-file visibility independently of existence", () => {
    const { root } = fixture();
    execFileSync("git", ["init", "-q"], { cwd: root });
    fs.writeFileSync(path.join(root, ".gitignore"), "*.generated.ts\n");
    const excludedPath = "client/src/features/orders/ui/generated.generated.ts";
    fs.mkdirSync(path.dirname(path.join(root, excludedPath)), { recursive: true });
    fs.writeFileSync(path.join(root, excludedPath), "export {};\n");
    const excluded = inspectRepositoryPath({ root, target: excludedPath });
    expect(excluded.existence).toMatchObject({ exists: true, kind: "file" });
    expect(excluded.fileSelection).toMatchObject({ visible: false, tracked: false, reason: "gitignore",
      rule: { line: 1, pattern: "*.generated.ts" } });

    execFileSync("git", ["add", "-f", excludedPath], { cwd: root });
    const tracked = inspectRepositoryPath({ root, target: excludedPath });
    expect(tracked.fileSelection).toMatchObject({ visible: true, tracked: true, reason: "tracked" });
  });

  it("honors respectGitignore false while keeping tooling.ignores active", () => {
    const { root, config } = fixture();
    execFileSync("git", ["init", "-q"], { cwd: root });
    fs.writeFileSync(path.join(root, ".gitignore"), "src/ignored.ts\n");
    const target = "client/src/features/orders/ui/ignored.ts";
    fs.mkdirSync(path.dirname(path.join(root, target)), { recursive: true });
    fs.writeFileSync(path.join(root, target), "export {};\n");
    config.tooling.respectGitignore = false;
    config.tooling.ignores = [target];
    fs.writeFileSync(path.join(root, ".monoatlas/config.yaml"), JSON.stringify(config));

    expect(inspectRepositoryPath({ root, target }).fileSelection).toMatchObject({ visible: false, tracked: null,
      reason: "configured-ignore" });
    config.tooling.ignores = [];
    fs.writeFileSync(path.join(root, ".monoatlas/config.yaml"), JSON.stringify(config));
    expect(inspectRepositoryPath({ root, target }).fileSelection).toMatchObject({ visible: true, reason: "disabled" });
  });

  it("returns effective parameters and their real feature origins independently of execution coverage", () => {
    const { root, config, architecture } = fixture();
    architecture.features.orders.decisions["ui-hooks"] = "directory";
    architecture.features.orders.decisions["ui-local-state"] = "components-and-hooks";
    config.tooling.rules["STATE-011"] = { enabled: false, severity: null, exceptions: [], options: {} };
    fs.writeFileSync(path.join(root, ".monoatlas/config.yaml"), JSON.stringify(config));
    const target = "client/src/features/orders/ui/components/View.tsx";
    fs.mkdirSync(path.dirname(path.join(root, target)), { recursive: true });
    fs.writeFileSync(path.join(root, target), "export {};\n");
    const before = snapshot(root);
    const result = inspectRepositoryPath({ root, target });
    assert.ok(result.policy);
    const local = result.policy.effects.find(({ effect }) => effect.definitionId === "ui-local-state");
    assert.ok(local);
    expect(local).toMatchObject({ effect: { parameters: { hooks: "directory" }, owner: "orders" },
      evaluation: { permission: "conditional" }, execution: null });
    expect(local.effect.origins).toContainEqual(expect.objectContaining({ parameter: "hooks", purpose: "establishment",
      decision: expect.objectContaining({ id: "ui-hooks", source: "feature", owner: "orders" }) }));
    expect(local.coverage).toContainEqual(expect.objectContaining({ ruleId: "STATE-011", status: "disabled" }));
    expect(result.policy.controls.find(({ ruleId }) => ruleId === "STATE-011")).toMatchObject({
      coverage: { status: "disabled" }, execution: null,
    });
    expect(result.policy.effects.every(({ execution }) => execution === null)).toBe(true);
    expect(result.analysis.status).toBe("not-run");
    expect(snapshot(root)).toEqual(before);
    expect(JSON.parse(JSON.stringify(result))).toEqual(result);
  });

  it("keeps sibling UI effects and repository paths outside the selected feature's ownership", () => {
    const { root, config, architecture } = fixture();
    architecture.features.orders.decisions["ui-local-state"] = "components-and-hooks";
    architecture.features.billing.decisions["ui-local-state"] = "components";
    fs.writeFileSync(path.join(root, ".monoatlas/config.yaml"), JSON.stringify(config));
    const orders = inspectRepositoryPath({ root, target: "client/src/features/orders/ui/components" });
    const billing = inspectRepositoryPath({ root, target: "client/src/features/billing/ui/components" });
    const effect = (result: typeof orders) => {
      const match = result.policy?.effects.find(({ effect }) => effect.definitionId === "ui-local-state");
      assert.ok(match);
      return match.effect;
    };
    expect(effect(orders)).toMatchObject({ owner: "orders", parameters: { hooks: "directory" } });
    expect(effect(billing)).toMatchObject({ owner: "billing", parameters: { hooks: "directory" } });
    expect(effect(orders).instanceId).not.toBe(effect(billing).instanceId);
    expect(effect(orders).parameters).not.toHaveProperty("mode");
    const hookEffect = (result: typeof orders) => result.policy?.effects.find(({ effect }) => effect.definitionId === "ui-hook-local-state");
    expect(hookEffect(orders)).toBeUndefined();
    expect(hookEffect(billing)?.effect).toMatchObject({ owner: "billing", parameters: { mode: "components" } });
    const repository = inspectRepositoryPath({ root, target: "client/src/shared" });
    assert.ok(repository.policy);
    expect(repository.policy.effects.every(({ effect }) => effect.owner === "repository")).toBe(true);
    expect(repository.policy.controls.every(({ effects }) => effects.every(({ effect }) => effect.scope === "repository" && effect.owner === "repository"))).toBe(true);
    expect(repository.policy.controls.map(({ ruleId }) => ruleId)).toEqual(expect.arrayContaining(["STYLE-001", "STYLE-002"]));
    expect(JSON.stringify(repository)).not.toContain('"owner":"example"');
    const unknown = inspectRepositoryPath({ root, target: "client/src/features/orders/misc/api" });
    assert.ok(unknown.policy);
    expect(unknown.policy.status).toBe("unrecognized");
    expect(unknown.policy.effects).toEqual([]);
    expect(unknown.policy.controls).toEqual([]);
  });

  it("exposes local options and honest configuration states without running checks", () => {
    const { root, config } = fixture();
    const target = "client/src/features/orders/adapters/api";
    config.tooling.rules = Object.fromEntries(Object.entries({
      "STRUCTURE-003": false, "STRUCTURE-004": false, "STRUCTURE-005": false,
      "STRUCTURE-006": false, "STRUCTURE-007": false, "PLACEMENT-003": false,
      "BOUNDARY-007": false, "BOUNDARY-009": { exceptions: [target] },
    }).map(([ruleId, value]) => [ruleId, { enabled: typeof value === "boolean" ? value : true,
      severity: null, exceptions: [], options: {}, ...(typeof value === "boolean" ? {} : value) }]));
    config.tooling.tools.eslint.enabled = false;
    fs.writeFileSync(path.join(root, ".monoatlas/config.yaml"), JSON.stringify(explicitFixtureConfig(config, { featureNames: ["orders", "billing"] })));
    const result = inspectRepositoryPath({ root, target });
    assert.ok(result.options && result.coverage);
    expect(result.options).toMatchObject({ apiVersion: "monoatlas.architecture-options/v1", scope: "feature", owner: "orders" });
    expect(result.options.decisions.find((decision) => decision.id === "http-client")?.options.every((option) => !option.available && option.reasons.some((reason) => reason.code === "repository-scope"))).toBe(true);
    expect(result.options.decisions.find((decision) => decision.id === "api-operations")?.options.every((option) => option.available)).toBe(true);
    expect(result.coverage).toMatchObject({ analysis: { status: "not-run" }, scope: { kind: "path", path: target } });
    expect(result.coverage.rules.find((rule) => rule.ruleId === "BOUNDARY-007")?.status).toBe("disabled");
    expect(result.coverage.rules.find((rule) => rule.ruleId === "BOUNDARY-009")?.status).toBe("excepted");
    expect(result.coverage.rules.map((rule) => rule.ruleId)).toContain("BOUNDARY-001");
    // The public entry's re-export restriction does not apply inside an adapter directory.
    expect(result.coverage.rules.find((rule) => rule.ruleId === "API-001")).toMatchObject({ status: "out-of-scope" });
    expect(result.coverage.rules.some((rule) => rule.status === "provider-disabled")).toBe(true);
    expect(result.coverage.rules.some((rule) => rule.status === "passed")).toBe(false);
  });
  it("does not enumerate source trees or discover provider inputs", () => {
    const { root } = fixture();
    const readDirectory = vi.spyOn(fs, "readdirSync").mockImplementation(() => {
      throw new Error("Inspection must not enumerate directories");
    });
    const result = inspectRepositoryPath({ root, target: "client/src/features/orders/adapters/api" });
    expect(result.status).toBe("declared");
    expect(readDirectory).not.toHaveBeenCalled();
  });

  it("keeps the repository root outside application and unit ownership", () => {
    const { root } = fixture();
    const result = inspectRepositoryPath({ root, target: "." });
    expect(result.path).toBe(".");
    expect(result.owner).toEqual({ kind: "repository" });
    expect(result.scope).toEqual({ kind: "repository" });
    expect(result.unitId).toBeNull();
    expect(result.policy).toBeNull();
    expect(result.ruleApplications).toEqual([]);
    expect(JSON.stringify(result)).not.toContain('"owner":"example"');
  });

  it("returns the same node context as the web reference, with local choices and custom layers", () => {
    const { root, architecture } = fixture();
    const before = snapshot(root);
    const target = "client/src/features/orders/adapters/api";
    const reference = createReferenceArchitecture({ architecture,
      paths: { source: "client/src", features: "client/src/features", tests: "client/tests", packages: null },
      featureName: "orders" });
    const node = reference.nodes.find((node) => node.path === target);

    const result = inspectRepositoryPath({ root, target });

    expect(result).toMatchObject({ apiVersion: "monoatlas.repository-path-inspection/v1", root, path: target,
      status: "declared", existence: { exists: true, kind: "directory" }, profile: { id: "react-client", version: 1 },
      owner: { kind: "business-unit", applicationId: "client", unitId: "orders", workspaceId: "client" },
      scope: { kind: "business-unit", applicationId: "client", unitId: "orders" },
      analysis: { status: "not-run" },
    });
    assert.ok(node && result.context && result.node && "provenance" in result.node);
    expect(result.node.path).toEqual(node.path);
    expect(result.context.decisions).toEqual(getNodeInspection(node, reference.decisionRecord, reference.policyBindings, reference.flows).decisions);
    expect(result.context.decisions).toContainEqual(expect.objectContaining({ id: "api-operations", value: "read-write", module: "backend-integration", scope: "feature", owner: "orders", source: "feature" }));
    expect(result.context.decisions).toContainEqual(expect.objectContaining({ id: "http-client", scope: "repository", owner: "repository", affectedModules: expect.arrayContaining(["backend-integration"]) }));
    expect(result.context.policies.length).toBeGreaterThan(0);
    expect(result.node.provenance).toContainEqual(expect.objectContaining({ kind: "extension", id: "backend-integration" }));
    expect(snapshot(root)).toEqual(before);
    expect(inspectRepositoryPath({ root, target })).toEqual(result);
  });

  it("keeps the sibling feature independent of orders overrides", () => {
    const { root } = fixture();
    const orders = inspectRepositoryPath({ root, target: "client/src/features/orders/adapters/api" });
    const billing = inspectRepositoryPath({ root, target: "client/src/features/billing/adapters/api" });

    expect(orders.context?.decisions).toContainEqual(expect.objectContaining({ id: "api-operations", value: "read-write", source: "feature", owner: "orders" }));
    expect(billing.context?.decisions).toContainEqual(expect.objectContaining({ id: "api-operations", value: "flat", source: "feature", owner: "billing" }));
    expect(inspectRepositoryPath({ root, target: "client/src/features/billing/adapters/api/read" }).node).toBeNull();
    expect(inspectRepositoryPath({ root, target: "client/src/features/orders/adapters/api/write" }).node).toMatchObject({ role: "infrastructure", owner: "orders" });
  });

  it("resolves an existing file inside an open boundary to its declared owner", () => {
    const { root } = fixture();
    const target = "client/src/features/orders/domain/subdir/value.ts";
    fs.mkdirSync(path.dirname(path.join(root, target)), { recursive: true });
    fs.writeFileSync(path.join(root, target), "export const value = 1;\n");

    expect(inspectRepositoryPath({ root, target })).toMatchObject({ status: "declared", existence: { exists: true, kind: "file" }, node: { path: "client/src/features/orders/domain", role: "domain" } });
  });

  it("reports missing declared paths without pretending that checks ran or requiring optional base files", () => {
    const { root } = fixture();
    const result = inspectRepositoryPath({ root, target: "client/src/features/orders/adapters/api/dto" });
    expect(result).toMatchObject({ status: "declared", existence: { exists: false, kind: "missing" }, node: { presence: "optional", module: "backend-integration" }, analysis: { status: "not-run" } });
    const base = inspectRepositoryPath({ root, target: "client/src/app/main.ts" });
    expect(base).toMatchObject({ status: "declared", node: { presence: "required", contentKind: "base", required: true } });
  });

  it.each(["client/src/features/orders/infrastructure/api", "client/src/features/orders/misc/api", "client/src/api", "client/src/features/invalid.name", "unknown/api"])("does not guess a role for %s", (target) => {
    const { root } = fixture();
    expect(inspectRepositoryPath({ root, target })).toMatchObject({ status: target === "unknown/api" ? "unmanaged" : "declared", node: null, module: null });
  });

  it("accepts direct files allowed by a closed boundary but not arbitrary nested directories", () => {
    const { root } = fixture();
    const target = "client/src/features/orders/ui/view.tsx";
    fs.mkdirSync(path.dirname(path.join(root, target)), { recursive: true });
    fs.writeFileSync(path.join(root, target), "export {};\n");
    expect(inspectRepositoryPath({ root, target })).toMatchObject({ status: "declared", existence: { exists: true, kind: "file" }, node: null });
    const nested = inspectRepositoryPath({ root, target: "client/src/features/orders/ui/custom/view.tsx" });
    expect(nested).toMatchObject({ status: "declared", node: null });
    expect(nested.policy?.status).toBe("available");
  });

  it("accepts relative and lexical absolute targets through a symlinked repository root", () => {
    const { root } = fixture();
    const alias = symlinkRoot(root);
    const target = "client/src/features/orders/adapters/api";
    const relative = inspectRepositoryPath({ root: alias, target });
    const lexicalAbsolute = inspectRepositoryPath({ root: alias, target: path.join(alias, target) });

    expect(relative).toMatchObject({ root: alias, path: target, status: "declared" });
    expect(lexicalAbsolute).toEqual(relative);
  });

  it("maps canonical absolute targets under a symlinked root to the same repository path", () => {
    const { root } = fixture();
    const alias = symlinkRoot(root);
    const target = "client/src/features/orders/adapters/api";
    const relative = inspectRepositoryPath({ root: alias, target });
    const canonicalAbsolute = inspectRepositoryPath({ root: alias, target: path.join(root, target) });

    expect(canonicalAbsolute).toEqual(relative);
    expect(canonicalAbsolute).toMatchObject({ root: alias, path: target, status: "declared" });
  });

  it("keeps missing declared targets missing through an absolute real-root address", () => {
    const { root } = fixture();
    const alias = symlinkRoot(root);
    const target = "client/src/features/orders/adapters/api/write";
    const result = inspectRepositoryPath({ root: alias, target: path.join(root, target) });

    expect(result).toMatchObject({
      root: alias,
      path: target,
      status: "declared",
      existence: { exists: false, kind: "missing" },
    });
  });

  it("still refuses an interior symlink addressed through the real root", () => {
    const { root } = fixture();
    const alias = symlinkRoot(root);
    const link = path.join(root, "client/src/features/orders/domain/link");
    fs.symlinkSync(path.join(root, "client/src/features/billing"), link, "dir");

    expect(() => inspectRepositoryPath({
      root: alias,
      target: path.join(root, "client/src/features/orders/domain/link/orders"),
    })).toThrow(/symbolic link/);
  });

  it("still refuses an absolute target outside a symlinked repository root", () => {
    const { root } = fixture();
    const alias = symlinkRoot(root);
    const outside = path.join(path.dirname(root), "outside-repository-path");

    expect(() => inspectRepositoryPath({ root: alias, target: outside })).toThrow(/outside repository/);
  });

  it("reports observed kind independently from the declared kind", () => {
    const { root } = fixture();
    fs.mkdirSync(path.join(root, "client/src/features/orders/index.ts"));
    expect(inspectRepositoryPath({ root, target: "client/src/features/orders/index.ts" })).toMatchObject({ status: "declared", existence: { kind: "directory" }, node: { kind: "file" }, analysis: { status: "not-run" } });
  });

  it("does not report a synthetic example feature for a repository location", () => {
    const { root } = fixture();
    const result = inspectRepositoryPath({ root, target: "client/src/app" });
    expect(result.unitId).toBeNull();
    expect(result.module).toBeNull();
    expect(result.context?.decisions.every((entry) => entry.scope === "repository")).toBe(true);
    expect(JSON.stringify(result)).not.toContain('"owner":"example"');
  });

  it.each([
    { configured: false, message: "Repository configuration is missing" },
    { configured: true, message: /incomplete or invalid explicit configuration/ },
  ])("requires a complete configuration before returning an architecture profile (config=$configured)", ({ configured, message }) => {
    const root = temporaryRoot();
    if (configured) {
      fs.mkdirSync(path.join(root, ".monoatlas"));
      fs.writeFileSync(path.join(root, ".monoatlas/config.yaml"), JSON.stringify(explicitFixtureConfig({ architecture: null })));
    }
    const before = snapshot(root);
    expect(() => inspectRepositoryPath({ root, target: "src/api" })).toThrow(message);
    expect(snapshot(root)).toEqual(before);
  });

  it.each([{ version: 1 }, { version: 3 }, { profile: "unknown", version: 9 }])("reports an unsupported contract without migrating it: %j", (architecture) => {
    const root = temporaryRoot();
    fs.mkdirSync(path.join(root, ".monoatlas"));
    const config = explicitFixtureConfig({ architecture: null });
    Object.assign(config.applications.client, { architecture });
    fs.writeFileSync(path.join(root, ".monoatlas/config.yaml"), JSON.stringify(config));
    const before = snapshot(root);
    expect(() => inspectRepositoryPath({ root, target: "client/src/api" })).toThrow(/incomplete or invalid explicit configuration|contains invalid YAML/);
    expect(snapshot(root)).toEqual(before);
  });

  it.each([{ apiStyle: "flat" }, { uiStyle: "split" }, { httpClient: "shared" }])("rejects unversioned legacy architecture fields as invalid configuration: %j", (architecture) => {
    const root = temporaryRoot();
    fs.mkdirSync(path.join(root, ".monoatlas"));
    const config = explicitFixtureConfig({ architecture: null });
    Object.assign(config.applications.client, { architecture });
    fs.writeFileSync(path.join(root, ".monoatlas/config.yaml"), JSON.stringify(config));
    const before = snapshot(root);
    expect(() => inspectRepositoryPath({ root, target: "src/api" })).toThrow(/incomplete or invalid explicit configuration|contains invalid YAML/);
    expect(snapshot(root)).toEqual(before);
  });

  it.each(["paths: [", "tools: { output: { format: yaml } }", "architecture: []", 'architecture: { version: "2" }'])("rejects invalid configuration: %s", (source) => {
    const root = temporaryRoot();
    fs.mkdirSync(path.join(root, ".monoatlas"));
    if (source === "paths: [") fs.writeFileSync(path.join(root, ".monoatlas/config.yaml"), source);
    else {
      const config = explicitFixtureConfig({ architecture: null });
      if (source.startsWith("tools:")) config.tooling.tools.output.format = "yaml";
      else Object.assign(config.applications.client, { architecture: source === "architecture: []" ? [] : { version: "2" } });
      fs.writeFileSync(path.join(root, ".monoatlas/config.yaml"), JSON.stringify(config));
    }
    const before = snapshot(root);
    expect(() => inspectRepositoryPath({ root, target: "src" })).toThrow(/incomplete or invalid explicit configuration|contains invalid YAML/);
    expect(snapshot(root)).toEqual(before);
  });

  it("resolves paths relative to a nested invocation directory and finds the repository config", () => {
    const { root } = fixture();
    fs.mkdirSync(path.join(root, ".git"));
    const nested = path.join(root, "client");
    fs.writeFileSync(path.join(nested, "package.json"), "{}\n");
    const target = "src/features/orders/adapters/api";
    const relative = inspectRepositoryPath({ root: nested, target });
    expect(relative).toEqual(inspectRepositoryPath({ root, target: path.join(nested, target) }));
  });

  it.each(["../outside", "/outside", "../monoatlas-inspection-prefix-neighbor/src"])("refuses a path outside the repository: %s", (target) => {
    const { root } = fixture();
    expect(() => inspectRepositoryPath({ root, target })).toThrow(/outside repository/);
  });

  it.each(["inside", "outside", "dangling", "ancestor"])("refuses %s symlinks without reading their target", (kind) => {
    const { root } = fixture();
    const link = path.join(root, "client/src/features/orders/domain/link");
    fs.symlinkSync(kind === "inside" ? path.join(root, "client/src/features/billing") : kind === "dangling" ? path.join(root, "not-created") : os.tmpdir(), link);
    const target = kind === "ancestor" ? `${link}/missing/child` : link;
    expect(() => inspectRepositoryPath({ root, target })).toThrow(/symbolic link/);
  });

  it("refuses a symlinked configuration before reading external YAML", () => {
    const root = temporaryRoot();
    const external = temporaryRoot();
    fs.writeFileSync(path.join(external, "config.yaml"), "invalid: [");
    fs.symlinkSync(external, path.join(root, ".monoatlas"));
    expect(() => inspectRepositoryPath({ root, target: "src" })).toThrow(/symbolic link/);
  });

  it("rejects non-regular configuration entries before reading them", () => {
    const { root } = fixture();
    const configPath = path.join(root, ".monoatlas/config.yaml");
    const originalLstat = fs.lstatSync;
    vi.spyOn(fs, "lstatSync").mockImplementation((candidate, ...args) => {
      if (candidate === configPath) {
        const stats = originalLstat(configPath);
        stats.isFile = () => false;
        return stats;
      }
      return originalLstat(candidate, ...args);
    });
    const readFile = vi.spyOn(fs, "readFileSync");

    expect(() => inspectRepositoryPath({ root, target: "client/src" })).toThrow(/must be a regular file/);
    expect(readFile).not.toHaveBeenCalled();
  });

  it("distinguishes access errors and invalid path ancestors from missing paths", () => {
    const { root } = fixture();
    const target = "client/src/features/orders/domain/value.ts";
    fs.writeFileSync(path.join(root, target), "");
    expect(() => inspectRepositoryPath({ root, target: `${target}/nested` })).toThrow(/not a directory/);
    const originalStat = fs.lstatSync;
    vi.spyOn(fs, "lstatSync").mockImplementation((candidate, ...args) => {
      if (candidate === path.join(root, target)) throw Object.assign(new Error("permission denied"), { code: "EACCES" });
      return originalStat(candidate, ...args);
    });
    expect(() => inspectRepositoryPath({ root, target })).toThrow(/permission denied/);
  });
});
