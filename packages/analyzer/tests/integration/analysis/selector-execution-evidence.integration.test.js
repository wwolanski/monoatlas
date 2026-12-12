/*
 * @scenario-id monoatlas-analyzer-analysis-selector-execution-evidence
 * @targets package:analyzer
 * @scenario retains the atomic rule identity and normalized exact paths
 * @flow Read a configured repository → run analyzer stages → inspect diagnostics and execution evidence.
 * @expect The analyzer reports the verified result: retains the atomic rule identity and normalized exact paths
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { createExecutionEvidence, createExecutionRecord } from "#src/features/analysis/application/execution-evidence.js";
import { repositoryControlCoverage } from "#src/features/inspection/composition/control-coverage.js";
import { analyzeRepository } from "@monoatlas/analyzer";
import { getControlCoverage } from "@monoatlas/analyzer/architecture";

import { explicitFixtureConfig } from "../../../../../tests/support/explicit-fixture-config.js";

const ruleIds = ["BOUNDARY-031", "PURITY-001", "PURITY-002"];
const executor = { provider: "monoatlas", integration: "custom-eslint-rule", rule: "local/shared-selector-check" };
const target = "src/features/orders/ui/state/selectors/value.js";
const definitions = ruleIds.map((code) => ({ code, executors: [executor] }));
const controls = Object.fromEntries(ruleIds.map((id) => [id, { enabled: true }]));
function record(ruleId, paths = [target]) {
  return createExecutionRecord({ executor, ruleId, status: "completed",
    scope: { kind: "paths", paths, coverage: "observed", description: "Observed this atomic selector check on exactly these paths." } });
}
function coverage(options = {}) {
  return getControlCoverage({ rules: ruleIds, definitions, controls, path: target,
    availableExecutors: [executor], ...options }).rules;
}
function applications(statuses, paths = ["src/features/orders/ui/state"]) {
  return { apiVersion: "monoatlas.rule-applications/v1", applications: statuses.map((applicability) => ({
    ruleId: "BOUNDARY-031", applicability, target: { paths },
  })) };
}

describe("atomic selector execution evidence", () => {
  it("retains the atomic rule identity and normalized exact paths", () => {
    expect(record("PURITY-001", [target, "a.js", target])).toMatchObject({
      ruleId: "PURITY-001", scope: { paths: ["a.js", target] },
    });
  });

  it("does not project a shared executor observation onto every successor", () => {
    const execution = createExecutionEvidence([record()]);
    expect(coverage({ execution }).map(({ status }) => status)).toEqual(["unknown", "unknown", "unknown"]);
    const exact = createExecutionEvidence([record("PURITY-001")]);
    expect(coverage({ execution: exact }).map(({ status }) => status)).toEqual(["unknown", "passed", "unknown"]);
    expect(coverage({ execution: exact })[0].executors[0].evidence).toEqual([]);
    expect(coverage({ execution: exact, path: `${target}.other` }).map(({ status }) => status)).toEqual(["unknown", "unknown", "unknown"]);
  });

  it("keeps a completed ESLint command separate from atomic path checks", () => {
    const command = createExecutionRecord({ executor: { provider: "eslint", integration: "command", rule: "eslint" },
      status: "completed", scope: { kind: "repository", coverage: "unknown", description: "Command outcome only." } });
    const result = coverage({ execution: createExecutionEvidence([command]),
      diagnostics: [{ ruleId: "BOUNDARY-031", location: { file: target } }] });
    expect(result.map(({ status }) => status)).toEqual(["violations", "unknown", "unknown"]);
  });

  it("requires rule-specific failure evidence and preserves a command failure for all ESLint rules", () => {
    const failed = { ...record("PURITY-001"), status: "failed", error: "Checker failed" };
    expect(coverage({ execution: createExecutionEvidence([failed]) }).map(({ status }) => status)).toEqual(["unknown", "failed", "unknown"]);
    const command = { ...failed, ruleId: undefined, executor: { provider: "eslint", integration: "command", rule: "eslint" } };
    expect(coverage({ execution: createExecutionEvidence([command]) }).map(({ status }) => status)).toEqual(["failed", "failed", "failed"]);
  });

  it("keeps disabled controls and known out-of-scope applications distinct", () => {
    const result = coverage({ controls: { ...controls, "PURITY-001": { enabled: false } },
      ruleApplications: applications(["out-of-scope"]), execution: createExecutionEvidence([record()]) });
    expect(result.map(({ status }) => status)).toEqual(["out-of-scope", "disabled", "unknown"]);
    expect(coverage({ ruleApplications: applications(["out-of-scope", "unknown"]) })[0].status).toBe("not-run");
    expect(coverage({ ruleApplications: applications(["out-of-scope", "applicable"]) })[0].status).toBe("not-run");
    expect(coverage({ ruleApplications: applications(["out-of-scope"], ["src/features/other"]) })[0].status).toBe("out-of-scope");
    expect(coverage({ ruleApplications: applications(["applicable"], ["src/features/other"]) })[0].status).toBe("out-of-scope");
  });

  it("carries application scope through the runtime coverage adapter", () => {
    const authored = explicitFixtureConfig({ applicationRoot: ".", architecture: null });
    const config = {
      root: "/repository",
      architecture: null,
      rules: authored.tooling.rules,
      ignores: authored.tooling.ignores,
      tools: authored.tooling.tools,
    };
    const ruleApplications = applications(["out-of-scope"]);
    const result = repositoryControlCoverage({ config, rules: ["BOUNDARY-031"], path: target, ruleApplications });
    expect(result.rules[0].status).toBe("out-of-scope");
  });

  it.each([
    ["directory", {}, ["PURITY-001"], ["unknown", "violations", "unknown"]],
    ["directory", { "PURITY-001": false }, [], ["unknown", "disabled", "unknown"]],
    ["colocated", {}, [], ["out-of-scope", "unknown", "unknown"]],
  ])("keeps public lint evidence scoped for %s selectors with %j controls", async (layout, rules, findings, statuses) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-selector-evidence-"));
    try {
      const file = "src/features/orders/ui/state/selectors/value.js";
      fs.mkdirSync(path.join(root, path.dirname(file)), { recursive: true });
      fs.mkdirSync(path.join(root, ".monoatlas"));
      fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "selector-evidence", type: "module" }));
      fs.writeFileSync(path.join(root, file), 'export function select(state) { fetch("/orders"); return state.count; }');
      fs.writeFileSync(path.join(root, ".monoatlas/config.yaml"), JSON.stringify(explicitFixtureConfig({
        paths: { source: "src", features: "src/features", packages: null, tests: null, tsconfig: null },
        typescript: { manifest: [], projects: [], lintProject: null },
        tools: { typecheck: { enabled: false }, knip: { enabled: false } },
        rules,
        architecture: { version: 2, extensions: { "ui-state": true },
          decisions: { "ui-state-engine": "react", "ui-state-selectors": layout } },
      }, { featureNames: ["orders"] })));
      const result = await analyzeRepository({ root, command: "lint", eslintArgs: ["--eslint-only"] });
      expect(result.errors).toEqual([]);
      expect(result.diagnostics.filter(({ ruleId }) => ruleIds.includes(ruleId)).map(({ ruleId }) => ruleId)).toEqual(findings);
      expect(result).toMatchObject({
        apiVersion: "monoatlas.analysis/v2",
        execution: { apiVersion: "monoatlas.execution/v2" },
        coverage: { apiVersion: "monoatlas.workspace-coverage/v1" },
      });
      expect(result.execution.records).toContainEqual(expect.objectContaining({
        executor: { provider: "eslint", integration: "command", rule: "eslint" },
        status: "completed", scope: expect.objectContaining({
          kind: "paths", coverage: "observed", paths: [file],
        }),
      }));
      expect(result.execution.records.some(({ ruleId }) => ruleIds.includes(ruleId))).toBe(false);
      const ruleControls = { ...controls, ...(rules["PURITY-001"] === false ? { "PURITY-001": { enabled: false } } : {}) };
      const ruleEvidence = coverage({ controls: ruleControls,
        ruleApplications: applications([layout === "colocated" ? "out-of-scope" : "applicable"]),
        execution: createExecutionEvidence(result.execution.records), diagnostics: result.diagnostics });
      expect(ruleEvidence.map(({ status }) => status)).toEqual(statuses);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }, 30_000);
});
