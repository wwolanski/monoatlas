/*
 * @scenario-id monoatlas-cli-decision-preview
 * @targets package:cli
 * @scenario returns a complete JSON candidate and text summary without writes or extension execution
 * @flow Invoke the MonoAtlas CLI → pass arguments with a temporary repository → inspect output or filesystem changes.
 * @expect The CLI satisfies this scenario: returns a complete JSON candidate and text summary without writes or extension execution
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import { runMonoAtlas } from "#cli/run-cli.js";

import { explicitFixtureConfig } from "../../../../tests/support/explicit-fixture-config.js";

type JsonObject = Record<string, unknown>;

interface RuleApplicationDTO extends JsonObject {
  ruleId: string;
}

const roots: string[] = [];

afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asJsonObject(value: unknown, label = "value"): JsonObject {
  if (!isJsonObject(value)) throw new TypeError(`Expected ${label} to be an object`);
  return value;
}

function objectAt(value: unknown, ...keys: string[]): JsonObject {
  const field = keys.reduce<unknown>((current, key) => asJsonObject(current, key)[key], value);
  return asJsonObject(field, keys.join("."));
}

function arrayAt(value: unknown, ...keys: string[]): unknown[] {
  const field = keys.reduce<unknown>((current, key) => asJsonObject(current, key)[key], value);
  if (!Array.isArray(field)) throw new TypeError(`Expected ${keys.join(".")} to be an array`);
  return field;
}

function ruleApplication(value: unknown): RuleApplicationDTO {
  const application = asJsonObject(value, "rule application");
  if (typeof application.ruleId !== "string") throw new TypeError("Expected rule application to have a ruleId");
  return { ...application, ruleId: application.ruleId };
}

function applicationsAt(value: unknown, ...keys: string[]): RuleApplicationDTO[] {
  return arrayAt(value, ...keys).map(ruleApplication);
}

function parseJsonObject(text: string): JsonObject {
  return asJsonObject(JSON.parse(text) as unknown, "JSON document");
}

function fixture({ decisions = { "ui-state-selectors": "colocated" } }: { decisions?: Record<string, string> } = {}): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-decision-preview-"));
  roots.push(root);
  fs.mkdirSync(path.join(root, ".monoatlas"));
  fs.mkdirSync(path.join(root, "src/features/orders"), { recursive: true });
  const configValue: unknown = explicitFixtureConfig({
    paths: { source: "src", features: "src/features", packages: null, tests: null },
    architecture: { features: { orders: { extensions: { "ui-state": true }, decisions } } },
  }, { featureNames: ["orders", "billing"] });
  const config = asJsonObject(configValue, "fixture config");
  fs.writeFileSync(path.join(root, ".monoatlas/config.yaml"), JSON.stringify(config));
  fs.writeFileSync(path.join(root, ".monoatlas/index.js"), 'throw new Error("Preview must not execute repository code");');
  return root;
}

describe("options decision preview", () => {
  it("returns a complete JSON candidate and text summary without writes or extension execution", async () => {
    const root = fixture({ decisions: { "ui-state-engine": "zustand", "ui-state-binding": "hooks", "ui-state-access": "actions", "ui-state-selectors": "colocated" } });
    const config = fs.readFileSync(path.join(root, ".monoatlas/config.yaml"), "utf8");
    const output: string[] = [];
    const argv = ["options", "src/features/orders", "--decision", "ui-state-selectors", "--value", "directory"];
    const result = await runMonoAtlas({ root, argv: [...argv, "--format=json", "--full"], write: (text) => output.push(text) });
    expect(result.ok).toBe(true);
    const preview = parseJsonObject(output.join(""));
    expect(preview).toMatchObject({ apiVersion: "monoatlas.decision-preview/v1", execution: { status: "not-run" },
      request: { owner: "orders", scope: "feature" }, candidate: { catalogVersion: 1,
        applications: { client: { architecture: { features: { orders: { decisions: { "ui-state-selectors": "directory" } } } } } } } });
    for (const ruleId of ["BOUNDARY-031", "PURITY-001", "PURITY-002", "STATE-010"]) {
      expect(applicationsAt(preview, "applications", "enable")).toContainEqual(expect.objectContaining({ ruleId, owner: "orders", execution: { status: "not-run" } }));
    }
    expect(JSON.stringify(objectAt(preview, "applications"))).not.toContain("ARCH-029");
    const text: string[] = [];
    await runMonoAtlas({ root, argv: [...argv, "--format=text"], write: (value) => text.push(value) });
    expect(text.join("\n")).toContain("Enables requirements:");
    for (const ruleId of ["BOUNDARY-031", "PURITY-001", "PURITY-002", "STATE-010"]) expect(text.join("\n")).toContain(ruleId);
    expect(JSON.stringify(objectAt(preview, "applications"))).not.toContain("ARCH-030");
    expect(fs.readFileSync(path.join(root, ".monoatlas/config.yaml"), "utf8")).toBe(config);
    expect(fs.readdirSync(path.join(root, ".monoatlas")).sort()).toEqual(["config.yaml", "index.js"]);
  });

  it("preserves independent controls while previewing all three selector obligations without execution", async () => {
    const root = fixture();
    const configPath = path.join(root, ".monoatlas/config.yaml");
    const config = parseJsonObject(fs.readFileSync(configPath, "utf8"));
    const controls = {
      "BOUNDARY-031": { enabled: false },
      "PURITY-001": { severity: "info" },
      "PURITY-002": { exceptions: ["src/features/orders/ui/state/selectors/legacy.js"] },
    };
    const rules = objectAt(config, "tooling", "rules");
    for (const [ruleId, control] of Object.entries(controls)) {
      rules[ruleId] = { enabled: true, severity: null, exceptions: [], options: {}, ...control };
    }
    fs.writeFileSync(configPath, JSON.stringify(config));
    const before = fs.readFileSync(configPath, "utf8");
    const result = await runMonoAtlas({ root, argv: ["options", "src/features/orders", "--decision=ui-state-selectors", "--value=directory", "--format=json"], write() {} });
    expect(result.ok).toBe(true);
    expect(objectAt(result, "preview", "execution")).toEqual({ status: "not-run" });
    for (const [ruleId, control] of Object.entries(controls)) {
      expect(applicationsAt(result, "preview", "applications", "enable")).toContainEqual(expect.objectContaining({ ruleId, controls: expect.objectContaining(control), execution: { status: "not-run" } }));
      expect(objectAt(result, "preview", "candidate", "tooling", "rules")[ruleId]).toMatchObject(control);
    }
    expect(fs.readFileSync(configPath, "utf8")).toBe(before);
    expect(fs.readdirSync(path.join(root, ".monoatlas")).sort()).toEqual(["config.yaml", "index.js"]);
  });

  it("disables only the raw-write prohibition when actions changes to direct", async () => {
    const root = fixture({ decisions: { "ui-state-engine": "zustand", "ui-state-binding": "hooks", "ui-state-access": "actions", "ui-state-selectors": "colocated" } });
    const configPath = path.join(root, ".monoatlas/config.yaml");
    const config = parseJsonObject(fs.readFileSync(configPath, "utf8"));
    const controls: Record<string, JsonObject> = {
      "STATE-009": { severity: "warning", exceptions: ["src/features/orders/ui/components/legacy.tsx"] },
      "STATE-010": { enabled: false },
      "STATE-012": { severity: "info" },
    };
    const rules = objectAt(config, "tooling", "rules");
    for (const [ruleId, control] of Object.entries(controls)) {
      rules[ruleId] = { enabled: true, severity: null, exceptions: [], options: {}, ...control };
    }
    fs.writeFileSync(configPath, JSON.stringify(config));
    const before = fs.readFileSync(configPath, "utf8");
    const result = await runMonoAtlas({ root, argv: ["options", "src/features/orders", "--decision=ui-state-access", "--value=direct", "--format=json"], write() {} });
    expect(result.ok).toBe(true);
    const disable = applicationsAt(result, "preview", "requirements", "disable");
    expect(disable.map(({ ruleId }) => ruleId)).toEqual(["STATE-009"]);
    expect(disable[0]).toMatchObject({ controls: { severity: "warning", exceptions: ["src/features/orders/ui/components/legacy.tsx"] }, execution: { status: "not-run" } });
    const candidateRules = objectAt(result, "preview", "candidate", "tooling", "rules");
    for (const ruleId of Object.keys(controls)) expect(candidateRules[ruleId]).toMatchObject(controls[ruleId]);
    expect(fs.readFileSync(configPath, "utf8")).toBe(before);
  });

  it("enables only the hook-local-state requirement for the components-only choice", async () => {
    const root = fixture({ decisions: { "ui-local-state": "components-and-hooks" } });
    const result = await runMonoAtlas({ root, argv: ["options", "src/features/orders", "--decision=ui-local-state", "--value=components", "--format=json"], write() {} });
    expect(result.ok).toBe(true);
    expect(applicationsAt(result, "preview", "requirements", "enable").map(({ ruleId }) => ruleId)).toEqual(["STATE-012"]);
    expect(arrayAt(result, "preview", "requirements", "disable")).toEqual([]);
  });

  it("inspects each migrated state requirement by its stable public ID", async () => {
    const root = fixture();
    for (const ruleId of ["STATE-009", "STATE-010", "STATE-012"]) {
      const output: string[] = [];
      const result = await runMonoAtlas({ root, argv: ["inspect-rule", ruleId, "--full"], write: (line) => output.push(line) });
      expect(result.ok).toBe(true);
      expect(parseJsonObject(output.join(""))).toMatchObject({ apiVersion: "monoatlas.rule-inspection/v4", rule: { id: ruleId, kind: "rule" } });
    }
  });

  it("returns structural errors for unknown candidates", async () => {
    const output: string[] = [];
    const result = await runMonoAtlas({ root: fixture(), argv: ["options", "src/features/orders", "--decision=ui-state-selectors", "--value=unknown", "--format=json"], write: (text) => output.push(text) });
    expect(result.ok).toBe(false);
    expect(parseJsonObject(output.join(""))).toMatchObject({ status: "unresolved", candidate: null, conflicts: [{ code: "unknown-value", choices: expect.any(Array) }] });
  });

  it("requires a feature path instead of assigning an arbitrary owner", async () => {
    const root = fixture();
    fs.mkdirSync(path.join(root, "src/features/billing"));
    const output: string[] = [];
    const result = await runMonoAtlas({ root, argv: ["options", "src/features", "--decision=ui-state-selectors", "--value=directory", "--format=text"], write: (line) => output.push(line) });
    expect(result).toMatchObject({ ok: false, preview: { status: "unresolved", outcome: "unresolved", candidate: null, conflicts: [{ code: "feature-required" }] } });
    expect(output[0]).toContain("Owner: unresolved");
    expect(output[0]).toContain("Conflict feature-required: Choose a feature path");
    expect(output[0]).toContain("a complete requirement difference is unavailable");
  });

  it("exits nonzero for an unresolved JSON candidate", () => {
    const result = spawnSync(process.execPath, [fileURLToPath(new URL("../../bin/matlas.js", import.meta.url)), "options", "src/features/orders", "--decision", "ui-state-selectors", "--value", "unknown", "--format=json"],
      { cwd: fixture(), encoding: "utf8", timeout: 20000 });
    expect(result.error).toBeUndefined();
    expect(result.status).toBe(1);
    if (typeof result.stdout !== "string") throw new TypeError("Expected CLI stdout to be text");
    expect(parseJsonObject(result.stdout)).toMatchObject({ status: "unresolved", conflicts: [{ code: "unknown-value" }] });
  });

  it("requires paired decision/value flags", async () => {
    await expect(runMonoAtlas({ root: fixture(), argv: ["options", "src/features/orders", "--decision", "ui-state-selectors"], write() {} })).rejects.toThrow("both --decision");
  });

  it("includes discovered owners without local configuration in a global preview", async () => {
    const root = fixture();
    fs.mkdirSync(path.join(root, "src/features/billing"));
    const result = await runMonoAtlas({ root, argv: ["options", "src/features/orders", "--decision", "global-state-engine", "--value", "zustand", "--format=json"], write() {} });
    expect(objectAt(result, "preview").status).toBe("ready");
    expect(objectAt(result, "preview").comparedOwners).toEqual(expect.arrayContaining(["repository", "orders", "billing"]));
    const candidateBilling = objectAt(result, "preview", "candidate", "applications", "client", "architecture", "features", "billing");
    const sourceConfig = parseJsonObject(fs.readFileSync(path.join(root, ".monoatlas/config.yaml"), "utf8"));
    expect(candidateBilling).toEqual(objectAt(sourceConfig, "applications", "client", "architecture", "features", "billing"));
  });

  it("supports discovery, preview and static inspection and recomputes after a configuration edit", async () => {
    const root = fixture({ decisions: { "ui-state-engine": "zustand", "ui-state-binding": "hooks", "ui-state-access": "actions", "ui-state-selectors": "colocated" } });
    const options = await runMonoAtlas({ root, argv: ["options", "src/features/orders"], write() {} });
    const decisions = arrayAt(objectAt(options, "inspection", "options"), "decisions").map((value) => asJsonObject(value, "decision"));
    const selectors = decisions.find(({ id }) => id === "ui-state-selectors");
    if (selectors === undefined) throw new TypeError("Expected ui-state-selectors decision in inspection");
    expect(arrayAt(selectors, "options")).toContainEqual(expect.objectContaining({ value: "directory", available: true }));
    const argv = ["options", "src/features/orders", "--decision=ui-state-selectors", "--value=directory"];
    const first = await runMonoAtlas({ root, argv, write() {} });
    const application = applicationsAt(first, "preview", "requirements", "enable").find(({ ruleId }) => ruleId === "PURITY-001");
    if (application === undefined) throw new TypeError("Expected PURITY-001 requirement in preview");
    expect(application).toMatchObject({ owner: "orders", scope: "feature", parameters: { engine: "zustand", placement: "directory" }, execution: { status: "not-run" } });
    const rule = await runMonoAtlas({ root, argv: ["inspect-rule", application.ruleId], write() {} });
    expect(objectAt(rule, "inspection", "rule").summary).toBe(application.summary);
    expect(objectAt(rule, "inspection", "rule")).toMatchObject({ id: "PURITY-001", family: "PURITY", subject: expect.any(String), reason: expect.any(String), fix: expect.any(String) });
    const configPath = path.join(root, ".monoatlas/config.yaml");
    const config = parseJsonObject(fs.readFileSync(configPath, "utf8"));
    objectAt(config, "applications", "client", "architecture", "features", "orders", "decisions")["ui-state-selectors"] = "directory";
    fs.writeFileSync(configPath, JSON.stringify(config));
    const second = await runMonoAtlas({ root, argv, write() {} });
    expect(objectAt(second, "preview").outcome).toBe("unchanged");
    expect(arrayAt(second, "preview", "requirements", "enable")).toEqual([]);
    expect(objectAt(second, "preview", "request").fingerprint).not.toBe(objectAt(first, "preview", "request").fingerprint);
    const output: string[] = [];
    await runMonoAtlas({ root, argv: [...argv, "--format=text"], write: (text) => output.push(text) });
    expect(output[0]).toContain("No configuration or requirement changes.");
  });

  it("shows a disabled control beside the activated requirement and reports global scope in text", async () => {
    const root = fixture();
    const configPath = path.join(root, ".monoatlas/config.yaml");
    const config = parseJsonObject(fs.readFileSync(configPath, "utf8"));
    objectAt(config, "tooling", "rules")["PURITY-001"] = { enabled: false, severity: null, exceptions: [], options: {} };
    fs.writeFileSync(configPath, JSON.stringify(config));
    const output: string[] = [];
    await runMonoAtlas({ root, argv: ["options", "src/features/orders", "--decision=ui-state-selectors", "--value=directory", "--format=text"], write: (text) => output.push(text) });
    for (const text of ["Owner: orders", "Scope: feature; module: ui-state", "PURITY-001:", "execution disabled by user", "Parameters:", "Origins:", "Checks: not run. Configuration: not written."])
      expect(output[0]).toContain(text);
    const global: string[] = [];
    await runMonoAtlas({ root, argv: ["options", "src/features/orders", "--decision=global-state-engine", "--value=zustand", "--format=text"], write: (text) => global.push(text) });
    expect(global[0]).toContain("Owner: repository");
    expect(global[0]).toContain("Scope: repository; module: global-state");
    expect(global[0]).toContain("Compared owners:");
    expect(global[0]).toContain("accompanying");
  });

  it.each([
    ["--decision=ui-state-selectors", "--decision=ui-state-access", "--value=directory"],
    ["--decision=ui-state-selectors", "--value=directory", "--value=colocated"],
  ])("rejects duplicated preview flags: %j", async (...flags) => {
    await expect(runMonoAtlas({ root: fixture(), argv: ["options", "src/features/orders", ...flags], write() {} })).rejects.toThrow("Duplicate options preview flag");
  });
});
