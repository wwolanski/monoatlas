import { describe, expect, it } from "vitest";

import { normalizePackagePolicy } from "#src/features/configuration/domain/package-policy.js";

describe("package ports-and-adapters configuration", () => {
  it("preserves legacy omission and validates the opt-in pair", () => {
    expect(normalizePackagePolicy({ packages: { "packages/domain": {} } }, "packages").packages["packages/domain"])
      .not.toHaveProperty("portsAndAdapters");
    expect(normalizePackagePolicy({ packages: { "packages/domain": {
      enabled: true, layout: "layered", portsAndAdapters: true, portsAndAdaptersLayout: "directional",
    } } }, "packages").packages["packages/domain"]).toMatchObject({
      enabled: true, layout: "layered", portsAndAdapters: true, portsAndAdaptersLayout: "directional",
    });
    expect(() => normalizePackagePolicy({ packages: { "packages/domain": {
      layout: "layered", portsAndAdapters: true,
    } } }, "packages")).toThrow(/portsAndAdaptersLayout must be flat or directional/);
    expect(() => normalizePackagePolicy({ packages: { "packages/domain": {
      layout: "flat", portsAndAdapters: true, portsAndAdaptersLayout: "flat",
    } } }, "packages")).toThrow(/requires enabled package policy with layout layered/);
    expect(() => normalizePackagePolicy({ packages: { "packages/domain": {
      portsAndAdapters: false, portsAndAdaptersLayout: "flat",
    } } }, "packages")).toThrow(/must be null when portsAndAdapters is disabled/);
  });

  it("keeps source lint independent and validates package facade declarations", () => {
    expect(normalizePackagePolicy({ packages: { "packages/domain": { enabled: false } } }, "packages")
      .packages["packages/domain"].sourceLint).toBe(false);
    expect(normalizePackagePolicy({ packages: { "packages/domain": { enabled: false, sourceLint: true,
      facade: { explicitExports: true, stableNames: false, directEntries: true },
      publicProducts: [{ path: "src/index.ts", symbol: "createClient" }],
    } } }, "packages").packages["packages/domain"]).toMatchObject({ sourceLint: true,
      facade: { explicitExports: true, stableNames: false, directEntries: true },
      publicProducts: [{ path: "src/index.ts", symbol: "createClient" }] });
    expect(() => normalizePackagePolicy({ packages: { "packages/domain": { facade: { explicitExports: true } } } }, "packages"))
      .toThrow(/facade.stableNames must be boolean/);
    expect(() => normalizePackagePolicy({ packages: { "packages/domain": { publicProducts: [
      { path: "src/index.ts", symbol: "createClient" }, { path: "src/index.ts", symbol: "createClient" },
    ] } } }, "packages")).toThrow(/duplicate path and symbol pairs/);
  });

  it("validates complete shared role paths and rejects overlapping ownership", () => {
    const sharedLayers = { shared: "src/shared", ui: "src/client-ui", transport: "src/network", composition: "src/assembly" };
    expect(normalizePackagePolicy({ packages: { "packages/domain": { sharedLayers } } }, "packages")
      .packages["packages/domain"].sharedLayers).toEqual(sharedLayers);
    expect(() => normalizePackagePolicy({ packages: { "packages/domain": {
      sharedLayers: { ...sharedLayers, ui: "src/shared/ui" },
    } } }, "packages")).toThrow(/sharedLayers paths must not overlap/);
    expect(() => normalizePackagePolicy({ packages: { "packages/domain": {
      sharedLayers: { shared: "src/shared" },
    } } }, "packages")).toThrow(/sharedLayers.ui is required/);
  });
});

describe("feature-layered package configuration", () => {
  const layers = Object.fromEntries(["domain", "application", "infrastructure", "composition", "ui"]
    .map((layer) => [layer, `src/features/{feature}/${layer}`]));
  const feature = { portsAndAdapters: false, portsAndAdaptersLayout: null };
  function policy(layout: string, publicEntries: string[]) {
    return normalizePackagePolicy({ packages: { "packages/domain": {
      layout, layers, features: { sales: { ...feature, publicEntries } },
    } } }, "packages").packages["packages/domain"];
  }

  it("preserves named entries only for explicitly feature-layered packages", () => {
    expect(policy("feature-layered", ["node.ts"]).features?.sales.publicEntries).toEqual(["node.ts"]);
    expect(() => policy("layered", ["node.ts"])).toThrow(/feature-layered/);
    expect(() => normalizePackagePolicy({ defaultLayout: "feature-layered" })).toThrow(/defaultLayout/);
  });

  it("rejects implicit roots, duplicates and nested paths in named entries", () => {
    for (const entries of [["index.ts"], ["node.ts", "node.ts"], ["domain/service.ts"]]) {
      expect(() => policy("feature-layered", entries)).toThrow(/features/);
    }
  });
});
