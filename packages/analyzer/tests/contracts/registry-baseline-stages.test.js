import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { buildBaseline, serializeBaseline } from "../../../../scripts/baselines/monorepo-r0-registry.mjs";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../");
const r0Path = path.join(repositoryRoot, "docs/plans/monorepo-1.0.0/implementation/r0-registry-baseline.json");
const r2Path = path.join(repositoryRoot, "docs/plans/monorepo-1.0.0/implementation/r2-registry-baseline.json");
const r2Counts = { total: 203, rule: 202, "project-validation": 1 };
const r2ApiVersion = "repoatlas.monorepo-r2-registry-baseline/v1";

describe("stage-specific registry baselines", () => {
  it("keeps the R0 snapshot historical while checking current R2 registry drift", () => {
    const r0 = JSON.parse(fs.readFileSync(r0Path, "utf8"));
    expect(r0.apiVersion).toBe("repoatlas.monorepo-r0-registry-baseline/v1");
    expect(r0.counts).toEqual({ total: 200, rule: 199, "project-validation": 1 });

    const current = buildBaseline({ expectedCounts: r2Counts, apiVersion: r2ApiVersion });
    expect(current.counts).toEqual(r2Counts);
    expect(current.apiVersion).toBe(r2ApiVersion);
    expect(() => buildBaseline({ expectedCounts: { ...r2Counts, total: 200 }, apiVersion: r2ApiVersion }))
      .toThrow(/Built-in registry count changed/);
  });

  it("keeps the R2 snapshot synchronized with the shared builder", () => {
    const snapshot = fs.readFileSync(r2Path, "utf8");
    const current = buildBaseline({ expectedCounts: r2Counts, apiVersion: r2ApiVersion });
    expect(snapshot).toBe(serializeBaseline(current) + "\n");
  });
});
