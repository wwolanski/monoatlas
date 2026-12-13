/*
 * @scenario-id monoatlas-analysis-scoped-evidence
 * @targets package:analyzer
 * @scenario Preserve a valid project verdict alongside a sibling project violation
 * @flow Configure two workspaces → invoke TypeScript → inspect evidence and recorded events.
 * @expect One current violation and one pass retain distinct projects, work and evidence.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { expect, it } from "vitest";

import { explainAnalysisRun } from "#src/features/analysis/domain/explain-run.js";
import type { AnalysisRunRecord } from "#src/features/analysis/domain/explain-run.types.js";
import type { RunEvent } from "#src/features/analysis/domain/run-types.types.js";
import { analyzeRepository } from "#src/features/analysis/index.js";
import { getControlCoverage } from "#src/features/inspection/index.js";

import { repositoryModelConfig } from "../../../../../scripts/acceptance/fixtures/repository-model.mjs";
import { linkConsumerTypeScript } from "../../../../../scripts/acceptance/fixtures/typescript.mjs";

it("links each real TypeScript verdict to its project invocation", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "analysis-evidence-"));
  function write(file: string, value: string | object) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), typeof value === "string" ? value : JSON.stringify(value));
  }
  try {
    linkConsumerTypeScript(root);
    const config = repositoryModelConfig({ apps: [], servers: [], unmanaged: [] });
    const projects = ["packages/contracts/tsconfig.json", "packages/domain/tsconfig.json"];
    const tooling: unknown = config.tooling;
    if (!tooling || typeof tooling !== "object" || !("typescript" in tooling) || !("tools" in tooling) ||
      !tooling.typescript || typeof tooling.typescript !== "object" || !tooling.tools || typeof tooling.tools !== "object" ||
      !("typecheck" in tooling.tools) || !tooling.tools.typecheck || typeof tooling.tools.typecheck !== "object") {
      throw new TypeError("Expected fixture tooling");
    }
    Object.assign(tooling.typescript, { projects });
    Object.assign(tooling.tools.typecheck, { enabled: true, projects });
    config.tooling.rules["TYPECHECK-001"] = { enabled: true, severity: "error", options: {}, exceptions: ["packages/excepted/**"] };
    write(".monoatlas/config.yaml", config);
    write("package.json", { name: "evidence-fixture", private: true, workspaces: ["packages/*"] });
    for (const owner of ["contracts", "domain"]) {
      write("packages/" + owner + "/package.json", { name: "@example/" + owner, type: "module", private: true });
      write("packages/" + owner + "/tsconfig.json", { compilerOptions: { noEmit: true, skipLibCheck: true,
        types: [], target: "ES2022", module: "ESNext", moduleResolution: "Bundler" }, include: ["src/**/*.ts"] });
      write("packages/" + owner + "/src/index.ts", owner === "domain" ? "export const id: string = 42;" : "export const id = 42;");
    }
    const records: AnalysisRunRecord[] = [];
    const events: RunEvent[] = [];
    const report = await analyzeRepository({ root, command: "typecheck",
      onRunRecord: (record: AnalysisRunRecord) => records.push(record), onRunEvent: (event: RunEvent) => events.push(event) });
    expect(report.errors).toEqual([]);
    expect(report.diagnostics.map(({ ruleId }) => ruleId)).toEqual(["TYPECHECK-001"]);
    const coverage = getControlCoverage({ rules: ["TYPECHECK-001"], assessmentEvidence: records[0] });
    expect(coverage.assessmentRun).toMatchObject({ runId: records[0].runId, planDigest: records[0].planDigest, freshness: "current" });
    expect(coverage.rules[0].status).toBe("violations");
    expect(coverage.rules[0].applications).toHaveLength(1);
    const applicationCoverage = coverage.rules[0].applications?.[0];
    expect(applicationCoverage?.assessmentStatus).toBe("recorded");
    expect(applicationCoverage?.target.paths).toContain(".");
    expect(applicationCoverage?.obligations?.map(({ workspaceId, assessment }) => [workspaceId, assessment?.verdict]))
      .toEqual(expect.arrayContaining([["contracts", "passed"], ["domain", "violated"]]));
    expect(applicationCoverage?.obligations?.map(({ controls }) => controls.exceptions))
      .toEqual([["packages/excepted/**"], ["packages/excepted/**"]]);
    const domainObligation = applicationCoverage?.obligations?.find(({ workspaceId }) => workspaceId === "domain");
    expect(domainObligation?.paths).toContain("packages/domain/tsconfig.json");
    const explanations = explainAnalysisRun(records[0], { ruleId: "TYPECHECK-001" }).explanations;
    expect(explanations.map(({ obligation, assessment }) => [obligation?.workspaceId, assessment.verdict]))
      .toEqual([["contracts", "passed"], ["domain", "violated"]]);
    for (const { assessment, evidence, missing, bindings, eventId } of explanations) {
      expect(missing).toEqual([]);
      expect(bindings[0].job?.project).toEqual(evidence[0].item?.covered[0]);
      expect(events.find((event) => event.eventId === eventId)).toMatchObject({
        type: "ASSESSMENT_RECORDED", rule: "TYPECHECK-001", verdict: assessment.verdict,
      });
      const binding = events.find((event) => event.eventId === bindings[0].eventId);
      const committed = events.find((event) => event.eventId === evidence[0].eventId);
      expect(binding?.type).toBe("BINDING_SELECTED");
      expect(committed).toMatchObject({ type: "EVIDENCE_COMMITTED", bindingIds: binding?.bindingIds,
        workId: binding?.workId, attempt: 1 });
    }
    const warm = await analyzeRepository({ root, command: "typecheck",
      onRunRecord: (record: AnalysisRunRecord) => records.push(record) });
    expect(warm.errors).toEqual([]);
    expect(warm.diagnostics).toEqual(report.diagnostics);
    const replay = explainAnalysisRun(records[1], { ruleId: "TYPECHECK-001" }).explanations;
    expect(replay.map(({ assessment }) => assessment.verdict)).toEqual(["passed", "violated"]);
    for (const { evidence, bindings, missing } of replay) {
      expect(missing).toEqual([]);
      const execution = bindings[0].execution;
      expect(execution).toMatchObject({ disposition: "cached", attempts: [] });
      expect(execution?.producerId).toBeTruthy();
      expect(evidence[0].item?.provenance).toEqual({ producerId: execution?.producerId });
    }
  } finally { fs.rmSync(root, { force: true, recursive: true }); }
}, 30_000);
