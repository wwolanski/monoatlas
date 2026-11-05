import { describe, expect, it } from "vitest";
import { createSeedDesign, createSeedProject, resolveRepositoryModel, resolveRepositoryOwner,
  validateRepositoryModelConfig, getRepositoryModelReference, renderPackageBlueprint,
  inspectRepositoryModelPath } from "../../src/public/architecture.js";
import { resolveRepositoryConfig } from "../../src/public/config.js";

const seedConfig = () => JSON.parse(createSeedProject(createSeedDesign()).entries
  .find((entry) => entry.path === ".repoatlas/config.yaml").content);

describe("one explicit repository configuration", () => {
  it("uses the owner model for a single generated application without a format selector", () => {
    const config = seedConfig();
    expect(config).not.toHaveProperty("configVersion");
    expect(validateRepositoryModelConfig(config)).toEqual([]);
    const resolved = resolveRepositoryConfig(config, "/repository");
    expect(resolved.model.applications.map((app) => app.id)).toEqual(["client"]);
    expect(resolveRepositoryOwner(resolved.model, "client/src/features/example/ui/view.tsx").owner)
      .toMatchObject({ kind: "business-unit", applicationId: "client", unitId: "example" });
  });

  it("activates system requirements only from an explicit system declaration", () => {
    const reference = getRepositoryModelReference(seedConfig());
    const ruleIds = reference.applications.flatMap((app) => app.ruleApplications.map((entry) => entry.ruleId));
    for (const ruleId of ["API-008", "API-009", "ARTIFACT-001", "ENV-001", "ENV-002", "AUTH-001"]) {
      expect(ruleIds).not.toContain(ruleId);
    }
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
    const model = resolveRepositoryModel(config);
    expect(resolveRepositoryOwner(model, "admin/src/features/example/ui/view.tsx").owner)
      .toMatchObject({ applicationId: "admin", unitId: "example" });
    expect(resolveRepositoryOwner(model, "client/src/features/example/ui/view.tsx").owner)
      .toMatchObject({ applicationId: "client", unitId: "example" });
  });

  it.each(["layered", "auto"])("resolves %s package roles at the repository root without capturing a nested application", (layout) => {
    const config = seedConfig();
    const blueprint = renderPackageBlueprint({ name: "@example/core", blueprint: "pure", distribution: "source", examples: false });
    config.workspaces.core = { root: ".", manifest: "package.json" };
    config.packages.core = { workspaceId: "core", name: "@example/core", capabilities: blueprint.capabilities,
      contract: blueprint.contract, policy: { ...blueprint.policy, layout } };
    expect(validateRepositoryModelConfig(config)).toEqual([]);
    const inspection = inspectRepositoryModelPath(config, "src/domain/value.ts", {
      directories: ["src/domain", "src/application"],
    });
    expect(inspection).toMatchObject({ packageId: "core", role: "domain", boundaryPath: "." });
    expect(inspection.node.path).toBe("src/domain");
    expect(resolveRepositoryOwner(resolveRepositoryModel(config), "client/src/features/example/domain/value.ts").owner)
      .toMatchObject({ kind: "business-unit", applicationId: "client" });
  });
});
