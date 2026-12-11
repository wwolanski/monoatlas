import { describe, expect, it } from "vitest";
import { parse } from "yaml";

import { createSeedDesign, createSeedProject } from "@monoatlas/analyzer/architecture";

describe("explicitly disabled application Vitest testing", () => {
  it("preserves null and omits managed Vitest files, dependencies, scripts, and examples", () => {
    const design = createSeedDesign({ featureNames: ["orders"], applications: {
      client: { kind: "react-client", root: "client", testing: null },
    } });
    expect(design.applications.client.testing).toBeNull();

    const project = createSeedProject(design);
    const files = Object.fromEntries(project.entries.filter((entry) => entry.kind === "file").map((entry) => [entry.path, entry.content]));
    const manifest = JSON.parse(files["client/package.json"]);
    expect(parse(files[".monoatlas/config.yaml"]).applications.client.testing).toBeNull();
    expect(files["vitest.config.js"]).toBeUndefined();
    expect(Object.keys(files).some((name) => name.includes(".unit.test.") || name.includes(".integration.test."))).toBe(false);
    expect(manifest.devDependencies).not.toHaveProperty("vitest");
    expect(manifest.scripts).not.toHaveProperty("test");
    expect(manifest.scripts).not.toHaveProperty("test:watch");
    expect(manifest.scripts).not.toHaveProperty("test:coverage");
    expect(manifest.scripts["test:e2e"]).toBe("playwright test");
    expect(manifest.devDependencies).toHaveProperty("@playwright/test");
    expect(files["client/playwright.config.js"]).toContain("tests/e2e");
    expect(files["client/tests/e2e/application-smoke.e2e.test.ts"]).toBeDefined();
    expect(files["README.md"]).not.toContain("npm test");
    expect(files["client/README.md"]).toContain("No optional Vitest test files are included");
  });
});
