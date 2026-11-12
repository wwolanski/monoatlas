/*
 * @scenario-id repoatlas-repository-layout
 * @targets repository, package:analyzer
 * @scenario keeps registry contract tests complete under their package owner
 * @flow Run repository layout and architecture checks → inspect package and test boundaries → assert the accepted repository structure.
 * @expect The repository produces this verified result: keeps registry contract tests complete under their package owner
 */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ESLint } from "eslint";
import { getRegistryCoverage } from "../../scripts/check-registry-coverage.mjs";
import { getArchitectureIssues } from "../../scripts/check-architecture.mjs";

const root = process.cwd();
const workspaces = ["packages/analyzer", "packages/cli", "apps/web"];

describe("repository structure", () => {
  it("keeps registry contract tests complete under their package owner", () => {
    const coverage = getRegistryCoverage(root);
    expect(coverage.total).toBeGreaterThan(0);
    expect(coverage.missing).toEqual([]);
    expect(coverage.orphan).toEqual([]);
    expect(coverage.percentage).toBe(100);
  });

  it("owns production and tests inside each workspace", () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
    expect(manifest.private).toBe(true);
    expect(manifest.main).toBeUndefined();
    expect(manifest.bin).toBeUndefined();
    for (const workspace of workspaces) {
      for (const directory of ["src", "tests"]) {
        expect(fs.statSync(path.join(root, workspace, directory)).isDirectory()).toBe(true);
      }
    }
    expect(fs.existsSync(path.join(root, "src"))).toBe(false);
    const rootTests = fs.readdirSync(path.join(root, "tests"), { recursive: true })
      .filter((file) => /\.(?:unit|integration|e2e)\.test\.[jt]sx?$/.test(file));
    expect(rootTests.length).toBeGreaterThan(0);
    expect(rootTests.every((file) => file.startsWith(`scripts${path.sep}`) || file.startsWith(`integration${path.sep}`))).toBe(true);
    expect(fs.readdirSync(path.join(root, "tests"), { withFileTypes: true })
      .some((entry) => entry.isFile() && /\.(?:test|spec)\.[jt]sx?$/.test(entry.name))).toBe(false);
  });

  it("enforces package imports, feature directions, browser safety and acyclic runtime dependencies", () => {
    expect(getArchitectureIssues(root)).toEqual([]);
  });

  it("runs the domain dependency requirement against the analyzer through its configured package aliases", async () => {
    const eslint = new ESLint({ cwd: root });
    const filePath = "packages/analyzer/src/domain/architecture/boundary-probe.js";
    const [allowed] = await eslint.lintText('import "#src/domain/architecture/reference.js";', { filePath });
    expect(allowed.messages).toEqual([]);
    const [forbidden] = await eslint.lintText('import "#src/infrastructure/workspace/safe-write.js";', { filePath });
    expect(forbidden.messages).toEqual([expect.objectContaining({ ruleId: "local/boundary-002", messageId: "BOUNDARY-002", severity: 2 })]);
  });

  it("publishes explicit existing entrypoints without exposing tests", () => {
    for (const workspace of workspaces.slice(0, 2)) {
      const manifest = JSON.parse(fs.readFileSync(path.join(root, workspace, "package.json"), "utf8"));
      const entries = [...Object.values(manifest.exports), ...Object.values(manifest.bin ?? {})]
        .flatMap((entry) => typeof entry === "string" ? [entry] : Object.values(entry));
      expect(manifest.files).not.toContain("tests");
      expect(entries.length).toBeGreaterThan(0);
      for (const entry of entries) expect(fs.existsSync(path.join(root, workspace, entry)), entry).toBe(true);
    }
  });
});
