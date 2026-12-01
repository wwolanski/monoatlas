import { describe, expect, it } from "vitest";
import { ESLint } from "eslint";
import {
  createRepoAtlasImportResolver,
  serializeOxlintImportResolver,
} from "@/infrastructure/eslint/oxlint-import-resolver.js";

describe("Oxlint import resolver serialization", () => {
  it("serializes only the live RepoAtlas TypeScript resolver instance", () => {
    const options = { project: "/repo/tsconfig.json", alias: { "@": ["/repo/src"] } };
    const resolver = createRepoAtlasImportResolver(options);
    expect(serializeOxlintImportResolver({ "import-x/resolver-next": [resolver] })).toEqual({
      supported: true,
      options,
    });
  });

  it("uses the standard resolver when no resolver is configured", () => {
    expect(serializeOxlintImportResolver({})).toEqual({ supported: true, options: null });
  });

  it("inspects the effective resolver after later config extensions", async () => {
    const supported = createRepoAtlasImportResolver({ project: "/repo/tsconfig.json" });
    const custom = { interfaceVersion: 3, resolve: () => ({ found: false }) };
    const eslint = new ESLint({
      cwd: process.cwd(),
      overrideConfigFile: true,
      overrideConfig: [
        { files: ["**/*.js"], settings: { "import-x/resolver-next": [supported] } },
        { files: ["**/*.js"], settings: { "import-x/resolver-next": [custom] } },
      ],
    });
    const effective = await eslint.calculateConfigForFile("packages/analyzer/src/public/index.js");
    expect(serializeOxlintImportResolver(effective.settings).supported).toBe(false);
  });

  it("rejects custom, composed, and legacy resolver settings even with stale metadata", () => {
    const customResolver = { interfaceVersion: 3, resolve: () => ({ found: false }) };
    const stale = { repoatlas: { oxlintImportResolver: { project: "/stale/tsconfig.json" } } };
    expect(serializeOxlintImportResolver({
      ...stale,
      "import-x/resolver-next": [customResolver],
    }).supported).toBe(false);
    expect(serializeOxlintImportResolver({
      "import-x/resolver-next": [createRepoAtlasImportResolver({ project: "/repo/tsconfig.json" }), customResolver],
    }).supported).toBe(false);
    expect(serializeOxlintImportResolver({
      ...stale,
      "import-x/resolver": { custom: { customOption: true } },
    }).supported).toBe(false);
    expect(serializeOxlintImportResolver(stale)).toEqual({ supported: true, options: null });
  });
});
