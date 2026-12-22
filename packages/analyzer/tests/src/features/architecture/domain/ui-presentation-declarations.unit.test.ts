import { describe, expect, it } from "vitest";

import { validateDeclarations } from "#src/features/architecture/domain/declaration-validation.js";
import { materializeArchitecture, validateExplicitArchitecture } from "#src/features/architecture/domain/explicit-architecture.js";
import { authorRepositoryConfiguration } from "#src/features/architecture/domain/owner-architecture-config.js";
import { createPortableArchitecture, portableArchitectureIssue } from "#src/features/architecture/domain/portable-architecture.js";
import { publicMaterializeArchitecture } from "#src/features/architecture/domain/public-contract.js";
import { readRepositoryConfiguration, validateRepositoryModelConfig } from "#src/features/architecture/domain/repository-model.js";
import { getUiPresentationDecisionOptions, uiPresentationDecisionIssue, uiPresentationDecisionSchemas } from "#src/features/architecture/domain/ui-presentation-policy.js";
import type { UiArchitectureInput } from "#src/features/architecture/domain/ui-presentation-policy.types.js";

import { repositoryModelConfig } from "../../../../../../../scripts/acceptance/fixtures/repository-model.mjs";

const integrity = {
  moduleExports: { semantics: "css-modules", exportConvention: "as-is", importBindings: "default" },
  customProperties: { styleSources: [{ owner: "package:theme", paths: ["src/theme.css"] }], externalSupplies: [] },
  behavioralSelectors: true, unusedPrivateExports: false, cascadeConflicts: false, inventoryAudit: true,
} as const;

describe("optional UI presentation declarations", () => {
  it("offers complete, structurally valid examples without activating them", () => {
    const options = getUiPresentationDecisionOptions();
    expect(options).toHaveLength(5);
    for (const option of options) expect(validateDeclarations(option.schema, option.example)).toEqual([]);
    const old = materializeArchitecture({ version: 2 })!;
    for (const option of options) expect(Object.hasOwn(old.decisions, option.id)).toBe(false);
  });
  it("requires complete closed choices and accepts explicit null", () => {
    const schema = uiPresentationDecisionSchemas["ui-style-integrity"];
    expect(validateDeclarations(schema, integrity)).toEqual([]);
    expect(validateDeclarations(schema, null)).toEqual([]);
    expect(validateDeclarations(schema, { ...integrity, inventoryAudit: undefined })).not.toEqual([]);
    expect(validateDeclarations(schema, { ...integrity, unknown: true })).not.toEqual([]);
    expect(validateDeclarations(schema, { ...integrity, customProperties: { ...integrity.customProperties,
      styleSources: [{ owner: "package:theme", paths: ["src/../other.css"] }] } })).not.toEqual([]);
  });
  it("preserves optional declarations through materialization and validation", () => {
    const base = materializeArchitecture({ version: 2 }, { featureNames: ["orders"] })!;
    Object.assign(base.decisions, { "ui-style-integrity": integrity });
    Object.assign(base.features.orders.decisions, { "ui-style-integrity": null });
    expect(validateExplicitArchitecture(base, { featureNames: ["orders"] })).toEqual([]);
    const saved = materializeArchitecture(base, { featureNames: ["orders"] })!;
    expect(saved.decisions["ui-style-integrity"]).toEqual(integrity);
    expect(saved.features.orders.decisions["ui-style-integrity"]).toBeNull();
  });
  it("accepts structured policies in typed public inputs", () => {
    const draft: UiArchitectureInput = { decisions: { "ui-style-integrity": integrity } };
    const saved = publicMaterializeArchitecture(draft);
    expect(saved.decisions["ui-style-integrity"]).toEqual(integrity);
    const portable = createPortableArchitecture({ ui: true }, { "ui-style-integrity": integrity });
    expect(portable.decisions["ui-style-integrity"]).toEqual(integrity);
  });
  it("preserves UI policies in portable choices and rejects them without UI", () => {
    const portable = createPortableArchitecture({ ui: true }, {}, []);
    Object.assign(portable.decisions, { "ui-style-integrity": integrity });
    expect(portableArchitectureIssue(portable, "package", "layered")).toBeNull();
    expect(createPortableArchitecture(portable.extensions, portable.decisions).decisions["ui-style-integrity"]).toEqual(integrity);
    expect(portableArchitectureIssue({ ...portable, extensions: { ...portable.extensions, ui: false } }, "package", "layered")).toMatch(/requires portable UI/);
  });
  it("round-trips an optional typed switch choice on a package", () => {
    const config = repositoryModelConfig();
    Object.assign(config.packages.domain.policy, { typedSwitchExhaustiveness: true });
    const authored = authorRepositoryConfiguration(config);
    expect(authored.packages.domain.architecture.decisions["typed-switch-exhaustiveness"]).toBe(true);
    expect(validateRepositoryModelConfig(authored)).toEqual([]);
    expect(readRepositoryConfiguration(authored).packages.domain.policy.typedSwitchExhaustiveness).toBe(true);
  });
  it("round-trips an optional typed switch choice on a server", () => {
    const config = repositoryModelConfig();
    Object.assign(config.applications.api.architecture, { typedSwitchExhaustiveness: true });
    const authored = authorRepositoryConfiguration(config);
    expect(authored.applications.api.architecture.decisions["typed-switch-exhaustiveness"]).toBe(true);
    expect(validateRepositoryModelConfig(authored)).toEqual([]);
    expect(readRepositoryConfiguration(authored).applications.api.architecture).toMatchObject({ typedSwitchExhaustiveness: true });
  });
  it("requires export semantics for optional export-dependent checks", () => {
    expect(uiPresentationDecisionIssue("ui-style-integrity", { ...integrity, moduleExports: null, unusedPrivateExports: true })).toMatch(/require moduleExports/);
    expect(uiPresentationDecisionIssue("ui-style-integrity", integrity)).toBeNull();
  });
  it("rejects malformed or repeated contract identities", () => {
    const definition = { kind: "attribute", name: "data-toolbar", paths: ["src"], visibility: "public", affects: [], consumers: [], writers: [], values: [] };
    expect(uiPresentationDecisionIssue("ui-dom-contracts", { definitions: [definition, definition], external: [] })).toMatch(/Duplicate/);
    expect(uiPresentationDecisionIssue("ui-dom-contracts", { definitions: [{ ...definition, name: "class" }], external: [] })).toMatch(/data-/);
  });
});
