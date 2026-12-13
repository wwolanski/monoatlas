import { describe, expect, it } from "vitest";

import { materializeRepositoryConfig } from "#src/features/architecture/domain/repository-configuration.js";
import { resolveRepositoryModel, resolveRepositoryOwner, validateRepositoryModelConfig } from "#src/features/architecture/domain/repository-model.js";

const technicalConfig = () => materializeRepositoryConfig({
  workspaces: { desktop: { root: "desktop", manifest: null }, reader: { root: "desktop/python", manifest: null } },
  technical: { desktop: { workspaceId: "desktop", language: "csharp", reason: "Desktop executable." },
    reader: { workspaceId: "reader", language: "python", reason: "Independent reader boundary." } },
});

describe("technical repository owner identities", () => {
  it("resolves explicit nested boundaries without npm manifests", () => {
    const config = technicalConfig();
    expect(validateRepositoryModelConfig(config)).toEqual([]);
    const model = resolveRepositoryModel(config);
    expect(resolveRepositoryOwner(model, "desktop/python/reader.py")).toMatchObject({
      owner: { kind: "technical", technicalId: "reader", workspaceId: "reader" }, path: "desktop/python",
    });
    expect(resolveRepositoryOwner(model, "desktop/plugin/main.cs")).toMatchObject({
      owner: { kind: "technical", technicalId: "desktop" }, path: "desktop",
    });
    expect(resolveRepositoryOwner(model, "desktop-extra/main.py").owner).toBeNull();
  });

  it("requires technical ownership for a workspace without a manifest", () => {
    const config = technicalConfig();
    Reflect.deleteProperty(config.technical!, "reader");
    expect(validateRepositoryModelConfig(config).map((issue) => issue.code)).toContain("invalid-manifest");
  });

  it("rejects duplicate and case-colliding physical roots", () => {
    const config = technicalConfig();
    Object.assign(config.workspaces.reader, { root: "Desktop" });
    expect(validateRepositoryModelConfig(config).map((issue) => issue.code)).toContain("overlapping-roots");
  });

  it("does not accept a fabricated npm manifest on a technical owner", () => {
    const config = technicalConfig();
    Object.assign(config.workspaces.reader, { manifest: "desktop/python/package.json" });
    expect(validateRepositoryModelConfig(config).map((issue) => issue.code)).toContain("invalid-manifest");
  });
});
