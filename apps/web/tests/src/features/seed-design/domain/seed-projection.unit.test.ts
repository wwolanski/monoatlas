import { describe, expect, it } from "vitest";

import { createSeedDesign, createSeedProject } from "@monoatlas/analyzer/architecture";
import { seedDesignCommand } from "@web/features/seed-design/ui/model/seed-command.js";

describe("web seed projection", () => {

  it("keeps optional exclusions and example selection in the design without leaking across feature owners", () => {
    const design = createSeedDesign({
      featureNames: ["orders", "billing"],
      selection: {
        starters: true,
        excluded: [{ nodeId: "feature.storage-file", owner: "orders" }],
        examples: [{ id: "inventory-reservation", owner: "billing" }],
      },
    });
    const project = createSeedProject(design);

    expect(design.selection.excluded).toEqual([{ nodeId: "feature.storage-file", owner: "orders" }]);
    expect(design.selection.examples).toEqual([{ id: "inventory-reservation", owner: "billing" }]);
    expect(project.entries.some((entry) => entry.owner === "orders" && entry.nodeId === "feature.storage-file")).toBe(false);
    const selectedExamples = project.entries.filter((entry) => entry.contentKind === "example" &&
      !["seed.runtime.react-vite", "seed.testing.vitest"].includes(entry.templateId ?? ""));
    expect(selectedExamples.some((entry) => entry.owner === "billing")).toBe(true);
    expect(selectedExamples.some((entry) => entry.owner === "orders")).toBe(false);
    expect(project.entries.some((entry) => entry.owner === "orders" && entry.templateId === "seed.runtime.react-vite")).toBe(true);
  });

  it("copies a complete, round-trippable JSON design through a dry-run command", () => {
    const design = createSeedDesign({
      featureNames: ["billing-demo_1"],
      applications: { storefront: { kind: "react-client", root: "apps/storefront", testing: { coverage: "none" } } },
      paths: { packages: "workspace/packages" },
      selection: {
        excluded: [{ nodeId: "feature.storage-file", owner: "billing-demo_1" }],
        examples: [{ id: "inventory-reservation", owner: "billing-demo_1" }],
      },
    });
    const command = seedDesignCommand(design, "preview");
    const json = command.split("\n").slice(1, -1).join("\n");

    expect(command).toContain("matlas seed --design - --dry-run <<'MONOATLAS_DESIGN'");
    expect(JSON.parse(json)).toEqual(design);
    expect(command).toContain('"workspace/packages"');
    expect(command).toContain('"inventory-reservation"');
    expect((JSON.parse(json) as { applications: unknown }).applications).toEqual({ storefront: { kind: "react-client", root: "apps/storefront", testing: {
      runner: "vitest", layout: "mirrored", environment: "jsdom", coverage: "none",
    } } });
    expect(design.paths).toMatchObject({ source: "apps/storefront/src", features: "apps/storefront/src/features", tests: "apps/storefront/tests" });
  });

  it("creates complete file contents from the shared project entries", () => {
    const project = createSeedProject(createSeedDesign({ featureNames: ["orders"] }));
    const populatedFiles = project.entries.filter((entry) => entry.kind === "file" && entry.content !== undefined);

    expect(populatedFiles.length).toBeGreaterThan(0);
    expect(populatedFiles.every((entry) => typeof entry.content === "string")).toBe(true);
    expect(project.entries.some((entry) => entry.technical && entry.content !== undefined)).toBe(true);
  });
});
