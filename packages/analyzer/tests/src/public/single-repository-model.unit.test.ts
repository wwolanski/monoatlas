import { describe, expect, it } from "vitest";

import { validateAuthoredArchitecture } from "#src/features/architecture/domain/owner-architecture-config.js";
import type { AuthoredRepositoryConfig } from "#src/features/architecture/domain/owner-architecture-config.types.js";
import type { TestingSystemDeclaration } from "#src/features/architecture/domain/testing-system.types.js";
import {
  authorRepositoryConfiguration, createSeedDesign, createSeedProject, createSystemSeedDesign, createSystemSeedProject, getRepositoryDesignCoverage, readRepositoryConfiguration, resolveRepositoryModel, resolveRepositoryOwner,
  validateRepositoryModelConfig, getRepositoryModelReference, renderPackageBlueprint,
  createVitestPolicy, inspectRepositoryModelPath, resolveTestingExecutionPolicyRuleIds,
  testingExecutionPolicyRuleIds, vitestExecutionPolicyRuleIds,
} from "#src/public/architecture.js";
import { resolveRepositoryConfig } from "#src/public/config.js";
import { mutableFixture, type MutableFixture } from "#tests/support/mutable-fixture.js";
import { effectiveSeedConfiguration, seedConfiguration } from "#tests/support/seed-json.js";

const seedConfig = (starters = false): MutableFixture<AuthoredRepositoryConfig> => {
  const config = effectiveSeedConfiguration(createSeedProject(createSeedDesign({ selection: { starters } })).entries);
  expect(validateAuthoredArchitecture(config)).toEqual([]);
  return config as MutableFixture<AuthoredRepositoryConfig>;
};
const addTestingOwner = (config: { testingSystem?: MutableFixture<TestingSystemDeclaration> }, { owner, root }: { owner: TestingSystemDeclaration["owners"][number]["owner"]; root: string }) => {
  const existing = config.testingSystem!.owners.find(({ owner: id }) => id.startsWith("application:"))!;
  const ownerDeclaration = { ...structuredClone(existing), owner, sourceRoots: ["src"], testRoot: "tests", management: "managed" as const, reason: null };
  config.testingSystem!.owners.push(ownerDeclaration);
  const template = config.testingSystem!.suites.find(({ owner: id, kind }) => id === existing.owner && kind === "unit")!;
  const suiteId = `${owner.replace(":", "-")}-unit`;
  const suite = { ...structuredClone(template), id: suiteId, owner,
    cwd: root, config: root === "." ? null : `${root}/vitest.config.js`,
    files: { include: [`${root === "." ? "" : `${root}/`}tests/**/*.unit.test.*`], exclude: [] } };
  config.testingSystem!.suites.push(suite);
  for (const gate of config.testingSystem!.gates) {
    gate.scopeOwners.push(owner);
    gate.requiredSuites.push({ suite: suiteId, variants: suite.variants.map(({ id }) => id) });
  }
};

describe("one explicit repository configuration", () => {
  it("uses the owner model for a single generated application without a format selector", () => {
    const config = seedConfiguration(createSeedProject(createSeedDesign()).entries);
    expect(config.architectureVersion).toBe(4);
    expect(config).not.toHaveProperty("configVersion");
    expect(validateRepositoryModelConfig(config)).toEqual([]);
    const resolved = resolveRepositoryConfig(config, "/repository");
    expect(resolved.model.applications.map((app) => app.id)).toEqual(["client"]);
    expect(resolveRepositoryOwner(resolved.model, "client/src/features/example/ui/view.tsx").owner)
      .toMatchObject({ kind: "business-unit", applicationId: "client", unitId: "example" });
  });

  it("resolves a v3 testing declaration through the public repository configuration API", () => {
    const config = seedConfig();
    config.testingSystem!.apiVersion = "monoatlas.testing-system/v3";
    config.testingSystem!.vitestPolicy = null;
    for (const suite of config.testingSystem!.suites) suite.executionPolicy = null;
    expect(validateRepositoryModelConfig(config)).toEqual([]);
    const resolved = resolveRepositoryConfig(config, "/repository");
    expect(resolved.testingSystem?.apiVersion).toBe("monoatlas.testing-system/v3");
    expect(resolved.testingSystem?.suites.every((suite) => Object.hasOwn(suite, "executionPolicy"))).toBe(true);

    const incomplete = structuredClone(config);
    delete incomplete.testingSystem!.suites[0].executionPolicy;
    expect(validateRepositoryModelConfig(incomplete).some(({ field }) => field.endsWith("suites.0.executionPolicy"))).toBe(true);
  });

  it("exports the v3 execution rule inventories and suite resolver from the public architecture API", () => {
    const config = seedConfig(true);
    config.testingSystem!.apiVersion = "monoatlas.testing-system/v3";
    config.testingSystem!.vitestPolicy = createVitestPolicy(1);
    const suite = config.testingSystem!.suites.find(({ runner }) => runner === "vitest");
    if (!suite) throw new Error("Generated client testing system has no Vitest suite");
    suite.executionPolicy = { environmentProof: "project", maxWorkers: 1, maxConcurrency: 1, budget: null };

    expect(testingExecutionPolicyRuleIds).toEqual([
      "TEST-050", "TEST-051", "TEST-052", "TEST-053", "TEST-054", "TEST-055",
    ]);
    expect(vitestExecutionPolicyRuleIds).toEqual(["VITEST-040"]);
    expect(resolveTestingExecutionPolicyRuleIds(config.testingSystem, suite.id)).toEqual([
      "TEST-050", "TEST-051", "TEST-052", "VITEST-040", "TEST-053", "TEST-054", "TEST-055",
    ]);
  });

  it("activates system requirements only from an explicit system declaration", () => {
    const reference = getRepositoryModelReference(seedConfig());
    const ruleIds = reference.applications.flatMap((app) => app.ruleApplications.map((entry) => entry.ruleId));
    for (const ruleId of ["API-008", "API-009", "ARTIFACT-001", "ENV-001", "ENV-002", "AUTH-001"]) {
      expect(ruleIds).not.toContain(ruleId);
    }
  });

  it("adds only the system declarations for this client to its local check list", () => {
    const { config } = createSystemSeedProject(createSystemSeedDesign());
    const location = inspectRepositoryModelPath(config, "apps/client/src");
    const coverage = getRepositoryDesignCoverage(readRepositoryConfiguration(config), location, ["BOUNDARY-007"]);
    const ids = coverage.rules.map(({ ruleId }) => ruleId);
    expect(ids).toEqual(expect.arrayContaining(["BOUNDARY-007", "API-009", "ENV-002"]));
    expect(ids).not.toContain("API-008");
    expect(ids).not.toContain("DEAD-001");
    expect(coverage.analysis.status).toBe("not-run");
  });

  it.each([1, 2])("rejects configVersion %i rather than selecting a different reader", (configVersion) => {
    expect(() => resolveRepositoryConfig({ ...seedConfig(), configVersion }, "/repository"))
      .toThrow(/configVersion/);
  });

  it("rejects the flat client document and missing configuration before checks", () => {
    expect(() => resolveRepositoryConfig({ architecture: {}, paths: { source: "src" }, rules: {} }, "/repository"))
      .toThrow(/incomplete or invalid explicit configuration/);
    expect(() => resolveRepositoryConfig(undefined, "/repository")).toThrow(/no checks have run/);
  });

  it("gives an explicitly owned root application normal source paths and respects a deeper workspace", () => {
    const config = seedConfig();
    config.workspaces.client = { root: ".", manifest: "package.json" };
    config.workspaces.tools = { root: "tools", manifest: "tools/package.json" };
    config.unmanaged.tools = { workspaceId: "tools", reason: "Independent tool outside the application." };
    const model = resolveRepositoryModel(config);
    expect(model.applications[0].paths.source).toBe("src");
    expect(resolveRepositoryOwner(model, "src/features/example/domain/value.ts").owner)
      .toMatchObject({ applicationId: "client", unitId: "example" });
    expect(resolveRepositoryOwner(model, "tools/build.js"))
      .toMatchObject({ status: "unmanaged", workspaceId: "tools", owner: null });
  });

  it("keeps identical business-unit names distinct across applications", () => {
    const config = seedConfig();
    config.workspaces.admin = { root: "admin", manifest: "admin/package.json" };
    config.applications.admin = { ...structuredClone(config.applications.client), workspaceId: "admin" };
    addTestingOwner(config, { owner: "application:admin", root: "admin" });
    const model = resolveRepositoryModel(config);
    expect(resolveRepositoryOwner(model, "admin/src/features/example/ui/view.tsx").owner)
      .toMatchObject({ applicationId: "admin", unitId: "example" });
    expect(resolveRepositoryOwner(model, "client/src/features/example/ui/view.tsx").owner)
      .toMatchObject({ applicationId: "client", unitId: "example" });
  });

  it.each(["layered", "auto"] as const)("resolves %s package roles at the repository root without capturing a nested application", (layout) => {
    const config = mutableFixture(readRepositoryConfiguration(seedConfig()));
    const blueprint = renderPackageBlueprint({ name: "@example/core", blueprint: "pure", distribution: "source", examples: false });
    config.workspaces.core = { root: "packages/core", manifest: "packages/core/package.json" };
    config.packages.core = { workspaceId: "core", name: "@example/core", capabilities: mutableFixture(blueprint.capabilities),
      contract: mutableFixture(blueprint.contract), policy: { ...mutableFixture(blueprint.policy), layout } };
    addTestingOwner(config, { owner: "package:core", root: "packages/core" });
    const authored = authorRepositoryConfiguration(config);
    expect(validateRepositoryModelConfig(authored)).toEqual([]);
    const inspection = inspectRepositoryModelPath(authored, "packages/core/src/domain/value.ts", {
      directories: ["packages/core/src/domain", "packages/core/src/application"],
    });
    expect(inspection).toMatchObject({ packageId: "core", role: "domain", boundaryPath: "packages/core" });
    expect(inspection.node!.path).toBe("packages/core/src/domain");
    expect(resolveRepositoryOwner(resolveRepositoryModel(config), "client/src/features/example/domain/value.ts").owner)
      .toMatchObject({ kind: "business-unit", applicationId: "client" });
  });
});
