import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { buildRegistrySnapshot, serializeRegistrySnapshot } from "../../../../../scripts/baselines/registry-snapshot.mjs";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../..");
const snapshotPath = path.join(repositoryRoot,
  "packages/analyzer/tests/fixtures/registry-baselines/testing-system-registry-baseline.json");
const expectedCounts = { total: 358, rule: 357, "project-validation": 1 };
const apiVersion = "monoatlas.testing-system-registry-baseline/v1";
const acceptanceCorpora = [["testing-system", "scripts/acceptance/testing-system.mjs",
  "Installed runner discovery, execution, ownership, metadata, controls, coverage, and polyglot evidence."]];

function currentSnapshot() {
  return buildRegistrySnapshot({ expectedCounts, apiVersion, additionalAcceptanceCorpora: acceptanceCorpora });
}

describe("current registry contract", () => {
  it("includes the testing-system consumer and validates the registry shape", () => {
    const snapshot = currentSnapshot();
    const entries = snapshot.entries.map(({ contract }) => contract);

    expect(snapshot.counts).toEqual(expectedCounts);
    expect(entries.filter(({ kind }) => kind === "project-validation")).toHaveLength(1);
    expect(snapshot.acceptanceCorpora.map(({ id }) => id)).toContain("testing-system");
    expect(() => buildRegistrySnapshot({ expectedCounts: { ...expectedCounts, total: 200 }, apiVersion,
      additionalAcceptanceCorpora: acceptanceCorpora }))
      .toThrow(/Built-in registry count changed/);
  });

  it("keeps the checked snapshot synchronized with the current builder", () => {
    expect(fs.readFileSync(snapshotPath, "utf8")).toBe(`${serializeRegistrySnapshot(currentSnapshot())}\n`);
  });
});
