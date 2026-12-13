import { describe, expect, it } from "vitest";

import {
  evaluatePackageSharedBoundaries,
  packageSharedPaths,
  packageSharedRoots,
  packageSharedRuleIds,
  packageSharedRules,
} from "#src/features/architecture/domain/package-shared-boundaries.js";
import type { RepositoryPackage } from "#src/features/architecture/domain/repository-model.js";

const policy = {
  enabled: true,
  layout: "feature-layered",
  layers: {
    domain: "src/features/{feature}/domain",
    application: "src/features/{feature}/application",
    infrastructure: "src/features/{feature}/infrastructure",
    ui: "src/features/{feature}/ui",
    composition: "src/features/{feature}/composition",
  },
  sourceEntrypoints: ["src/index.ts"],
  allowedDependencies: null,
  enforcePublicImports: true,
  typeLocality: false,
  features: { sales: { portsAndAdapters: false, portsAndAdaptersLayout: null } },
  sharedLayers: {
    shared: "src/shared",
    ui: "src/shared-ui",
    transport: "src/shared-transport",
    composition: "src/composition",
  },
} as RepositoryPackage["policy"];

const node = { root: "packages/store", packagePolicy: policy };
const edge = (path: string, sourceTarget: string, status = "resolved") => ({ path, sourceTarget, status, line: 4 });

describe("package shared module boundaries", () => {
  it("activates only requirements with explicit source and target role declarations", () => {
    expect(packageSharedRuleIds).toEqual([
      "BOUNDARY-019", "BOUNDARY-020", "BOUNDARY-021", "BOUNDARY-022", "BOUNDARY-023",
    ]);
    expect(packageSharedRules(policy)).toEqual(packageSharedRuleIds);
    expect(packageSharedRules({ ...policy, sharedLayers: null })).toEqual([]);
    expect(packageSharedRules({ ...policy, layout: "layered", features: undefined })).toEqual([
      "BOUNDARY-020", "BOUNDARY-022", "BOUNDARY-023",
    ]);
  });

  it("uses only observed auto layers and keeps explicit shared roles independent", () => {
    const auto = { ...policy, layout: "auto" as const, features: undefined,
      layers: { domain: "src/domain", application: "src/application", infrastructure: "src/infrastructure",
        ui: "src/ui", composition: "src/wire" } };
    const pkg = { root: ".", packagePolicy: auto };
    const graph = [edge("src/domain/a.ts", "src/shared-ui/b.ts"), edge("src/shared/a.ts", "src/shared-ui/b.ts")];
    expect(evaluatePackageSharedBoundaries(pkg, graph).map(item => item.path)).toEqual(["src/shared/a.ts"]);
    expect(packageSharedRoots(pkg, "BOUNDARY-022")).toEqual(["src/shared"]);
    expect(evaluatePackageSharedBoundaries({ ...pkg, observedRoles: auto.layers }, graph).map(item => item.path))
      .toEqual(["src/domain/a.ts", "src/shared/a.ts"]);
    expect(packageSharedRules({ ...auto, layout: "flat", sharedLayers: {
      shared: null, composition: null, ui: "src/shared-ui", transport: null,
    } })).toEqual([]);
  });

  it("expands declared feature layer roots and scopes rules by their source roles", () => {
    expect(packageSharedRoots(node, "BOUNDARY-019")).toEqual(["packages/store/src/shared"]);
    expect(packageSharedRoots(node, "BOUNDARY-021")).toEqual(["packages/store/src/features/sales"]);
    expect(packageSharedRoots(node, "BOUNDARY-022")).toContain("packages/store/src/features/sales/domain");
    expect(packageSharedPaths(node, "BOUNDARY-022", [
      "packages/store/src/features/sales/domain/price.ts",
      "packages/store/src/features/sales/ui/price.tsx",
      "packages/store/src/shared-ui/button.tsx",
    ])).toEqual(["packages/store/src/features/sales/domain/price.ts"]);
  });

  it("reports only resolved edges between the explicitly named package roles", () => {
    const findings = evaluatePackageSharedBoundaries(node, [
      edge("packages/store/src/shared/helpers.ts", "packages/store/src/features/sales/domain/price.ts"),
      edge("packages/store/src/shared/helpers.ts", "packages/store/src/composition/store.ts"),
      edge("packages/store/src/features/sales/application/use-case.ts", "packages/store/src/composition/store.ts"),
      edge("packages/store/src/features/sales/domain/price.ts", "packages/store/src/shared-ui/button.tsx"),
      edge("packages/store/src/features/sales/ui/page.tsx", "packages/store/src/shared-transport/client.ts"),
      edge("packages/store/src/shared-ui/button.tsx", "packages/store/src/shared-transport/client.ts"),
      edge("packages/store/src/shared/helpers.ts", "packages/store/src/features/sales/domain/unknown.ts", "unknown"),
      edge("packages/other/src/shared/helpers.ts", "packages/store/src/shared-ui/button.tsx"),
    ]);
    expect(findings.map(({ ruleId }) => ruleId).sort()).toEqual([
      "BOUNDARY-019", "BOUNDARY-020", "BOUNDARY-021", "BOUNDARY-022", "BOUNDARY-023", "BOUNDARY-023",
    ]);
    expect(findings.every(({ line }) => line === 4)).toBe(true);
  });

  it("does not infer shared or composition ownership from default package layer names", () => {
    const noSharedLayers = { ...policy, sharedLayers: { shared: null, ui: null, transport: null, composition: null } };
    expect(evaluatePackageSharedBoundaries({ root: node.root, packagePolicy: noSharedLayers }, [
      edge("packages/store/src/features/sales/domain/value.ts", "packages/store/src/composition/store.ts"),
    ])).toEqual([]);
  });
});
