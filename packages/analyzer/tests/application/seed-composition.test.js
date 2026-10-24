import { describe, expect, it } from "vitest";

import { getArchitectureSeedPlan as getApplicationSeedPlan } from "@/application/seed/seed-plan.js";
import { createSeedProject as createApplicationSeedProject } from "@/application/seed/seed-project.js";
import { createSeedTooling } from "@/infrastructure/generation/seed-tooling.js";
import { createSeedRuntime } from "@/infrastructure/generation/seed-runtime.js";
import { seedRuntimeAdapters } from "@/infrastructure/generation/seed-runtime-adapters.js";
import {
  createReferenceArchitecture,
  createSeedDesign,
  createSeedProject as createComposedSeedProject,
  getArchitectureSeedPlan,
  getSeedCatalogFingerprint,
} from "@repoatlas/analyzer/architecture";

const applicationOperations = {
  getSeedCatalogFingerprint,
  getArchitectureSeedPlan,
  createSeedTooling,
  createSeedRuntime: (design, references, entries, tooling) =>
    createSeedRuntime(design, references, entries, tooling, seedRuntimeAdapters),
};

describe("seed application composition", () => {
  it("uses the injected renderer output and forwards the declared template identity and version", () => {
    const reference = createReferenceArchitecture({ featureName: "orders" });
    const rendered = [];
    const plan = getApplicationSeedPlan(reference, {}, {
      renderTemplate: (templateId, node) => {
        rendered.push({ templateId, templateVersion: node.templateVersion, path: node.path });
        return `rendered:${templateId}@${node.templateVersion}:${node.path}`;
      },
    });
    const entry = plan.entries.find((candidate) => candidate.path === "src/features/orders/domain/model.ts");

    expect(entry).toMatchObject({ kind: "file", templateId: expect.any(String), templateVersion: expect.any(Number) });
    expect(entry.content).toBe(`rendered:${entry.templateId}@${entry.templateVersion}:${entry.path}`);
    expect(rendered).toContainEqual({ templateId: entry.templateId, templateVersion: entry.templateVersion, path: entry.path });
  });

  it("produces the same project through injected application ports as the public composition", () => {
    const design = createSeedDesign({ featureNames: ["orders"] });

    const applicationProject = createApplicationSeedProject(structuredClone(design), applicationOperations);
    const composedProject = createComposedSeedProject(structuredClone(design));

    expect(applicationProject).toEqual(composedProject);
  });
});
