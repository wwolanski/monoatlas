import semver from "semver";
import { describe, expect, it } from "vitest";

import { getArchitectureSeedPlan as getApplicationSeedPlan } from "#src/features/seed/application/seed-plan.js";
import { createSeedProject as createApplicationSeedProject } from "#src/features/seed/application/seed-project.js";
import { composeRepositorySeed } from "#src/features/seed/infrastructure/generation/repository-seed.js";
import { seedRuntimeAdapters } from "#src/features/seed/infrastructure/generation/seed-runtime-adapters.js";
import { createSeedRuntime } from "#src/features/seed/infrastructure/generation/seed-runtime.js";
import { createSeedTooling } from "#src/features/seed/infrastructure/generation/seed-tooling.js";
import { objectAt, parseFixtureJson } from "#tests/support/fixture-json.js";
import {
  createReferenceArchitecture,
  createSeedDesign,
  createSeedDesignFromPreset,
  createServerSeedDesign,
  createServerSeedProject,
  createSeedProject as createComposedSeedProject,
  getArchitectureSeedPlan,
  getSeedCatalogFingerprint,
} from "@monoatlas/analyzer/architecture";

function records(value: unknown) {
  if (!Array.isArray(value)) throw new TypeError("Expected a list in the generated configuration");
  return value.map((entry: unknown) => objectAt(entry));
}

type RuntimeInputs = Parameters<typeof createSeedRuntime>;
const applicationOperations = {
  getSeedCatalogFingerprint,
  getArchitectureSeedPlan,
  createSeedTooling,
  composeRepositorySeed,
  createSeedRuntime: (design: RuntimeInputs[0], references: RuntimeInputs[1], entries: RuntimeInputs[2], tooling: RuntimeInputs[3]) =>
    createSeedRuntime(design, references, entries, tooling, seedRuntimeAdapters),
};

const toolingOnlyConfig = { catalogVersion: 1 as const, workspaces: {}, unmanaged: {}, tooling: {}, applications: {}, packages: {} };

describe("seed application composition", () => {
  it("uses the injected renderer output and forwards the declared template identity and version", () => {
    const reference = createReferenceArchitecture({ featureName: "orders" });
    const rendered: { templateId: string; templateVersion?: number; path: string }[] = [];
    const plan = getApplicationSeedPlan(reference, {}, {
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

  it("produces the same project through injected application ports as the public composition", () => {
    const design = createSeedDesign({ featureNames: ["orders"] });

    const applicationProject = createApplicationSeedProject(structuredClone(design), applicationOperations);
    const composedProject = createComposedSeedProject(structuredClone(design));

    expect(applicationProject).toEqual(composedProject);
  });

  it("keeps the custom-rule scaffold at the repository root without nested metadata manifests", () => {
    const project = createComposedSeedProject(createSeedDesign({ featureNames: ["orders"] }));
    const entries = project.entries.filter((entry) => entry.kind === "file");
    const extension = entries.filter((entry) => entry.path === ".monoatlas/index.js");
    const gitignore = entries.find((entry) => entry.path === ".gitignore")!.content;

    expect(extension).toHaveLength(1);
    expect(gitignore).toContain("# Keep source ports and adapters in the CodeGraph index.");
    expect(gitignore).toContain("!**/application/ports/out/");
    expect(gitignore).toContain("!**/infrastructure/adapters/out/");
    expect(gitignore).toMatch(/# Keep source ports and adapters in the CodeGraph index\.\n!\*\*\/application\/ports\/out\/\n!\*\*\/infrastructure\/adapters\/out\//);
    expect(extension[0]).toMatchObject({ repositoryOwners: expect.arrayContaining([{
      kind: "application", id: "client", workspaceId: "client",
    }]) });
    expect(extension[0]).toMatchObject({ owner: "repository", nodeId: "tooling..monoatlas/index.js" });
    const config = parseFixtureJson(entries.find((entry) => entry.path === ".monoatlas/config.yaml")!.content!);
    const testingSystem = objectAt(config, "testingSystem");
    const suites = records(testingSystem.suites);
    const gates = records(testingSystem.gates);
    expect(config).not.toHaveProperty("configVersion");
    expect(objectAt(config, "workspaces").client).toMatchObject({ root: "client", manifest: "client/package.json" });
    expect(objectAt(config, "tooling", "paths").source).toBe("client/src");
    expect(objectAt(config, "tooling", "typescript").projects).toEqual(["client/tsconfig.json"]);
    expect(objectAt(config, "tooling", "tools", "typecheck").projects).toEqual(["client/tsconfig.json"]);
    expect(testingSystem.convention).toBe("owner-mirror/v1");
    expect(testingSystem.owners).toEqual(expect.arrayContaining([
      expect.objectContaining({ owner: "application:client", sourceRoots: ["src"], testRoot: "tests", management: "managed" }),
    ]));
    expect(suites.map(({ id, owner, kind, runner, files }) => ({ id, owner, kind, runner, files }))).toEqual([
      { id: "client-unit", owner: "application:client", kind: "unit", runner: "vitest",
        files: { include: ["client/tests/src/**/*.unit.test.{js,jsx,ts,tsx,mjs,mts,cjs,cts}"], exclude: [] } },
      { id: "client-e2e", owner: "application:client", kind: "e2e", runner: "playwright",
        files: { include: ["client/tests/e2e/**/*.e2e.test.{js,jsx,ts,tsx,mjs,mts,cjs,cts}"], exclude: [] } },
    ]);
    expect(suites.every((suite) => records(suite.variants).some(({ id, required }) => id === "default" && required === true))).toBe(true);
    expect(gates[0]).toMatchObject({ id: "generated-primary",
      requiredSuites: expect.arrayContaining([{ suite: "client-unit", variants: ["default"] }, { suite: "client-e2e", variants: ["default"] }]),
      scopeOwners: ["application:client"] });
    expect(objectAt(config, "externalPackages")).toEqual({
      react: { version: "19.3.1", entries: {
        ".": { capabilities: ["browser"], kind: "runtime" },
        "./jsx-runtime": { capabilities: ["browser"], kind: "runtime" },
      } },
      "react-dom": { version: "19.3.1", entries: {
        "./client": { capabilities: ["browser"], kind: "runtime" },
      } },
    });
    expect(entries.some((entry) => entry.path === ".monoatlas/README.md")).toBe(true);
    expect(project.entries.map(({ path }) => path).filter((path) => path.split("/").slice(1).includes(".monoatlas"))).toEqual([]);
    expect(entries.some((entry) => entry.path === ".monoatlas/package.json")).toBe(false);
    const lintProject = parseFixtureJson(entries.find((entry) => entry.path === ".monoatlas/tsconfig.eslint.json")!.content!);
    expect(lintProject.include).toEqual(expect.arrayContaining([expect.stringMatching(/^\.\.\/client\//)]));
    const rootManifest = parseFixtureJson(entries.find((entry) => entry.path === "package.json")!.content!);
    expect(rootManifest.type).toBe("module");
    expect(rootManifest).not.toHaveProperty("devDependencies");
    const knip = parseFixtureJson(entries.find((entry) => entry.path === ".monoatlas/knip.json")!.content!);
    const syncStateEntries = entries.filter((entry) => entry.path === ".monoatlas/sync-state.json");
    expect(syncStateEntries).toHaveLength(1);
    expect(syncStateEntries[0]).toMatchObject({
      owner: "repository", contentKind: "base", role: "repository-metadata", rules: [],
      coverage: "guidance", provenance: [], technical: true,
    });
    const syncState = parseFixtureJson(syncStateEntries[0].content!);
    expect(objectAt(syncState, "files", "config.yaml", "tooling").paths).toEqual({});
    expect(objectAt(syncState, "files")["knip.json"]).toEqual({});
    expect(entries.find((entry) => entry.path === "client/vite.config.js")!.content)
      .toContain('import { URL, fileURLToPath } from "node:url";');
    expect(entries.find((entry) => entry.path === "client/vitest.config.js")!.content)
      .toContain('import { URL, fileURLToPath } from "node:url";');
    expect(knip.$schema).toBe("https://unpkg.com/knip@6/schema.json");
    expect(objectAt(knip, "rules").files).toBe("warn");
    expect(objectAt(knip, "workspaces", "client").project).toContain("src/**/*.{js,mjs,cjs,jsx,ts,tsx,mts,cts}");
    expect(objectAt(knip, "workspaces", "client")).not.toHaveProperty("$schema");
    expect(objectAt(knip, "workspaces", "client")).not.toHaveProperty("rules");
    expect(objectAt(knip, "workspaces", ".").entry).toContain(".monoatlas/index.js");
  });

  it("allows native TypeScript extension imports in the shared no-emit project for generated server owners", () => {
    const server = createServerSeedProject(createServerSeedDesign({ units: ["orders"] }));
    const repository = composeRepositorySeed({
      config: toolingOnlyConfig,
      owners: [{ kind: "server", id: "api", workspaceId: "api", root: "server", profile: "node-server", entries: server.entries }],
    });
    const sharedProject = parseFixtureJson(repository.entries.find((entry) => entry.path === ".monoatlas/tsconfig.json")!.content!);
    const serverSource = server.entries.find((entry) => entry.path === "server/src/app/assembly/build-app.ts")!.content;

    expect(serverSource).toMatch(/from "[^"]+\.ts"/);
    expect(sharedProject.compilerOptions).toMatchObject({ noEmit: true, allowImportingTsExtensions: true, strict: true });
    expect(sharedProject.include).toContain("../server/**/*.ts");
  });

  it("preserves both supported Node lines when composing client and server workspaces", () => {
    const client = createComposedSeedProject(createSeedDesign({ featureNames: ["orders"] }));
    const server = createServerSeedProject(createServerSeedDesign({ units: ["orders"] }));
    const repository = composeRepositorySeed({ config: toolingOnlyConfig, owners: [
      { kind: "application", id: "client", workspaceId: "client", root: "client", entries: client.entries.filter(({ path }) => path === "client/package.json") },
      { kind: "server", id: "api", workspaceId: "api", root: "server", entries: server.entries },
    ] });
    const manifest = parseFixtureJson(repository.entries.find(({ path }) => path === "package.json")!.content!);
    const range = objectAt(manifest, "engines").node;
    if (typeof range !== "string") throw new TypeError("Expected a Node version range");
    for (const version of ["24.22.1", "24.23.0", "26.12.1", "26.13.0"]) expect(semver.satisfies(version, range)).toBe(true);
    for (const version of ["22.23.4", "24.22.0", "25.0.0", "26.12.0", "27.0.0"]) expect(semver.satisfies(version, range)).toBe(false);
  });

  it("intersects alternative Node ranges across owners and rejects disjoint requirements", () => {
    const compose = (ranges: string[]) => composeRepositorySeed({ config: toolingOnlyConfig, owners: ranges.map((node, index) => ({
      kind: "package", id: `owner-${index}`, workspaceId: `owner-${index}`, root: `packages/owner-${index}`,
      entries: [{ kind: "file", path: `packages/owner-${index}/package.json`, content: JSON.stringify({ name: `owner-${index}`, engines: { node } }) }],
    })) });
    const repository = compose([">=24.22.1 <25 || >=26.12.1 <27", ">=26.13.0 <27"]);
    const manifest = parseFixtureJson(repository.entries.find(({ path }) => path === "package.json")!.content!);
    expect(objectAt(manifest, "engines").node).toBe(">=26.13.0 <27.0.0");
    expect(() => compose([">=24.22.1 <25 || >=26.12.1 <27", ">=25 <26"])).toThrow(/do not intersect/);
  });

  it("keeps the global style entry required and bootstrapped while making its extension and split starters explicit", () => {
    const create = (options: Parameters<typeof createSeedDesign>[0]) => createComposedSeedProject(createSeedDesign({ featureNames: ["orders"], ...options }));
    const files = (project: ReturnType<typeof create>) => Object.fromEntries(project.entries.filter((entry) => entry.kind === "file")
      .map((entry) => [entry.path, entry.content]));
    const globalsPath = "client/src/shared/ui/styles/globals.css";
    const bootstrapPath = "client/src/app/main.ts";

    const standard = files(create({}));
    expect(standard[globalsPath]).toBeDefined();
    expect(standard[bootstrapPath]!.match(/@\/shared\/ui\/styles\/globals\.css/g)).toHaveLength(1);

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

  it("declares a primary browser suite for selected browser examples without Vitest or starters", () => {
    const design = createSeedDesignFromPreset("warehouse-management", {
      applications: { client: { kind: "react-client", root: "client", testing: null } },
      selection: { starters: false },
    });
    const project = createComposedSeedProject(design);
    const journey = project.entries.find((entry) => entry.path === "client/tests/e2e/_inventory-orders.example.e2e.test.ts");
    const config = parseFixtureJson(project.entries.find((entry) => entry.path === ".monoatlas/config.yaml")!.content!);

    expect(journey).toMatchObject({ kind: "file", contentKind: "example" });
    const testingSystem = objectAt(config, "testingSystem");
    const suites = records(testingSystem.suites);
    const gates = records(testingSystem.gates);
    expect(suites.map(({ id }) => id)).toEqual(["client-e2e"]);
    expect(suites[0]).toMatchObject({
      id: "client-e2e",
      kind: "e2e",
      runner: "playwright",
      files: { include: ["client/tests/e2e/**/*.e2e.test.{js,jsx,ts,tsx,mjs,mts,cjs,cts}"] },
    });
    expect(gates[0].requiredSuites).toEqual([{ suite: "client-e2e", variants: ["default"] }]);
  });

  it("declares only browser packages and public entries selected by the generated architecture", () => {
    const design = createSeedDesign({ featureNames: ["orders"], architecture: {
      extensions: { "backend-integration": true, "server-cache": true },
      decisions: { "server-cache-library": "tanstack-query" },
    } });
    const project = createComposedSeedProject(design);
    const config = parseFixtureJson(project.entries.find((entry) => entry.path === ".monoatlas/config.yaml")!.content!);

    expect(objectAt(config, "externalPackages")["@tanstack/query-core"]).toEqual({ version: "5.104.5", entries: {
      ".": { capabilities: ["browser"], kind: "runtime" },
    } });
    expect(objectAt(config, "externalPackages")["@tanstack/react-query"]).toEqual({ version: "5.104.5", entries: {
      ".": { capabilities: ["browser"], kind: "runtime" },
    } });
    expect(objectAt(config, "externalPackages")).not.toHaveProperty("zustand");
    expect(objectAt(config, "externalPackages")).not.toHaveProperty("xstate");
  });
});
