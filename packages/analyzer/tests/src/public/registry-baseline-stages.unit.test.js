import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { buildBaseline, serializeBaseline } from "../../../../../scripts/baselines/monorepo-r0-registry.mjs";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../..");
const r0Path = path.join(repositoryRoot, "docs/plans/monorepo-1.0.0/implementation/r0-registry-baseline.json");
const r2Path = path.join(repositoryRoot, "docs/plans/monorepo-1.0.0/implementation/r2-registry-baseline.json");
const r3Path = path.join(repositoryRoot, "docs/plans/monorepo-1.0.0/implementation/r3-registry-baseline.json");
const r4Path = path.join(repositoryRoot, "docs/plans/monorepo-1.0.0/implementation/r4-registry-baseline.json");
const r5Path = path.join(repositoryRoot, "docs/plans/monorepo-1.0.0/implementation/r5-registry-baseline.json");
const r6Path = path.join(repositoryRoot, "docs/plans/monorepo-1.0.0/implementation/r6-registry-baseline.json");
const r7Path = path.join(repositoryRoot, "docs/plans/monorepo-1.0.0/implementation/r7-registry-baseline.json");
const testingSystemPath = path.join(repositoryRoot, "docs/plans/testing-system/registry-baseline.json");
const r6Counts = { total: 234, rule: 233, "project-validation": 1 };
const r7Counts = { total: 235, rule: 234, "project-validation": 1 };
const testingSystemCounts = { total: 263, rule: 262, "project-validation": 1 };
const testingSystemApiVersion = "repoatlas.testing-system-registry-baseline/v1";
const testingSystemCorpora = [["testing-system", "scripts/acceptance/testing-system.mjs",
  "Installed runner discovery, execution, ownership, metadata, controls, coverage, and polyglot evidence."]];

describe("stage-specific registry baselines", () => {
  it("keeps R0 through R7 historical while checking the testing-system registry", () => {
    const r0 = JSON.parse(fs.readFileSync(r0Path, "utf8"));
    expect(r0.apiVersion).toBe("repoatlas.monorepo-r0-registry-baseline/v1");
    expect(r0.counts).toEqual({ total: 200, rule: 199, "project-validation": 1 });
    const r2 = JSON.parse(fs.readFileSync(r2Path, "utf8"));
    expect(r2.apiVersion).toBe("repoatlas.monorepo-r2-registry-baseline/v1");
    expect(r2.counts).toEqual({ total: 203, rule: 202, "project-validation": 1 });

    const r3 = JSON.parse(fs.readFileSync(r3Path, "utf8"));
    expect(r3.apiVersion).toBe("repoatlas.monorepo-r3-registry-baseline/v1");
    expect(r3.counts).toEqual({ total: 207, rule: 206, "project-validation": 1 });
    const r4 = JSON.parse(fs.readFileSync(r4Path, "utf8"));
    expect(r4.apiVersion).toBe("repoatlas.monorepo-r4-registry-baseline/v1");
    expect(r4.counts).toEqual({ total: 217, rule: 216, "project-validation": 1 });
    const r5 = JSON.parse(fs.readFileSync(r5Path, "utf8"));
    expect(r5.apiVersion).toBe("repoatlas.monorepo-r5-registry-baseline/v1");
    expect(r5.counts).toEqual({ total: 228, rule: 227, "project-validation": 1 });
    const r6 = JSON.parse(fs.readFileSync(r6Path, "utf8"));
    expect(r6.apiVersion).toBe("repoatlas.monorepo-r6-registry-baseline/v1");
    expect(r6.counts).toEqual(r6Counts);
    const r7 = JSON.parse(fs.readFileSync(r7Path, "utf8"));
    expect(r7.apiVersion).toBe("repoatlas.monorepo-r7-registry-baseline/v1");
    expect(r7.counts).toEqual(r7Counts);

    const current = buildBaseline({ expectedCounts: testingSystemCounts, apiVersion: testingSystemApiVersion,
      additionalAcceptanceCorpora: testingSystemCorpora });
    expect(current.counts).toEqual(testingSystemCounts);
    expect(current.apiVersion).toBe(testingSystemApiVersion);
    expect(current.acceptanceCorpora.map(({ id }) => id)).toContain("testing-system");
    expect(() => buildBaseline({ expectedCounts: { ...testingSystemCounts, total: 200 }, apiVersion: testingSystemApiVersion,
      additionalAcceptanceCorpora: testingSystemCorpora }))
      .toThrow(/Built-in registry count changed/);
  });

  it("keeps the testing-system snapshot synchronized with the shared builder", () => {
    const snapshot = fs.readFileSync(testingSystemPath, "utf8");
    const current = buildBaseline({ expectedCounts: testingSystemCounts, apiVersion: testingSystemApiVersion,
      additionalAcceptanceCorpora: testingSystemCorpora });
    expect(snapshot).toBe(serializeBaseline(current) + "\n");
  });
});
