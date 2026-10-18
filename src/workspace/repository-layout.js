import fs from "node:fs";
import path from "node:path";

import ts from "typescript";
import { minimatch } from "minimatch";

const REPOATLAS_TSCONFIG = ".repoatlas/tsconfig.json";
const REPOATLAS_ESLINT_TSCONFIG = ".repoatlas/tsconfig.eslint.json";

const SOURCE_CANDIDATES = [
  "src",
  "app",
  "lib",
  "source",
  "client/src",
  "frontend/src",
  "web/src",
  "www/src",
];
const TEST_CANDIDATES = [
  "test",
  "tests",
  "__tests__",
  "spec",
  "specs",
  "e2e",
  "integration",
  "integration-tests",
  "cypress",
  "playwright",
];
const MIRRORED_TEST_CONTAINER_CANDIDATES = ["unit", "features", "modules"];
const EXTERNAL_TEST_ROOT_CANDIDATES = new Set([
  "e2e",
  "integration",
  "integration-tests",
  "cypress",
  "playwright",
]);
const UNMANAGED_SCOPE_CANDIDATES = ["server", "backend", "api", "extension"];
const TSCONFIG_NAME = /^tsconfig(?:\.[^/]+)?\.json$/;
const FRONTEND_PACKAGE_MARKERS = new Set([
  "@angular/core",
  "astro",
  "next",
  "nuxt",
  "preact",
  "react",
  "solid-js",
  "svelte",
  "vite",
  "vue",
]);

function isDirectory(root, relativePath) {
  try {
    return fs.statSync(path.join(root, relativePath)).isDirectory();
  } catch {
    return false;
  }
}

function isFile(root, relativePath) {
  try {
    return fs.statSync(path.join(root, relativePath)).isFile();
  } catch {
    return false;
  }
}

function firstDirectory(root, candidates) {
  return candidates.find((candidate) => isDirectory(root, candidate)) ?? null;
}

function detectSourceDirectory(root) {
  const workspaceCandidates = workspacePackageDirectories(root)
    .flatMap((directory) => ["src", "app", "source"].map((leaf) => path.posix.join(directory, leaf)));
  const existing = unique([...SOURCE_CANDIDATES, ...workspaceCandidates]).filter((candidate) =>
    isDirectory(root, candidate),
  );
  if (existing.length === 0) return ".";
  return existing
    .map((candidate, index) => {
      const owner = candidate === "src" || !candidate.includes("/")
        ? "."
        : path.posix.dirname(candidate);
      const manifest = readJsonFile(path.join(root, owner, "package.json"));
      const dependencies = {
        ...(manifest?.dependencies ?? {}),
        ...(manifest?.devDependencies ?? {}),
      };
      const hasFrontendMarker = Object.keys(dependencies).some((name) =>
        FRONTEND_PACKAGE_MARKERS.has(name),
      );
      const namedFrontend = ["client", "frontend", "web", "www"].includes(path.posix.basename(owner));
      return {
        candidate,
        score: (hasFrontendMarker ? 100 : 0) + (namedFrontend ? 25 : 0) - index,
      };
    })
    .sort((left, right) => right.score - left.score)[0].candidate;
}

function unique(values) {
  return [...new Set(values.filter(Boolean))];
}

function readJsonFile(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}

function packageWorkspacePatterns(root) {
  const manifest = readJsonFile(path.join(root, "package.json"));
  const workspaces = Array.isArray(manifest?.workspaces)
    ? manifest.workspaces
    : manifest?.workspaces?.packages;
  return Array.isArray(workspaces)
    ? workspaces.filter((entry) => typeof entry === "string")
    : [];
}

function workspacePackageDirectories(root) {
  const found = new Set();
  for (const pattern of packageWorkspacePatterns(root)) {
    const normalizedPattern = pattern.replaceAll("\\", "/").replace(/^\.\//, "");
    const prefix = normalizedPattern.split(/[?*\[{]/, 1)[0].replace(/\/$/, "") || ".";
    if (prefix === "." || prefix.startsWith("../") || path.posix.isAbsolute(prefix)) continue;
    const base = path.join(root, prefix);
    if (!isDirectory(root, prefix)) continue;
    const visit = (directory, depth) => {
      if (depth > 4) return;
      const relative = path.relative(root, directory).replaceAll(path.sep, "/");
      if (isFile(root, path.posix.join(relative, "package.json")) &&
          minimatch(relative, normalizedPattern)) {
        found.add(relative);
      }
      for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
        if (entry.isDirectory() && !["node_modules", "dist", "coverage", ".git", ".repoatlas"].includes(entry.name)) {
          visit(path.join(directory, entry.name), depth + 1);
        }
      }
    };
    visit(base, 0);
  }
  return [...found].sort();
}

function tsconfigFilesInDirectory(root, directory) {
  try {
    return fs
      .readdirSync(path.join(root, directory), { withFileTypes: true })
      .filter(
        (entry) =>
          entry.isFile() &&
          TSCONFIG_NAME.test(entry.name) &&
          !/^tsconfig(?:\.[^/]+)?\.build\.json$/.test(entry.name) &&
          entry.name !== "tsconfig.build.json",
      )
      .map((entry) => path.posix.join(directory, entry.name))
      .sort((left, right) => {
        const leftPrimary = path.posix.basename(left) === "tsconfig.json";
        const rightPrimary = path.posix.basename(right) === "tsconfig.json";
        if (leftPrimary !== rightPrimary) return leftPrimary ? -1 : 1;
        return left.localeCompare(right);
      });
  } catch {
    return [];
  }
}

function collectPackageTsconfigs(root, packagesDirectory) {
  if (!packagesDirectory) return [];
  const result = [];
  const visit = (directory, depth) => {
    if (depth > 3) return;
    for (const entry of fs.readdirSync(path.join(root, directory), {
      withFileTypes: true,
    })) {
      if (!entry.isDirectory()) continue;
      if (["node_modules", "dist", "coverage", ".repoatlas"].includes(entry.name))
        continue;
      const child = path.posix.join(directory, entry.name);
      result.push(...tsconfigFilesInDirectory(root, child));
      visit(child, depth + 1);
    }
  };
  try {
    visit(packagesDirectory, 0);
  } catch {
    return [];
  }
  return unique(result);
}

function patternsFromTsconfigs(root, projects) {
  const patterns = [];
  for (const project of projects) {
    const filePath = path.join(root, project);
    try {
      const parsed = ts.parseConfigFileTextToJson(
        filePath,
        fs.readFileSync(filePath, "utf8"),
      );
      if (parsed.error || !Array.isArray(parsed.config?.include)) continue;
      const directory = path.posix.dirname(project);
      for (const include of parsed.config.include) {
        if (typeof include !== "string" || include.trim() === "") continue;
        patterns.push(
          path.posix.normalize(
            directory === "." ? include : path.posix.join(directory, include),
          ),
        );
      }
    } catch {
      // Invalid TS configs are reported by the typecheck provider. Discovery
      // remains best-effort so init can still explain and scaffold the repo.
    }
  }
  return unique(patterns);
}

function testDirectoryCandidates(source) {
  const sourceParent = path.posix.dirname(source);
  return unique([
    ...TEST_CANDIDATES,
    ...(sourceParent === "."
      ? []
      : TEST_CANDIDATES.map((candidate) =>
          path.posix.join(sourceParent, candidate),
        )),
  ]);
}

function childDirectoryNames(root, relativePath) {
  try {
    return fs
      .readdirSync(path.join(root, relativePath), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
  } catch {
    return [];
  }
}

function mirrorsFeatures(root, testRoot, featureNames) {
  if (featureNames.size === 0) return false;
  return childDirectoryNames(root, testRoot).some((name) =>
    featureNames.has(name),
  );
}

function detectTestRoots(root, features, candidates) {
  const featureNames = new Set(
    features ? childDirectoryNames(root, features) : [],
  );
  const result = [];
  for (const candidate of candidates.filter((entry) =>
    isDirectory(root, entry),
  )) {
    result.push({
      path: candidate,
      // Mirrored ownership is safe as a low-configuration default: it is
      // granted only when the first child matches a real feature. Root files
      // and unknown children remain external. End-to-end roots are explicit
      // public-API consumers regardless of directory names below them.
      ownership: EXTERNAL_TEST_ROOT_CANDIDATES.has(path.posix.basename(candidate))
        ? "external"
        : "mirrored",
    });
    for (const container of MIRRORED_TEST_CONTAINER_CANDIDATES) {
      const nested = path.posix.join(candidate, container);
      if (
        isDirectory(root, nested) &&
        mirrorsFeatures(root, nested, featureNames)
      ) {
        result.push({ path: nested, ownership: "mirrored" });
      }
    }
  }
  return result;
}

function packageDirectoryCandidates(source) {
  if (source === ".") return ["."];
  const parent = path.posix.dirname(source);
  return unique([".", parent === "." ? source : parent, source]);
}

function detectPackageDirectories(root, source) {
  return packageDirectoryCandidates(source).filter((directory) =>
    isFile(root, path.posix.join(directory, "package.json")),
  );
}

function typeRootsForPackages(packageDirectories) {
  return [...packageDirectories]
    .sort((left, right) => {
      if (left === ".") return 1;
      if (right === ".") return -1;
      return right.length - left.length;
    })
    .flatMap((directory) => {
      const packageRoot = directory === "." ? ".." : `../${directory}`;
      return [
        `${packageRoot}/node_modules/@types`,
        `${packageRoot}/node_modules`,
      ];
    })
    .filter(Boolean);
}

function typeNameFromPackage(packageName) {
  if (!packageName.startsWith("@types/")) return null;
  return packageName.slice("@types/".length).replace("__", "/");
}

function typesForPackages(root, packageDirectories) {
  const types = [];
  for (const directory of packageDirectories) {
    const manifestPath = path.join(root, directory, "package.json");
    try {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      for (const dependencies of [
        manifest.dependencies,
        manifest.devDependencies,
        manifest.optionalDependencies,
        manifest.peerDependencies,
      ]) {
        for (const packageName of Object.keys(dependencies ?? {})) {
          types.push(typeNameFromPackage(packageName));
        }
      }
    } catch {
      // Invalid manifests are reported by package tooling; layout detection
      // remains best-effort and must not make `repoatlas init` unusable.
    }

    const tsconfigPath = path.join(root, directory, "tsconfig.json");
    try {
      const parsed = ts.parseConfigFileTextToJson(
        tsconfigPath,
        fs.readFileSync(tsconfigPath, "utf8"),
      );
      if (!parsed.error && Array.isArray(parsed.config?.compilerOptions?.types)) {
        types.push(...parsed.config.compilerOptions.types);
      }
    } catch {
      // A package does not need its own tsconfig. The RepoAtlas project is
      // generated independently when this optional hint is unavailable.
    }
  }
  return unique(types);
}

function sourcePackageDirectory(source, packageDirectories) {
  if (source === ".") return null;
  return (
    [...packageDirectories]
      .filter((directory) => directory !== ".")
      .sort((left, right) => right.length - left.length)[0] ?? null
  );
}

function manifestPatterns(layout) {
  return unique([
    layout.source,
    layout.features,
    layout.packages,
    layout.tests,
    ...(layout.testRoots ?? []).map((root) => root.path),
  ])
    .flatMap((scope) => {
      const relativeScope = scope === "." ? "" : `${scope}/`;
      return [
        `${relativeScope}**/*.ts`,
        `${relativeScope}**/*.tsx`,
        ...(scope === layout.packages ? [
          `${relativeScope}**/*.mts`,
          `${relativeScope}**/*.cts`,
        ] : []),
      ];
    });
}

function tsconfigPatterns(layout) {
  return unique([
    layout.source,
    layout.features,
    layout.packages,
    layout.tests,
    ...(layout.testRoots ?? []).map((root) => root.path),
  ])
    .flatMap((scope) => {
      const relativeScope = scope === "." ? "" : `${scope}/`;
      return [
        `../${relativeScope}**/*.ts`,
        `../${relativeScope}**/*.tsx`,
        ...(scope === layout.packages ? [
          `../${relativeScope}**/*.mts`,
          `../${relativeScope}**/*.cts`,
        ] : []),
      ];
    });
}

function yamlString(value) {
  return JSON.stringify(value);
}

export function detectRepositoryLayout(root, { paths = {} } = {}) {
  const source = paths.source ?? detectSourceDirectory(root);
  const frontendRoot = source === "." ? "." : path.posix.dirname(source);
  const features = Object.hasOwn(paths, "features") ? paths.features : firstDirectory(
    root,
    unique([
      source === "." ? "features" : `${source}/features`,
      "features",
    ]),
  );
  const packages = Object.hasOwn(paths, "packages") ? paths.packages : firstDirectory(root, ["packages", "shared", "libs"]);
  const testCandidates = testDirectoryCandidates(source);
  const tests = Object.hasOwn(paths, "tests") ? paths.tests : firstDirectory(root, testCandidates);
  const testRoots = detectTestRoots(root, features, testCandidates);
  const packageDirectories = detectPackageDirectories(root, source);
  const configuredTsconfig =
    typeof paths.tsconfig === "string"
      ? path.posix.normalize(paths.tsconfig.replaceAll("\\", "/"))
      : null;
  const hasExistingConfiguredTsconfig =
    configuredTsconfig !== null &&
    configuredTsconfig !== REPOATLAS_TSCONFIG &&
    isFile(root, configuredTsconfig);
  const configuredProjectDirectory = hasExistingConfiguredTsconfig
    ? path.posix.dirname(configuredTsconfig)
    : null;
  const sourceProjects = unique([
    ...(hasExistingConfiguredTsconfig ? [configuredTsconfig] : []),
    ...tsconfigFilesInDirectory(root, frontendRoot),
    ...(configuredProjectDirectory === null
      ? []
      : tsconfigFilesInDirectory(root, configuredProjectDirectory)),
  ]);
  const usesFallbackTsconfig = sourceProjects.length === 0;
  const frontendProjects = unique([
    ...(usesFallbackTsconfig ? [REPOATLAS_TSCONFIG] : sourceProjects),
    ...testRoots.flatMap((testRoot) =>
      tsconfigFilesInDirectory(root, testRoot.path),
    ),
  ]);
  const packageProjects = collectPackageTsconfigs(root, packages);
  const typescriptProjects = unique([...frontendProjects, ...packageProjects]);
  const primaryTsconfig = hasExistingConfiguredTsconfig
    ? configuredTsconfig
    : sourceProjects[0] ?? REPOATLAS_TSCONFIG;
  const workspacePatterns = packageWorkspacePatterns(root);
  const workspaceDirectories = workspacePackageDirectories(root);
  const unmanagedScopes = UNMANAGED_SCOPE_CANDIDATES.filter((candidate) =>
    isDirectory(root, candidate),
  ).filter((candidate) => candidate !== frontendRoot);
  const hasWorkspaceRoot = workspacePatterns.length > 0;

  return {
    source,
    frontendRoot,
    features,
    packages,
    tests,
    testRoots,
    // A nested package owns its source tree even when a workspace manifest
    // also exists at the repository root. Knip resolves entry points,
    // dependencies, and scripts from that owning package (for example client/).
    knipDirectory: hasWorkspaceRoot
      ? null
      : sourcePackageDirectory(source, packageDirectories),
    typeRoots: typeRootsForPackages(packageDirectories),
    types: typesForPackages(root, packageDirectories),
    primaryTsconfig,
    usesFallbackTsconfig,
    frontendProjects,
    typescriptProjects,
    typescriptManifest: patternsFromTsconfigs(root, typescriptProjects),
    workspacePatterns,
    workspaceDirectories,
    unmanagedScopes,
  };
}

export function createScaffoldTsconfig(layout) {
  const typeRoots = layout.typeRoots ?? [];
  const types = layout.types ?? [];
  const typeRootsOption = typeRoots.length
    ? `    "typeRoots": ${JSON.stringify(typeRoots)},\n`
    : "";
  const typesOption = `    "types": ${JSON.stringify(types)},\n`;
  const include = tsconfigPatterns(layout);
  const formatArray = (values) =>
    values.length === 0
      ? "[]"
      : `[\n${values.map((value) => `    ${JSON.stringify(value)}`).join(",\n")}\n  ]`;

  return `{
  "$schema": "https://json.schemastore.org/tsconfig",
  "compilerOptions": {
    // This project is intentionally standalone. These are RepoAtlas's
    // portable baseline settings, not settings imported from a consumer
    // repository's tsconfig.json.
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "strict": true,
    "jsx": "preserve",
    "noEmit": true,
    "skipLibCheck": true,
    // RepoAtlas detects ambient type packages declared by the source package
    // and entries from its compilerOptions.types when they are available.
${typesOption}${typeRootsOption}    "paths": { "@/*": [${JSON.stringify(`../${layout.source === "." ? "" : `${layout.source}/`}*`)}] },
    // Optional repository-specific settings can be enabled
    // below when the project needs them. Keep them here rather than extending
    // the consumer repository's tsconfig.json.
    // "lib": ["ES2022", "DOM", "DOM.Iterable"],
    // "types": ["node", "vite/client"],
    // "esModuleInterop": true,
    // "allowSyntheticDefaultImports": true,
    // "resolveJsonModule": true,
    // "isolatedModules": true,
    // "jsxImportSource": "preact"
  },
  "include": ${formatArray(include)},
  "exclude": [
    "../node_modules/**",
    "../.repoatlas/**"
  ]
}
`;
}

export function createScaffoldEslintTsconfig(layout) {
  const primaryTsconfig = layout.primaryTsconfig ?? REPOATLAS_TSCONFIG;
  const extendsPath = path.posix.relative(
    path.posix.dirname(REPOATLAS_ESLINT_TSCONFIG),
    primaryTsconfig,
  );
  const include = unique([
    ...manifestPatterns(layout),
    ...(layout.typescriptManifest ?? []),
  ]).map((pattern) => `../${pattern}`);

  return `${JSON.stringify(
    {
      $schema: "https://json.schemastore.org/tsconfig",
      extends: extendsPath.startsWith(".") ? extendsPath : `./${extendsPath}`,
      compilerOptions: { noEmit: true },
      include,
      exclude: ["../**/node_modules/**", "../**/dist/**", "../.repoatlas/**"],
    },
    null,
    2,
  )}\n`;
}

export function isLegacyScaffoldTsconfig(contents, layout) {
  const parsedResult = ts.parseConfigFileTextToJson(REPOATLAS_TSCONFIG, contents);
  if (parsedResult.error) return false;
  const parsed = parsedResult.config;

  const expectedLegacy = {
    $schema: "https://json.schemastore.org/tsconfig",
    compilerOptions: {
      noEmit: true,
      skipLibCheck: true,
    },
    include: tsconfigPatterns(layout),
    exclude: ["../node_modules/**", "../.repoatlas/**"],
  };
  if (JSON.stringify(parsed) === JSON.stringify(expectedLegacy)) return true;

  const { typeRoots, ...compilerOptions } = parsed.compilerOptions ?? {};
  const previousPortableDefault = {
    $schema: "https://json.schemastore.org/tsconfig",
    compilerOptions: {
      target: "ES2022",
      module: "ESNext",
      moduleResolution: "Bundler",
      strict: true,
      jsx: "preserve",
      noEmit: true,
      skipLibCheck: true,
    },
    include: tsconfigPatterns(layout),
    exclude: ["../node_modules/**", "../.repoatlas/**"],
  };
  const withoutTypeRoots = { ...parsed, compilerOptions };
  const hasOnlyGeneratedTypeRoots =
    typeRoots === undefined ||
    (Array.isArray(typeRoots) &&
      typeRoots.every((entry) => (layout.typeRoots ?? []).includes(entry)));
  return (
    hasOnlyGeneratedTypeRoots &&
    JSON.stringify(withoutTypeRoots) === JSON.stringify(previousPortableDefault)
  );
}

export function createScaffoldConfig(layout) {
  const manifest = unique([
    ...manifestPatterns(layout),
    ...(layout.typescriptManifest ?? []),
  ]);
  const manifestYaml = manifest.length
    ? manifest.map((pattern) => `    - ${yamlString(pattern)}`).join("\n")
    : "    []";
  const knipDirectoryYaml = layout.knipDirectory
    ? `    directory: ${layout.knipDirectory}`
    : "    # directory: client  # set only for a monorepo package; leave commented at the root";
  const testRoots = layout.testRoots ?? [];
  const typescriptProjects = layout.typescriptProjects ?? [];
  const frontendProjects = layout.frontendProjects ?? [];
  const primaryTsconfig = layout.primaryTsconfig ?? REPOATLAS_TSCONFIG;
  const projectsYaml = typescriptProjects.length
    ? typescriptProjects.map((project) => `    - ${yamlString(project)}`).join("\n")
    : `    - ${REPOATLAS_TSCONFIG}`;
  const typecheckProjectsYaml = typescriptProjects.length
    ? `    projects:\n${typescriptProjects
        .map((project) => `      - ${yamlString(project)}`)
        .join("\n")}`
    : "    # projects defaults to paths.tsconfig";
  const typecheckEnabled = !layout.usesFallbackTsconfig;
  const lintProject = layout.usesFallbackTsconfig
    ? REPOATLAS_TSCONFIG
    : REPOATLAS_ESLINT_TSCONFIG;
  const eslintMemoryLimit =
    typescriptProjects.length > 1 || layout.packages ? 4096 : 1536;
  const unmanagedScopes = layout.unmanagedScopes ?? [];
  const unmanagedIgnores = unmanagedScopes
    .map((scope) => `  - ${yamlString(`${scope}/**`)}`)
    .join("\n");
  const testRootsYaml = testRoots.length
    ? testRoots
        .map(
          (root) =>
            `    - path: ${yamlString(root.path)}\n      ownership: ${root.ownership}`,
        )
        .join("\n")
    : "    []";

  return `# RepoAtlas configuration. All paths below are relative to the repository root.
# RepoAtlas detects these scopes during init, but you can adjust them when the
# repository uses a different layout. Use null for an optional scope that does
# not exist. A test scope means a dedicated test directory; colocated tests do
# not require one.
paths:
  source: ${layout.source}
  features: ${layout.features ?? "null"}
  packages: ${layout.packages ?? "null"}
  tests: ${layout.tests ?? "null"}

  # Primary production project used by type-locality. Existing frontend
  # projects are preferred; .repoatlas/tsconfig.json is the fallback.
  tsconfig: ${primaryTsconfig}

alias: "@"

# Test files colocated with a feature are owned by that feature automatically.
# In a mirrored root, the first child directory is matched to a feature name;
# unmatched and external-root tests consume production modules through public APIs.
testing:
  roots:
${testRootsYaml}

ignores:
  - "**/coverage/**"
  - "**/dist/**"
  - "**/node_modules/**"
  - "tmp/**"
${unmanagedIgnores ? `${unmanagedIgnores}\n` : ""}

typescript:
  # Typed ESLint uses one generated project to avoid loading many overlapping
  # TypeScript programs. The detected projects remain listed as source metadata.
  lintProject: ${lintProject}
  projects:
${projectsYaml}
  manifest:
${manifestYaml}

typeLocality:
  ignoredPrefixes: []

# Package manifests define public APIs. Opt into DDD layer checks per package;
# directory names alone do not prove the intended dependency direction.
packagePolicy:
  enabled: true
  defaultLayout: flat
  typeLocality: false
  packages: {}

tools:
  eslint:
    enabled: true
    maxOldSpaceSizeMb: ${eslintMemoryLimit}
  typecheck:
    # Existing frontend and package TS projects are checked by RepoAtlas.
    enabled: ${typecheckEnabled}
${typecheckProjectsYaml}
  knip:
    enabled: true
    config: .repoatlas/knip.json
${knipDirectoryYaml}
    # Knip uses the primary frontend project explicitly.
    project: ${primaryTsconfig}
  output:
    format: text

# Every rule is enabled by default. Exceptions are relative to the repository
# root and apply only to their own rule.
rules:
  QUALITY-001:
    severity: warning
    options:
      maxLines: 999
    exceptions: []
`;
}
