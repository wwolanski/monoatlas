/*
 * @scenario-id monoatlas-analyzer-workspace-extension-check-analysis
 * @targets package:analyzer
 * @scenario executes declared checks and reports registry-backed diagnostics with evidence
 * @flow Create a bounded repository fixture → invoke the declared analyzer responsibility → inspect its result and evidence.
 * @expect The analyzer reports the verified result: executes declared checks and reports registry-backed diagnostics with evidence
 */

import { describe, expect, it } from "vitest";

import { runWorkspaceExtensionChecks } from "#src/features/analysis/composition/workspace-extension-checks.js";
import { resolveRepositoryModel } from "@monoatlas/analyzer/architecture";
import { defineMessage } from "@monoatlas/analyzer/extension";

import { repositoryModelConfig } from "../../../../../scripts/acceptance/fixtures/repository-model.mjs";

const definition = defineMessage({
  code: "CUSTOM-WARN-001",
  summary: "Generated output must be current.",
  reason: "Stale generated output can drift from its source contract.",
  fix: "Regenerate the output from its source.",
  configuration: {
    architecture: { status: "unmapped", effects: [], reason: "This check does not map to an architecture effect." },
    inputs: [{ path: "generated files", role: "checker-facts", description: "The extension compares generated output." }],
  },
  defaultSeverity: "warning",
  executors: [{ provider: "workspace", integration: "repository-check", rule: "stale-generated" }],
});

const config = { model: resolveRepositoryModel(repositoryModelConfig()), tooling: { rules: {}, tools: { output: { format: "text" } } } };
const extension = (run: () => boolean) => ({ registry: { custom: { staleGenerated: definition }, },
  checks: [{ name: "stale-generated", ruleId: "CUSTOM-WARN-001", run }] });

describe("workspace repository extension checks", () => {
  it("executes declared checks and reports registry-backed diagnostics with evidence", async () => {
    const result = await runWorkspaceExtensionChecks({ root: "/repo", config, extension: extension(() => false), command: "repo" });
    expect(result.errors).toEqual([]);
    expect(result.diagnostics).toMatchObject([{ ruleId: "CUSTOM-WARN-001", severity: "warning", provider: { id: "monoatlas", rule: "stale-generated" } }]);
    expect(result.execution).toMatchObject([{ executor: { provider: "workspace", integration: "repository-check", rule: "stale-generated" },
      owner: { kind: "repository" }, ruleId: "CUSTOM-WARN-001", status: "completed" }]);
  });

  it("retains failed provider evidence when a required custom check throws", async () => {
    const result = await runWorkspaceExtensionChecks({ root: "/repo", config, extension: extension(() => { throw new Error("read failed"); }), command: "check" });
    expect(result.diagnostics).toEqual([]);
    expect(result.errors).toMatchObject([{ stage: "extension-check", code: "provider-error", message: expect.stringContaining("read failed") }]);
    expect(result.execution).toMatchObject([{ status: "failed", error: { kind: "provider", message: expect.stringContaining("read failed") } }]);
  });

  it("provides selection evidence to checks without claiming their coverage", async () => {
    let received: unknown;
    const inventory = { nodes: [], issues: [], files: [{ path: "src/visible.ts", workspaceId: "app" }],
      excluded: [{ path: "src/ignored.ts", reason: "gitignore" }] };
    const result = await runWorkspaceExtensionChecks({ root: "/repo", config, command: "check", inventory,
      extension: { registry: { custom: { staleGenerated: definition } }, checks: [{ name: "stale-generated", ruleId: "CUSTOM-WARN-001",
        run(context: unknown) { received = context; return true; } }] } });
    expect(received).toMatchObject({ selection: { files: ["src/visible.ts"], excluded: inventory.excluded } });
    expect(result.execution[0].scope.coverage).toBe("unknown");
  });
});
