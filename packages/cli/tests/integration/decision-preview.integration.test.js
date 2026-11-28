/*
 * @scenario-id repoatlas-cli-decision-preview
 * @targets package:cli
 * @scenario returns a complete JSON candidate and text summary without writes or extension execution
 * @flow Invoke the RepoAtlas CLI → pass arguments with a temporary repository → inspect output or filesystem changes.
 * @expect The CLI satisfies this scenario: returns a complete JSON candidate and text summary without writes or extension execution
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { runRepoAtlas } from "@cli/run-cli.js";
import { explicitFixtureConfig } from "../../../analyzer/tests/support/explicit-fixture-config.js";

const roots = [];
afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));
function fixture({ decisions = { "ui-state-selectors": "colocated" } } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-decision-preview-"));
  roots.push(root);
  fs.mkdirSync(path.join(root, ".repoatlas"));
  fs.mkdirSync(path.join(root, "src/features/orders"), { recursive: true });
  fs.writeFileSync(path.join(root, ".repoatlas/config.yaml"), JSON.stringify(explicitFixtureConfig({ paths: { source: "src", features: "src/features", packages: null, tests: null }, architecture: { features: { orders: { extensions: { "ui-state": true }, decisions } } } }, { featureNames: ["orders", "billing"] })));
  fs.writeFileSync(path.join(root, ".repoatlas/index.js"), 'throw new Error("Preview must not execute repository code");');
  return root;
}
describe("options decision preview", () => {
  it("returns a complete JSON candidate and text summary without writes or extension execution", async () => {
    const root = fixture({ decisions: { "ui-state-engine": "zustand", "ui-state-binding": "hooks", "ui-state-access": "actions", "ui-state-selectors": "colocated" } });
    const config = fs.readFileSync(path.join(root, ".repoatlas/config.yaml"), "utf8");
    const output = [];
    const argv = ["options", "src/features/orders", "--decision", "ui-state-selectors", "--value", "directory"];
    const result = await runRepoAtlas({ root, argv: [...argv, "--format=json", "--full"], write: (text) => output.push(text) });
    expect(result.ok).toBe(true);
    const preview = JSON.parse(output.join(""));
    expect(preview).toMatchObject({ apiVersion: "repoatlas.decision-preview/v1", execution: { status: "not-run" },
      request: { owner: "orders", scope: "feature" }, candidate: { catalogVersion: 1,
        applications: { client: { architecture: { features: { orders: { decisions: { "ui-state-selectors": "directory" } } } } } } } });
    for (const ruleId of ["BOUNDARY-031", "PURITY-001", "PURITY-002", "STATE-010"]) {
      expect(preview.applications.enable).toContainEqual(expect.objectContaining({ ruleId, owner: "orders", execution: { status: "not-run" } }));
    }
    expect(JSON.stringify(preview.applications)).not.toContain("ARCH-029");
    const text = [];
    await runRepoAtlas({ root, argv: [...argv, "--format=text"], write: (value) => text.push(value) });
    expect(text.join("\n")).toContain("Enables requirements:");
    for (const ruleId of ["BOUNDARY-031", "PURITY-001", "PURITY-002", "STATE-010"]) expect(text.join("\n")).toContain(ruleId);
    expect(JSON.stringify(preview.applications)).not.toContain("ARCH-030");
    expect(fs.readFileSync(path.join(root, ".repoatlas/config.yaml"), "utf8")).toBe(config);
    expect(fs.readdirSync(path.join(root, ".repoatlas")).sort()).toEqual(["config.yaml", "index.js"]);
  });
  it("preserves independent controls while previewing all three selector obligations without execution", async () => {
    const root = fixture();
    const configPath = path.join(root, ".repoatlas/config.yaml");
    const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
    const controls = {
      "BOUNDARY-031": { enabled: false },
      "PURITY-001": { severity: "info" },
      "PURITY-002": { exceptions: ["src/features/orders/ui/state/selectors/legacy.js"] },
    };
    for (const [ruleId, control] of Object.entries(controls)) {
      config.tooling.rules[ruleId] = { enabled: true, severity: null, exceptions: [], options: {}, ...control };
    }
    fs.writeFileSync(configPath, JSON.stringify(config));
    const before = fs.readFileSync(configPath, "utf8");
    const result = await runRepoAtlas({ root, argv: ["options", "src/features/orders", "--decision=ui-state-selectors", "--value=directory", "--format=json"], write() {} });
    expect(result.ok).toBe(true);
    expect(result.preview.execution).toEqual({ status: "not-run" });
    for (const [ruleId, control] of Object.entries(controls)) {
      expect(result.preview.applications.enable).toContainEqual(expect.objectContaining({ ruleId, controls: expect.objectContaining(control), execution: { status: "not-run" } }));
      expect(result.preview.candidate.tooling.rules[ruleId]).toMatchObject(control);
    }
    expect(fs.readFileSync(configPath, "utf8")).toBe(before);
    expect(fs.readdirSync(path.join(root, ".repoatlas")).sort()).toEqual(["config.yaml", "index.js"]);
  });
  it("disables only the raw-write prohibition when actions changes to direct", async () => {
    const root = fixture({ decisions: { "ui-state-engine": "zustand", "ui-state-binding": "hooks", "ui-state-access": "actions", "ui-state-selectors": "colocated" } });
    const configPath = path.join(root, ".repoatlas/config.yaml");
    const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
    const controls = {
      "STATE-009": { severity: "warning", exceptions: ["src/features/orders/ui/components/legacy.tsx"] },
      "STATE-010": { enabled: false },
      "STATE-012": { severity: "info" },
    };
    for (const [ruleId, control] of Object.entries(controls)) {
      config.tooling.rules[ruleId] = { enabled: true, severity: null, exceptions: [], options: {}, ...control };
    }
    fs.writeFileSync(configPath, JSON.stringify(config));
    const before = fs.readFileSync(configPath, "utf8");
    const result = await runRepoAtlas({ root, argv: ["options", "src/features/orders", "--decision=ui-state-access", "--value=direct", "--format=json"], write() {} });
    expect(result.ok).toBe(true);
    expect(result.preview.requirements.disable.map(({ ruleId }) => ruleId)).toEqual(["STATE-009"]);
    expect(result.preview.requirements.disable[0]).toMatchObject({ controls: { severity: "warning", exceptions: ["src/features/orders/ui/components/legacy.tsx"] }, execution: { status: "not-run" } });
    for (const ruleId of Object.keys(controls)) expect(result.preview.candidate.tooling.rules[ruleId]).toMatchObject(controls[ruleId]);
    expect(fs.readFileSync(configPath, "utf8")).toBe(before);
  });
  it("enables only the hook-local-state requirement for the components-only choice", async () => {
    const root = fixture({ decisions: { "ui-local-state": "components-and-hooks" } });
    const result = await runRepoAtlas({ root, argv: ["options", "src/features/orders", "--decision=ui-local-state", "--value=components", "--format=json"], write() {} });
    expect(result.ok).toBe(true);
    expect(result.preview.requirements.enable.map(({ ruleId }) => ruleId)).toEqual(["STATE-012"]);
    expect(result.preview.requirements.disable).toEqual([]);
  });
  it("inspects each migrated state requirement by its stable public ID", async () => {
    const root = fixture();
    for (const ruleId of ["STATE-009", "STATE-010", "STATE-012"]) {
      const output = [];
      const result = await runRepoAtlas({ root, argv: ["inspect-rule", ruleId, "--full"], write: (line) => output.push(line) });
      expect(result.ok).toBe(true);
      expect(JSON.parse(output.join(""))).toMatchObject({ apiVersion: "repoatlas.rule-inspection/v4", rule: { id: ruleId, kind: "rule" } });
    }
  });
  it("returns structural errors for unknown candidates", async () => {
    const output = [];
    const result = await runRepoAtlas({ root: fixture(), argv: ["options", "src/features/orders", "--decision=ui-state-selectors", "--value=unknown", "--format=json"], write: (text) => output.push(text) });
    expect(result.ok).toBe(false);
    expect(JSON.parse(output.join(""))).toMatchObject({ status: "unresolved", candidate: null, conflicts: [{ code: "unknown-value", choices: expect.any(Array) }] });
  });
  it("requires a feature path instead of assigning an arbitrary owner", async () => {
    const root = fixture();
    fs.mkdirSync(path.join(root, "src/features/billing"));
    const output = [];
    const result = await runRepoAtlas({ root, argv: ["options", "src/features", "--decision=ui-state-selectors", "--value=directory", "--format=text"], write: (line) => output.push(line) });
    expect(result).toMatchObject({ ok: false, preview: { status: "unresolved", outcome: "unresolved", candidate: null, conflicts: [{ code: "feature-required" }] } });
    expect(output[0]).toContain("Owner: unresolved");
    expect(output[0]).toContain("Conflict feature-required: Choose a feature path");
    expect(output[0]).toContain("a complete requirement difference is unavailable");
  });
  it("exits nonzero for an unresolved JSON candidate", () => {
    const result = spawnSync(process.execPath, [fileURLToPath(new URL("../../bin/repoatlas.js", import.meta.url)), "options", "src/features/orders", "--decision", "ui-state-selectors", "--value", "unknown", "--format=json"],
      { cwd: fixture(), encoding: "utf8", timeout: 20000 });
    expect(result.error).toBeUndefined();
    expect(result.status).toBe(1);
    expect(JSON.parse(result.stdout)).toMatchObject({ status: "unresolved", conflicts: [{ code: "unknown-value" }] });
  });
  it("requires paired decision/value flags", async () => {
    await expect(runRepoAtlas({ root: fixture(), argv: ["options", "src/features/orders", "--decision", "ui-state-selectors"], write() {} })).rejects.toThrow("both --decision");
  });
  it("includes discovered owners without local configuration in a global preview", async () => {
    const root = fixture();
    fs.mkdirSync(path.join(root, "src/features/billing"));
    const result = await runRepoAtlas({ root, argv: ["options", "src/features/orders", "--decision", "global-state-engine", "--value", "zustand", "--format=json"], write() {} });
    expect(result.preview.status).toBe("ready");
    expect(result.preview.comparedOwners).toEqual(expect.arrayContaining(["repository", "orders", "billing"]));
    expect(result.preview.candidate.applications.client.architecture.features.billing)
      .toEqual(JSON.parse(fs.readFileSync(path.join(root, ".repoatlas/config.yaml"), "utf8")).applications.client.architecture.features.billing);
  });

  it("supports discovery, preview and static inspection and recomputes after a configuration edit", async () => {
    const root = fixture({ decisions: { "ui-state-engine": "zustand", "ui-state-binding": "hooks", "ui-state-access": "actions", "ui-state-selectors": "colocated" } });
    const options = await runRepoAtlas({ root, argv: ["options", "src/features/orders"], write() {} });
    expect(options.inspection.options.decisions.find(({ id }) => id === "ui-state-selectors").options)
      .toContainEqual(expect.objectContaining({ value: "directory", available: true }));
    const argv = ["options", "src/features/orders", "--decision=ui-state-selectors", "--value=directory"];
    const first = await runRepoAtlas({ root, argv, write() {} });
    const application = first.preview.requirements.enable.find(({ ruleId }) => ruleId === "PURITY-001");
    expect(application).toMatchObject({ owner: "orders", scope: "feature", parameters: { engine: "zustand", placement: "directory" }, execution: { status: "not-run" } });
    const rule = await runRepoAtlas({ root, argv: ["inspect-rule", application.ruleId], write() {} });
    expect(rule.inspection.rule.summary).toBe(application.summary);
    expect(rule.inspection.rule).toMatchObject({ id: "PURITY-001", family: "PURITY", subject: expect.any(String), reason: expect.any(String), fix: expect.any(String) });
    const configPath = path.join(root, ".repoatlas/config.yaml");
    const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
    config.applications.client.architecture.features.orders.decisions["ui-state-selectors"] = "directory";
    fs.writeFileSync(configPath, JSON.stringify(config));
    const second = await runRepoAtlas({ root, argv, write() {} });
    expect(second.preview.outcome).toBe("unchanged");
    expect(second.preview.requirements.enable).toEqual([]);
    expect(second.preview.request.fingerprint).not.toBe(first.preview.request.fingerprint);
    const output = [];
    await runRepoAtlas({ root, argv: [...argv, "--format=text"], write: (text) => output.push(text) });
    expect(output[0]).toContain("No configuration or requirement changes.");
  });

  it("shows a disabled control beside the activated requirement and reports global scope in text", async () => {
    const root = fixture();
    const configPath = path.join(root, ".repoatlas/config.yaml");
    const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
    config.tooling.rules["PURITY-001"] = { enabled: false, severity: null, exceptions: [], options: {} };
    fs.writeFileSync(configPath, JSON.stringify(config));
    const output = [];
    await runRepoAtlas({ root, argv: ["options", "src/features/orders", "--decision=ui-state-selectors", "--value=directory", "--format=text"], write: (text) => output.push(text) });
    for (const text of ["Owner: orders", "Scope: feature; module: ui-state", "PURITY-001:", "execution disabled by user", "Parameters:", "Origins:", "Checks: not run. Configuration: not written."])
      expect(output[0]).toContain(text);
    const global = [];
    await runRepoAtlas({ root, argv: ["options", "src/features/orders", "--decision=global-state-engine", "--value=zustand", "--format=text"], write: (text) => global.push(text) });
    expect(global[0]).toContain("Owner: repository");
    expect(global[0]).toContain("Scope: repository; module: global-state");
    expect(global[0]).toContain("Compared owners:");
    expect(global[0]).toContain("accompanying");
  });

  it.each([
    ["--decision=ui-state-selectors", "--decision=ui-state-access", "--value=directory"],
    ["--decision=ui-state-selectors", "--value=directory", "--value=colocated"],
  ])("rejects duplicated preview flags: %j", async (...flags) => {
    await expect(runRepoAtlas({ root: fixture(), argv: ["options", "src/features/orders", ...flags], write() {} })).rejects.toThrow("Duplicate options preview flag");
  });
});
