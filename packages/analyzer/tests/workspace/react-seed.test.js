import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createSeedDesign, createSeedProject, seedRuntimeCatalog } from "@repoatlas/analyzer/architecture";
import { seedWorkspace } from "@repoatlas/analyzer/workspace";
import { loadConfig } from "@repoatlas/analyzer/config";

const roots = [];
function repository() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-react-seed-"));
  roots.push(root);
  return root;
}
afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));
const files = (project) => Object.fromEntries(project.entries.filter((entry) => entry.kind === "file")
  .map((entry) => [entry.path, entry.content]));

describe("React runtime seed", () => {
  it("keeps runtime opt-in and installs nothing during preview or generation", () => {
    const foundation = files(createSeedProject(createSeedDesign()));
    expect(foundation["index.html"]).toBeUndefined();
    expect(JSON.parse(foundation["package.json"]).dependencies).toBeUndefined();
    const root = repository();
    const options = { runtime: "react-vite", featureName: "orders" };
    const preview = seedWorkspace(root, { ...options, dryRun: true });
    expect(fs.readdirSync(root)).toEqual([]);
    const generated = seedWorkspace(root, options);
    expect(generated.projection).toEqual(preview.projection);
    expect(fs.existsSync(path.join(root, "node_modules"))).toBe(false);
    for (const entry of generated.projection.filter((entry) => entry.kind === "file")) {
      expect(fs.readFileSync(path.join(root, entry.path), "utf8")).toBe(entry.content);
    }
    const manifest = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
    expect(manifest.dependencies).toEqual(seedRuntimeCatalog["react-vite"].dependencies);
    expect(manifest.devDependencies).toEqual(seedRuntimeCatalog["react-vite"].devDependencies);
    expect(loadConfig(root).scaffolding.runtime).toBe("react-vite");
    expect(seedWorkspace(root, options).files).toEqual([]);
    fs.writeFileSync(path.join(root, "src/app/main.ts"), "// My application\n");
    expect(() => seedWorkspace(root, options)).toThrow("different content");
    expect(fs.readFileSync(path.join(root, "src/app/main.ts"), "utf8")).toBe("// My application\n");
  });

  it.each(["flat", "read-write"])("uses resolved roles with %s operations, renamed layers and multiple features", (organization) => {
    const project = createSeedProject(createSeedDesign({
      runtime: "react-vite", featureNames: ["orders", "billing"],
      paths: { source: "client", features: "client/modules", tests: "specs" },
      architecture: { layers: { domain: "business", application: "logic", ui: "presentation" },
        decisions: { "use-case-organization": organization } },
    }));
    const content = files(project);
    for (const name of ["billing", "orders"]) {
      expect(content[`client/modules/${name}/business/greeting.ts`]).toContain("normalizeName");
      expect(content[`client/modules/${name}/logic/${organization === "flat" ? "use-cases" : "write"}/greet.ts`])
        .toContain(`@/modules/${name}/business/greeting.js`);
      expect(content[`client/modules/${name}/composition/greeting-feature.tsx`])
        .toContain(`@/modules/${name}/presentation/components/greeting-form.js`);
      expect(content["client/app/main.ts"]).toContain(`@/modules/${name}/index.js`);
    }
    expect(JSON.parse(content[".repoatlas/config.yaml"]).testing.roots).toEqual([{ path: "specs", ownership: "external" }]);
    expect(content["specs/greeting.spec.ts"]).toContain("billing greeting");
    expect(project.entries.filter((entry) => entry.templateId === "seed.runtime.react-vite")
      .every((entry) => entry.technical === false && (entry.role === "public-api" || entry.required === false))).toBe(true);
  });

  it.each([
    { runtime: "unknown" },
    { runtime: {} },
    { runtime: "react-vite", paths: { features: "modules" } },
    { runtime: "react-vite", paths: { tests: "src/tests" } },
    { runtime: "react-vite", paths: { source: "dist" } },
    { runtime: "react-vite", paths: { tests: "dist" } },
    { runtime: "react-vite", paths: { tests: ".repoatlas/e2e" } },
    { runtime: "react-vite", paths: { source: "tmp" } },
    { runtime: "react-vite", paths: { features: "src/node_modules/features" } },
    { runtime: "react-vite", architecture: { layers: { domain: "coverage" } } },
    { runtime: "react-vite", selection: { excluded: [{ nodeId: "repository.app-main", owner: "repository" }] } },
    { runtime: "react-vite", selection: { excluded: [{ nodeId: "feature.ui-components", owner: "orders" }] } },
  ])("rejects unsupported or contradictory runtime selections before writing: %j", (options) => {
    const root = repository();
    expect(() => seedWorkspace(root, { featureName: "orders", ...options })).toThrow();
    expect(fs.readdirSync(root)).toEqual([]);
  });


  it("preserves selected domain examples and required public entrypoint identity", () => {
    const project = createSeedProject(createSeedDesign({ runtime: "react-vite", featureNames: ["orders"],
      selection: { examples: [{ id: "inventory-reservation", owner: "orders" }] },
    }));
    const entry = project.entries.find((item) => item.path === "src/features/orders/index.ts");
    expect(entry.content).toContain("reserveStock");
    expect(entry.content).toContain("GreetingFeature");
    expect(entry.required).toBe(true);
    expect(entry.presence).toBe("required");
  });

  it("allows a nested tmp layer while reserving the ignored repository tmp root", () => {
    const content = files(createSeedProject(createSeedDesign({ runtime: "react-vite",
      architecture: { layers: { domain: "tmp" } },
    })));
    expect(content["src/features/example/tmp/greeting.ts"]).toContain("normalizeName");
  });

  it("omits optional styling without introducing a dangling import", () => {
    const content = files(createSeedProject(createSeedDesign({ runtime: "react-vite",
      selection: { excluded: [{ nodeId: "repository.global-styles", owner: "repository" }] },
    })));
    expect(content["src/shared/ui/globals.css"]).toBeUndefined();
    expect(content["src/app/main.ts"]).not.toContain("globals.css");
  });
});
