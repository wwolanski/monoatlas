/*
 * @scenario-id monoatlas-cli-analysis-comparison
 * @targets package:cli
 * @scenario Review the observed effects of a change using two saved analysis reports.
 * @flow Read two reports from a temporary repository → compare findings and rule controls → render text or JSON.
 * @expect Changed diagnostics, policy settings and evidence limits are visible in the selected format.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { runReviewCommand } from "#cli/commands/review.js";
import { isRecord } from "#cli/presentation/json-view.js";

interface Finding {
  ruleId: string;
  severity: string;
  location: { file: string };
  message: string;
}
interface Control {
  ruleId: string;
  scope: { kind: string; id: string };
  enabled: boolean;
  severity: string;
  exceptions: string[];
}

const roots: string[] = [];

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-review-cli-"));
  roots.push(root);
  const report = (fingerprint: string, diagnostics: Finding[] = [], controls: Control[] = []) => ({
    apiVersion: "monoatlas.analysis/v2",
    status: "complete",
    diagnostics,
    errors: [],
    execution: { records: [{ status: "completed", ruleId: "IMPORT-001",
      scope: { kind: "paths", paths: fingerprint === "before" ? ["src/old.js", "src/shared.js"] : ["src/shared.js"] } }] },
    configuration: { fingerprint },
    policy: { apiVersion: "monoatlas.analysis-policy/v1", status: "observed", controls },
  });
  fs.writeFileSync(path.join(root, "before.json"), JSON.stringify(report("before", [], [
    { ruleId: "IMPORT-001", scope: { kind: "repository", id: "repository" }, enabled: true, severity: "error", exceptions: ["src/legacy/**"] },
  ])));
  fs.writeFileSync(path.join(root, "after.json"), JSON.stringify(report("after", [{ ruleId: "IMPORT-001", severity: "error",
    location: { file: "src/catalog.js" }, message: "Import crosses a module boundary." }], [
    { ruleId: "IMPORT-001", scope: { kind: "repository", id: "repository" }, enabled: false, severity: "error", exceptions: ["src/legacy/**", "src/generated/**"] },
  ])));
  return root;
}

function run(root: string, args: string[], format?: "text" | "json") {
  const output: string[] = [];
  const result = runReviewCommand({ root, forwarded: args, format, write: (line) => output.push(line) });
  return { result, output: output.join("\n") };
}

afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { force: true, recursive: true })));

describe("CLI analysis review", () => {
  it("compares two saved reports and returns the structured comparison", () => {
    const root = fixture();
    const { result, output } = run(root, ["before.json", "after.json"], "json");
    const parsed: unknown = JSON.parse(output);
    if (!isRecord(parsed) || !isRecord(parsed.findings)) throw new Error("Missing comparison findings");

    expect(result.ok).toBe(true);
    expect(parsed.apiVersion).toBe("monoatlas.analysis-comparison/v1");
    expect(parsed.findings.introduced).toContainEqual(expect.objectContaining({ ruleId: "IMPORT-001" }));
  });

  it("prints a compact text summary with the introduced finding", () => {
    const root = fixture();
    const { output } = run(root, ["before.json", "after.json"]);

    expect(output).toContain("Completed rule/path pairs: 1 shared, 0 added, 1 lost");
    expect(output).toContain("No longer completed: IMPORT-001 src/old.js");
    expect(output).toContain("MonoAtlas change review");
    expect(output).toContain("introduced");
    expect(output).toContain("src/catalog.js");
    expect(output).toContain("IMPORT-001");
    expect(output.match(/Finding (?:introduced|resolved|changed):/g)).toHaveLength(1);
    expect(output).toContain('enabled true → false');
    expect(output).toContain('exceptions ["src/legacy/**"] → ["src/legacy/**", "src/generated/**"]');
  });

  it("prints qualifications and their reasons while retaining the raw resolved finding", () => {
    const root = fixture();
    const { output } = run(root, ["after.json", "before.json"]);
    expect(output).toContain("Finding qualification: IMPORT-001 src/catalog.js: policy-or-control-changed");
    expect(output).toContain("Rule controls changed; review the recorded scopes and values.");
    expect(output).toContain("Finding resolved: src/catalog.js IMPORT-001");
    const parsed: unknown = JSON.parse(run(root, ["after.json", "before.json"], "json").output);
    if (!isRecord(parsed) || !isRecord(parsed.findings)) throw new Error("Missing comparison findings");
    expect(parsed.findings.resolved).toContainEqual(expect.objectContaining({ ruleId: "IMPORT-001" }));
    expect(parsed.findings.qualifications).toEqual([expect.objectContaining({ status: "policy-or-control-changed" })]);
  });

  it("bounds owner summaries and retains the complete list in JSON", () => {
    const root = fixture();
    const report: unknown = JSON.parse(fs.readFileSync(path.join(root, "before.json"), "utf8"));
    if (!isRecord(report)) throw new Error("Expected an analysis report");
    report.execution = { records: Array.from({ length: 25 }, (_, index) => ({
      owner: { kind: "technical", technicalId: `owner-${index}` }, status: "unknown", ruleId: "RULE-A",
      scope: { kind: "paths", paths: [], coverage: "unknown" },
    })) };
    fs.writeFileSync(path.join(root, "owners.json"), JSON.stringify(report));
    const { output } = run(root, ["owners.json", "owners.json"]);
    expect(output.match(/Completed rule\/path pairs for /g)).toHaveLength(20);
    expect(output).toContain("Additional owner summaries omitted: 5");
    const parsed: unknown = JSON.parse(run(root, ["owners.json", "owners.json"], "json").output);
    if (!isRecord(parsed) || !isRecord(parsed.verification) || !isRecord(parsed.verification.completedRulePathsByOwner)) throw new Error("Missing owner evidence");
    expect(parsed.verification.completedRulePathsByOwner.owners).toHaveLength(25);
  });

  it("reports unchanged counts without retaining unchanged entries", () => {
    const root = fixture();
    const same: unknown = JSON.parse(fs.readFileSync(path.join(root, "before.json"), "utf8"));
    if (!isRecord(same)) throw new Error("Expected an analysis report");
    same.diagnostics = [{ ruleId: "IMPORT-001", severity: "error", location: { file: "src/catalog.js" }, message: "Import crosses a module boundary." }];
    fs.writeFileSync(path.join(root, "same.json"), JSON.stringify(same));
    const { output } = run(root, ["same.json", "same.json"]);

    expect(output).toContain("Findings: partial; 0 introduced, 0 resolved, 0 changed, 1 unchanged");
    expect(output.match(/Finding (?:introduced|resolved|changed):/g)).toBeNull();
  });

  it("reports unreadable and malformed report files as structured errors", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-review-cli-"));
    roots.push(root);
    const missing = run(root, ["missing.json", "after.json"], "json");
    expect(missing.result.ok).toBe(false);
    expect(missing.result.errors[0]).toMatchObject({ message: expect.stringContaining("Unable to read before report") });

    fs.writeFileSync(path.join(root, "broken.json"), "{");
    const malformed = run(root, ["broken.json", "after.json"], "json");
    expect(malformed.result.ok).toBe(false);
    expect(malformed.result.errors[0]).toMatchObject({ message: expect.stringContaining("is not valid JSON") });
  });

  it("rejects anything other than two report paths", () => {
    const root = fixture();
    expect(() => run(root, ["before.json"])).toThrow("Usage: matlas review");
  });
});
