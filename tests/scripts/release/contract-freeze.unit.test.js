import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildContractSnapshot,
  checkContractBaseline,
  compareContractBaseline,
  writeContractBaseline,
} from "../../../scripts/release/contract-freeze.mjs";

const temporaryDirectories = [];

function temporaryBaseline() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-contract-freeze-"));
  temporaryDirectories.push(directory);
  return path.join(directory, "baseline.json");
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) fs.rmSync(directory, { recursive: true, force: true });
});

describe("candidate public contract freeze", () => {
  it("builds a deterministic public snapshot without import-time writes", () => {
    const first = buildContractSnapshot();
    const second = buildContractSnapshot();

    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
    expect(first.packages["@monoatlas/analyzer"].manifest.exports).toBeDefined();
    expect(first.packages["@monoatlas/cli"].manifest.analyzerDependency).toBe(first.packages["@monoatlas/analyzer"].manifest.version);
    expect(first.packages["@monoatlas/analyzer"].publicFiles["packages/analyzer/dist/public/architecture.d.ts"]).toContain("ArchitecturePolicyModel");
    expect(first.schemas.repositoryModelConfigSchema.properties.catalogVersion.const).toBe(1);
    expect(first.catalogs.seedRuntime["react-vite"].engines.node).toBe(">=24.22.1 <25 || >=26.12.1 <27");
    expect(first.catalogs.serverRuntime.node.engines).toBe(">=24.22.1 <25 || >=26.12.1 <27");
    expect(first.catalogs.serverRuntime.node.reference).toBe("24.22.1");
    expect(first.modelVersions.runtime).toMatchObject({
      analysis: "monoatlas.analysis/v2",
      execution: "monoatlas.execution/v2",
      repositoryModel: "monoatlas.repository-model/v1",
      repositoryDesign: "monoatlas.repository-design/v2",
      repositoryPathInspection: "monoatlas.repository-path-inspection/v1",
      changePlan: "monoatlas.change-plan/v3",
    });
    expect(first.modelVersions.declaredInPublicTypes).toContain("monoatlas.server-seed-design/v2");
  });

  it.each([
    ["manifest", (snapshot) => { snapshot.packages["@monoatlas/analyzer"].manifest.engines.node = ">=999.0.0"; }],
    ["schema", (snapshot) => { snapshot.schemas.repositoryModelConfigSchema.properties.catalogVersion.const = 99; }],
    ["runtime catalog", (snapshot) => { snapshot.catalogs.serverRuntime.node.reference = "99.0.0"; }],
    ["model API version", (snapshot) => { snapshot.modelVersions.runtime.repositoryDesign = "monoatlas.repository-design/v99"; }],
    ["registry atom", (snapshot) => { snapshot.registry.find(({ id }) => id === "TYPECHECK-001").remediation += " Review the project config."; }],
  ])("detects %s drift", (_label, change) => {
    const baselinePath = temporaryBaseline();
    const snapshot = buildContractSnapshot();
    writeContractBaseline(snapshot, baselinePath);
    expect(checkContractBaseline(snapshot, baselinePath)).toBe(true);

    const changed = structuredClone(snapshot);
    change(changed);
    expect(compareContractBaseline(changed, baselinePath)).toBe(false);
    expect(() => checkContractBaseline(changed, baselinePath)).toThrow(/Public contract drift detected/);
  });

  it("requires the sole project-validation obligation to remain TYPECHECK-001", () => {
    const snapshot = buildContractSnapshot();
    const projectValidations = snapshot.registry.filter(({ kind }) => kind === "project-validation");
    expect(projectValidations.map(({ id }) => id)).toEqual(["TYPECHECK-001"]);
  });

  it("reports missing and malformed baselines clearly", () => {
    const baselinePath = temporaryBaseline();
    const snapshot = buildContractSnapshot();
    expect(() => checkContractBaseline(snapshot, baselinePath)).toThrow(/Cannot read contract-freeze JSON/);

    fs.writeFileSync(baselinePath, "{ broken json");
    expect(() => checkContractBaseline(snapshot, baselinePath)).toThrow(/Cannot read contract-freeze JSON/);
  });
});
