import { seedRuntimeCatalog } from "#src/features/architecture/catalogs.js";
import type { ReferenceArchitecture, RepositoryModelConfig, ResolvedLibraryIntegration } from "#src/features/architecture/index.js";
import {
  architectureDecisionCatalog, clientTestingCatalog, collectLibraryIntegrationDependencies,
  resolveClientApplication, resolveLibraryIntegrations,
} from "#src/features/architecture/index.js";
import { CODEGRAPH_GITIGNORE_LINES } from "#src/features/architecture/primitives.js";
import type { SeedProjectRuntimeProjection } from "#src/features/seed/application/ports/out/types/seed-project-operations-port.js";
import { createClientTestingSeed } from "#src/features/seed/domain/generation/client-testing-seed.js";
import type {
  FileMetadata, SourceEntry, ClientDesign, RuntimeContribution, Example,
} from "#src/features/seed/domain/generation/generation-model.types.js";
import { renderGeneratedTestingGuide } from "#src/features/seed/domain/generation/testing-guide.js";
import { generatedTestSuite, generatedTestingSystem } from "#src/features/seed/domain/generation/testing-system-seed.js";
import { authoredRepositoryConfigJson } from "#src/features/seed/infrastructure/generation/authored-repository-config.js";
import { createGlobalStateSeedSource } from "#src/features/seed/infrastructure/generation/global-state-seed-source.js";
import { createInjectedOperationSeedSource } from "#src/features/seed/infrastructure/generation/injected-operation-seed-source.js";
import { createReactSeedSource } from "#src/features/seed/infrastructure/generation/react-seed-source.js";
import { createReactStateSeedSource } from "#src/features/seed/infrastructure/generation/react-state-seed-source.js";
import { exampleSourceMetadata, starterSourceMetadata } from "#src/features/seed/infrastructure/generation/seed-source-metadata.js";

type RuntimeAdapters = Record<string, (
  design: ClientDesign, references: readonly ReferenceArchitecture[], entries: readonly SourceEntry[],
  integrations: readonly ResolvedLibraryIntegration[], examples: readonly Example[], starters: boolean,
) => RuntimeContribution>;

function isMapping(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// This is the intermediate projection from createSeedTooling. Owner units can still be staged.
function isRuntimeConfig(value: unknown): value is RepositoryModelConfig & Required<Pick<RepositoryModelConfig, "testingSystem">> {
  return isMapping(value) && value.catalogVersion === 1 && isMapping(value.workspaces) &&
    isMapping(value.applications) && isMapping(value.packages) && isMapping(value.unmanaged) &&
    isMapping(value.tooling) && isMapping(value.testingSystem) && Array.isArray(value.testingSystem.suites);
}

const urlPath = (value: string) => value.split("/").map(encodeURIComponent).join("/");
const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

function collectRuntimeContributions(
  design: ClientDesign, references: readonly ReferenceArchitecture[], sourceEntries: readonly SourceEntry[],
  integrations: readonly ResolvedLibraryIntegration[], startersEnabled: boolean,
  seedRuntimeAdapters: RuntimeAdapters,
) {
  const groups = new Map<string, ResolvedLibraryIntegration[]>();
  for (const integration of integrations) {
    const id = integration.seed?.adapter;
    if (!id) continue;
    if (!Object.hasOwn(seedRuntimeAdapters, id)) throw new TypeError(`Library integration "${integration.id}" names unknown seed adapter "${id}".`);
    const group = groups.get(id) ?? [];
    group.push(integration);
    groups.set(id, group);
  }
  return [...groups.entries()].flatMap(([id, group]) => {
    const selectedExamples = design.selection.examples.filter((example) =>
      group.some((integration) => integration.owner === example.owner && integration.seed?.example === example.id));
    if (!startersEnabled && selectedExamples.length === 0) return [];
    return [seedRuntimeAdapters[id](design, references, sourceEntries, group, selectedExamples, startersEnabled)];
  });
}

function mergeRuntimeTooling(contributions: readonly RuntimeContribution[]) {
  const entries: Record<string, string> = {};
  const fileMetadata: Record<string, FileMetadata> = {};
  const imports = [];
  const plugins = [];
  const readme = [];
  for (const contribution of contributions) {
    for (const [name, content] of Object.entries(contribution.tooling?.files ?? {})) {
      if (Object.hasOwn(entries, name) && entries[name] !== content) {
        throw new TypeError(`Seed runtime tooling files conflict at "${name}".`);
      }
      entries[name] = content;
    }
    for (const [name, metadata] of Object.entries(contribution.tooling?.fileMetadata ?? {})) {
      const previous = fileMetadata[name];
      if (previous && (previous.contentKind !== metadata.contentKind || previous.exampleSet !== metadata.exampleSet)) {
        throw new TypeError(`Seed runtime tooling metadata conflicts at "${name}".`);
      }
      const provenance = [...(previous?.provenance ?? []), ...(metadata.provenance ?? [])];
      fileMetadata[name] = {
        ...previous,
        ...metadata,
        ...(provenance.length ? { provenance: [...new Map(provenance.map((origin) => [JSON.stringify(origin), origin])).values()] } : {}),
      };
    }
    if (contribution.tooling?.viteImport) imports.push(contribution.tooling.viteImport);
    if (contribution.tooling?.vitePlugin) plugins.push(contribution.tooling.vitePlugin);
    if (contribution.tooling?.readme) readme.push(contribution.tooling.readme);
  }
  const uniqueLines = (values: readonly string[]) => [...new Set(values.flatMap((value) => value.split("\n").filter(Boolean)))].join("\n");
  return { files: entries, fileMetadata, viteImport: uniqueLines(imports), vitePlugin: uniqueLines(plugins), readme: [...new Set(readme)].join("\n") };
}

function validateRuntimeInputs(design: ClientDesign, references: readonly ReferenceArchitecture[], sourceEntries: readonly SourceEntry[], integrations: readonly ResolvedLibraryIntegration[]): void {
  const adapter = seedRuntimeCatalog["react-vite"];
  for (const name of [...Object.values(design.paths).filter((path): path is string => !!path), ...sourceEntries.map((entry) => entry.path)]) {
    const parts = name.split("/");
    const reserved = parts.find((part) => adapter.reservedPathSegments.includes(part)) ??
      (adapter.reservedRoots.includes(parts[0]) ? parts[0] : null);
    if (reserved) throw new TypeError(`react-vite path "${name}" uses reserved directory "${reserved}". Choose source and test paths outside generated output, ignored directories and repository metadata.`);
  }
  for (const reference of references) {
    for (const id of adapter.requiredNodes) {
      const node = reference.nodes.find((entry) => entry.nodeId === id);
      if (!node || (node.kind === "file" && node.presence === "required" &&
          !sourceEntries.some((entry) => entry.path === node.path))) {
        throw new TypeError(`The React application needs seed node "${id}". Include it in the seed selection to generate the application.`);
      }
    }
  }
  for (const integration of integrations) {
    const reference = integration.owner === "repository" ? references[0] :
      references.find((entry) => entry.nodes.some((node) => node.role === "feature" && node.owner === integration.owner));
    for (const id of integration.seed?.requiredNodes ?? []) {
      const node = reference?.nodes.find((entry) => entry.nodeId === id);
      if (!node || (node.kind === "file" && node.presence === "required" &&
          !sourceEntries.some((entry) => entry.path === node.path))) {
        throw new TypeError(`Library integration "${integration.id}" needs seed node "${id}". Include it in the seed selection to initialize the selected integration.`);
      }
    }
  }
}

function configureGeneratedTesting({ repositoryConfig, clientApplication, hasUnitTests, hasBrowserTests, testRoot, tooling }: {
  repositoryConfig: RepositoryModelConfig & Required<Pick<RepositoryModelConfig, "testingSystem">>;
  clientApplication: ReturnType<typeof resolveClientApplication>; hasUnitTests: boolean; hasBrowserTests: boolean; testRoot: string; tooling: Record<string, string>;
}): void {
  const clientUnitSuiteId = `${clientApplication.id}-unit`;
  // Keep the managed suite declaration so the first focused test can be
  // added without rebuilding ownership. Only gate suites with actual files.
  const generatedSuites = [...repositoryConfig.testingSystem.suites];
  const primaryGateSuiteIds = [
    ...(hasUnitTests ? [clientUnitSuiteId] : []),
    ...(hasBrowserTests ? [`${clientApplication.id}-e2e`] : []),
  ];
  if (hasBrowserTests) {
    const applicationRoot = clientApplication.root;
    const applicationTestRoot = applicationRoot === "." ? testRoot : testRoot.slice(applicationRoot.length + 1);
    const browserSuite = generatedTestSuite({ id: `${clientApplication.id}-e2e`, owner: `application:${clientApplication.id}`,
      kind: "e2e", runner: "playwright", runnerVersion: "1.64.1", cwd: applicationRoot, environment: "browser",
      files: [`${applicationTestRoot}/**/*.e2e.test.{js,jsx,ts,tsx,mjs,mts,cjs,cts}`] });
    generatedSuites.push(browserSuite);
  }
  const generatedTesting = generatedTestingSystem(repositoryConfig, generatedSuites,
    undefined, undefined, primaryGateSuiteIds);
  const primaryOwners = new Set(generatedTesting.gates.find(({ id }) => id === "generated-primary")?.scopeOwners ?? []);
  const applicationTestOwner = `application:${clientApplication.id}`;
  const testingSystem = {
    ...generatedTesting,
    owners: generatedTesting.owners.map((owner) => owner.owner === applicationTestOwner && !primaryOwners.has(owner.owner)
      ? { ...owner, management: "unmanaged" as const,
        reason: "The generated seed does not include a primary test suite; declare one before treating testing as managed." }
      : owner),
  };
  Object.assign(repositoryConfig, { testingSystem });
  tooling[".monoatlas/AGENTS.md"] = renderGeneratedTestingGuide(repositoryConfig.testingSystem);
}

function resolveGlobalStyleImports(references: readonly ReferenceArchitecture[], sourceEntries: readonly SourceEntry[]): string[] {
  const globalStylesEnabled = references[0]?.extensionRecord.some((entry) => entry.id === "global-styles" && entry.enabled);
  const globalStylesNode = globalStylesEnabled
    ? references[0]?.nodes.find((entry) => entry.nodeId === "repository.global-styles")
    : null;
  if (globalStylesEnabled && (!globalStylesNode || !sourceEntries.some((entry) => entry.path === globalStylesNode.path))) {
    throw new TypeError('The React application needs required seed node "repository.global-styles". Include it in the seed selection to generate global styles.');
  }
  const globalStyleImports = globalStylesEnabled
    ? ["repository.global-styles-reset", "repository.global-styles-tokens"]
      .map((nodeId) => references[0]?.nodes.find((entry) => entry.nodeId === nodeId))
      .filter((node) => node && sourceEntries.some((entry) => entry.path === node.path))
      .map((node) => node!.path)
    : [];
  return globalStyleImports;
}

function browserSmokeTestEntry(startersEnabled: boolean, testRoot: string, clientApplication: ReturnType<typeof resolveClientApplication>) {
  const browserTestEntry = startersEnabled ? {
    path: `${testRoot}/application-smoke.e2e.test.ts`, nodeId: "testing.application-smoke", owner: "repository",
    module: "tests", role: "tests", kind: "file" as const, technical: false,
    content: `/*
 * @scenario-id client-browser-application-shell
 * @targets application:${clientApplication.id}
 * @scenario Wygenerowana aplikacja jest dostępna w prawdziwej przeglądarce.
 * @flow Wejście użytkownika → publiczny routing aplikacji → widok startowy.
 * @expect Strona pokazuje nagłówek głównego widoku.
 */
import { expect, test } from "@playwright/test";

test("renders the React application", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Your MonoAtlas project" })).toBeVisible();
});
`,
    ...starterSourceMetadata(), open: false, allowFiles: false,
    templateId: "seed.testing.application-smoke", templateVersion: 1, rules: ["TEST-001", "TEST-005", "TEST-008", "STRUCTURE-003"], provenance: [],
    description: "Optional browser smoke test for the generated application shell.",
  } : null;
  return browserTestEntry;
}

function takeOwnedTestEntries(testing: ReturnType<typeof createClientTestingSeed> | null) {
  const testEntries = Object.entries(testing?.owners ?? {}).map(([name, owner]) => ({
    path: name, nodeId: `testing.${name}`, owner, module: "tests", role: "tests", kind: "file" as const, technical: false,
    content: testing!.files[name], provenance: [], ...(testing!.testExamples[name] ? exampleSourceMetadata(testing!.testExamples[name], owner) : starterSourceMetadata()), open: false, allowFiles: false,
    templateId: "seed.testing.vitest", templateVersion: 1, rules: ["TEST-001", "TEST-005", "TEST-008", "STRUCTURE-003"],
    description: "Optional behavioral test starter owned by the mirrored feature.",
  }));
  for (const entry of testEntries) delete testing!.files[entry.path];
  return testEntries;
}

/** Browser-safe adapter: rendering never installs dependencies or executes commands. */
export function createSeedRuntime(
  design: ClientDesign, references: readonly ReferenceArchitecture[], sourceEntries: readonly SourceEntry[],
  tooling: Record<string, string>, seedRuntimeAdapters: RuntimeAdapters, connectedInventory = false,
): SeedProjectRuntimeProjection {
  const startersEnabled = design.selection.starters !== false;
  const integrations = references.flatMap((reference) => resolveLibraryIntegrations(reference));
  const dependencies = collectLibraryIntegrationDependencies(references);
  const adapter = seedRuntimeCatalog["react-vite"];
  validateRuntimeInputs(design, references, sourceEntries, integrations);
  const contributions = collectRuntimeContributions(design, references, sourceEntries, integrations, startersEnabled, seedRuntimeAdapters);
  const integrationEntries = contributions.flatMap((contribution) => contribution.entries ?? []);
  const catalogViews = design.selection.examples.flatMap(({ id, owner }) =>
    (architectureDecisionCatalog.examples[id].publicExports ?? [])
      .filter((item) => item.runtimeView && sourceEntries.some((entry) => entry.nodeId === item.targetNodeId && entry.owner === owner))
      .map(({ name }) => ({ owner, exportName: name })));
  const runtimeBindings = [...catalogViews, ...contributions.flatMap((contribution) => contribution.bindings ?? [])];
  const runtimeProviders = contributions.flatMap((contribution) => contribution.providers ?? []);
  const repositoryStateEnabled = references[0]?.extensionRecord.some((entry) => entry.id === "global-state" && entry.enabled);
  const globalStyleImports = resolveGlobalStyleImports(references, sourceEntries);
  const repositoryStateEngine = references[0]?.decisionRecord.find((entry) => entry.id === "global-state-engine" && entry.active)?.value ?? "react";
  const repositoryState = startersEnabled && repositoryStateEnabled && repositoryStateEngine === "react"
    ? createGlobalStateSeedSource(design, references, [...sourceEntries, ...integrationEntries])
    : { entries: [], providers: [], entrypoints: [] };
  const state = createReactStateSeedSource(design, references, [...sourceEntries, ...integrationEntries], { startersEnabled });
  const injectedOperation = createInjectedOperationSeedSource(references, [...sourceEntries, ...integrationEntries],
    design.selection.examples, design.selection.excluded);
  const allSourceEntries = [...sourceEntries, ...integrationEntries, ...repositoryState.entries, ...state.entries, ...injectedOperation.entries];
  const source = createReactSeedSource(design, references, allSourceEntries, {
    startersEnabled,
    globalStyleImports,
    bindings: runtimeBindings, providers: [...runtimeProviders, ...repositoryState.providers],
    repositoryExamples: [...(repositoryState.repositoryExamples ?? []), ...contributions.flatMap((contribution) => contribution.repositoryExamples ?? [])],
    featureProviders: [...state.featureProviders, ...contributions.flatMap((contribution) => contribution.featureProviders ?? [])],
    examples: [...state.examples, ...contributions.flatMap((contribution) => contribution.examples ?? [])],
  });
  const knip: unknown = JSON.parse(tooling[".monoatlas/knip.json"]);
  if (!isMapping(knip) || !Array.isArray(knip.entry) || !knip.entry.every((entry: unknown): entry is string => typeof entry === "string")) {
    throw new TypeError("Generated Knip configuration must list string entry paths.");
  }
  const clientApplication = resolveClientApplication(design.applications);
  const clientTesting = clientApplication.testing;
  const testing = clientTesting === null ? null : createClientTestingSeed(design, source.testSubjects, clientTesting, {
    startersEnabled,
    examples: design.selection.examples,
    sourceEntries: allSourceEntries, connectedInventory,
  });
  const testEntries = takeOwnedTestEntries(testing);
  // The browser test consumes the running app, not private feature modules.
  const testRoot = `${design.paths.tests}/${clientTestingCatalog.directories.e2e}`;
  const browserTestEntry = browserSmokeTestEntry(startersEnabled, testRoot, clientApplication);
  const runtimeTooling = mergeRuntimeTooling([...contributions, repositoryState]);
  const hasUnitTests = testEntries.length > 0 || Object.keys(runtimeTooling.files).some((name) => /\.unit\.test\.[cm]?[jt]sx?$/.test(name));
  const hasComponentTests = testEntries.some(({ path }) => /\.unit\.test\.tsx$/.test(path)) ||
    Object.keys(runtimeTooling.files).some((name) => /\.unit\.test\.tsx$/.test(name));
  const testDependencies = { ...(testing?.plan.dependencies ?? {}) };
  if (!hasComponentTests) delete testDependencies["@testing-library/user-event"];
  const hasBrowserTests = Boolean(browserTestEntry) || Object.keys(runtimeTooling.files).some((name) => /\.e2e\.test\.[cm]?[jt]sx?$/.test(name));
  knip.entry = [...knip.entry, source.main, ...(testing ? [...testing.plan.include, testing.plan.setupFile] : []), `${testRoot}/**/*.e2e.test.ts`, ...contributions.flatMap((contribution) => contribution.entrypoints ?? [])];
  const repositoryConfig: unknown = JSON.parse(tooling[".monoatlas/config.yaml"]);
  if (!isRuntimeConfig(repositoryConfig)) {
    throw new TypeError("The generated repository configuration is missing its workspace or testing declarations.");
  }
  const exceptions = [...source.collisionFiles, ...contributions.flatMap(item => item.collisionFiles ?? [])];
  if (exceptions.length) {
    const app = repositoryConfig.applications[clientApplication.id];
    Object.assign(app, { rules: { ...app.rules, "API-023": { enabled: true, severity: "error", options: {}, exceptions } } });
  }
  configureGeneratedTesting({ repositoryConfig, clientApplication, hasUnitTests, hasBrowserTests, testRoot, tooling });
  const testScripts = testing && hasUnitTests ? {
    test: testing.plan.commands.test, "test:watch": testing.plan.commands.watch,
    ...(testing.plan.commands.coverage ? { "test:coverage": testing.plan.commands.coverage } : {}),
  } : {};
  const primaryGate = repositoryConfig.testingSystem.gates.find(({ id }) => id === "generated-primary");
  const gateScripts = primaryGate ? {
    "tests:run": "matlas tests run --gate generated-primary",
    "tests:verify": "matlas tests verify --gate generated-primary",
  } : {};
  const manifest = {
    name: "monoatlas-react-project", private: true, type: "module", engines: adapter.engines,
    scripts: { dev: "vite", build: "tsc --noEmit && vite build", preview: "vite preview", ...testScripts,
      ...gateScripts,
      ...(hasBrowserTests ? { "test:e2e": clientTestingCatalog.commands.e2e } : {}),
      check: "matlas check", verify: `npm run check && ${primaryGate ? "npm run tests:run && npm run tests:verify && " : ""}${hasUnitTests ? "npm test && " : ""}npm run build${hasBrowserTests ? " && npm run test:e2e" : ""}` },
    dependencies: { ...adapter.dependencies, ...dependencies },
    devDependencies: { ...adapter.devDependencies, ...testDependencies },
  };
  if (!hasBrowserTests) delete (manifest.devDependencies as Record<string, string>)["@playwright/test"];
  tooling[".github/workflows/verify.yml"] = [
    "name: verify", "", "on: [push, pull_request]", "", "permissions:", "  contents: read", "",
    "jobs:", "  verify:", "    runs-on: ubuntu-latest", "    env:",
    "      MONOATLAS_TEST_WORKERS: 1", "      MONOATLAS_CI_TEST_WORKERS: 1", "    steps:",
    "      - uses: actions/checkout@v4", "      - uses: actions/setup-node@v4", "        with:",
    "          node-version: 24", "          cache: npm", "      - run: npm ci",
    ...(hasBrowserTests ? ["      - run: npx playwright install --with-deps chromium"] : []),
    "      - run: npm run check",
    ...(primaryGate ? ["      - run: npm run tests:run", "      - run: npm run tests:verify"] : []),
    "      - run: npm run build", "",
  ].join("\n");
  let newFeature = "billing";
  while (design.featureNames.includes(newFeature)) newFeature += "-new";
  const featureRequest = json({
    kind: "add-feature",
    feature: newFeature,
    scope: { kind: "application", applicationId: clientApplication.id },
  });
  return { entries: [...integrationEntries, ...repositoryState.entries, ...state.entries, ...injectedOperation.entries,
    ...source.entries, ...testEntries, ...(browserTestEntry ? [browserTestEntry] : [])], tooling: {
    ...tooling,
    ".monoatlas/config.yaml": authoredRepositoryConfigJson(repositoryConfig),
    "package.json": json(manifest),
    ".monoatlas/knip.json": json(knip),
    ".gitignore": `node_modules/\ndist/\ncoverage/\ntest-results/\nplaywright-report/\n.monoatlas/plans/\n.monoatlas/transactions/\n\n${CODEGRAPH_GITIGNORE_LINES.join("\n")}\n`,
    "index.html": `<!doctype html>
<html lang="en">
  <head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width, initial-scale=1.0" /><title>MonoAtlas React project</title></head>
  <body><div id="root"></div><script type="module" src="/${urlPath(source.main)}"></script></body>
</html>
`,
    "vite.config.js": `import { URL, fileURLToPath } from "node:url";
import { defineConfig } from "vite";
${runtimeTooling.viteImport}

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL(${JSON.stringify(`./${urlPath(design.paths.source)}/`)}, import.meta.url)) } },
  esbuild: { jsx: "automatic" },
  ${runtimeTooling.vitePlugin}
});
`,
    ...(hasBrowserTests ? { "playwright.config.js": `import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: ${JSON.stringify(`./${testRoot}`)},
  use: { baseURL: "http://127.0.0.1:4173", browserName: "chromium" },
  webServer: {
    command: "npm run dev -- --host 127.0.0.1 --port 4173 --strictPort",
    url: "http://127.0.0.1:4173",
    reuseExistingServer: false,
  },
});
` } : {}),
    "README.md": `# Your React project

Generated with MonoAtlas's react-vite adapter v${adapter.version}.
Requires Node ${adapter.engines.node}. Package versions are pinned in package.json.

## Run and verify

Run \`npm install\` from the repository root, then use these commands from this
application directory.

\`\`\`sh
${hasBrowserTests ? "npx playwright install chromium\n" : ""}
npm run dev
# In another terminal:
${hasUnitTests ? `npm test\n${testing!.plan.coverage === "v8" ? "npm run test:coverage\n" : ""}` : ""}${hasBrowserTests ? "npm run test:e2e\n" : ""}
npm run build
npm run check
\`\`\`

Installation is explicit; seed never downloads packages or browser binaries.
Commit package-lock.json after installation and use npm ci for subsequent installs.
When testing an unpublished MonoAtlas checkout, install its analyzer and CLI tarballs
from npm pack instead of resolving @monoatlas/cli from the registry.

## Develop

New designs generate the required application files. Set \`selection.starters\` to \`true\`
in the seed design to include optional files such as the greeting form and browser smoke test.
Select example packs to add their business scenarios and namespaced source files. Application
composition consumes feature public entrypoints. Implement each enabled integration in its
owning feature and connect a production caller. Run \`matlas check\` to verify the connection.

From the repository root, run \`npm exec --no -- matlas --help\` for the command menu.
To add a feature to this application, save this request as \`request.json\` in the repository root.

\`\`\`json
${featureRequest}\`\`\`

Run these commands from the repository root. Use a new path for the plan file,
then review the plan and dry run before applying it.

\`\`\`sh
npm exec --no -- matlas plan request.json --save change.plan.json
npm exec --no -- matlas validate-plan change.plan.json
npm exec --no -- matlas apply change.plan.json --dry-run
npm exec --no -- matlas apply change.plan.json
npm exec --no -- matlas check
\`\`\`

Adding a feature creates its architectural foundation; implement its behavior and
connect its public entrypoint from app. Existing application code stays under your control.

The supported runtime is a client React application using Vite, TypeScript and Chromium.
${runtimeTooling.readme}
${hasUnitTests || hasBrowserTests ? "Build and UI tests complement matlas check; static checks do not prove business behavior." : "Build and matlas check validate the required application shell."}

## Test organization

${hasUnitTests ? `${testing!.plan.mirrorRoot}/ mirrors ${design.paths.source}/.
Use the suffix .unit.test, .integration.test, or .e2e.test in JavaScript/TypeScript test names.
Keep one-responsibility tests under their mirrored source path. Owner-wide
integration scenarios belong in ${testing!.plan.root}/integration, and browser
journeys belong in ${testing!.plan.e2eRoot}. Feature-owned tests may import private
code in their own feature; other features are consumed through public entrypoints.
Shared test helpers belong in ${testing!.plan.supportRoot}/; production code must not import test helpers.
Setup lives in
${testing!.plan.setupFile}. Pure logic tests may select the node environment with a
Vitest environment docblock. DOM tests use jsdom, Testing Library and awaited user-event.
${hasBrowserTests ? `Browser journeys live separately in ${testRoot}/ and run with Playwright.` : "Browser testing is added when a browser test starter or example is selected."}
${testing!.plan.coverage === "v8" ? "Coverage includes unimported source files and has no arbitrary pass percentage." : "Coverage collection is disabled by the application's testing decision."}` : `No optional Vitest test files are included. ${hasBrowserTests ? `Browser journeys live in ${testRoot}/ and run with Playwright.` : "Browser testing is added when a browser test starter or example is selected."}`}
Review uncovered risks; coverage and lint do not prove behavioral correctness.
`,
    ...(testing?.files ?? {}),
    ...runtimeTooling.files,
  }, toolingMetadata: runtimeTooling.fileMetadata };
}
