/*
 * @scenario-id monoatlas-registry-coverage
 * @targets repository, package:analyzer
 * @scenario reports missing and orphan contract tests independently
 * @flow Read the analyzer rule and policy registries → run repository coverage checks → compare their linked contracts.
 * @expect The repository produces this verified result: reports missing and orphan contract tests independently
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { architectureDecisionCatalog } from "@monoatlas/analyzer/architecture";
import { lintMessageRegistry } from "@monoatlas/analyzer/registry";
import { getRegistryContractIssues, getRegistryCoverage } from "../../scripts/check-registry-coverage.mjs";

const scratch = [];
afterEach(() => {
  for (const directory of scratch.splice(0)) fs.rmSync(directory, { recursive: true, force: true });
});

describe("registry completeness gate", () => {
  it("reports missing and orphan contract tests independently", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-registry-coverage-"));
    scratch.push(root);
    for (const file of ["src/features/rules/domain/registry/new-rule.ts", "tests/src/features/rules/domain/registry/orphan.unit.test.ts"]) {
      const target = path.join(root, "packages/analyzer", file);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, "");
    }
    expect(getRegistryCoverage(root)).toMatchObject({
      missing: ["new-rule.unit.test.ts"], orphan: ["orphan.unit.test.ts"], covered: 0, total: 1, percentage: 0,
    });
  });

  it("checks actual public contracts in addition to test-file presence", () => {
    expect(getRegistryContractIssues()).toEqual([]);
    const registry = structuredClone(lintMessageRegistry);
    registry.quality.fileLines.reason = "";
    expect(getRegistryContractIssues(registry)).toEqual([expect.stringMatching(/Rule contract:.*reason/)]);
  });

  it("rejects broken links in either direction and retired public IDs", () => {
    const registry = structuredClone(lintMessageRegistry);
    const rule = Object.values(registry.architecture).find(({ code }) => code === "PLACEMENT-001");
    rule.configuration.architecture.effects = ["missing-effect"];
    expect(getRegistryContractIssues(registry)).toEqual([expect.stringMatching(/Policy references:/)]);

    const catalog = structuredClone(architectureDecisionCatalog);
    catalog.policyEffects.definitions.find(({ id }) => id === "ui-hook-placement").checks[0].rule = "ARCH-031";
    expect(getRegistryContractIssues(lintMessageRegistry, catalog)).toEqual([expect.stringMatching(/Policy references:.*ARCH-031/)]);

    const retired = structuredClone(lintMessageRegistry);
    retired.quality.fileLines.code = "ARCH-999";
    expect(getRegistryContractIssues(retired).some((issue) => /retired MonoAtlas rule ID/.test(issue))).toBe(true);
  });
});
