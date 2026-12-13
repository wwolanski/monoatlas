import { ESLint } from "eslint";
import importX from "eslint-plugin-import-x";
import { describe, expect, it, vi } from "vitest";

import {
  createMonoAtlasImportResolver,
  serializeOxlintImportResolver,
} from "#src/features/analysis/infrastructure/eslint/oxlint-import-resolver.js";
import { createOxlintImportXPlugin } from "#src/features/analysis/infrastructure/eslint/oxlint-import-x-plugin.js";

describe("Oxlint import rule context", () => {
  it.each([undefined, { project: "/repo/tsconfig.json" }])("shares only import settings for resolver options %j", (options) => {
    const importSettings = { "import-x/core-modules": ["virtual"], "import/core-modules": ["legacy-virtual"] };
    const settings = {
      ...importSettings,
      monoatlas: { oxlintImportResolver: options, architecture: { root: "/repo" } },
      "boundaries/elements": [{ type: "feature" }],
    };
    const unresolved = vi.spyOn(importX.rules["no-unresolved"], "create").mockReturnValue({});
    const order = vi.spyOn(importX.rules.order, "create").mockReturnValue({});
    try {
      const { rules } = createOxlintImportXPlugin(settings);
      function invokeRule(name: string, filename: string) {
        const rule = rules[name];
        if (!rule || typeof rule !== "object" || !("create" in rule) || typeof rule.create !== "function") {
          throw new TypeError(`Missing import rule ${name}`);
        }
        Reflect.apply(rule.create, rule, [{ settings, filename }]);
      }
      invokeRule("no-unresolved", "/repo/src/first.js");
      invokeRule("order", "/repo/src/second.js");
      const scopedSettings = unresolved.mock.calls[0][0].settings;
      const expectedResolver: unknown = expect.objectContaining({ interfaceVersion: 3, resolve: expect.any(Function) as unknown });
      expect(order.mock.calls[0][0].settings).toBe(scopedSettings);
      expect(scopedSettings).toEqual({
        ...importSettings,
        ...(options && { "import-x/resolver-next": [expectedResolver] }),
      });
    } finally {
      unresolved.mockRestore();
      order.mockRestore();
    }
  });
});

describe("Oxlint import resolver serialization", () => {
  it("serializes only the live MonoAtlas TypeScript resolver instance", () => {
    const options = { project: "/repo/tsconfig.json", alias: { "@": ["/repo/src"] } };
    const resolver = createMonoAtlasImportResolver(options);
    expect(serializeOxlintImportResolver({ "import-x/resolver-next": [resolver] })).toEqual({
      supported: true,
      options,
    });
  });

  it("uses the standard resolver when no resolver is configured", () => {
    expect(serializeOxlintImportResolver({})).toEqual({ supported: true, options: null });
  });

  it("inspects the effective resolver after later config extensions", async () => {
    const supported = createMonoAtlasImportResolver({ project: "/repo/tsconfig.json" });
    const custom = { interfaceVersion: 3, resolve: () => ({ found: false }) };
    const eslint = new ESLint({
      cwd: process.cwd(),
      overrideConfigFile: true,
      overrideConfig: [
        { files: ["**/*.ts"], settings: { "import-x/resolver-next": [supported] } },
        { files: ["**/*.ts"], settings: { "import-x/resolver-next": [custom] } },
      ],
    });
    const effective = await eslint.calculateConfigForFile("packages/analyzer/src/index.ts") as { settings: Record<string, unknown> };
    expect(serializeOxlintImportResolver(effective.settings).supported).toBe(false);
  });

  it("rejects custom, composed, and legacy resolver settings even with stale metadata", () => {
    const customResolver = { interfaceVersion: 3, resolve: () => ({ found: false }) };
    const stale = { monoatlas: { oxlintImportResolver: { project: "/stale/tsconfig.json" } } };
    expect(serializeOxlintImportResolver({
      ...stale,
      "import-x/resolver-next": [customResolver],
    }).supported).toBe(false);
    expect(serializeOxlintImportResolver({
      "import-x/resolver-next": [createMonoAtlasImportResolver({ project: "/repo/tsconfig.json" }), customResolver],
    }).supported).toBe(false);
    expect(serializeOxlintImportResolver({
      ...stale,
      "import-x/resolver": { custom: { customOption: true } },
    }).supported).toBe(false);
    expect(serializeOxlintImportResolver(stale)).toEqual({ supported: true, options: null });
  });
});
