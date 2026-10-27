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

  it("keeps the global style entry required and bootstrapped while making its extension and split starters explicit", () => {
    const create = (options) => createComposedSeedProject(createSeedDesign({ featureNames: ["orders"], ...options }));
    const files = (project) => Object.fromEntries(project.entries.filter((entry) => entry.kind === "file")
      .map((entry) => [entry.path, entry.content]));
    const globalsPath = "client/src/shared/ui/styles/globals.css";
    const bootstrapPath = "client/src/app/main.ts";

    const standard = files(create({}));
    expect(standard[globalsPath]).toBeDefined();
    expect(standard[bootstrapPath].match(/@\/shared\/ui\/styles\/globals\.css/g)).toHaveLength(1);

    const noStarters = files(create({ selection: { starters: false } }));
    expect(noStarters[globalsPath]).toBeDefined();
    expect(noStarters[bootstrapPath]).toContain('@/shared/ui/styles/globals.css');
    expect(noStarters[globalsPath]).not.toMatch(/@import/);

    const split = files(create({ architecture: { decisions: { "global-style-organization": "split" } } }));
    expect(split[globalsPath]).toContain('@import "./reset.css";');
    expect(split[globalsPath]).toContain('@import "./tokens.css";');
    expect(split["client/src/shared/ui/styles/reset.css"]).toBeDefined();
    expect(split["client/src/shared/ui/styles/tokens.css"]).toBeDefined();

    const disabled = files(create({ architecture: { extensions: { "global-styles": false } } }));
    expect(disabled[globalsPath]).toBeUndefined();
    expect(disabled[bootstrapPath]).not.toMatch(/globals\.css/);
  });
});
