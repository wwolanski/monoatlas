import { deepStrictEqual } from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { validateRepositoryLayout } from "#src/features/configuration/composition/operations/node.js";
import { createFixtureConfig } from "#tests/support/create-config.js";
import { seedConfiguration } from "#tests/support/seed-json.js";
import {
  applicationsConfigSchema, clientTestingCatalog, createSeedDesign, createSeedProject, normalizeApplications, resolveClientApplication,
  resolveRepositoryModel, resolveRepositoryOwner, validateRepositoryModelConfig
} from "@monoatlas/analyzer/architecture";
import { resolveRepositoryConfig } from "@monoatlas/analyzer/config";

import { repositoryModelConfig } from "../../../../../../../../scripts/acceptance/fixtures/repository-model.mjs";
import { explicitFixtureConfig } from "../../../../../../../../tests/support/explicit-fixture-config.js";


function mapping(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function entry(value: unknown, ...keys: string[]): Record<string, unknown> {
  for (const key of keys) {
    if (!mapping(value)) throw new TypeError(`Expected an object containing ${key}`);
    value = value[key];
  }
  if (!mapping(value)) throw new TypeError(`Expected an object at ${keys.join(".")}`);
  return value;
}

function parseFile(contents: string | undefined): Record<string, unknown> {
  if (contents === undefined) throw new Error("Missing file contents in seed project");
  return entry(JSON.parse(contents));
}

const applications = { storefront: { kind: "react-client", root: "apps/storefront", testing: { coverage: "none" } } } as const;
const resolve = (value: object) => resolveRepositoryConfig(explicitFixtureConfig(value), process.cwd());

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
    const persisted: unknown = JSON.parse(JSON.stringify(design));
    deepStrictEqual(persisted, design);
    const project = createSeedProject(persisted);
    const files = Object.fromEntries(project.entries.filter((entry) => entry.kind === "file").map((entry) => [entry.path, entry.content]));
    const config = seedConfiguration(project.entries);
    expect(config).not.toHaveProperty("configVersion");
    expect(config).toMatchObject({ catalogVersion: 1,
      workspaces: { storefront: { root: "apps/storefront", manifest: "apps/storefront/package.json" } },
      applications: { storefront: { workspaceId: "storefront", profile: { id: "react-client", version: 1 },
        testing: { coverage: "none" } } },
      packages: {}, unmanaged: {},
    });
    expect(Object.keys(entry(config, "applications", "storefront", "architecture", "features"))).toEqual(Object.keys(design.architecture.features));
    expect(entry(config, "applications", "storefront")).not.toHaveProperty("units");
    expect(validateRepositoryModelConfig(config)).toEqual([]);
    expect(entry(config, "tooling", "paths").packages).toBe("apps/storefront/packages");
    expect(entry(config, "tooling", "paths")).toHaveProperty("tsconfig");
    const manifest = parseFile(files["apps/storefront/package.json"]);
    expect(manifest.scripts).not.toHaveProperty("test:coverage");
    expect(manifest.devDependencies).not.toHaveProperty("@vitest/coverage-v8");
    expect(files["apps/storefront/vitest.config.js"]).not.toContain('provider: "v8"');
    expect(files["apps/storefront/README.md"]).not.toContain("npm run test:coverage");
    expect(parseFile(files["package.json"]).workspaces).toEqual(["apps/storefront"]);
  });

  it("keeps test adoption explicit for an existing application", () => {
    const config = resolve({ applications: { web: { kind: "react-client", root: "apps/web" } } });
    expect(config.model.applications[0].paths.tests).toBe("apps/web/tests");
    expect(config.model.applications[0].testing).toBeNull();
    expect(createSeedDesign().applications.client.testing?.coverage).toBe("v8");
  });

  it("explains derived paths without suggesting overrides and permits absent optional feature test subtrees", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-app-layout-"));
    try {
      fs.mkdirSync(path.join(root, "apps/storefront/src/features"), { recursive: true });
      fs.mkdirSync(path.join(root, "apps/storefront/src/app"), { recursive: true });
      fs.writeFileSync(path.join(root, "apps/storefront/src/app/main.tsx"), "export {};\n");
      fs.writeFileSync(path.join(root, "apps/storefront/package.json"), JSON.stringify({ name: "storefront" }));
      const config = resolveRepositoryConfig(explicitFixtureConfig({ applications, paths: { packages: null, tsconfig: null },
        tools: { knip: { enabled: false }, typecheck: { enabled: false } } }), root);
      const issue = validateRepositoryLayout(config, { command: "lint" }).find((entry) => entry.field.includes("tests"));
      if (!issue) throw new Error("Expected missing test directory diagnostic");
      expect(issue.hint).toContain("owning application");
      expect(issue.hint).not.toContain("tests: null");
      fs.mkdirSync(path.join(root, "apps/storefront/tests"));
      expect(validateRepositoryLayout(config, { command: "lint" })).toEqual([]);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });

  it.each(["source", "features", "tests"])("rejects independent authored paths.%s and tampered seed projections", (key) => {
    const oldShape = entry(explicitFixtureConfig({ applications }));
    oldShape.paths = { [key]: "elsewhere" };
    expect(() => resolveRepositoryConfig(oldShape, process.cwd())).toThrow("incomplete or invalid explicit configuration");
    expect(() => createSeedDesign({ applications, paths: { [key]: "elsewhere" } })).toThrow("unknown field");
    const design = createSeedDesign({ applications });
    expect(() => createSeedProject({ ...design, paths: { ...design.paths, [key]: "elsewhere" } })).toThrow("derived application projection");
    expect(() => { createFixtureConfig({ config: oldShape }); }).toThrow(TypeError);
  });

  it("rejects duplicate testing ownership and resolves the deepest nested package owner", () => {
    const duplicateTesting = entry(explicitFixtureConfig({ applications }));
    duplicateTesting.testing = { client: {} };
    expect(() => resolveRepositoryConfig(duplicateTesting, process.cwd())).toThrow("incomplete or invalid explicit configuration");
    expect(() => createSeedDesign({ applications, paths: { packages: "apps" } })).toThrow("overlap");
    const nestedPackage = repositoryModelConfig({
      apps: [{ id: "storefront", workspaceId: "storefront", root: "apps/storefront", units: ["orders"] }],
      servers: [], unmanaged: [],
      packages: [{ id: "nested", workspaceId: "nested", root: "apps/storefront/packages/nested", name: "@shop/nested", capabilities: ["node"] }],
    });
    expect(validateRepositoryModelConfig(nestedPackage)).toEqual([]);
    expect(resolveRepositoryOwner(resolveRepositoryModel(nestedPackage), "apps/storefront/packages/nested/src/index.js").owner)
      .toMatchObject({ kind: "package", packageId: "nested" });

    const sameRootPackage = repositoryModelConfig({
      apps: [{ id: "storefront", workspaceId: "storefront", root: "apps/storefront", units: ["orders"] }],
      servers: [], unmanaged: [],
      packages: [{ id: "same", workspaceId: "same", root: "apps/storefront", name: "@shop/same", capabilities: ["node"] }],
    });
    expect(validateRepositoryModelConfig(sameRootPackage)).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "overlapping-roots" }),
    ]));
  });

  it.each([
    {},
    { first: { kind: "react-client", root: "first" }, second: { kind: "react-client", root: "second" } },
    { client: { kind: "server", root: "server" } },
    { "invalid/id": { kind: "react-client", root: "client" } },
    ...[".", "", "../client", "/client", "client/../other", "client//web", ".monoatlas", "node_modules/client"].map((root) => ({ client: { kind: "react-client", root } })),
    { client: { kind: "react-client", root: "client", source: "custom" } },
  ])("rejects unsupported or ambiguous declarations: %j", (value) => {
    const malformed: Parameters<typeof normalizeApplications>[0] = {};
    Object.assign(malformed, value);
    expect(() => normalizeApplications(malformed)).toThrow(TypeError);
  });

  it("keeps fixed choices and configurable choices represented in the same catalog and schema", () => {
    for (const [key, choices] of Object.entries(clientTestingCatalog.options)) {
      expect(Object.keys(entry(clientTestingCatalog.decisions, key, "options"))).toEqual(choices);
      expect(entry(applicationsConfigSchema, "additionalProperties", "properties", "testing", "properties", key).enum).toEqual(choices);
    }
    expect(applicationsConfigSchema.maxProperties).toBe(1);
    expect(clientTestingCatalog.scope).toBe("application");
  });
});
