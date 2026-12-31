import semver from "semver";
import { describe, expect, it } from "vitest";

import { fragmentSeedConfiguration } from "#src/features/seed/composition/fragment-config.js";
import { composeRepositorySeed } from "#src/features/seed/infrastructure/generation/repository-seed.js";
import { createApplicationProject } from "#tests/support/application-seed-project.js";
import { objectAt, parseFixtureJson } from "#tests/support/fixture-json.js";
import { seedConfiguration } from "#tests/support/seed-json.js";
import {
  createSeedDesign,
  createSeedDesignFromPreset,
  createServerSeedDesign,
  createServerSeedProject,
  createSeedProject,
} from "@monoatlas/analyzer/architecture";

function records(value: unknown) {
  if (!Array.isArray(value)) throw new TypeError("Expected a list in the generated configuration");
  return value.map((entry: unknown) => objectAt(entry));
}

const toolingOnlyConfig = { catalogVersion: 1 as const, workspaces: {}, unmanaged: {}, tooling: {}, applications: {}, packages: {} };

describe("seed application composition", () => {
  it("produces the same project through injected application ports as the public composition", () => {
    const design = createSeedDesign({ featureNames: ["orders"] });

    const applicationProject = createApplicationProject();
    const composedProject = createSeedProject(structuredClone(design));

    expect(fragmentSeedConfiguration(applicationProject)).toEqual(composedProject);
  });

  it("keeps the custom-rule scaffold at the repository root without nested metadata manifests", () => {
    const project = createSeedProject(createSeedDesign({ featureNames: ["orders"], selection: { starters: true } }));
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
    const config = seedConfiguration(project.entries);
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
    expect(testingSystem.apiVersion).toBe("monoatlas.testing-system/v3");
    expect(suites).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "client-unit", executionPolicy: {
        environmentProof: "project", maxWorkers: 1, maxConcurrency: null, budget: null,
      } }),
      expect.objectContaining({ id: "client-e2e", executionPolicy: {
        environmentProof: "none", maxWorkers: 1, maxConcurrency: null, budget: null,
      } }),
    ]));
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
    const clientManifest = parseFixtureJson(entries.find((entry) => entry.path === "client/package.json")!.content!);
    expect(clientManifest.scripts).toMatchObject({
      "tests:run": "matlas tests run --gate generated-primary",
      "tests:verify": "matlas tests verify --gate generated-primary",
    });
    expect(entries.find((entry) => entry.path === ".github/workflows/verify.yml")?.content).toContain("MONOATLAS_CI_TEST_WORKERS: 1");
    expect(entries.find((entry) => entry.path === ".github/workflows/verify.yml")?.content).toContain("MONOATLAS_TEST_WORKERS: 1");
    expect(entries.find((entry) => entry.path === ".github/workflows/verify.yml")?.content).toContain("npm run tests:verify");
    const guide = entries.find((entry) => entry.path === ".monoatlas/AGENTS.md")?.content ?? "";
    expect(guide).toContain("<!-- monoatlas:generated-testing-guide:start -->");
    expect(guide).toContain("client-unit");
    expect(guide).toContain("tests/e2e/**/*.e2e.test");
    expect(entries.find((entry) => entry.path.endsWith("vitest.config.js"))?.content).toContain("passWithNoTests: true");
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

  it("keeps managed test ownership but omits an empty gate when optional test files are omitted", () => {
    const design = createSeedDesign({ featureNames: ["orders"], selection: { starters: false, examples: [], excluded: [] } });
    const project = createSeedProject(design);
    const files = new Map(project.entries.filter(({ kind }) => kind === "file").map(({ path, content }) => [path, content ?? ""]));
    const config = seedConfiguration(project.entries);
    const testingSystem = objectAt(config, "testingSystem");
    const rootManifest = parseFixtureJson(files.get("package.json")!);
    const clientManifest = parseFixtureJson(files.get("client/package.json")!);
    const vitestConfig = files.get("client/vitest.config.js") ?? files.get("vitest.config.js");

    expect(testingSystem.apiVersion).toBe("monoatlas.testing-system/v3");
    expect(records(testingSystem.suites)).toEqual([expect.objectContaining({
      id: "client-unit", owner: "application:client", runner: "vitest",
      executionPolicy: { environmentProof: "project", maxWorkers: 1, maxConcurrency: null, budget: null },
    })]);
    expect(testingSystem.gates).toEqual([]);
    expect(objectAt(rootManifest, "scripts")).toMatchObject({ check: "matlas check" });
    expect(objectAt(rootManifest, "scripts")).not.toHaveProperty("tests:run");
    expect(objectAt(rootManifest, "scripts")).not.toHaveProperty("tests:verify");
    expect(objectAt(clientManifest, "scripts").verify).toBe("npm run check && npm run build");
    expect(files.get(".github/workflows/verify.yml")).toContain("- run: npm run check");
    expect(files.get(".github/workflows/verify.yml")).toContain("- run: npm run build");
    expect(files.get(".github/workflows/verify.yml")).not.toContain("tests:run");
    expect(files.get(".github/workflows/verify.yml")).not.toContain("tests:verify");
    expect(project.entries.filter(({ path }) => /(?:^|\/)tests?\//.test(path) && /\.(?:test|spec)\./.test(path))).toEqual([]);
    expect(vitestConfig).toContain("passWithNoTests: true");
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
    const client = createSeedProject(createSeedDesign({ featureNames: ["orders"] }));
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
    const create = (options: Parameters<typeof createSeedDesign>[0]) => createSeedProject(createSeedDesign({ featureNames: ["orders"], ...options }));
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

    const split = files(create({ architecture: { decisions: { "global-style-organization": "split" } }, selection: { starters: true } }));
    expect(split[globalsPath]).toContain('@import "./reset.css";');
    expect(split[globalsPath]).toContain('@import "./tokens.css";');
    expect(split["client/src/shared/ui/styles/reset.css"]).toBeDefined();
    expect(split["client/src/shared/ui/styles/tokens.css"]).toBeDefined();

    const disabled = files(create({ architecture: { extensions: { "global-styles": false } } }));
    expect(disabled[globalsPath]).toBeUndefined();
    expect(disabled[bootstrapPath]).not.toMatch(/globals\.css/);
  });

  it("keeps new seeds minimal and selects storage starters only by explicit choice", () => {
    const render = (selection?: NonNullable<Parameters<typeof createSeedDesign>[0]>["selection"]) => createSeedProject(createSeedDesign({
      featureNames: ["orders", "billing"], selection,
    }));
    const paths = (project: ReturnType<typeof render>) => new Set(project.entries.map((entry) => entry.path));
    const defaultPaths = paths(render());
    expect(defaultPaths.has("client/src/features/orders/infrastructure/storage/storage.ts")).toBe(false);
    expect(defaultPaths.has("client/src/features/billing/infrastructure/storage/storage.ts")).toBe(false);
    expect(defaultPaths.has("client/src/features/orders/index.ts")).toBe(true);
    expect(defaultPaths.has("client/src/features/orders/domain/model.ts")).toBe(false);

    const selected = render({ starters: false, storage: [
      { owner: "orders", enabled: true }, { owner: "billing", enabled: false },
    ] });
    const selectedPaths = paths(selected);
    expect(selectedPaths.has("client/src/features/orders/infrastructure/storage/storage.ts")).toBe(true);
    expect(selectedPaths.has("client/src/features/billing/infrastructure/storage/storage.ts")).toBe(false);
    expect(selectedPaths.has("client/src/features/orders/ui/components/greeting-form.tsx")).toBe(false);
    expect(selectedPaths.has("client/src/features/billing/ui/components/greeting-form.tsx")).toBe(false);
    expect(selected.design.selection.storage).toEqual([
      { owner: "billing", enabled: false }, { owner: "orders", enabled: true },
    ]);
    expect(render({ starters: true }).design.selection).not.toHaveProperty("storage");
    expect(paths(render({ starters: true })).has("client/src/features/billing/infrastructure/storage/storage.ts")).toBe(true);
    const suppressed = paths(render({ starters: true, storage: [{ owner: "orders", enabled: false }] }));
    expect(suppressed.has("client/src/features/orders/infrastructure/storage")).toBe(false);
    expect(suppressed.has("client/src/features/orders/infrastructure/storage/storage.ts")).toBe(false);
    expect(suppressed.has("client/src/features/orders/ui/components/greeting-form.tsx")).toBe(true);
    expect(suppressed.has("client/src/features/billing/infrastructure/storage/storage.ts")).toBe(true);
  });

  it("preserves historical v1 and v2 omissions while new v2 designs save the minimal choice", () => {
    const current = createSeedDesign({ featureNames: ["orders"] });
    expect(current.selection.starters).toBe(false);
    const currentPaths = new Set(createSeedProject(current).entries.map((entry) => entry.path));
    expect(currentPaths.has("client/src/features/orders/domain/model.ts")).toBe(false);

    const legacyV2 = {
      ...current,
      selection: { excluded: [], examples: [] },
    } satisfies Parameters<typeof createSeedProject>[0];
    const legacyV2Paths = new Set(createSeedProject(legacyV2).entries.map((entry) => entry.path));
    expect(legacyV2Paths.has("client/src/features/orders/domain/model.ts")).toBe(true);
    expect(legacyV2Paths.has("client/src/features/orders/infrastructure/storage/storage.ts")).toBe(true);

    const legacy = {
      ...current,
      apiVersion: "monoatlas.seed-design/v1" as const,
      featureNames: ["orders"],
      runtime: "react-vite" as const,
      selection: { excluded: [], examples: [] },
    };
    const renderSaved = (design: unknown) => createSeedProject(design as Parameters<typeof createSeedProject>[0]);
    const legacyPaths = new Set(renderSaved(legacy).entries.map((entry) => entry.path));
    expect(legacyPaths.has("client/src/features/orders/domain/model.ts")).toBe(true);
    expect(legacyPaths.has("client/src/features/orders/infrastructure/storage/storage.ts")).toBe(true);

    const optedOut = { ...legacy, selection: { starters: false, excluded: [], examples: [] } };
    const optedOutPaths = new Set(renderSaved(optedOut).entries.map((entry) => entry.path));
    expect(optedOutPaths.has("client/src/features/orders/domain/model.ts")).toBe(false);
    expect(optedOutPaths.has("client/src/features/orders/infrastructure/storage/storage.ts")).toBe(false);
  });

  it("declares a primary browser suite for selected browser examples without Vitest or starters", () => {
    const design = createSeedDesignFromPreset("warehouse-management", {
      applications: { client: { kind: "react-client", root: "client", testing: null } },
      selection: { starters: false },
    });
    const project = createSeedProject(design);
    const journey = project.entries.find((entry) => entry.path === "client/tests/e2e/_inventory-orders.example.e2e.test.ts");
    const config = seedConfiguration(project.entries);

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
    const project = createSeedProject(design);
    const config = seedConfiguration(project.entries);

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
