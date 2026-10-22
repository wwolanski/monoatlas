import catalog from "#src/architecture/seed-runtime-catalog.json" with { type: "json" };
import { collectLibraryIntegrationDependencies, resolveLibraryIntegrations } from "#src/architecture/library-integrations.js";
import { createReactSeedSource } from "#src/architecture/react-seed-source.js";
import { createReactStateSeedSource } from "#src/architecture/react-state-seed-source.js";
import { createGlobalStateSeedSource } from "#src/architecture/global-state-seed-source.js";
import { seedRuntimeAdapters } from "#src/architecture/seed-runtime-adapters.js";
import { createClientTestingSeed } from "#src/architecture/client-testing-seed.js";
import { clientTestingCatalog } from "#src/architecture/client-testing.js";

const urlPath = (value) => value.split("/").map(encodeURIComponent).join("/");
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;

function collectRuntimeContributions(design, references, sourceEntries, integrations) {
  const groups = new Map();
  for (const integration of integrations) {
    const id = integration.seed?.adapter;
    if (!id) continue;
    if (!Object.hasOwn(seedRuntimeAdapters, id)) throw new TypeError(`Library integration "${integration.id}" names unknown seed adapter "${id}".`);
    const group = groups.get(id) ?? [];
    group.push(integration);
    groups.set(id, group);
  }
  return [...groups.entries()].map(([id, group]) =>
    seedRuntimeAdapters[id](design, references, sourceEntries, group, design.selection.examples));
}

function mergeRuntimeTooling(contributions) {
  const entries = {};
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
    if (contribution.tooling?.viteImport) imports.push(contribution.tooling.viteImport);
    if (contribution.tooling?.vitePlugin) plugins.push(contribution.tooling.vitePlugin);
    if (contribution.tooling?.readme) readme.push(contribution.tooling.readme);
  }
  const uniqueLines = (values) => [...new Set(values.flatMap((value) => value.split("\n").filter(Boolean)))].join("\n");
  return { files: entries, viteImport: uniqueLines(imports), vitePlugin: uniqueLines(plugins), readme: [...new Set(readme)].join("\n") };
}

export function normalizeSeedRuntime(value = "react-vite") {
  if (value !== "react-vite") {
    throw new TypeError("RepoAtlas requires a React web application. The supported runtime is react-vite; export a React project design.");
  }
  return value;
}

/** Browser-safe adapter: rendering never installs dependencies or executes commands. */
export function createSeedRuntime(design, references, sourceEntries, tooling) {
  const integrations = references.flatMap((reference) => resolveLibraryIntegrations(reference));
  const dependencies = collectLibraryIntegrationDependencies(references);
  const adapter = catalog["react-vite"];
  for (const name of [...Object.values(design.paths).filter(Boolean), ...sourceEntries.map((entry) => entry.path)]) {
    const parts = name.split("/");
    const reserved = parts.find((part) => adapter.reservedPathSegments.includes(part)) ??
      (adapter.reservedRoots.includes(parts[0]) ? parts[0] : null);
    if (reserved) throw new TypeError(`react-vite path "${name}" uses reserved directory "${reserved}". Choose source and test paths outside generated output, ignored directories and repository metadata.`);
  }
  for (const reference of references) {
    for (const id of adapter.requiredNodes) {
      const node = reference.nodes.find((entry) => entry.nodeId === id);
      if (!node || !sourceEntries.some((entry) => entry.path === node.path)) {
        throw new TypeError(`The React application needs seed node "${id}". Include it in the seed selection to generate the application.`);
      }
    }
  }
  for (const integration of integrations) {
    const reference = integration.owner === "repository" ? references[0] :
      references.find((entry) => entry.nodes.some((node) => node.role === "feature" && node.owner === integration.owner));
    for (const id of integration.seed?.requiredNodes ?? []) {
      const node = reference?.nodes.find((entry) => entry.nodeId === id);
      if (!node || !sourceEntries.some((entry) => entry.path === node.path)) {
        throw new TypeError(`Library integration "${integration.id}" needs seed node "${id}". Include it in the seed selection to initialize the selected integration.`);
      }
    }
  }
  const contributions = collectRuntimeContributions(design, references, sourceEntries, integrations);
  const integrationEntries = contributions.flatMap((contribution) => contribution.entries ?? []);
  const runtimeBindings = contributions.flatMap((contribution) => contribution.bindings ?? []);
  const runtimeProviders = contributions.flatMap((contribution) => contribution.providers ?? []);
  const repositoryStateEnabled = references[0]?.extensionRecord.some((entry) => entry.id === "global-state" && entry.enabled);
  const repositoryStateEngine = references[0]?.decisionRecord.find((entry) => entry.id === "global-state-engine" && entry.active)?.value ?? "react";
  const repositoryState = repositoryStateEnabled && repositoryStateEngine === "react"
    ? createGlobalStateSeedSource(design, references, [...sourceEntries, ...integrationEntries])
    : { entries: [], providers: [], entrypoints: [] };
  const state = createReactStateSeedSource(design, references, [...sourceEntries, ...integrationEntries]);
  const allSourceEntries = [...sourceEntries, ...integrationEntries, ...repositoryState.entries, ...state.entries];
  const source = createReactSeedSource(design, references, allSourceEntries, {
    bindings: runtimeBindings, providers: [...runtimeProviders, ...repositoryState.providers],
    repositoryExamples: [...(repositoryState.repositoryExamples ?? []), ...contributions.flatMap((contribution) => contribution.repositoryExamples ?? [])],
    featureProviders: [...state.featureProviders, ...contributions.flatMap((contribution) => contribution.featureProviders ?? [])],
    examples: [...state.examples, ...contributions.flatMap((contribution) => contribution.examples ?? [])],
  });
  const knip = JSON.parse(tooling[".repoatlas/knip.json"]);
  const clientTesting = resolveClientApplication(design.applications).testing;
  const testing = clientTesting === null ? null : createClientTestingSeed(design, source.testSubjects, clientTesting);
  const testEntries = Object.entries(testing?.owners ?? {}).map(([name, owner]) => ({
    path: name, nodeId: `testing.${name}`, owner, module: "tests", role: "tests", kind: "file", technical: false,
    content: testing.files[name], contentKind: "example", required: false, presence: "optional", open: false, allowFiles: false,
    templateId: "seed.testing.vitest", templateVersion: 1, rules: ["TEST-001", "TEST-003"], provenance: [],
    description: "Editable behavioral test owned by the mirrored feature.",
    reason: { code: "testing-example", message: "Editable test example; its filename and behavior are not architecture requirements." },
  }));
  for (const entry of testEntries) delete testing.files[entry.path];
  // The browser test consumes the running app, not private feature modules.
  const testRoot = `${design.paths.tests}/${clientTestingCatalog.directories.e2e}`;
  knip.entry = [...knip.entry, source.main, ...(testing ? [...testing.plan.include, testing.plan.setupFile] : []), `${testRoot}/**/*.spec.ts`, ...contributions.flatMap((contribution) => contribution.entrypoints ?? [])];
  const testScripts = testing ? {
    test: testing.plan.commands.test, "test:watch": testing.plan.commands.watch,
    ...(testing.plan.commands.coverage ? { "test:coverage": testing.plan.commands.coverage } : {}),
  } : {};
  const manifest = {
    name: "repoatlas-react-project", private: true, type: "module", engines: adapter.engines,
    scripts: { dev: "vite", build: "tsc --noEmit && vite build", preview: "vite preview", ...testScripts,
      "test:e2e": clientTestingCatalog.commands.e2e,
      check: "repoatlas check", verify: `npm run check && ${testing ? "npm test && " : ""}npm run build && npm run test:e2e` },
    dependencies: { ...adapter.dependencies, ...dependencies }, devDependencies: { ...adapter.devDependencies, ...(testing?.plan.dependencies ?? {}) },
  };
  const runtimeTooling = mergeRuntimeTooling([...contributions, repositoryState]);
  return { entries: [...integrationEntries, ...repositoryState.entries, ...state.entries, ...source.entries, ...testEntries], tooling: {
    ...tooling,
    "package.json": json(manifest),
    ".repoatlas/knip.json": json(knip),
    ".gitignore": "node_modules/\ndist/\ncoverage/\ntest-results/\nplaywright-report/\n.repoatlas/plans/\n.repoatlas/transactions/\n",
    "index.html": `<!doctype html>
<html lang="en">
  <head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width, initial-scale=1.0" /><title>RepoAtlas React project</title></head>
  <body><div id="root"></div><script type="module" src="/${urlPath(source.main)}"></script></body>
</html>
`,
    "vite.config.js": `import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
${runtimeTooling.viteImport}

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL(${JSON.stringify(`./${urlPath(design.paths.source)}/`)}, import.meta.url)) } },
  esbuild: { jsx: "automatic" },
  ${runtimeTooling.vitePlugin}
});
`,
    "playwright.config.js": `import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: ${JSON.stringify(`./${testRoot}`)},
  use: { baseURL: "http://127.0.0.1:4173", browserName: "chromium" },
  webServer: {
    command: "npm run dev -- --host 127.0.0.1 --port 4173 --strictPort",
    url: "http://127.0.0.1:4173",
    reuseExistingServer: false,
  },
});
`,
    [`${testRoot}/greeting.spec.ts`]: `import { expect, test } from "@playwright/test";

test("renders, handles validation and recovers after an error", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Your RepoAtlas project" })).toBeVisible();
  const greeting = page.getByRole("region", { name: ${JSON.stringify(`${design.featureNames[0]} greeting`)} });
  await greeting.getByRole("button", { name: "Greet" }).click();
  await expect(greeting.getByRole("alert")).toHaveText("Enter a name.");
  await greeting.getByRole("textbox", { name: "Name" }).fill("Ada");
  await greeting.getByRole("button", { name: "Greet" }).click();
  await expect(greeting.getByRole("status")).toHaveText("Hello, Ada!");
  await expect(greeting.getByRole("alert")).toHaveCount(0);
  await greeting.getByRole("textbox", { name: "Name" }).fill(" ".repeat(3));
  await greeting.getByRole("button", { name: "Greet" }).click();
  await expect(greeting.getByRole("status")).toHaveText("");
  await expect(greeting.getByRole("alert")).toHaveText("Enter a name.");
});
`,
    "README.md": `# Your React project

Generated with RepoAtlas's react-vite adapter v${adapter.version}.
Requires Node ${adapter.engines.node}. Package versions are pinned in package.json.

## Run and verify

\`\`\`sh
npm install
npx playwright install chromium
npm run dev
# In another terminal:
${testing ? `npm test\n${testing.plan.coverage === "v8" ? "npm run test:coverage\n" : ""}` : ""}npm run test:e2e
npm run build
npm run check
\`\`\`

Installation is explicit; seed never downloads packages or browser binaries.
Commit package-lock.json after installation and use npm ci for subsequent installs.
When testing an unpublished RepoAtlas checkout, install its analyzer and CLI tarballs
from npm pack instead of resolving @repoatlas/cli from the registry.

## Develop

Each generated feature has an editable greeting example: domain validates the name,
application performs the operation, composition injects it into the UI, and React
owns the greeting form's local state. App consumes feature public entrypoints. React
query bindings, providers and effect lifetimes belong in composition. No store is required.
The example files may be replaced or removed as your feature grows.

Run repoatlas --help, repoatlas seed --help, and repoatlas plan --help for workflows.
To add a feature, save {"kind":"add-feature","feature":"billing"} as a JSON request,
then run:

\`\`\`sh
repoatlas plan request.json --save change.plan.json
repoatlas validate-plan change.plan.json
repoatlas apply change.plan.json --dry-run
repoatlas apply change.plan.json
npm run check
\`\`\`

Adding a feature creates its architectural foundation; implement its behavior and
connect its public entrypoint from app. Existing application code stays under your control.

The supported runtime is a client React application using Vite, TypeScript and Chromium.
${runtimeTooling.readme}
Build and UI tests complement repoatlas check; static checks do not prove business behavior.

## Test organization

${testing ? `${testing.plan.root}/ mirrors ${design.paths.source}/, without separate unit and integration trees.
Keep feature-owned tests under their mirrored feature path. They may import private
code in their own feature; other features are consumed through public entrypoints.
Cross-feature scenarios belong under the mirrored app directory. Shared test helpers
belong in ${testing.plan.supportRoot}/; production code must not import test helpers.
Use .test.ts or .test.tsx names (Vitest also accepts .spec files). Setup lives in
${testing.plan.setupFile}. Pure logic tests may select the node environment with a
Vitest environment docblock. DOM tests use jsdom, Testing Library and awaited user-event.
Browser journeys live separately in ${testRoot}/ and run with Playwright.
${testing.plan.coverage === "v8" ? "Coverage includes unimported source files and has no arbitrary pass percentage." : "Coverage collection is disabled by the application's testing decision."}` : `Application Vitest tests are not configured. Browser journeys live in ${testRoot}/ and run with Playwright.`}
Review uncovered risks; coverage and lint do not prove behavioral correctness.
`,
    ...(testing?.files ?? {}),
    ...runtimeTooling.files,
  } };
}
import { resolveClientApplication } from "#src/architecture/applications.js";
