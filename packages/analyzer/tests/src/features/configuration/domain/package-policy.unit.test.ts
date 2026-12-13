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
