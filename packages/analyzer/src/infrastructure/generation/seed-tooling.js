import { materializeRepositoryConfig, materializeRepositoryTooling } from "#src/domain/architecture/repository-configuration.js";
import { repositoryToolingFields } from "#src/domain/architecture/repository-model-schema.js";
import { generatedBrowserPackageContracts } from "#src/domain/architecture/generated-external-packages.js";
import { generatedTestSuite, generatedTestingSystem } from "#src/infrastructure/generation/testing-system-seed.js";

const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
/** React application tooling is rendered from data for identical browser and CLI output. */
export function createSeedTooling(design, sourceEntries) {
  const { paths, architecture, selection } = design;
  const scopes = [...new Set([paths.source, paths.features, paths.packages, paths.tests].filter(Boolean))];
  const manifest = scopes.flatMap((scope) => [
    `${scope}/**/*.ts`, `${scope}/**/*.tsx`,
    `${scope}/**/*.mts`, `${scope}/**/*.cts`,
  ]);
  const lintProject = {
    $schema: "https://json.schemastore.org/tsconfig", extends: "../tsconfig.json",
    compilerOptions: { noEmit: true }, include: manifest.map((pattern) => `../${pattern}`),
    exclude: ["../**/node_modules/**", "../**/dist/**", "../.repoatlas/**"],
  };
  const toolingProjection = materializeRepositoryTooling({
    applications: design.applications,
    paths: { packages: paths.packages, tsconfig: "tsconfig.json" }, alias: "@",
    testing: { roots: [] },
    ignores: ["**/coverage/**", "**/dist/**", "**/node_modules/**", "tmp/**", "**/test-results/**", "**/playwright-report/**"],
    typescript: { lintProject: ".repoatlas/tsconfig.eslint.json", projects: ["tsconfig.json"], manifest },
    typeLocality: { ignoredPrefixes: [] },
    packagePolicy: { enabled: true, defaultLayout: "flat", typeLocality: false, packages: {} },
    tools: {
      eslint: { enabled: true, maxOldSpaceSizeMb: paths.packages ? 4096 : 1536 },
      typecheck: { enabled: true, projects: ["tsconfig.json"] },
      knip: { enabled: true, config: ".repoatlas/knip.json", project: "tsconfig.json" },
      output: { format: "text" },
    },
    rules: { "QUALITY-001": { severity: "warning", options: { maxLines: 999 }, exceptions: [] } },
    architecture,
    scaffolding: { version: 1, selection, runtime: design.runtime },
  }, { featureNames: design.featureNames });
  const [[applicationId, application]] = Object.entries(design.applications);
  const root = application.root;
  const repositoryPath = (value) => !value || root === "." || value === root || value.startsWith(root + "/")
    ? value : `${root}/${value.replace(/^\.\//, "")}`;
  const ownerTsconfig = root === "." ? "tsconfig.json" : `${root}/tsconfig.json`;
  const tooling = Object.fromEntries(repositoryToolingFields.map((field) => [field, toolingProjection[field]]));
  tooling.paths = { ...tooling.paths,
    ...Object.fromEntries(["source", "features", "packages", "tests"]
      .map((key) => [key, repositoryPath(design.paths[key])])) };
  tooling.typescript = { ...tooling.typescript, projects: [ownerTsconfig] };
  tooling.tools = { ...tooling.tools,
    typecheck: { ...tooling.tools.typecheck, projects: [ownerTsconfig] } };
  const config = materializeRepositoryConfig({
    workspaces: { [applicationId]: { root, manifest: `${root}/package.json` } },
    applications: { [applicationId]: {
      workspaceId: applicationId,
      profile: { id: "react-client", version: 1 },
      units: design.featureNames,
      architecture: toolingProjection.architecture,
      testing: application.testing,
      scaffolding: toolingProjection.scaffolding,
      rules: toolingProjection.rules,
    } },
    packages: {},
    unmanaged: {},
    tooling,
    externalPackages: generatedBrowserPackageContracts(toolingProjection.architecture),
  });
  const owner = `application:${applicationId}`;
  const repositoryTestRoot = repositoryPath(design.paths.tests);
  const testRoot = root === "." ? repositoryTestRoot : repositoryTestRoot.slice(root.length + 1);
  const suites = application.testing ? [generatedTestSuite({ id: `${applicationId}-unit`, owner, kind: "unit", runner: "vitest",
    runnerVersion: "4.1.12", cwd: root, environment: application.testing.environment ?? "jsdom",
    files: [`${testRoot}/src/**/*.unit.test.{js,jsx,ts,tsx,mjs,mts,cjs,cts}`] })] : [];
  config.testingSystem = generatedTestingSystem(config, suites);
  const knip = {
    $schema: "https://unpkg.com/knip@6/schema.json", ignoreFiles: [".repoatlas/**"],
    project: [...new Set([paths.source, paths.packages, paths.tests].filter(Boolean))]
      .map((scope) => `${scope}/**/*.{js,mjs,cjs,jsx,ts,tsx,mts,cts}`),
    entry: sourceEntries.filter((entry) => entry.reason.code === "feature-entrypoint").map((entry) => entry.path),
    rules: Object.fromEntries(["files", "exports", "types", "enumMembers", "duplicates", "dependencies", "devDependencies", "cycles", "unlisted", "unresolved"]
      .map((rule) => [rule, ["unlisted", "unresolved"].includes(rule) ? "error" : "warn"])),
  };
  const state = { version: 1, files: {
    "config.yaml": {
      // Seed paths are authored choices, not defaults discovered from a filesystem.
      // Let the first sync record discovery without replacing these selections.
      applications: {}, paths: {}, testing: {},
      typescript: config.tooling.typescript,
      tools: { typecheck: { projects: ["tsconfig.json"] }, knip: { project: "tsconfig.json" } },
    },
    "knip.json": {},
    "tsconfig.eslint.json": { include: lintProject.include, extends: lintProject.extends },
  } };
  return {
    "tsconfig.json": json({
      $schema: "https://json.schemastore.org/tsconfig",
      compilerOptions: { target: "ES2022", module: "ESNext", moduleResolution: "Bundler", strict: true,
        jsx: "react-jsx", lib: ["ES2022", "DOM", "DOM.Iterable"], types: ["vite/client"],
        noEmit: true, skipLibCheck: true, paths: { "@/*": [`./${paths.source}/*`] } },
      include: [...new Set(manifest)], exclude: ["node_modules/**", "dist/**"],
    }),
    ".repoatlas/config.yaml": json(config),
    ".repoatlas/tsconfig.eslint.json": json(lintProject),
    ".repoatlas/knip.json": json(knip),
    ".repoatlas/sync-state.json": json(state),
    ".repoatlas/package.json": json({ private: true, type: "module" }),
    ".repoatlas/index.js": "// Keep repository-owned rules and checks here when the repository needs them.\nexport default {\n  name: \"repository-custom-rules\",\n  rules: {},\n  checks: [],\n};\n",
    ".repoatlas/README.md": "# Repository-specific RepoAtlas extension\n\nThis directory contains configuration and optional repository-owned checks.\nBefore editing, run `repoatlas context <file>` or `repoatlas context --symbol NAME` for ownership, boundaries and related tests. Use the reported symbols in CodeGraph to trace calls.\nThe generated extension is intentionally empty; add rules only when the\nrepository has a concrete policy that the shared checks cannot express.\n",
  };
}
