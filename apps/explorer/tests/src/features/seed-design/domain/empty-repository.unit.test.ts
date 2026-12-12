import { createRepositoryDesign, createRepositorySeedProject, readRepositoryDesign, validateRepositoryModelConfig } from "@monoatlas/analyzer/architecture";
import { describe, expect, it } from "vitest";

import { createEmptyRepositoryConfig } from "@explorer/features/seed-design/domain/empty-repository.js";
import { addRepositoryApplication, addRepositoryPackage, updateRepositoryUnits } from "@explorer/features/seed-design/domain/repository-draft.js";

describe("empty repository setup", () => {
  it("starts with no owners and can be exported as a repository design", () => {
    const config = createEmptyRepositoryConfig();

    expect(validateRepositoryModelConfig(config)).toEqual([]);
    expect(config.workspaces).toEqual({});
    expect(config.applications).toEqual({});
    expect(config.packages).toEqual({});
    expect(config.testingSystem).toBeUndefined();
    expect(readRepositoryDesign(createRepositoryDesign(config))).toEqual(config);
  });

  it.each([
    ["React application", (config: ReturnType<typeof createEmptyRepositoryConfig>) => updateRepositoryUnits(addRepositoryApplication(config, "storefront", "react-client"), "storefront", ["orders"])],
    ["Node server", (config: ReturnType<typeof createEmptyRepositoryConfig>) => updateRepositoryUnits(addRepositoryApplication(config, "api", "node-server"), "api", ["inventory"])],
    ["package", (config: ReturnType<typeof createEmptyRepositoryConfig>) => addRepositoryPackage(config, "shared", "pure")],
  ])("creates an exportable first %s", (_label, addOwner) => {
    const config = addOwner(createEmptyRepositoryConfig());

    expect(validateRepositoryModelConfig(config)).toEqual([]);
    expect(readRepositoryDesign(createRepositoryDesign(config))).toEqual(config);
    expect(createRepositorySeedProject(createRepositoryDesign(config)).entries.length).toBeGreaterThan(0);
  });
});
