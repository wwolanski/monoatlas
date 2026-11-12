/*
 * @scenario-id repoatlas-cli-selector-rule-inspection
 * @targets package:cli
 * @scenario keeps discovery and static inspection metadata consistent in text and JSON
 * @flow Invoke the RepoAtlas CLI → pass arguments with a temporary repository → inspect output or filesystem changes.
 * @expect The CLI satisfies this scenario: keeps discovery and static inspection metadata consistent in text and JSON
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { runRepoAtlas } from "@cli/run-cli.js";
import { explicitFixtureConfig } from "../../../analyzer/tests/support/explicit-fixture-config.js";

const roots = [];
afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

describe("selector pilot CLI rule inspection", () => {
  it("keeps discovery and static inspection metadata consistent in text and JSON", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-static-metadata-"));
    roots.push(root);
    fs.mkdirSync(path.join(root, ".repoatlas"));
    // A static description must work independently of repository configuration.
    fs.writeFileSync(path.join(root, ".repoatlas/config.yaml"), "invalid: [");
    const discoveryOutput = [];
    await runRepoAtlas({ root, argv: ["rules", "--format=json"], write: (line) => discoveryOutput.push(line) });
    const discovery = JSON.parse(discoveryOutput[0]);
    expect(discovery.apiVersion).toBe("repoatlas.rule-discovery/v2");
    fs.writeFileSync(path.join(root, ".repoatlas/index.js"), 'throw new Error("Static inspection must not load extensions");');
    for (const id of ["PURITY-001", "STATE-010", "TYPECHECK-001", "XSTATE-001"]) {
      const result = await runRepoAtlas({ root, argv: ["inspect-rule", id], write() {} });
      expect(discovery.rules.find((rule) => rule.id === id)).toEqual(result.inspection.rule);
      const text = [];
      await runRepoAtlas({ root, argv: ["inspect-rule", id, "--format=text"], write: (line) => text.push(line) });
      for (const value of [result.inspection.rule.summary, result.inspection.rule.reason, result.inspection.rule.fix, result.inspection.rule.subject])
        expect(text[0]).toContain(value);
      expect(text[0]).toContain("Resolved parameter schema:");
      expect(text[0]).toContain("effective activation requires path inspection");
      expect(result.inspection.rule).toHaveProperty("message", expect.any(String));
      expect(result.inspection.rule).toHaveProperty("details", expect.any(Array));
    }
    const xstateOutput = [];
    const xstateResult = await runRepoAtlas({ root, argv: ["inspect-rule", "XSTATE-001", "--format=text"], write: (line) => xstateOutput.push(line) });
    const xstateDetails = xstateResult.inspection.rule.details;
    expect(xstateDetails).toHaveLength(1);
    expect(xstateOutput[0]).toContain("Guidance:");
    expect(xstateOutput[0]).toContain(xstateDetails[0]);
    expect(xstateOutput[0]).toContain(`Diagnostic message template:\n${xstateResult.inspection.rule.message}`);
    fs.rmSync(path.join(root, ".repoatlas/index.js"));
    const text = [];
    await runRepoAtlas({ root, argv: ["rules", "--format=text"], write: (line) => text.push(line) });
    expect(text[0]).toContain("TYPECHECK-001");
    expect(text[0]).toContain("Kind: project-validation");
    expect(text[0]).toContain("Reason:");
    expect(text[0]).toContain("Fix:");
  });

  it("inspects each atomic rule and rejects the retired umbrella without writes or provider execution", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-selector-inspect-"));
    roots.push(root);
    fs.mkdirSync(path.join(root, ".repoatlas"));
    const configPath = path.join(root, ".repoatlas/config.yaml");
    const before = JSON.stringify(explicitFixtureConfig({
      paths: { source: "missing-source", features: null, packages: null, tests: null, tsconfig: "missing-tsconfig.json" },
      tools: { eslint: { enabled: true }, typecheck: { enabled: true, projects: ["missing-tsconfig.json"] }, knip: { enabled: true } },
    }));
    fs.writeFileSync(configPath, before);
    const writeOutput = vi.fn();
    const executorNames = new Set();

    for (const ruleId of ["BOUNDARY-031", "PURITY-001", "PURITY-002"]) {
      const output = [];
      const result = await runRepoAtlas({ root, argv: ["inspect-rule", ruleId], write: (line) => output.push(line), writeOutput });
      expect(result).toMatchObject({ ok: true, command: "inspect-rule" });
      const inspection = JSON.parse(output.join(""));
      expect(inspection).toMatchObject({
        apiVersion: "repoatlas.rule-inspection/v4", rule: { id: ruleId, kind: "rule" },
        configuration: { path: `rules.${ruleId}`, defaults: { enabled: true, severity: "error", exceptions: [] } },
      });
      expect(inspection.configuration.schema.oneOf[1].properties).toEqual(expect.objectContaining({
        enabled: expect.any(Object), severity: expect.any(Object), exceptions: expect.any(Object),
      }));
      for (const executor of inspection.rule.executors) executorNames.add(executor.rule);
      const text = [];
      await runRepoAtlas({ root, argv: ["inspect-rule", ruleId, "--format=text"], write: (line) => text.push(line), writeOutput });
      expect(text.join("\n")).toContain(`Configuration path: rules.${ruleId}`);
    }
    expect(executorNames).toEqual(new Set([
      "local/selector-runtime-dependencies",
      "local/selector-external-effects",
      "local/ui-model-external-effects",
      "local/selector-input-mutation",
      "local/ui-model-input-mutation",
    ]));
    await expect(runRepoAtlas({ root, argv: ["inspect-rule", "ARCH-029"], write() {}, writeOutput }))
      .rejects.toThrow(/Retired.*BOUNDARY-031.*PURITY-001.*PURITY-002/);
    expect(writeOutput).not.toHaveBeenCalled();
    expect(fs.readFileSync(configPath, "utf8")).toBe(before);
    expect(fs.readdirSync(root)).toEqual([".repoatlas"]);
    expect(fs.readdirSync(path.join(root, ".repoatlas"))).toEqual(["config.yaml"]);
  });
});
