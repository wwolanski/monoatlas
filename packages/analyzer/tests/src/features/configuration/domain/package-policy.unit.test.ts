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
