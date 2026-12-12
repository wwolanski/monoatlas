import { normalizeApplications, resolveClientApplication, resolveApplicationPaths } from "#src/features/architecture/domain/applications.js";
import { normalizeClientTesting, resolveClientTesting, normalizePackageTesting, resolvePackageTesting } from "#src/features/architecture/domain/client-testing.js";
import { normalizeArchitecture, createReferenceArchitecture } from "#src/features/architecture/domain/reference.js";
import { normalizeScaffolding } from "#src/features/architecture/domain/scaffolding.js";
import { ConfigurationContractError } from "#src/features/configuration/domain/explicit-config.js";
import { DEFAULT_PACKAGE_POLICY, normalizePackagePolicy } from "#src/features/configuration/domain/package-policy.js";
import { normalizePath } from "#src/features/configuration/domain/paths.js";
import { DEFAULT_TESTING_CONFIG, deriveClientTestingRoots } from "#src/features/configuration/domain/testing-policy.js";
import { normalizeRuleControls } from "#src/features/rules/domain/rule-controls.js";

export const CONFIG_FILE_NAME = ".monoatlas/config.yaml";
export const CONFIG_DIRECTORY = ".monoatlas/config";
export const DEFAULT_MONOATLAS_TSCONFIG = ".monoatlas/tsconfig.json";

export function isConfigFragmentPath(file) {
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

const DEFAULT_PROJECT_FILES = [];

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

const PATH_KEYS = new Set([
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

function cloneDefaults(root) {
  return {
    root,
    architecture: null,
    paths: { ...DEFAULT_CONFIG.paths },
    alias: DEFAULT_CONFIG.alias,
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
      roots: DEFAULT_CONFIG.testing.roots.map((entry) => ({ ...entry })),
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

function configError(message) {
  return new Error(`${CONFIG_FILE_NAME}: ${message}`);
}

function normalizePathValue(value) {
  const normalized = normalizePath(value.trim().replaceAll("\\", "/"))
    .replace(/^(?:\.\/)+/, "")
    .replace(/\/+$/, "");
  return normalized || ".";
}

function normalizeConfiguredPaths(paths) {
  const normalized = { ...paths };
  for (const name of PATH_KEYS) {
    if (normalized[name] === null) continue;
    normalized[name] = normalizePathValue(normalized[name]);
  }
  return normalized;
}

function normalizeConfiguredPatterns(patterns) {
  return patterns.map((pattern) =>
    normalizePath(pattern.trim().replaceAll("\\", "/")).replace(/^\.\//, ""),
  );
}

function normalizeIgnorePatterns(patterns) {
  return patterns.map((pattern) => {
    const normalized = normalizeConfiguredPatterns([pattern])[0];
    const match = normalized.match(/^([^/]+)\/\*\*$/);
    if (match && RECURSIVE_IGNORE_DIRECTORIES.has(match[1])) {
      return `**/${normalized}`;
    }
    return normalized;
  });
}

function normalizeConfiguredTools(tools) {
  const normalized = {
    eslint: { ...tools.eslint },
    typecheck: { ...tools.typecheck },
    knip: { ...tools.knip },
    output: { ...tools.output },
  };
  for (const [name, field] of [
    ["typecheck", "project"],
    ["knip", "project"],
    ["knip", "config"],
    ["knip", "directory"],
  ]) {
    if (
      normalized[name][field] !== undefined &&
      normalized[name][field] !== null &&
      !(name === "knip" && field === "project" && normalized[name][field] === "auto")
    ) {
      normalized[name][field] = normalizePathValue(normalized[name][field]);
    }
  }
  normalized.typecheck.projects = normalized.typecheck.projects.map((project) =>
    normalizePathValue(project),
  );
  return normalized;
}

function normalizeConfiguredTesting(testing, paths) {
  const derivedTesting = deriveClientTestingRoots(paths, testing);
  const packagePlans = (testing.packages ?? []).map((entry) => resolvePackageTesting(paths, entry));
  return {
    ...(testing.client === undefined ? {} : { client: normalizeClientTesting(testing.client) }),
    ...(testing.packages === undefined ? {} : { packages: testing.packages === null ? null : testing.packages.map(normalizePackageTesting) }),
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

function mergeConfig(parsed, root) {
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
    : [mergedPaths.tsconfig].filter(Boolean);
  const configuredLintProject = Object.hasOwn(
    parsed.typescript ?? {},
    "lintProject",
  )
    ? parsed.typescript.lintProject === null
      ? null
      : normalizePathValue(parsed.typescript.lintProject)
    : configuredTypeScriptProjects[0] ?? null;
  const typecheckProject = Object.hasOwn(parsedTypecheck, "project")
    ? parsedTypecheck.project
    : mergedPaths.tsconfig;
  const mergedTools = {
    eslint: {
      ...DEFAULT_CONFIG.tools.eslint,
      ...(parsed.tools?.eslint ?? {}),
    },
    typecheck: {
      ...DEFAULT_CONFIG.tools.typecheck,
      ...parsedTypecheck,
      project: typecheckProject,
      projects: Object.hasOwn(parsedTypecheck, "projects")
        ? parsedTypecheck.projects
        : Object.hasOwn(parsedTypecheck, "project")
          ? [parsedTypecheck.project].filter(Boolean)
          : configuredTypeScriptProjects,
    },
    knip: {
      ...DEFAULT_CONFIG.tools.knip,
      ...parsedKnip,
      directory: Object.hasOwn(parsedKnip, "directory")
        ? parsedKnip.directory
        : DEFAULT_CONFIG.tools.knip.directory,
      project: Object.hasOwn(parsedKnip, "project")
        ? parsedKnip.project
        : mergedPaths.packages ? "auto" : mergedPaths.tsconfig,
    },
    output: {
      ...DEFAULT_CONFIG.tools.output,
      ...(parsed.tools?.output ?? {}),
    },
  };
  return {
    ...cloneDefaults(root),
    ...parsed,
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
export function createClientAnalysisContext(parsed, directory) {
  if (parsed === undefined) throw new ConfigurationContractError([{ field: ".monoatlas/config.yaml", code: "missing-configuration", message: "Repository configuration is missing; no checks have run.", hint: "Run matlas init to generate an explicit configuration, review the detected scopes, then run check." }]);
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new TypeError("Client analysis requires an internal owner-scoped configuration object.");
  }
  return { ...mergeConfig(parsed, directory), root: directory };
}
