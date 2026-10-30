import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { buildBaseline, serializeBaseline } from "../../../../scripts/baselines/monorepo-r0-registry.mjs";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../");
const r0Path = path.join(repositoryRoot, "docs/plans/monorepo-1.0.0/implementation/r0-registry-baseline.json");
const r2Path = path.join(repositoryRoot, "docs/plans/monorepo-1.0.0/implementation/r2-registry-baseline.json");
const r3Path = path.join(repositoryRoot, "docs/plans/monorepo-1.0.0/implementation/r3-registry-baseline.json");
const r3Counts = { total: 207, rule: 206, "project-validation": 1 };
const r3ApiVersion = "repoatlas.monorepo-r3-registry-baseline/v1";

describe("stage-specific registry baselines", () => {
  it("keeps the R0 and R2 snapshots historical while checking current R3 drift", () => {
    const r0 = JSON.parse(fs.readFileSync(r0Path, "utf8"));
    expect(r0.apiVersion).toBe("repoatlas.monorepo-r0-registry-baseline/v1");
    expect(r0.counts).toEqual({ total: 200, rule: 199, "project-validation": 1 });
    const r2 = JSON.parse(fs.readFileSync(r2Path, "utf8"));
    expect(r2.apiVersion).toBe("repoatlas.monorepo-r2-registry-baseline/v1");
    expect(r2.counts).toEqual({ total: 203, rule: 202, "project-validation": 1 });

    const current = buildBaseline({ expectedCounts: r3Counts, apiVersion: r3ApiVersion });
    expect(current.counts).toEqual(r3Counts);
    expect(current.apiVersion).toBe(r3ApiVersion);
    expect(() => buildBaseline({ expectedCounts: { ...r3Counts, total: 200 }, apiVersion: r3ApiVersion }))
      .toThrow(/Built-in registry count changed/);
  });

  it("keeps the R3 snapshot synchronized with the shared builder", () => {
    const snapshot = fs.readFileSync(r3Path, "utf8");
    const current = buildBaseline({ expectedCounts: r3Counts, apiVersion: r3ApiVersion });
    expect(snapshot).toBe(serializeBaseline(current) + "\n");
  });
});
