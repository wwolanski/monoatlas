const json = (value) => `${JSON.stringify(value, null, 2)}\n`;

/** Tooling is rendered from data so the browser previews the exact Node output. */
export function createSeedTooling(design, sourceEntries) {
  const { paths, architecture, selection } = design;
  const scopes = [...new Set([paths.source, paths.features, paths.packages, paths.tests].filter(Boolean))];
  const manifest = scopes.flatMap((scope) => [
    `${scope}/**/*.ts`, `${scope}/**/*.tsx`,
    ...(scope === paths.packages ? [`${scope}/**/*.mts`, `${scope}/**/*.cts`] : []),
  ]);
  const lintProject = {
    $schema: "https://json.schemastore.org/tsconfig", extends: "../tsconfig.json",
    compilerOptions: { noEmit: true }, include: manifest.map((pattern) => `../${pattern}`),
    exclude: ["../**/node_modules/**", "../**/dist/**", "../.repoatlas/**"],
  };
  const config = {
    paths: { ...paths, tsconfig: "tsconfig.json" }, alias: "@",
    testing: { roots: paths.tests ? [{ path: paths.tests, ownership: "mirrored" }] : [] },
    ignores: ["**/coverage/**", "**/dist/**", "**/node_modules/**", "tmp/**"],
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
    scaffolding: { version: 1, selection },
  };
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
      paths: config.paths, testing: config.testing,
      typescript: config.typescript,
      tools: { typecheck: { projects: ["tsconfig.json"] }, knip: { project: "tsconfig.json" } },
    },
    "knip.json": {},
    "tsconfig.eslint.json": { include: lintProject.include, extends: lintProject.extends },
  } };
  return {
    "package.json": json({ name: "repoatlas-seeded-workspace", private: true, type: "module", scripts: { check: "repoatlas check" } }),
    "tsconfig.json": json({
      $schema: "https://json.schemastore.org/tsconfig",
      compilerOptions: { target: "ES2022", module: "ESNext", moduleResolution: "Bundler", strict: true,
        noEmit: true, skipLibCheck: true, baseUrl: ".", paths: { "@/*": [`${paths.source}/*`] } },
      include: [...new Set(manifest)], exclude: ["node_modules/**", "dist/**"],
    }),
    ".repoatlas/config.yaml": json(config),
    ".repoatlas/tsconfig.eslint.json": json(lintProject),
    ".repoatlas/knip.json": json(knip),
    ".repoatlas/sync-state.json": json(state),
    ".repoatlas/package.json": json({ private: true, type: "module" }),
    ".repoatlas/index.js": "// Keep repository-owned rules and checks here when the repository needs them.\nexport default {\n  name: \"repository-custom-rules\",\n  rules: {},\n  checks: [],\n};\n",
    ".repoatlas/README.md": "# Repository-specific RepoAtlas extension\n\nThis directory contains configuration and optional repository-owned checks.\nThe generated extension is intentionally empty; add rules only when the\nrepository has a concrete policy that the shared checks cannot express.\n",
  };
}
