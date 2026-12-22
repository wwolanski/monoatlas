import { describe, expect, it } from "vitest";

import { resolveRepositoryModel } from "#src/features/architecture/index.js";
import type { ArchitectureInput } from "#src/features/architecture/index.js";
import { getRepositoryModelReference, inspectRepositoryModelReference } from "#src/features/architecture/inspection.js";
import { compareArchitectureContracts } from "#src/features/changes/composition/decision-preview.js";

import { repositoryModelConfig } from "../../../../../../../scripts/acceptance/fixtures/repository-model.mjs";

describe("repository UI policy comparison", () => {
  it("reports activation, provenance, and target owner using the complete repository models", () => {
    const before = repositoryModelConfig();
    const after = structuredClone(before);
    Object.assign(after.applications.storefront.architecture.decisions, { "ui-style-integrity": { moduleExports: { semantics: "css-modules", exportConvention: "as-is", importBindings: "default" }, customProperties: null, behavioralSelectors: false, unusedPrivateExports: false, cascadeConflicts: false, inventoryAudit: false } });
    const comparison = compareArchitectureContracts({ before: { architecture: before.applications.storefront.architecture as ArchitectureInput }, after: { architecture: after.applications.storefront.architecture as ArchitectureInput }, repositoryModels: { before: resolveRepositoryModel(before), after: resolveRepositoryModel(after) } });
    expect(comparison.outcome).toBe("requirements-changed");
    expect(comparison.requirements.enable).toEqual(expect.arrayContaining([expect.objectContaining({ ruleId: "STYLE-007", repositoryScope: { kind: "application", applicationId: "storefront" }, origins: expect.arrayContaining([expect.objectContaining({ id: "ui-style-integrity", owner: "application:storefront", effectId: "style-module-exports" })]) })]));
  });
  it("shows added contracts and their declared permissions", () => {
    const before = repositoryModelConfig();
    const after = structuredClone(before);
    Object.assign(after.applications.storefront.architecture.decisions, { "ui-dom-contracts": { enforce: { readAttributes: false, readCustomProperties: false, readContainers: false, writeAttributes: false, writeCustomProperties: false, writeContainers: false }, definitions: [{ kind: "attribute", name: "data-pane", paths: ["src"], visibility: "public", affects: [{ owner: "application:admin", paths: ["src"] }], consumers: [{ owner: "application:admin", paths: ["src"] }], writers: [], values: [] }], external: [] } });
    const comparison = compareArchitectureContracts({ before: { architecture: before.applications.storefront.architecture as ArchitectureInput }, after: { architecture: after.applications.storefront.architecture as ArchitectureInput }, repositoryModels: { before: resolveRepositoryModel(before), after: resolveRepositoryModel(after) } });
    const reference = getRepositoryModelReference(after);
    expect(inspectRepositoryModelReference(reference, "apps/admin/src/app.tsx").uiContracts).toEqual([expect.objectContaining({ name: "data-pane", origin: expect.objectContaining({ kind: "decision", owner: "application:storefront", id: "ui-dom-contracts" }) })]);
    expect(comparison.consequences.uiContracts).toEqual([expect.objectContaining({ before: null, after: expect.objectContaining({ owner: "application:storefront", consumers: [expect.objectContaining({ owner: "application:admin", paths: ["apps/admin/src"], excludedPaths: ["apps/admin/src/features/orders"] })] }) })]);
  });
});
