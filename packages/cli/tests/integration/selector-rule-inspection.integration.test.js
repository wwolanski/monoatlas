/*
 * @scenario-id monoatlas-cli-selector-rule-inspection
 * @targets package:cli
 * @scenario keeps discovery and static inspection metadata consistent in text and JSON
 * @flow Invoke the MonoAtlas CLI → pass arguments with a temporary repository → inspect output or filesystem changes.
 * @expect The CLI satisfies this scenario: keeps discovery and static inspection metadata consistent in text and JSON
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { runMonoAtlas } from "#cli/run-cli.js";

import { explicitFixtureConfig } from "../../../../tests/support/explicit-fixture-config.js";

const roots = [];
afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

describe("selector pilot CLI rule inspection", () => {
  it("keeps discovery and static inspection metadata consistent in text and JSON", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-static-metadata-"));
    roots.push(root);
    fs.mkdirSync(path.join(root, ".monoatlas"));
    // A static description must work independently of repository configuration.
    fs.writeFileSync(path.join(root, ".monoatlas/config.yaml"), "invalid: [");
    const ids = ["HTTP-013", "PURITY-001", "STATE-010", "TYPECHECK-001", "XSTATE-001"];
    const discovered = await Promise.all(ids.map(async (id) => {
      const output = [];
      await runMonoAtlas({ root, argv: ["rules", "--search", id, "--format=json"], write: (line) => output.push(line) });
      const discovery = JSON.parse(output[0]);
      expect(discovery.apiVersion).toBe("monoatlas.rule-discovery/v3");
      expect(discovery.rules).toHaveLength(1);
      return discovery.rules[0];
    }));
    fs.writeFileSync(path.join(root, ".monoatlas/index.js"), 'throw new Error("Temporary repository extension failed");');
    await expect(runMonoAtlas({ root, argv: ["inspect-rule", "--workspace", "PURITY-001"], write() {} }))
      .rejects.toThrow("Temporary repository extension failed");
    for (const listing of discovered) {
      const { id } = listing;
      const result = await runMonoAtlas({ root, argv: ["inspect-rule", id], write() {} });
      expect(listing).toEqual({ id: result.inspection.rule.id, summary: result.inspection.rule.summary });
      const text = [];
      await runMonoAtlas({ root, argv: ["inspect-rule", id, "--format=text", "--full"], write: (line) => text.push(line) });
      for (const value of [result.inspection.rule.summary, result.inspection.rule.reason, result.inspection.rule.fix, result.inspection.rule.subject]) {
        expect(text[0]).toContain(value);
      }
      expect(text[0]).toContain("Resolved parameter schema:");
      expect(text[0]).toContain("effective activation requires path inspection");
      expect(result.inspection.rule).toHaveProperty("message", expect.any(String));
      expect(result.inspection.rule).toHaveProperty("details", expect.any(Array));
    }
    const httpInspection = await runMonoAtlas({ root, argv: ["inspect-rule", "HTTP-013"], write() {} });
    const httpText = [];
    await runMonoAtlas({ root, argv: ["inspect-rule", "HTTP-013", "--format=text", "--full"], write: (line) => httpText.push(line) });
    expect(httpInspection.inspection.architecture.httpOption).toMatchObject({
      id: "rate-limit", module: "http", scope: "application",
      path: "applications.<id>.architecture.extensions.http.decisions.rate-limit",
    });
    expect(httpText[0]).toContain("HTTP option evidence mode: static");
    expect(httpText[0]).toContain("extensions.http.decisions.rate-limit");
    const xstateOutput = [];
    const xstateResult = await runMonoAtlas({ root, argv: ["inspect-rule", "XSTATE-001", "--format=text", "--full"], write: (line) => xstateOutput.push(line) });
    const xstateDetails = xstateResult.inspection.rule.details;
    expect(xstateDetails).toHaveLength(1);
    expect(xstateOutput[0]).toContain("Guidance:");
    expect(xstateOutput[0]).toContain(xstateDetails[0]);
    expect(xstateOutput[0]).toContain(`Diagnostic message template:\n${xstateResult.inspection.rule.message}`);
    fs.rmSync(path.join(root, ".monoatlas/index.js"));
    const text = [];
    await runMonoAtlas({ root, argv: ["rules", "--search", "TYPECHECK-001", "--format=text"], write: (line) => text.push(line) });
    expect(text[0].split("\n")).toEqual([
      "Showing rules 1–1 of 1.",
      `TYPECHECK-001 — ${discovered.find(({ id }) => id === "TYPECHECK-001").summary}`,
      "Inspect built-in rules with matlas inspect-rule <ID> and repository rules with matlas inspect-rule --workspace <ID>.",
    ]);
  });

  it("inspects each atomic rule and rejects the retired umbrella without writes or provider execution", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-selector-inspect-"));
    roots.push(root);
    fs.mkdirSync(path.join(root, ".monoatlas"));
    const configPath = path.join(root, ".monoatlas/config.yaml");
    const before = JSON.stringify(explicitFixtureConfig({
      paths: { source: "missing-source", features: null, packages: null, tests: null, tsconfig: "missing-tsconfig.json" },
      tools: { eslint: { enabled: true }, typecheck: { enabled: true, projects: ["missing-tsconfig.json"] }, knip: { enabled: true } },
    }));
    fs.writeFileSync(configPath, before);
    const writeOutput = vi.fn();
    const executorNames = new Set();

    for (const ruleId of ["BOUNDARY-031", "PURITY-001", "PURITY-002"]) {
      const output = [];
      const result = await runMonoAtlas({ root, argv: ["inspect-rule", ruleId, "--full"], write: (line) => output.push(line), writeOutput });
      expect(result).toMatchObject({ ok: true, command: "inspect-rule" });
      const inspection = JSON.parse(output.join(""));
      expect(inspection).toMatchObject({
        apiVersion: "monoatlas.rule-inspection/v4", rule: { id: ruleId, kind: "rule" },
        configuration: { path: `rules.${ruleId}`, defaults: { enabled: true, severity: "error", exceptions: [] } },
      });
      expect(inspection.configuration.schema.oneOf[1].properties).toEqual(expect.objectContaining({
        enabled: expect.any(Object), severity: expect.any(Object), exceptions: expect.any(Object),
      }));
      for (const executor of inspection.rule.executors) executorNames.add(executor.rule);
      const text = [];
      await runMonoAtlas({ root, argv: ["inspect-rule", ruleId, "--format=text", "--full"], write: (line) => text.push(line), writeOutput });
      expect(text.join("\n")).toContain(`Configuration path: rules.${ruleId}`);
    }
    expect(executorNames).toEqual(new Set([
      "local/selector-runtime-dependencies",
      "local/selector-external-effects",
      "local/ui-model-external-effects",
      "local/selector-input-mutation",
      "local/ui-model-input-mutation",
    ]));
    await expect(runMonoAtlas({ root, argv: ["inspect-rule", "ARCH-029"], write() {}, writeOutput }))
      .rejects.toThrow(/Retired.*BOUNDARY-031.*PURITY-001.*PURITY-002/);
    expect(writeOutput).not.toHaveBeenCalled();
    expect(fs.readFileSync(configPath, "utf8")).toBe(before);
    expect(fs.readdirSync(root)).toEqual([".monoatlas"]);
    expect(fs.readdirSync(path.join(root, ".monoatlas"))).toEqual(["config.yaml"]);
  });
});
