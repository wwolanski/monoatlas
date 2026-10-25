import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { runRepoAtlas } from "@cli/run-cli.js";
import { explicitFixtureConfig } from "../../analyzer/tests/support/explicit-fixture-config.js";

const roots = [];
afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-decision-preview-"));
  roots.push(root);
  fs.mkdirSync(path.join(root, ".repoatlas"));
  fs.mkdirSync(path.join(root, "src/features/orders"), { recursive: true });
  fs.writeFileSync(path.join(root, ".repoatlas/config.yaml"), JSON.stringify(explicitFixtureConfig({ paths: { source: "src", features: "src/features", packages: null, tests: null }, architecture: { features: { orders: { extensions: { "ui-state": true }, decisions: { "ui-state-selectors": "colocated" } } } } }, { featureNames: ["orders"] })));
  fs.writeFileSync(path.join(root, ".repoatlas/index.js"), 'throw new Error("Preview must not execute repository code");');
  return root;
}
describe("options decision preview", () => {
  it("returns a complete JSON candidate and text summary without writes or extension execution", async () => {
    const root = fixture();
    const config = fs.readFileSync(path.join(root, ".repoatlas/config.yaml"), "utf8");
    const output = [];
    const argv = ["options", "src/features/orders", "--decision", "ui-state-selectors", "--value", "directory"];
    const result = await runRepoAtlas({ root, argv: [...argv, "--format=json"], write: (text) => output.push(text) });
    expect(result.ok).toBe(true);
    const preview = JSON.parse(output.join(""));
    expect(preview).toMatchObject({ apiVersion: "repoatlas.decision-preview/v1", execution: { status: "not-run" },
      request: { owner: "orders", scope: "feature" }, candidate: { architecture: { features: { orders: { decisions: { "ui-state-selectors": "directory" } } } } } });
    for (const ruleId of ["BOUNDARY-031", "PURITY-001", "PURITY-002"]) {
      expect(preview.applications.enable).toContainEqual(expect.objectContaining({ ruleId, owner: "orders", execution: { status: "not-run" } }));
    }
    expect(JSON.stringify(preview.applications)).not.toContain("ARCH-029");
    const text = [];
    await runRepoAtlas({ root, argv: [...argv, "--format=text"], write: (value) => text.push(value) });
    expect(text.join("\n")).toContain("Enables requirements:");
    for (const ruleId of ["BOUNDARY-031", "PURITY-001", "PURITY-002"]) expect(text.join("\n")).toContain(ruleId);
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
      config.rules[ruleId] = { enabled: true, severity: null, exceptions: [], options: {}, ...control };
    }
    fs.writeFileSync(configPath, JSON.stringify(config));
    const before = fs.readFileSync(configPath, "utf8");
    const result = await runRepoAtlas({ root, argv: ["options", "src/features/orders", "--decision=ui-state-selectors", "--value=directory", "--format=json"], write() {} });
    expect(result.ok).toBe(true);
    expect(result.preview.execution).toEqual({ status: "not-run" });
    for (const [ruleId, control] of Object.entries(controls)) {
      expect(result.preview.applications.enable).toContainEqual(expect.objectContaining({ ruleId, controls: expect.objectContaining(control), execution: { status: "not-run" } }));
      expect(result.preview.candidate.rules[ruleId]).toMatchObject(control);
    }
    expect(fs.readFileSync(configPath, "utf8")).toBe(before);
    expect(fs.readdirSync(path.join(root, ".repoatlas")).sort()).toEqual(["config.yaml", "index.js"]);
  });
  it("returns structural errors for unknown candidates", async () => {
    const output = [];
    const result = await runRepoAtlas({ root: fixture(), argv: ["options", "src/features/orders", "--decision=ui-state-selectors", "--value=unknown", "--format=json"], write: (text) => output.push(text) });
    expect(result.ok).toBe(false);
    expect(JSON.parse(output.join(""))).toMatchObject({ status: "unresolved", candidate: null, conflicts: [{ code: "unknown-value", choices: expect.any(Array) }] });
  });
  it("exits nonzero for an unresolved JSON candidate", () => {
    const result = spawnSync(process.execPath, [fileURLToPath(new URL("../bin/repoatlas.js", import.meta.url)), "options", "src/features/orders", "--decision", "ui-state-selectors", "--value", "unknown", "--format=json"],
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
    expect(result.preview.candidate.architecture.features).not.toHaveProperty("billing");
  });
});
