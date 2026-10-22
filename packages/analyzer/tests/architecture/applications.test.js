import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { applicationsConfigSchema, clientTestingCatalog, createSeedDesign, createSeedProject, normalizeApplications, resolveClientApplication } from "@repoatlas/analyzer/architecture";
import { resolveRepositoryConfig } from "@/config/load-config.js";
import { createConfig } from "../support/create-config.js";
import { validateRepositoryLayout } from "@/config/validate-layout.js";
import { explicitFixtureConfig } from "../support/explicit-fixture-config.js";

const applications = { storefront: { kind: "react-client", root: "apps/storefront", testing: { coverage: "none" } } };
const resolve = (value) => resolveRepositoryConfig(explicitFixtureConfig(value), process.cwd(), { discoverTools: false });

describe("identified application boundaries", () => {
  it("keeps identity separate from location and derives all application paths", () => {
    expect(resolveClientApplication(applications)).toMatchObject({
      id: "storefront", kind: "react-client", root: "apps/storefront",
      paths: { source: "apps/storefront/src", features: "apps/storefront/src/features", tests: "apps/storefront/tests" },
    });
    expect(resolveClientApplication({ storefront: { ...applications.storefront, root: "web" } })).toMatchObject({
      id: "storefront", paths: { source: "web/src", tests: "web/tests" },
    });
  });

  it("uses the same paths and test choices in seed, persisted config, checker and ESLint", () => {
    const design = createSeedDesign({ applications, paths: { packages: "packages" } });
    const project = createSeedProject(JSON.parse(JSON.stringify(design)));
    const files = Object.fromEntries(project.entries.filter((entry) => entry.kind === "file").map((entry) => [entry.path, entry.content]));
    const authored = JSON.parse(files[".repoatlas/config.yaml"]);
    expect(authored.applications).toEqual(design.applications);
    expect(authored.paths).toEqual({ packages: "packages", tsconfig: "tsconfig.json" });
    expect(authored.testing).not.toHaveProperty("client");
    const effective = resolve(authored);
    expect(effective.paths).toMatchObject(design.paths);
    expect(effective.testing.client.coverage).toBe("none");
    expect(effective.testing.roots).toContainEqual({ path: "apps/storefront/tests/features", ownership: "mirrored" });
    const lint = createConfig({ config: effective });
    expect(lint.some((entry) => entry.name === "repoatlas/vitest/apps/storefront/tests")).toBe(true);
    const manifest = JSON.parse(files["package.json"]);
    expect(manifest.scripts).not.toHaveProperty("test:coverage");
    expect(manifest.devDependencies).not.toHaveProperty("@vitest/coverage-v8");
    expect(files["vitest.config.js"]).not.toContain('provider: "v8"');
    expect(files["README.md"]).not.toContain("npm run test:coverage");
  });

  it("keeps test adoption explicit for an existing application", () => {
    const config = resolve({ applications: { web: { kind: "react-client", root: "apps/web" } } });
    expect(config.paths.tests).toBe("apps/web/tests");
    expect(config.testing).not.toHaveProperty("client");
    expect(createSeedDesign().applications.client.testing.coverage).toBe("v8");
  });

  it("explains derived paths without suggesting overrides and permits absent optional feature test subtrees", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-app-layout-"));
    try {
      fs.mkdirSync(path.join(root, "apps/storefront/src/features"), { recursive: true });
      const config = resolveRepositoryConfig(explicitFixtureConfig({ applications, paths: { packages: null, tsconfig: null },
        tools: { knip: { enabled: false }, typecheck: { enabled: false } } }), root, { discoverTools: false });
      const issue = validateRepositoryLayout(config, { command: "lint" }).find((entry) => entry.field === "paths.tests");
      expect(issue.hint).toContain("applications.storefront.root");
      expect(issue.hint).not.toContain("tests: null");
      fs.mkdirSync(path.join(root, "apps/storefront/tests"));
      expect(validateRepositoryLayout(config, { command: "lint" })).toEqual([]);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });

  it.each(["source", "features", "tests"])("rejects independent authored paths.%s and tampered seed projections", (key) => {
    expect(() => resolve({ applications, paths: { [key]: "elsewhere" } })).toThrow("Unknown configuration declaration");
    expect(() => createSeedDesign({ applications, paths: { [key]: "elsewhere" } })).toThrow("unknown field");
    const design = createSeedDesign({ applications });
    expect(() => createSeedProject({ ...design, paths: { ...design.paths, [key]: "elsewhere" } })).toThrow("derived application projection");
    expect(() => createConfig({ config: explicitFixtureConfig({ applications, paths: { [key]: "elsewhere" } }) })).toThrow("derived");
  });

  it("rejects duplicate testing ownership and overlapping package boundaries", () => {
    expect(() => resolve({ applications, testing: { client: {} } })).toThrow("Unknown configuration declaration");
    expect(() => createSeedDesign({ applications, paths: { packages: "apps" } })).toThrow("overlap");
    expect(() => resolve({ applications, paths: { packages: "apps/storefront/packages" } })).toThrow("overlap");
  });

  it.each([
    {},
    { first: { kind: "react-client", root: "first" }, second: { kind: "react-client", root: "second" } },
    { client: { kind: "server", root: "server" } },
    { "invalid/id": { kind: "react-client", root: "client" } },
    ...[".", "", "../client", "/client", "client/../other", "client//web", ".repoatlas", "node_modules/client"].map((root) => ({ client: { kind: "react-client", root } })),
    { client: { kind: "react-client", root: "client", source: "custom" } },
  ])("rejects unsupported or ambiguous declarations: %j", (value) => {
    expect(() => normalizeApplications(value)).toThrow();
  });

  it("keeps fixed choices and configurable choices represented in the same catalog and schema", () => {
    for (const [key, choices] of Object.entries(clientTestingCatalog.options)) {
      expect(Object.keys(clientTestingCatalog.decisions[key].options)).toEqual(choices);
      expect(applicationsConfigSchema.additionalProperties.properties.testing.properties[key].enum).toEqual(choices);
    }
    expect(applicationsConfigSchema.maxProperties).toBe(1);
    expect(clientTestingCatalog.scope).toBe("application");
  });
});
