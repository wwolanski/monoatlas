import { describe, expect, it } from "vitest";

import { catalog } from "#src/features/architecture/domain/catalog-data.js";
import { evaluateExtensionEvidence } from "#src/features/architecture/domain/extension-evidence.js";
import { extensionObligations, validateExtensionObligations } from "#src/features/architecture/domain/extension-obligations.js";

describe("A04 architecture extension obligation classification", () => {
  it("classifies authored extensions, including portable roles and existing runtime and package policies", () => {
    expect(() => validateExtensionObligations(Object.keys(catalog.extensions))).not.toThrow();
    expect(extensionObligations).toMatchObject({
      "ports-and-adapters": { kind: "implementation", definitionRule: "API-027", useRule: "API-028", bindingRule: "BOUNDARY-077" },
      "global-styles": { kind: "runtime" }, http: { kind: "runtime" }, schedule: { kind: "runtime" },
      "public-imports": { kind: "policy", rules: ["BOUNDARY-017"] }, "source-lint": { kind: "policy" },
      ui: { kind: "implementation", definitionRule: "STRUCTURE-015" }, react: { kind: "implementation", useRule: "REACT-043" },
    });
  });

  it.each(Object.keys(extensionObligations))("rejects a missing %s classification", (id) => {
    const incomplete = { ...extensionObligations };
    Reflect.deleteProperty(incomplete, id);
    expect(() => validateExtensionObligations(Object.keys(catalog.extensions), incomplete))
      .toThrow(`Architecture extension "${id}" has no obligation classification.`);
  });

  it("rejects an implementation classification without a requirement", () => {
    expect(() => validateExtensionObligations(Object.keys(catalog.extensions), {
      ...extensionObligations,
      "client-state": { kind: "implementation", evidence: "Use of the store", limits: "Statically resolved stores" },
    })).toThrow(/client-state.*rule mapping/);
  });
});

describe("A06 architecture extension evidence", () => {
  const empty = { complete: true, definitions: [], unresolvedDefinitions: [], unresolvedUses: [] };
  const site = { path: "src/state/store.ts", symbol: "store" };
  const consumer = { path: "src/view.tsx", symbol: "useStore", line: 12, column: 7 };

  it("reports a missing definition after a complete empty inventory", () => {
    expect(evaluateExtensionEvidence(empty)).toEqual({
      definition: { outcome: "missing" },
      use: { outcome: "not-applicable" },
    });
  });

  it("preserves uncertainty for a partial inventory or an unresolved candidate", () => {
    expect(evaluateExtensionEvidence({ ...empty, complete: false }).definition).toMatchObject({ outcome: "unknown" });
    expect(evaluateExtensionEvidence({ ...empty, unresolvedDefinitions: ["Factory return is dynamic."] }).definition)
      .toEqual({ outcome: "unknown", reasons: ["Factory return is dynamic."] });
  });

  it("distinguishes an unused definition from a potentially unresolved consumer", () => {
    const definitions = [{ site, consumers: [] }];
    expect(evaluateExtensionEvidence({ ...empty, definitions }).use).toEqual({ outcome: "missing", definitions: [site] });
    expect(evaluateExtensionEvidence({ ...empty, definitions, unresolvedUses: ["Provider could not be resolved."] }).use)
      .toEqual({ outcome: "unknown", reasons: ["Provider could not be resolved."] });
  });

  it("proves an implementation with one observed definition and consumer in a partial inventory", () => {
    const definitions = [{ site, consumers: [consumer] }];
    expect(evaluateExtensionEvidence({ ...empty, complete: false, definitions })).toEqual({
      definition: { outcome: "satisfied", definitions },
      use: { outcome: "satisfied", definition: site, consumer },
    });
  });
});
