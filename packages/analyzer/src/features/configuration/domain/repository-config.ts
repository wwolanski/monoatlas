import {
  createReferenceArchitecture, normalizeApplications, normalizeArchitecture, normalizeClientTesting,
  normalizePackageTesting, normalizeScaffolding, resolveApplicationPaths, resolveClientApplication,
  resolveClientTesting, resolvePackageTesting,
} from "#src/features/architecture/index.js";
import type { Applications, PackageTestingOptions } from "#src/features/architecture/index.js";
import { ConfigurationContractError } from "#src/features/configuration/domain/explicit-config.js";
import { DEFAULT_PACKAGE_POLICY, normalizePackagePolicy } from "#src/features/configuration/domain/package-policy.js";
import { normalizePath } from "#src/features/configuration/domain/paths.js";
import { DEFAULT_TESTING_CONFIG, deriveClientTestingRoots } from "#src/features/configuration/domain/testing-policy.js";
import type { TestRoot } from "#src/features/configuration/domain/testing-policy.types.js";
import { normalizeRuleControls } from "#src/features/rules/controls.js";


type Paths = {
  source: string;
  packages: string | null;
  tests: string | null;
  features: string | null;
  tsconfig: string | null;
};
type Testing = {
  roots: readonly TestRoot[];
  client?: object;
  packages?: readonly PackageTestingOptions[] | null;
  filePatterns: readonly string[];
  externalPatterns: readonly string[];
  supportPatterns: readonly string[];
};
type Tools = {
  eslint: { enabled: boolean; maxOldSpaceSizeMb: number };
  typecheck: { enabled: boolean; project: string | null; projects: readonly string[] };
  knip: { enabled: boolean; project: string | null; config: string | null; directory: string | null };
  output: { format: string };
};

interface ClientAnalysisSettings {
  alias?: string;
  respectGitignore?: boolean;
  applications?: Applications | null;
  architecture?: object | null;
  paths?: Partial<Paths>;
  ignores?: readonly string[];
  scaffolding?: { version: number; selection?: object; runtime?: string } | null;
  packagePolicy?: unknown;
  typeLocality?: { ignoredPrefixes?: readonly string[] };
  typescript?: {
    projects?: readonly string[];
    manifest?: readonly string[];
    defaultProjectFiles?: readonly string[];
    lintProject?: string | null;
  };
  tools?: { [Name in keyof Tools]?: Partial<Tools[Name]> };
  testing?: Partial<Testing>;
  rules?: Record<string, unknown>;
}

export const CONFIG_FILE_NAME = ".monoatlas/config.yaml";
export const CONFIG_DIRECTORY = ".monoatlas/config";
export const DEFAULT_MONOATLAS_TSCONFIG = ".monoatlas/tsconfig.json";

export function isConfigFragmentPath(file: unknown): file is string {
  const prefix = `${CONFIG_DIRECTORY}/`;
  return typeof file === "string" && file.startsWith(prefix) &&
    /^(?:[A-Za-z0-9_][A-Za-z0-9_.-]*\/)*[A-Za-z0-9_][A-Za-z0-9_.-]*\.ya?ml$/.test(file.slice(prefix.length));
}

const STANDARD_IGNORES = [
  "**/coverage/**",
  "**/dist/**",
  "**/external_repos/**",
  "**/_context/**",
  "**/node_modules/**",
  "**/playwright-report/**",
  "**/test-results/**",
];

const TS_MANIFEST = [
  "src/**/*.ts",
  "src/**/*.tsx",
  "src/**/*.mts",
  "src/**/*.cts",
  "packages/**/*.ts",
  "packages/**/*.tsx",
  "packages/**/*.mts",
  "packages/**/*.cts",
  "scripts/**/*.mts",
  "test/**/*.test.ts",
  "test/**/*.test.tsx",
  "test/types/**/*.ts",
];

const DEFAULT_PROJECT_FILES: string[] = [];

const DEFAULT_TOOLS = {
  eslint: { enabled: true, maxOldSpaceSizeMb: 1536 },
  typecheck: {
    enabled: false,
    project: DEFAULT_MONOATLAS_TSCONFIG,
    projects: [DEFAULT_MONOATLAS_TSCONFIG],
  },
  knip: {
    enabled: true,
    config: ".monoatlas/knip.json",
    directory: null,
    project: DEFAULT_MONOATLAS_TSCONFIG,
  },
  output: { format: "text" },
};

const PATH_KEYS = new Set<keyof Paths>([
  "source",
  "features",
  "packages",
  "tests",
  "tsconfig",
]);
const RECURSIVE_IGNORE_DIRECTORIES = new Set([
  "coverage",
  "dist",
  "external_repos",
  "_context",
  "node_modules",
  "playwright-report",
  "test-results",
]);
const DEFAULT_CONFIG = {
  architecture: null,
  paths: {
    source: "src",
    features: null,
    packages: null,
    tests: null,
    tsconfig: DEFAULT_MONOATLAS_TSCONFIG,
  },
  alias: "@",
  respectGitignore: true,
  ignores: STANDARD_IGNORES,
  typescript: {
    manifest: TS_MANIFEST,
    defaultProjectFiles: DEFAULT_PROJECT_FILES,
    projects: [DEFAULT_MONOATLAS_TSCONFIG],
    lintProject: DEFAULT_MONOATLAS_TSCONFIG,
  },
  typeLocality: {
    ignoredPrefixes: [],
  },
  packagePolicy: DEFAULT_PACKAGE_POLICY,
  testing: {
    roots: [],
    filePatterns: [...DEFAULT_TESTING_CONFIG.filePatterns],
    externalPatterns: [...DEFAULT_TESTING_CONFIG.externalPatterns],
    supportPatterns: [...DEFAULT_TESTING_CONFIG.supportPatterns],
  },
  tools: DEFAULT_TOOLS,
  rules: {},
};

function cloneDefaults(root: string) {
  return {
    root,
    architecture: null,
    paths: { ...DEFAULT_CONFIG.paths },
    alias: DEFAULT_CONFIG.alias,
    respectGitignore: DEFAULT_CONFIG.respectGitignore,
    ignores: [...DEFAULT_CONFIG.ignores],
    typescript: {
      manifest: [...DEFAULT_CONFIG.typescript.manifest],
      defaultProjectFiles: [...DEFAULT_CONFIG.typescript.defaultProjectFiles],
      projects: [...DEFAULT_CONFIG.typescript.projects],
      lintProject: DEFAULT_CONFIG.typescript.lintProject,
    },
    typeLocality: {
      ignoredPrefixes: [...DEFAULT_CONFIG.typeLocality.ignoredPrefixes],
    },
    packagePolicy: normalizePackagePolicy(),
    testing: {
      roots: [...DEFAULT_CONFIG.testing.roots],
      filePatterns: [...DEFAULT_CONFIG.testing.filePatterns],
      externalPatterns: [...DEFAULT_CONFIG.testing.externalPatterns],
      supportPatterns: [...DEFAULT_CONFIG.testing.supportPatterns],
    },
    tools: {
      eslint: { ...DEFAULT_CONFIG.tools.eslint },
      typecheck: {
        ...DEFAULT_CONFIG.tools.typecheck,
        projects: [...DEFAULT_CONFIG.tools.typecheck.projects],
      },
      knip: { ...DEFAULT_CONFIG.tools.knip },
      output: { ...DEFAULT_CONFIG.tools.output },
    },
    rules: {},
  };
}

function configError(message: string) {
  return new Error(`${CONFIG_FILE_NAME}: ${message}`);
}

function normalizePathValue(value: string) {
  const normalized = normalizePath(value.trim().replaceAll("\\", "/"))
    .replace(/^(?:\.\/)+/, "")
    .replace(/\/+$/, "");
  return normalized || ".";
}

function normalizeConfiguredPaths(paths: Paths) {
  const normalized = { ...paths };
  for (const name of PATH_KEYS) {
    if (normalized[name] === null) continue;
    normalized[name] = normalizePathValue(normalized[name]);
  }
  return normalized;
}

function normalizeConfiguredPatterns(patterns: readonly string[]) {
  return patterns.map((pattern) =>
    normalizePath(pattern.trim().replaceAll("\\", "/")).replace(/^\.\//, ""),
  );
}

function normalizeIgnorePatterns(patterns: readonly string[]) {
  return patterns.map((pattern) => {
    const normalized = normalizeConfiguredPatterns([pattern])[0];
    const match = normalized.match(/^([^/]+)\/\*\*$/);
    if (match && RECURSIVE_IGNORE_DIRECTORIES.has(match[1])) {
      return `**/${normalized}`;
    }
    return normalized;
  });
}

function normalizeConfiguredTools(tools: Tools) {
  const normalized = {
    eslint: { ...tools.eslint },
    typecheck: { ...tools.typecheck },
    knip: { ...tools.knip },
    output: { ...tools.output },
  };
  const { typecheck, knip } = normalized;
  if (typecheck.project != null) typecheck.project = normalizePathValue(typecheck.project);
  if (knip.project != null && knip.project !== "auto") knip.project = normalizePathValue(knip.project);
  if (knip.config != null) knip.config = normalizePathValue(knip.config);
  if (knip.directory != null) knip.directory = normalizePathValue(knip.directory);
  normalized.typecheck.projects = normalized.typecheck.projects.map((project) =>
    normalizePathValue(project),
  );
  return normalized;
}

function normalizedTestingOptions(selected: unknown): selected is Required<PackageTestingOptions> {
  return selected !== null && typeof selected === "object" &&
    "path" in selected && typeof selected.path === "string" &&
    "source" in selected && typeof selected.source === "string" &&
    "tests" in selected && typeof selected.tests === "string" &&
    "coverage" in selected && (selected.coverage === "none" || selected.coverage === "v8") &&
    "environment" in selected && (selected.environment === "node" || selected.environment === "jsdom");
}

function normalizedPackage(entry: PackageTestingOptions): Required<PackageTestingOptions> {
  const selected: unknown = normalizePackageTesting(entry);
  if (!normalizedTestingOptions(selected)) throw new TypeError("Expected normalized package testing settings");
  return selected;
}

function normalizeConfiguredTesting(testing: Testing, paths: Paths) {
  const derivedTesting = deriveClientTestingRoots(paths, testing);
  const packagePlans = (testing.packages ?? []).map((entry) => {
    const plan: unknown = resolvePackageTesting(paths, entry);
    if (!plan || typeof plan !== "object" || !("root" in plan) || typeof plan.root !== "string") {
      throw new TypeError("Expected a package test root");
    }
    return { root: plan.root };
  });
  return {
    ...(testing.client === undefined ? {} : { client: normalizeClientTesting(testing.client) }),
    ...(testing.packages === undefined ? {} : { packages: testing.packages === null ? null : testing.packages.map(normalizedPackage) }),
    roots: [...derivedTesting.roots,
      ...packagePlans.filter((plan) => !testing.roots.some((root) => normalizePathValue(root.path) === plan.root))
        .map((plan) => ({ path: plan.root, ownership: "external" }))].map((root) => ({
      path: normalizePathValue(root.path),
      ownership: root.ownership,
    })),
    filePatterns: normalizeConfiguredPatterns(testing.filePatterns),
    externalPatterns: normalizeConfiguredPatterns(testing.externalPatterns),
    supportPatterns: normalizeConfiguredPatterns(testing.supportPatterns),
  };
}

function declares<T extends object, K extends keyof T>(source: T, key: K): source is T & Required<Pick<T, K>> {
  return Object.hasOwn(source, key);
}

function mergeToolSettings(parsed: ClientAnalysisSettings, parsedTypecheck: Partial<Tools["typecheck"]>,
  parsedKnip: Partial<Tools["knip"]>, configuredTypeScriptProjects: string[], mergedPaths: Paths, typecheckProject: string | null) {
  return {
    eslint: {
      ...DEFAULT_CONFIG.tools.eslint,
      ...(parsed.tools?.eslint ?? {}),
    },
    typecheck: {
      ...DEFAULT_CONFIG.tools.typecheck,
      ...parsedTypecheck,
      project: typecheckProject,
      projects: declares(parsedTypecheck, "projects")
        ? parsedTypecheck.projects
        : declares(parsedTypecheck, "project")
          ? [parsedTypecheck.project].filter((value): value is string => Boolean(value))
          : configuredTypeScriptProjects,
    },
    knip: {
      ...DEFAULT_CONFIG.tools.knip,
      ...parsedKnip,
      directory: declares(parsedKnip, "directory")
        ? parsedKnip.directory
        : DEFAULT_CONFIG.tools.knip.directory,
      project: declares(parsedKnip, "project")
        ? parsedKnip.project
        : mergedPaths.packages ? "auto" : mergedPaths.tsconfig,
    },
    output: {
      ...DEFAULT_CONFIG.tools.output,
      ...(parsed.tools?.output ?? {}),
    },
  };
}

function mergeConfig(parsed: ClientAnalysisSettings, root: string) {
  const applications = parsed.applications == null ? parsed.applications : normalizeApplications(parsed.applications);
  const authoredPaths = applications ? resolveApplicationPaths(applications, parsed.paths) : parsed.paths;
  const mergedPaths = normalizeConfiguredPaths({
    ...DEFAULT_CONFIG.paths,
    ...authoredPaths,
  });
  const clientTesting = applications ? resolveClientApplication(applications).testing ?? undefined : parsed.testing?.client;
  const architecture = normalizeArchitecture(parsed.architecture);
  if (parsed.testing?.client !== undefined) resolveClientTesting(mergedPaths, parsed.testing.client);
  for (const entry of parsed.testing?.packages ?? []) resolvePackageTesting(mergedPaths, entry);
  const scaffolding = parsed.scaffolding == null ? parsed.scaffolding : normalizeScaffolding(parsed.scaffolding);
  if (architecture) {
    if (!mergedPaths.features) throw configError("feature-layered requires paths.features");
    createReferenceArchitecture({ architecture, paths: mergedPaths });
  }
  const parsedTypecheck = parsed.tools?.typecheck ?? {};
  const parsedKnip = parsed.tools?.knip ?? {};
  const configuredTypeScriptProjects = parsed.typescript?.projects
    ? normalizeConfiguredPatterns(parsed.typescript.projects)
    : [mergedPaths.tsconfig].filter((value): value is string => Boolean(value));
  const configuredLintProject = parsed.typescript && declares(parsed.typescript, "lintProject")
    ? parsed.typescript.lintProject === null
      ? null
      : normalizePathValue(parsed.typescript.lintProject)
    : configuredTypeScriptProjects[0] ?? null;
  const typecheckProject = declares(parsedTypecheck, "project")
    ? parsedTypecheck.project
    : mergedPaths.tsconfig;
  const mergedTools = mergeToolSettings(parsed, parsedTypecheck, parsedKnip, configuredTypeScriptProjects, mergedPaths, typecheckProject);
  return {
    ...cloneDefaults(root),
    ...parsed,
    respectGitignore: parsed.respectGitignore ?? DEFAULT_CONFIG.respectGitignore,
    ...(applications ? { applications } : {}),
    architecture,
    ...(scaffolding === undefined ? {} : { scaffolding }),
    paths: mergedPaths,
    ignores: parsed.ignores
      ? normalizeIgnorePatterns(parsed.ignores)
      : [...DEFAULT_CONFIG.ignores],
    typescript: {
      ...DEFAULT_CONFIG.typescript,
      ...parsed.typescript,
      manifest:
        parsed.typescript?.manifest
          ? normalizeConfiguredPatterns(parsed.typescript.manifest)
          : [...DEFAULT_CONFIG.typescript.manifest],
      defaultProjectFiles:
        parsed.typescript?.defaultProjectFiles
          ? normalizeConfiguredPatterns(parsed.typescript.defaultProjectFiles)
          : [...DEFAULT_CONFIG.typescript.defaultProjectFiles],
      projects: configuredTypeScriptProjects,
      lintProject: configuredLintProject,
    },
    typeLocality: {
      ...DEFAULT_CONFIG.typeLocality,
      ...parsed.typeLocality,
      ignoredPrefixes:
        parsed.typeLocality?.ignoredPrefixes
          ? normalizeConfiguredPatterns(parsed.typeLocality.ignoredPrefixes)
          : [...DEFAULT_CONFIG.typeLocality.ignoredPrefixes],
    },
    packagePolicy: normalizePackagePolicy(parsed.packagePolicy, mergedPaths.packages),
    testing: normalizeConfiguredTesting({
      ...DEFAULT_CONFIG.testing,
      ...parsed.testing,
      ...(clientTesting === undefined ? {} : { client: clientTesting }),
      roots: parsed.testing?.roots ?? DEFAULT_CONFIG.testing.roots,
      filePatterns:
        parsed.testing?.filePatterns ?? DEFAULT_CONFIG.testing.filePatterns,
      externalPatterns:
        parsed.testing?.externalPatterns ??
        DEFAULT_CONFIG.testing.externalPatterns,
      supportPatterns:
        parsed.testing?.supportPatterns ?? DEFAULT_CONFIG.testing.supportPatterns,
    }, mergedPaths),
    tools: normalizeConfiguredTools(mergedTools),
    rules: normalizeRuleControls(parsed.rules ?? {}),
  };
}

/**
 * Normalize the client-oriented analysis settings used by owner executors.
 * Public repository configuration is validated and resolved by the canonical
 * repository-model reader before this internal context is requested.
 */
export function createClientAnalysisContext(parsed: ClientAnalysisSettings | null | undefined, directory: string): ReturnType<typeof mergeConfig> {
  if (parsed === undefined) throw new ConfigurationContractError([{ field: ".monoatlas/config.yaml", code: "missing-configuration", message: "Repository configuration is missing; no checks have run.", hint: "Run matlas init to generate an explicit configuration, review the detected scopes, then run check." }]);
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new TypeError("Client analysis requires an internal owner-scoped configuration object.");
  }
  return { ...mergeConfig(parsed, directory), root: directory };
}
