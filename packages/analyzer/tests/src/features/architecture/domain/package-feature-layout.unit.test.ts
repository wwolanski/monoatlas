import { Ajv } from "ajv";
import { describe, expect, it } from "vitest";

import { projectOwnerArchitectureChoices } from "#src/features/architecture/composition/owner-architecture-choices.js";
import { authorRepositoryConfiguration, authoredConfigurationPath } from "#src/features/architecture/domain/owner-architecture-config.js";
import { authoredRepositoryConfigSchema } from "#src/features/architecture/domain/owner-architecture-schema.js";
import { packageLayerDefaults, renderPackageBlueprint } from "#src/features/architecture/domain/package-blueprints.js";
import { packageArchitecturePaths } from "#src/features/architecture/domain/package-layers.js";
import { packagePortReferences } from "#src/features/architecture/domain/package-ports.js";
import { createPortableArchitecture } from "#src/features/architecture/domain/portable-architecture.js";
import { materializeRepositoryConfig } from "#src/features/architecture/domain/repository-configuration.js";
import { repositoryModelConfigSchema } from "#src/features/architecture/domain/repository-model-schema.js";
import { resolveRepositoryModel, resolveRepositoryOwner, validateRepositoryModelConfig, readRepositoryConfiguration } from "#src/features/architecture/domain/repository-model.js";
import type { RepositoryModelConfig, RepositoryPackage } from "#src/features/architecture/domain/repository-model.types.js";

const orders = { portsAndAdapters: true, portsAndAdaptersLayout: "directional", publicEntries: ["browser.ts"] } as const;
const payments = { portsAndAdapters: false, portsAndAdaptersLayout: null };
const policy: RepositoryPackage["policy"] = {
  enabled: true, layout: "feature-layered", layers: packageLayerDefaults(true),
  sourceEntrypoints: ["src/index.ts"], allowedDependencies: null,
  enforcePublicImports: true, features: { orders, payments },
};

function repository(overrides: Partial<typeof policy> = {}): RepositoryModelConfig {
  return {
    catalogVersion: 1, applications: {}, unmanaged: {},
    workspaces: { shop: { root: "shop", manifest: "shop/package.json" } },
    packages: { shop: { name: "@example/shop", workspaceId: "shop", capabilities: ["node"], policy: { ...policy, ...overrides } } },
    tooling: materializeRepositoryConfig().tooling,
  };
}

function blueprintSources(examples: boolean): Map<string, string> {
  const { files } = renderPackageBlueprint({ policy, name: "@example/shop", blueprint: "pure", distribution: "source", examples });
  return new Map(files.map(({ path, contents }) => [path, contents]));
}

describe("feature-layered package declarations", () => {
  it("preserves complete portable choices in generated package policy without adding inactive module files", () => {
    const portable = createPortableArchitecture({ "workflow-state": true }, { "workflow-engine": "xstate" }, ["src/workflows"]);
    const generated = renderPackageBlueprint({ name: "@example/workflows", blueprint: "pure", distribution: "source", examples: false,
      policy: { enabled: true, layout: "flat", layers: packageLayerDefaults(), sourceEntrypoints: ["src/index.ts"],
        allowedDependencies: null, enforcePublicImports: true, portsAndAdapters: false,
        portsAndAdaptersLayout: null, portable } });
    expect(generated.policy.portable).toEqual(portable);
    const manifest = JSON.parse(generated.files.find(({ path }) => path === "package.json")!.contents) as { dependencies?: Record<string, string> };
    expect(manifest.dependencies).toEqual({ xstate: expect.any(String) });
    expect(generated.files.map(({ path }) => path)).toEqual(["package.json", "tsconfig.json", "src/index.ts", "tests/src/public-entry.unit.test.mjs", "README.md"]);
  });

  it("round trips both forms and scopes directional ports to the declared feature", () => {
    const config = repository();
    Object.assign(config.packages.shop.policy, { sharedLayers: { shared: "src/shared", ui: "src/shared-ui",
      transport: "src/shared-transport", composition: "src/shared-composition" } });
    const authored = authorRepositoryConfiguration(config);
    const architecture = authored.packages.shop.architecture;
    expect(architecture.decisions.layout).toBe("feature-layered");
    expect(architecture.features?.orders.decisions["public-entries"]).toEqual(["browser.ts"]);
    expect(architecture.decisions["shared-layers"]).toEqual(config.packages.shop.policy.sharedLayers);
    expect(authoredConfigurationPath(["packages", "shop", "policy", "features", "orders", "publicEntries"]))
      .toEqual(["packages", "shop", "architecture", "features", "orders", "decisions", "public-entries"]);
    expect(authoredConfigurationPath(["packages", "shop", "policy", "sharedLayers", "transport"]))
      .toEqual(["packages", "shop", "architecture", "decisions", "shared-layers", "transport"]);
    expect(new Ajv({ strict: false }).compile(authoredRepositoryConfigSchema)(authored)).toBe(true);
    const projected = structuredClone(config);
    Object.assign(projected.packages.shop.policy, { sourceLint: true });
    expect(readRepositoryConfiguration(authored)).toEqual(projected);
    const model = resolveRepositoryModel(authored);
    const choices = projectOwnerArchitectureChoices({ packages: model.packages, config: authored }).packages[0].choices;
    expect(choices.find(({ id }) => id === "public-entries")).toMatchObject({
      kind: "decision", path: "packages.shop.architecture.features.orders.decisions.public-entries",
      value: ["browser.ts"], owner: { kind: "package", packageId: "shop", feature: "orders" },
      source: { declared: true },
    });
    expect(resolveRepositoryOwner(model, "shop/src/features/orders/domain/model.ts")).toMatchObject({
      role: "domain", scope: { kind: "package", packageId: "shop", feature: "orders" },
    });
    const references = packagePortReferences(model.packages[0]);
    expect(references).toHaveLength(1);
    expect(references[0].effects.find(({ ruleId }) => ruleId === "API-012")?.paths)
      .toEqual(["shop/src/features/orders/index.ts", "shop/src/features/orders/browser.ts"]);
    const paths = packageArchitecturePaths(policy).map(({ path }) => path);
    expect(paths).toContain("src/features/orders/infrastructure/adapters/in");
    expect(paths).toContain("src/features/payments/index.ts");
    expect(paths).not.toContain("src/features/payments/application/ports");
  });

  it("rejects incomplete features, mismatched templates, package-wide ports and invalid entry files in both forms", () => {
    const invalid: Partial<typeof policy>[] = [
      { features: undefined }, { features: {} }, { enabled: false },
      { features: { "../other": payments } }, { features: { "bad.name": payments } },
      { layers: { ...policy.layers, ui: "src/features/{feature}/browser.ts/components" } },
      { layers: { ...policy.layers, domain: "src/domain" } },
      { layers: { ...policy.layers, ui: "src/modules/{feature}/ui" } },
      { portsAndAdapters: true, portsAndAdaptersLayout: "flat" as const },
      ...[["../private.ts"], ["index.ts"], ["browser.ts", "browser.ts"], ["domain/model.ts"], ["public.d.ts"]]
        .map((publicEntries) => ({ features: { orders: { ...orders, publicEntries } } })),
    ];
    for (const patch of invalid) {
      const config = repository(patch);
      expect(validateRepositoryModelConfig(config)).not.toEqual([]);
      expect(validateRepositoryModelConfig(authorRepositoryConfiguration(config))).not.toEqual([]);
    }
  });

  it("publishes the required feature map and repeated layer paths in both JSON schemas", () => {
    const validator = new Ajv({ strict: false });
    const checkProfile = validator.compile(repositoryModelConfigSchema);
    const checkAuthored = validator.compile(authoredRepositoryConfigSchema);
    for (const [config, valid] of [
      [repository(), true],
      [repository({ layout: "layered" }), false],
      [repository({ layout: "layered", features: { payments } }), true],
      [repository({ features: {} }), false],
      [repository({ features: { orders: { ...orders, publicEntries: ["../internal.ts"] } } }), false],
      [repository({ layers: { ...policy.layers, domain: "src/domain" } }), false],
    ] as const) {
      expect(checkProfile(config)).toBe(valid);
      expect(checkAuthored(authorRepositoryConfiguration(config))).toBe(valid);
    }
  });

  it("keeps legacy partial repetition available with the layered layout", () => {
    const config = repository({ layout: "layered", features: { payments }, layers: { ...policy.layers, ui: "src/ui" } });
    expect(validateRepositoryModelConfig(config)).toEqual([]);
    expect(packageArchitecturePaths(config.packages.shop.policy).map(({ path }) => path)).not.toContain("src/features/payments/index.ts");
  });

  it.each([true, false])("renders every declared entry with examples enabled = %s", (examples) => {
    const sources = blueprintSources(examples);
    expect(sources.has("src/features/orders/index.ts")).toBe(true);
    expect(sources.get("src/features/orders/browser.ts")).toContain('export type FeatureName = "orders"');
    expect(sources.get("src/features/payments/index.ts")).toContain('export type FeatureName = "payments"');
  });

  it("routes example exports through the feature entry", () => {
    const sources = blueprintSources(true);
    expect(sources.get("src/index.ts")).toContain('from "./features/orders/index.js"');
    expect(sources.get("src/index.ts")).not.toContain("/domain/");
    expect(sources.get("src/features/orders/index.ts")).toContain('from "./domain/money/format-money.js"');
  });

  it("keeps the package API empty when examples are disabled", () => {
    expect(blueprintSources(false).get("src/index.ts")).toBe("export {};\n");
  });
});
