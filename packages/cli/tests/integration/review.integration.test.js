/*
 * @scenario-id repoatlas-cli-analysis-comparison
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

const roots = [];

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-review-cli-"));
  roots.push(root);
  const report = (fingerprint, diagnostics = [], controls = []) => ({
    apiVersion: "repoatlas.analysis/v2",
    status: "complete",
    diagnostics,
    errors: [],
    configuration: { fingerprint },
    policy: { apiVersion: "repoatlas.analysis-policy/v1", status: "observed", controls },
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

function run(root, args, format) {
  const output = [];
  const result = runReviewCommand({ root, forwarded: args, format, write: (line) => output.push(line) });
  return { result, output: output.join("\n") };
}

afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { force: true, recursive: true })));

describe("CLI analysis review", () => {
  it("compares two saved reports and returns the structured comparison", () => {
    const root = fixture();
    const { result, output } = run(root, ["before.json", "after.json"], "json");
    const parsed = JSON.parse(output);

    expect(result.ok).toBe(true);
    expect(parsed.apiVersion).toBe("repoatlas.analysis-comparison/v1");
    expect(parsed.findings.introduced).toContainEqual(expect.objectContaining({ ruleId: "IMPORT-001" }));
  });

  it("prints a compact text summary with the introduced finding", () => {
    const root = fixture();
    const { output } = run(root, ["before.json", "after.json"]);

    expect(output).toContain("RepoAtlas change review");
    expect(output).toContain("introduced");
    expect(output).toContain("src/catalog.js");
    expect(output).toContain("IMPORT-001");
    expect(output.match(/Finding (?:introduced|resolved|changed):/g)).toHaveLength(1);
    expect(output).toContain('enabled true → false');
    expect(output).toContain('exceptions ["src/legacy/**"] → ["src/legacy/**", "src/generated/**"]');
  });

  it("reports unchanged counts without retaining unchanged entries", () => {
    const root = fixture();
    const same = JSON.parse(fs.readFileSync(path.join(root, "before.json"), "utf8"));
    same.diagnostics = [{ ruleId: "IMPORT-001", severity: "error", location: { file: "src/catalog.js" }, message: "Import crosses a module boundary." }];
    fs.writeFileSync(path.join(root, "same.json"), JSON.stringify(same));
    const { output } = run(root, ["same.json", "same.json"]);

    expect(output).toContain("Findings: partial; 0 introduced, 0 resolved, 0 changed, 1 unchanged");
    expect(output.match(/Finding (?:introduced|resolved|changed):/g)).toBeNull();
  });

  it("reports unreadable and malformed report files as structured errors", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-review-cli-"));
    roots.push(root);
    const missing = run(root, ["missing.json", "after.json"], "json");
    expect(missing.result.ok).toBe(false);
    expect(missing.result.errors[0].message).toContain("Unable to read before report");

    fs.writeFileSync(path.join(root, "broken.json"), "{");
    const malformed = run(root, ["broken.json", "after.json"], "json");
    expect(malformed.result.ok).toBe(false);
    expect(malformed.result.errors[0].message).toContain("is not valid JSON");
  });

  it("rejects anything other than two report paths", () => {
    const root = fixture();
    expect(() => run(root, ["before.json"])).toThrow("Usage: repoatlas review");
  });
});
