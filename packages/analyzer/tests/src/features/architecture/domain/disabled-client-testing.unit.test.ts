import { describe, expect, it } from "vitest";

import { seedConfiguration, seedObject } from "#tests/support/seed-json.js";
import { createSeedDesign, createSeedProject } from "@monoatlas/analyzer/architecture";

describe("explicitly disabled application Vitest testing", () => {
  it("preserves null and omits managed Vitest files, dependencies, scripts, and examples", () => {
    const minimalDesign = createSeedDesign({ featureNames: ["orders"], applications: {
      client: { kind: "react-client", root: "client", testing: null },
    } });
    const minimalProject = createSeedProject(minimalDesign);
    const minimalConfig = seedConfiguration(minimalProject.entries);
    const minimalTesting = seedObject(minimalConfig, "testingSystem");
    expect(minimalTesting.owners).toContainEqual(expect.objectContaining({
      owner: "application:client", management: "unmanaged",
      reason: expect.stringContaining("does not include a primary test suite"),
    }));
    expect(minimalTesting.gates).not.toContainEqual(expect.objectContaining({ id: "generated-primary" }));

    const design = createSeedDesign({ featureNames: ["orders"], applications: {
      client: { kind: "react-client", root: "client", testing: null },
    }, selection: { starters: true, examples: [] } });
    expect(design.applications.client.testing).toBeNull();

    const project = createSeedProject(design);
    const files = Object.fromEntries(project.entries.filter((entry) => entry.kind === "file").map((entry) => [entry.path, entry.content]));
    const manifest: unknown = JSON.parse(files["client/package.json"]!);
    expect(seedConfiguration(project.entries)).toHaveProperty("applications.client.testing", null);
    expect(files["vitest.config.js"]).toBeUndefined();
    expect(Object.keys(files).some((name) => name.includes(".unit.test.") || name.includes(".integration.test."))).toBe(false);
    expect(manifest).not.toHaveProperty("devDependencies.vitest");
    expect(manifest).not.toHaveProperty("scripts.test");
    expect(manifest).not.toHaveProperty("scripts.test:watch");
    expect(manifest).not.toHaveProperty("scripts.test:coverage");
    expect(manifest).toHaveProperty("scripts.test:e2e", "playwright test");
    expect(manifest).toHaveProperty("devDependencies.@playwright/test");
    expect(files["client/playwright.config.js"]).toContain("tests/e2e");
    expect(files["client/tests/e2e/application-smoke.e2e.test.ts"]).toBeDefined();
    expect(files["README.md"]).not.toContain("npm test");
    expect(files["client/README.md"]).toContain("No optional Vitest test files are included");
  });
});
