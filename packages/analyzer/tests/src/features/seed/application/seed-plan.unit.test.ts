import { describe, expect, it } from "vitest";

import { getArchitectureSeedPlan } from "#src/features/seed/application/seed-plan.js";
import { createReferenceArchitecture } from "@monoatlas/analyzer/architecture";

describe("seed application plan", () => {
  it("uses the injected renderer output and forwards the declared template identity and version", () => {
    const reference = createReferenceArchitecture({ featureName: "orders" });
    const rendered: { templateId: string; templateVersion?: number; path: string }[] = [];
    const plan = getArchitectureSeedPlan(reference, {}, {
      renderTemplate: (templateId, node) => {
        rendered.push({ templateId, templateVersion: node.templateVersion, path: node.path });
        return `rendered:${templateId}@${node.templateVersion}:${node.path}`;
      },
    });
    const entry = plan.entries.find((candidate) => candidate.path === "src/features/orders/domain/model.ts")!;

    expect(entry).toMatchObject({ kind: "file", templateId: expect.any(String), templateVersion: expect.any(Number) });
    expect(entry.content).toBe(`rendered:${entry.templateId}@${entry.templateVersion}:${entry.path}`);
    expect(rendered).toContainEqual({ templateId: entry.templateId, templateVersion: entry.templateVersion, path: entry.path });
  });
});
