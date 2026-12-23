import fs from "node:fs";
import path from "node:path";

import ts from "typescript";
import { parseDocument, stringify } from "yaml";

import type { RepositoryWorkspace, RepositoryApplication, ClientTestingOptions, RepositoryModelConfig } from "#src/features/architecture/index.js";
import {
  authorRepositoryConfiguration, materializeArchitecture, materializeRepositoryConfig,
  materializeRepositoryTooling, normalizeClientTesting,
} from "#src/features/architecture/index.js";
import { observeRepositorySelection } from "#src/features/repository/selection.js";
import type { RepositorySelection } from "#src/features/repository/selection.js";
import { generatedTestingSystem } from "#src/features/seed/domain/generation/testing-system-seed.js";

interface Layout {
  source: string;
  frontendRoot?: string | null;
  features?: string | null;
  packages?: string | null;
  tests?: string | null;
  testRoots?: readonly {path: string; ownership: string}[];
  types?: string[];
  typeRoots?: string[];
  typescriptManifest?: string[];
  primaryTsconfig?: string | null;
  usesFallbackTsconfig?: boolean;
  workspaceDirectories?: string[];
  knipDirectory?: string | null;
  typescriptProjects?: string[];
}

const MONOATLAS_TSCONFIG = ".monoatlas/tsconfig.json";
const MONOATLAS_ESLINT_TSCONFIG = ".monoatlas/tsconfig.eslint.json";

function unique(values: readonly (string | null | undefined)[]) {
  return [...new Set(values.filter((value): value is string => !!value))];
}

function manifestPatterns(layout: Layout) {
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
        `${relativeScope}**/*.mts`,
        `${relativeScope}**/*.cts`,
      ];
    });
}

function tsconfigPatterns(layout: Layout) {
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
        `../${relativeScope}**/*.mts`,
        `../${relativeScope}**/*.cts`,
      ];
    });
}

function yamlString(value: unknown) {
  return JSON.stringify(value);
}

export function createScaffoldTsconfig(layout: Layout): string {
  const typeRoots = layout.typeRoots ?? [];
  const types = layout.types ?? [];
  const typeRootsOption = typeRoots.length
    ? `    "typeRoots": ${JSON.stringify(typeRoots)},\n`
    : "";
  const typesOption = `    "types": ${JSON.stringify(types)},\n`;
  const include = tsconfigPatterns(layout);
  const formatArray = (values: readonly string[]) =>
    values.length === 0
      ? "[]"
      : `[\n${values.map((value) => `    ${JSON.stringify(value)}`).join(",\n")}\n  ]`;

  return `{
  "$schema": "https://json.schemastore.org/tsconfig",
  "compilerOptions": {
    // This project is intentionally standalone. These are MonoAtlas's
    // portable baseline settings, not settings imported from a consumer
    // repository's tsconfig.json.
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "strict": true,
    "jsx": "react-jsx",
    "lib": ["ES2022", "DOM", "DOM.Iterable"],
    "noEmit": true,
    "skipLibCheck": true,
    // MonoAtlas detects ambient type packages declared by the source package
    // and entries from its compilerOptions.types when they are available.
${typesOption}${typeRootsOption}    "paths": { "@/*": [${JSON.stringify(`../${layout.source === "." ? "" : `${layout.source}/`}*`)}] },
    // Optional repository-specific settings can be enabled
    // below when the project needs them. Keep them here rather than extending
    // the consumer repository's tsconfig.json.
    // "types": ["node", "vite/client"],
    // "esModuleInterop": true,
    // "allowSyntheticDefaultImports": true,
    // "resolveJsonModule": true,
    // "isolatedModules": true
  },
  "include": ${formatArray(include)},
  "exclude": [
    "../node_modules/**",
    "../.monoatlas/**"
  ]
}
`;
}

export function createScaffoldEslintTsconfig(layout: Layout): string {
  const primaryTsconfig = layout.primaryTsconfig ?? MONOATLAS_TSCONFIG;
  const extendsPath = path.posix.relative(
    path.posix.dirname(MONOATLAS_ESLINT_TSCONFIG),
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
      exclude: ["../**/node_modules/**", "../**/dist/**", "../.monoatlas/**"],
    },
    null,
    2,
  )}\n`;
}

export function isLegacyScaffoldTsconfig(contents: string, layout: Layout): boolean {
  const parsedResult = ts.parseConfigFileTextToJson(MONOATLAS_TSCONFIG, contents);
  if (parsedResult.error) return false;
  const parsed: unknown = parsedResult.config;
  if (!isMapping(parsed)) return false;
  const include = tsconfigPatterns(layout);
  const packagePrefix = layout.packages
    ? `../${layout.packages === "." ? "" : `${layout.packages}/`}`
    : null;
  const previousInclude = include.filter((pattern) =>
    !/\.[cm]ts$/.test(pattern) ||
    (packagePrefix !== null && pattern.startsWith(packagePrefix)));
  // Recognize the exact former generated scope, while preserving custom lists.
  if (JSON.stringify(parsed.include) === JSON.stringify(previousInclude)) {
    parsed.include = include;
  }

  const expectedLegacy = {
    $schema: "https://json.schemastore.org/tsconfig",
    compilerOptions: {
      noEmit: true,
      skipLibCheck: true,
    },
    include,
    exclude: ["../node_modules/**", "../.monoatlas/**"],
  };
  if (JSON.stringify(parsed) === JSON.stringify(expectedLegacy)) return true;

  const { typeRoots, ...compilerOptions } = isMapping(parsed.compilerOptions) ? parsed.compilerOptions : {};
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
    include,
    exclude: ["../node_modules/**", "../.monoatlas/**"],
  };
  const withoutTypeRoots = { ...parsed, compilerOptions };
  const hasOnlyGeneratedTypeRoots =
    typeRoots === undefined ||
    (Array.isArray(typeRoots) &&
      typeRoots.every((entry: unknown) => typeof entry === "string" && (layout.typeRoots ?? []).includes(entry)));
  return (
    hasOnlyGeneratedTypeRoots &&
    JSON.stringify(withoutTypeRoots) === JSON.stringify(previousPortableDefault)
  );
}

function isMapping(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function packageManifest(root: string, directory: string) {
  try {
    const manifest: unknown = JSON.parse(fs.readFileSync(path.join(root, directory, "package.json"), "utf8"));
    if (!isMapping(manifest)) return null;
    return {
      scripts: isMapping(manifest.scripts) ? manifest.scripts : {},
      dependencies: isMapping(manifest.dependencies) ? manifest.dependencies : {},
      devDependencies: isMapping(manifest.devDependencies) ? manifest.devDependencies : {},
      peerDependencies: isMapping(manifest.peerDependencies) ? manifest.peerDependencies : {},
    };
  } catch {
    return null;
  }
}

function ownerId(root: string, used: Set<string>) {
  const hint = root === "." ? "defaultclient" : path.posix.basename(root);
  let id = String(hint)
    .toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "") || "workspace";
  if (!/^[a-z]/.test(id)) id = `workspace-${id}`;
  const base = id;
  let suffix = 2;
  while (used.has(id)) id = `${base}-${suffix++}`;
  used.add(id);
  return id;
}

function childDirectories(root: string, scope: string | null | undefined, selection: RepositorySelection) {
  if (!scope) return [];
  try {
    return fs.readdirSync(path.join(root, scope), { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && selection.classify(path.posix.join(scope, entry.name), { directory: true }).visible)
      .map((entry) => entry.name)
      .sort();
  } catch {
    return [];
  }
}

const ignoredTestDiscoveryDirectories = new Set([".git", ".monoatlas", "coverage", "dist", "node_modules"]);

function containsVitestSourceIntent(repositoryRoot: string, scopes: readonly string[], selection: RepositorySelection) {
  const visited = new Set();
  const visit = (scope: string | null | undefined) => {
    if (!scope || visited.has(scope)) return false;
    visited.add(scope);
    let entries;
    try {
      entries = fs.readdirSync(path.join(repositoryRoot, scope), { withFileTypes: true });
    } catch {
      return false;
    }
    for (const entry of entries) {
      const absolute = path.join(repositoryRoot, scope, entry.name);
      if (entry.isSymbolicLink()) continue;
      const relative = path.posix.join(scope, entry.name);
      const decision = selection.classify(relative, { directory: entry.isDirectory() });
      if (!decision.visible && (!entry.isDirectory() || !selection.mayTraverse(relative))) continue;
      if (entry.isFile() && /\.[cm]?[jt]sx?$/i.test(entry.name)) {
        let source;
        try {
          source = ts.createSourceFile(absolute, fs.readFileSync(absolute, "utf8"), ts.ScriptTarget.Latest, true);
        } catch {
          continue;
        }
        let found = false;
        const inspect = (node: ts.Node) => {
          if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier) &&
              node.moduleSpecifier.text === "vitest") found = true;
          if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "require" &&
              node.arguments[0] && ts.isStringLiteralLike(node.arguments[0]) && node.arguments[0].text === "vitest") found = true;
          if (!found) ts.forEachChild(node, inspect);
        };
        inspect(source);
        if (found) return true;
      }
      if (entry.isDirectory() && !ignoredTestDiscoveryDirectories.has(entry.name) && visit(path.posix.join(scope, entry.name))) return true;
    }
    return false;
  };
  return scopes.some(visit);
}

function hasClientTestingIntent(repositoryRoot: string, applicationRoot: string, layout: Layout, declaredTesting: unknown, selection: RepositorySelection) {
  if (declaredTesting != null) return true;
  const manifest = packageManifest(repositoryRoot, applicationRoot);
  const scripts = manifest?.scripts ?? {};
  const hasVitestScript = Object.entries(scripts).some(([name, command]) =>
    /^(?:test|test:|unit|integration|e2e)(?:$|:|-)/i.test(name) && typeof command === "string" && /\bvitest\b/i.test(command));
  const dependencies = {
    ...(manifest?.dependencies ?? {}),
    ...(manifest?.devDependencies ?? {}),
    ...(manifest?.peerDependencies ?? {}),
  };
  const hasDirectTestRunner = Object.keys(dependencies).some((name) => name === "vitest" || name.startsWith("@vitest/"));
  if (hasVitestScript || hasDirectTestRunner) return true;
  const configNames = ["vitest.config.js", "vitest.config.mjs", "vitest.config.ts", "vitest.workspace.js", "vitest.workspace.ts"];
  if (configNames.some((name): boolean => selection.classify(path.posix.join(applicationRoot, name)).visible && fs.existsSync(path.join(repositoryRoot, applicationRoot, name)))) return true;
  return containsVitestSourceIntent(repositoryRoot, unique([
    layout.source,
    layout.tests,
    ...(layout.testRoots ?? []).map(({ path: testRoot }) => testRoot),
  ]), selection);
}

function generatedTestingSystemProposal(config: RepositoryModelConfig) {
  const proposal = generatedTestingSystem(config, []);
  for (const owner of proposal.owners) {
    Object.assign(owner, { management: "unmanaged", reason: "Init records known source ownership, but does not establish a managed test suite; review this owner and declare its testing contract before managing checks." });
  }
  return proposal;
}

export function createScaffoldConfig(layout: Layout, repositoryRoot = process.cwd(), providedSelection?: RepositorySelection): string {
  const selection = providedSelection ?? observeRepositorySelection(repositoryRoot);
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
  const primaryTsconfig = layout.primaryTsconfig ?? MONOATLAS_TSCONFIG;
  const knipProject = (layout.workspaceDirectories?.length ?? 0) > 1 ? "auto" : primaryTsconfig;
  const projectsYaml = typescriptProjects.length
    ? typescriptProjects.map((project) => `    - ${yamlString(project)}`).join("\n")
    : `    - ${MONOATLAS_TSCONFIG}`;
  const typecheckProjectsYaml = typescriptProjects.length
    ? `    projects:\n${typescriptProjects
        .map((project) => `      - ${yamlString(project)}`)
        .join("\n")}`
    : "    # projects defaults to paths.tsconfig";
  const typecheckEnabled = !layout.usesFallbackTsconfig;
  const lintProject = layout.usesFallbackTsconfig
    ? MONOATLAS_TSCONFIG
    : MONOATLAS_ESLINT_TSCONFIG;
  const eslintMemoryLimit =
    typescriptProjects.length > 1 || layout.packages ? 4096 : 1536;
  const testRootsYaml = testRoots.length
    ? testRoots
        .map(
          (root) =>
            `    - path: ${yamlString(root.path)}\n      ownership: ${root.ownership}`,
        )
        .join("\n")
    : "    []";

  const source = `# MonoAtlas tooling defaults. Paths are relative to the repository root.
# MonoAtlas detects these scopes during init, but you can adjust them when the
# repository uses a different layout. Use null for an optional scope that does
# not exist. A test scope means a dedicated test directory; colocated tests do
# not require one.
paths:
  source: ${layout.source}
  features: ${layout.features ?? "null"}
  packages: ${layout.packages ?? "null"}
  tests: ${layout.tests ?? "null"}

  # Primary production project used by type-locality. Existing frontend
  # projects are preferred; .monoatlas/tsconfig.json is the fallback.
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
  packages: {}

tools:
  eslint:
    enabled: true
    maxOldSpaceSizeMb: ${eslintMemoryLimit}
  typecheck:
    # Existing frontend and package TS projects are checked by MonoAtlas.
    enabled: ${typecheckEnabled}
${typecheckProjectsYaml}
  knip:
    enabled: true
    config: .monoatlas/knip.json
${knipDirectoryYaml}
    # In a monorepo, let Knip load each workspace's own TypeScript project.
    project: ${knipProject}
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
  const proposal: unknown = parseDocument(source).toJS();
  if (!isMapping(proposal)) throw new TypeError("Expected repository tooling to be a mapping.");
  const flat = materializeRepositoryTooling(proposal, {
    featureNames: childDirectories(repositoryRoot, layout.features, selection),
  });
  const directories = unique([
    ...(layout.workspaceDirectories ?? []),
    ...(layout.frontendRoot && fs.existsSync(path.join(repositoryRoot, layout.frontendRoot, "package.json"))
      ? [layout.frontendRoot] : []),
  ]).sort();
  const workspaces: Record<string, RepositoryWorkspace> = {};
  const applications: Record<string, RepositoryApplication> = {};
  const usedIds = new Set<string>();
  const appManifest = packageManifest(repositoryRoot, layout.frontendRoot ?? ".");
  const appDependencies = {
    ...(appManifest?.dependencies ?? {}),
    ...(appManifest?.devDependencies ?? {}),
    ...(appManifest?.peerDependencies ?? {}),
  };
  const hasReactEvidence = ["react", "react-dom", "react-native"].some((name) => Object.hasOwn(appDependencies, name));
  let applicationWorkspaceId = null;
  for (const workspaceRoot of directories) {
    if (workspaceRoot !== layout.frontendRoot || !hasReactEvidence) continue;
    const id = ownerId(workspaceRoot, usedIds);
    workspaces[id] = { root: workspaceRoot,
      manifest: workspaceRoot === "." ? "package.json" : `${workspaceRoot}/package.json` };
    applicationWorkspaceId = id;
    const units = childDirectories(repositoryRoot, layout.features, selection);
    applications[id] = {
      workspaceId: id,
      profile: { id: "react-client", version: 1 },
      units,
      architecture: materializeArchitecture({ version: 2 }, { featureNames: units }),
      testing: hasClientTestingIntent(repositoryRoot, workspaceRoot, layout, (flat.testing as { client?: ClientTestingOptions }).client, selection)
        ? normalizeClientTesting((flat.testing as { client?: ClientTestingOptions }).client ?? {}) : null,
      scaffolding: null,
      rules: {},
    };
  }
  // Keep the generated React app explicit even when its package manifest is
  // the repository root; a root package is a declared workspace by definition.
  if (hasReactEvidence && layout.frontendRoot === "." && !applicationWorkspaceId) {
    const id = ownerId(".", usedIds);
    workspaces[id] = { root: ".", manifest: "package.json" };
    applications[id] = {
      workspaceId: id,
      profile: { id: "react-client", version: 1 },
      units: childDirectories(repositoryRoot, layout.features, selection),
      architecture: materializeArchitecture({ version: 2 }, { featureNames: childDirectories(repositoryRoot, layout.features, selection) }),
      testing: hasClientTestingIntent(repositoryRoot, ".", layout, (flat.testing as { client?: ClientTestingOptions }).client, selection)
        ? normalizeClientTesting((flat.testing as { client?: ClientTestingOptions }).client ?? {}) : null,
      scaffolding: null,
      rules: {},
    };
  }
  const canonical = materializeRepositoryConfig({ workspaces, applications, packages: {}, unmanaged: {}, tooling: flat });
  Object.assign(canonical, { testingSystem: generatedTestingSystemProposal(canonical) });
  return stringify(authorRepositoryConfiguration(canonical));
}
