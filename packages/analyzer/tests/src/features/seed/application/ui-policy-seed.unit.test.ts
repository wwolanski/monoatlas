import { describe, expect, it } from "vitest";

import { createPortableArchitecture } from "#src/features/architecture/domain/portable-architecture.js";
import { publicRenderPackageBlueprint } from "#src/features/architecture/domain/public-contract.js";
import { createRepositoryDesign } from "#src/features/architecture/domain/repository-design.js";
import { createSeedDesign, createSeedDesignFromPreset, createSeedProject } from "#src/features/seed/composition/client-seed.js";
import { createRepositorySeedProject } from "#src/features/seed/composition/repository-seed.js";
import { seedJson } from "#tests/support/seed-json.js";

import { repositoryModelConfig } from "../../../../../../../scripts/acceptance/fixtures/repository-model.mjs";

type Mutable<T> = { -readonly [Key in keyof T]: Mutable<T[Key]> };
const editable = <T>(value: T): Mutable<T> => structuredClone(value) as Mutable<T>;

const integrity = {
  moduleExports: { semantics: "css-modules", exportConvention: "as-is", importBindings: "default" },
  customProperties: null, behavioralSelectors: false, unusedPrivateExports: false,
  cascadeConflicts: false, inventoryAudit: true,
} as const;

describe("seed UI policy declarations", () => {
  it("round-trips explicitly selected host and feature policies through the project", () => {
    const design = createSeedDesign({ featureNames: ["orders"], architecture: {
      decisions: { "ui-style-integrity": integrity },
      features: { orders: { decisions: { "ui-style-integrity": null } } },
    } });
    expect(design.architecture.decisions["ui-style-integrity"]).toEqual(integrity);
    expect(design.architecture.features.orders.decisions["ui-style-integrity"]).toBeNull();
    const project = createSeedProject(design);
    expect(project.architecture.decisions["ui-style-integrity"]).toEqual(integrity);
    expect(createSeedProject(JSON.parse(JSON.stringify(design)) as typeof design).architecture).toEqual(project.architecture);
  });

  it("rejects incomplete opt-in policies rather than persisting partial choices", () => {
    expect(() => createSeedDesign({ architecture: { decisions: {
      "ui-style-integrity": { ...integrity, inventoryAudit: undefined },
    } } } as never)).toThrow(/inventoryAudit/);
  });

  it("preserves preset overrides and leaves defaults unselected", () => {
    const plain = createSeedDesignFromPreset("point-of-sale");
    expect(Object.hasOwn(plain.architecture.decisions, "ui-style-integrity")).toBe(false);
    const selected = createSeedDesignFromPreset("point-of-sale", { architecture: { decisions: { "ui-style-integrity": integrity } } });
    expect(selected.architecture.decisions["ui-style-integrity"]).toEqual(integrity);
    expect(createSeedProject(selected).architecture.decisions["ui-style-integrity"]).toEqual(integrity);
  });

  it("keeps selected portable UI policy in the generated repository config", () => {
    const config = repositoryModelConfig({ apps: [], servers: [], packages: [
      { id: "widgets", workspaceId: "widgets", root: "packages/widgets", name: "@example/widgets", capabilities: ["browser"] },
    ], unmanaged: [] });
    const portable = createPortableArchitecture({ ui: true }, { "ui-style-integrity": integrity }, []);
    const generated = publicRenderPackageBlueprint({ name: "@example/widgets", blueprint: "browser", distribution: "source", examples: false,
      policy: { ...config.packages.widgets.policy, enabled: true, layout: "layered", sourceEntrypoints: ["src/index.ts"], portable } });
    config.packages.widgets.contract = editable(generated.contract);
    config.packages.widgets.capabilities = [...generated.capabilities];
    config.packages.widgets.policy = editable(generated.policy) as typeof config.packages.widgets.policy;
    const project = createRepositorySeedProject(createRepositoryDesign(config));
    const configFile = project.entries.find((entry) => entry.path === ".monoatlas/config.yaml");
    expect(seedJson(configFile!.content, "packages", "widgets", "architecture", "decisions", "portable")).toEqual(portable);
  });
});
