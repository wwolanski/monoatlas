import catalog from "#src/architecture/seed-runtime-catalog.json" with { type: "json" };
import { createReactSeedSource } from "#src/architecture/react-seed-source.js";

const urlPath = (value) => value.split("/").map(encodeURIComponent).join("/");
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;

export function normalizeSeedRuntime(value = null) {
  if (value === null) return null;
  if (typeof value !== "string" || !Object.hasOwn(catalog, value)) {
    throw new TypeError(`Unknown seed runtime. Choose ${Object.keys(catalog).join(", ")} or null for the structural foundation.`);
  }
  return value;
}

/** Browser-safe adapter: rendering never installs dependencies or executes commands. */
export function createSeedRuntime(design, references, sourceEntries, tooling) {
  if (!design.runtime) return { entries: [], tooling };
  const adapter = catalog[design.runtime];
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
        throw new TypeError(`react-vite needs seed node "${id}". Include it in the seed selection or choose the foundation without a runtime.`);
      }
    }
  }
  const source = createReactSeedSource(design, references, sourceEntries);
  const config = JSON.parse(tooling[".repoatlas/config.yaml"]);
  const tsconfig = JSON.parse(tooling["tsconfig.json"]);
  const knip = JSON.parse(tooling[".repoatlas/knip.json"]);
  // The browser test consumes the running app, not private feature modules.
  const testRoot = design.paths.tests ?? "e2e";
  if ([design.paths.source, design.paths.features, design.paths.packages].filter(Boolean)
    .some((root) => testRoot === root || root.startsWith(`${testRoot}/`) || testRoot.startsWith(`${root}/`))) {
    throw new TypeError("react-vite requires a separate external tests root outside source, features and packages.");
  }
  config.testing.roots = [{ path: testRoot, ownership: "external" }];
  config.ignores.push("**/test-results/**", "**/playwright-report/**");
  config.scaffolding.runtime = design.runtime;
  config.typescript.manifest = [...new Set([...config.typescript.manifest, `${testRoot}/**/*.ts`])];
  tsconfig.include = [...new Set([...tsconfig.include, `${testRoot}/**/*.ts`])];
  Object.assign(tsconfig.compilerOptions, { jsx: "react-jsx", lib: ["ES2022", "DOM", "DOM.Iterable"], types: ["vite/client"] });
  knip.entry = [...knip.entry, source.main, `${testRoot}/**/*.spec.ts`];
  knip.project = [...new Set([...knip.project, `${testRoot}/**/*.ts`])];
  const lintProject = JSON.parse(tooling[".repoatlas/tsconfig.eslint.json"]);
  lintProject.include = [...new Set([...lintProject.include, `../${testRoot}/**/*.ts`])];
  const state = JSON.parse(tooling[".repoatlas/sync-state.json"]);
  state.files["config.yaml"].testing = config.testing;
  state.files["config.yaml"].typescript = config.typescript;
  state.files["tsconfig.eslint.json"].include = lintProject.include;
  const manifest = {
    name: "repoatlas-react-project", private: true, type: "module", engines: adapter.engines,
    scripts: { dev: "vite", build: "tsc --noEmit && vite build", preview: "vite preview",
      test: "playwright test", check: "repoatlas check" },
    dependencies: adapter.dependencies, devDependencies: adapter.devDependencies,
  };
  return { entries: source.entries, tooling: {
    ...tooling,
    "package.json": json(manifest),
    "tsconfig.json": json(tsconfig),
    ".repoatlas/config.yaml": json(config),
    ".repoatlas/knip.json": json(knip),
    ".repoatlas/tsconfig.eslint.json": json(lintProject),
    ".repoatlas/sync-state.json": json(state),
    ".gitignore": "node_modules/\ndist/\ntest-results/\nplaywright-report/\n.repoatlas/plans/\n.repoatlas/transactions/\n",
    "index.html": `<!doctype html>
<html lang="en">
  <head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width, initial-scale=1.0" /><title>RepoAtlas React project</title></head>
  <body><div id="root"></div><script type="module" src="/${urlPath(source.main)}"></script></body>
</html>
`,
    "vite.config.js": `import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL(${JSON.stringify(`./${urlPath(design.paths.source)}/`)}, import.meta.url)) } },
  esbuild: { jsx: "automatic" },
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
npm test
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
owns the form's local state. App consumes feature public entrypoints. React hooks
belong in UI; providers and effect lifetimes belong in composition. No store is required.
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
SSR, routing, server cache and state libraries are separate integrations.
Build and UI tests complement repoatlas check; static checks do not prove business behavior.
`,
  } };
}
