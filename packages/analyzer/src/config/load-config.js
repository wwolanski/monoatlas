import fs from "node:fs";
import path from "node:path";

import { parse } from "yaml";
import { normalizeArchitecture, createReferenceArchitecture } from "#src/architecture/reference.js";
import { normalizeScaffolding } from "#src/architecture/seed-project.js";
import { normalizeClientTesting, resolveClientTesting, normalizePackageTesting, resolvePackageTesting } from "#src/architecture/client-testing.js";
import { normalizeApplications, resolveClientApplication, resolveApplicationPaths } from "#src/architecture/applications.js";

import { normalizeRuleControls } from "#src/config/rule-controls.js";
import { DEFAULT_PACKAGE_POLICY, normalizePackagePolicy } from "#src/config/package-policy.js";
import { DEFAULT_TESTING_CONFIG } from "#src/testing/test-policy.js";
import { resolveRepositoryRoot } from "#src/workspace/repository-root.js";
import { detectRepositoryLayout } from "#src/workspace/repository-layout.js";

import { assertExplicitRepositoryConfig, ConfigurationContractError } from "#src/config/explicit-config.js";

const CONFIG_FILE_NAME = ".repoatlas/config.yaml";
export const DEFAULT_REPOATLAS_TSCONFIG = ".repoatlas/tsconfig.json";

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
    project: DEFAULT_REPOATLAS_TSCONFIG,
    projects: [DEFAULT_REPOATLAS_TSCONFIG],
  },
  knip: {
    enabled: true,
    config: ".repoatlas/knip.json",
    directory: null,
    project: DEFAULT_REPOATLAS_TSCONFIG,
  },
  output: { format: "text" },
};

const TOOL_KEYS = new Set(["eslint", "typecheck", "knip", "output"]);
const TESTING_KEYS = new Set([
  "client",
  "packages",
  "roots",
  "filePatterns",
  "externalPatterns",
  "supportPatterns",
]);
const PATH_KEYS = new Set([
  "source",
  "features",
  "packages",
  "tests",
  "tsconfig",
]);
const OPTIONAL_PATH_KEYS = new Set([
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
const TOOL_CONFIG_KEYS = {
  eslint: new Set(["enabled", "maxOldSpaceSizeMb"]),
  typecheck: new Set(["enabled", "project", "projects"]),
  knip: new Set(["enabled", "config", "directory", "project"]),
  output: new Set(["format"]),
};

const DEFAULT_CONFIG = {
  architecture: null,
  paths: {
    source: "src",
    features: null,
    packages: null,
    tests: null,
    tsconfig: DEFAULT_REPOATLAS_TSCONFIG,
  },
  alias: "@",
  ignores: STANDARD_IGNORES,
  typescript: {
    manifest: TS_MANIFEST,
    defaultProjectFiles: DEFAULT_PROJECT_FILES,
    projects: [DEFAULT_REPOATLAS_TSCONFIG],
    lintProject: DEFAULT_REPOATLAS_TSCONFIG,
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

function cloneDefaults(root = process.cwd()) {
  return {
    root: path.resolve(root),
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
  const normalized = path.posix
    .normalize(value.trim().replaceAll("\\", "/"))
    .replace(/^(?:\.\/)+/, "")
    .replace(/\/+$/, "");
  return normalized || ".";
}

function validateRepositoryPath(name, value, { optional = false } = {}) {
  if (optional && value === null) return null;
  if (typeof value !== "string" || value.trim() === "") {
    throw configError(
      `${name} must be ${optional ? "a non-empty string or null" : "a non-empty string"}`,
    );
  }

  const source = value.trim().replaceAll("\\", "/");
  if (
    path.posix.isAbsolute(source) ||
    source.startsWith("//") ||
    /^[A-Za-z]:\//.test(source)
  ) {
    throw configError(`${name} must be relative to the repository root`);
  }

  const normalized = normalizePathValue(value);
  if (normalized === ".." || normalized.startsWith("../")) {
    throw configError(`${name} must not escape the repository root`);
  }
  if (/[?*\u005B\u005D{}]/.test(normalized)) {
    throw configError(`${name} must be a path, not a glob pattern`);
  }
  return normalized;
}

function validateRelativePattern(name, value) {
  if (typeof value !== "string" || value.trim() === "") {
    throw configError(`${name} must be a non-empty string`);
  }

  const source = value.trim().replaceAll("\\", "/");
  if (
    path.posix.isAbsolute(source) ||
    source.startsWith("//") ||
    /^[A-Za-z]:\//.test(source)
  ) {
    throw configError(`${name} must be relative to the repository root`);
  }
  const normalized = path.posix.normalize(source);
  if (normalized === ".." || normalized.startsWith("../")) {
    throw configError(`${name} must not escape the repository root`);
  }
  return normalized.replace(/^\.\//, "");
}

function validateStringArray(name, value, { patterns = false } = {}) {
  if (!Array.isArray(value)) throw configError(`${name} must be an array`);
  for (const [index, item] of value.entries()) {
    if (patterns) validateRelativePattern(`${name}[${index}]`, item);
    else if (typeof item !== "string" || item.trim() === "") {
      throw configError(`${name}[${index}] must be a non-empty string`);
    }
  }
}

function validatePaths(paths) {
  if (!paths || typeof paths !== "object" || Array.isArray(paths)) {
    throw configError(
      "paths must be a mapping of path names to strings (or null for optional scopes)",
    );
  }

  for (const name of Object.keys(paths)) {
    if (!PATH_KEYS.has(name)) {
      throw configError(`paths has unknown key "${name}"`);
    }
    validateRepositoryPath(`paths.${name}`, paths[name], {
      optional: OPTIONAL_PATH_KEYS.has(name),
    });
  }
}

function validateToolMapping(name, value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw configError(`tools.${name} must be a mapping`);
  }

  for (const key of Object.keys(value)) {
    if (!TOOL_CONFIG_KEYS[name].has(key)) {
      throw configError(`tools.${name} has unknown key "${key}"`);
    }
  }

  if (value.enabled !== undefined && typeof value.enabled !== "boolean") {
    throw configError(`tools.${name}.enabled must be a boolean`);
  }

  if (name === "eslint" && value.maxOldSpaceSizeMb !== undefined) {
    const memoryLimit = value.maxOldSpaceSizeMb;
    if (
      memoryLimit !== null &&
      (!Number.isInteger(memoryLimit) ||
        memoryLimit < 256 ||
        memoryLimit > 16384)
    ) {
      throw configError(
        "tools.eslint.maxOldSpaceSizeMb must be null or an integer between 256 and 16384",
      );
    }
  }

  for (const field of ["project", "config", "directory"]) {
    if (value[field] !== undefined && value[field] !== null) {
      if (name === "knip" && field === "project" && value[field] === "auto") continue;
      validateRepositoryPath(`tools.${name}.${field}`, value[field]);
    }
  }

  if (value.projects !== undefined) {
    if (name !== "typecheck") {
      throw configError(`tools.${name}.projects is not supported`);
    }
    validateStringArray(`tools.${name}.projects`, value.projects);
    for (const [index, project] of value.projects.entries()) {
      validateRepositoryPath(`tools.${name}.projects[${index}]`, project);
    }
  }

  if (name === "typecheck" && value.enabled === true && Array.isArray(value.projects) && value.projects.length === 0) {
    throw configError("tools.typecheck.projects must list at least one project when typecheck is enabled. Declare the projects to check; disable the tool only when typechecking is deliberately managed elsewhere.");
  }

  if (name === "knip" && value.enabled === true && value.config === null) {
    throw configError("tools.knip.config must name a configuration file when Knip is enabled. Disable Knip only when dead-code analysis is deliberately managed elsewhere.");
  }

  if (value.format !== undefined && !["text", "json"].includes(value.format)) {
    throw configError("tools.output.format must be \"text\" or \"json\"");
  }
}

function validateTools(tools) {
  if (!tools || typeof tools !== "object" || Array.isArray(tools)) {
    throw configError("tools must be a mapping");
  }

  for (const key of Object.keys(tools)) {
    if (!TOOL_KEYS.has(key)) throw configError(`tools has unknown key "${key}"`);
    validateToolMapping(key, tools[key]);
  }
}

function validateTypescript(typescript) {
  if (!typescript || typeof typescript !== "object" || Array.isArray(typescript)) {
    throw configError("typescript must be a mapping");
  }
  for (const key of Object.keys(typescript)) {
    if (
      !new Set([
        "manifest",
        "defaultProjectFiles",
        "projects",
        "lintProject",
      ]).has(key)
    ) {
      throw configError(`typescript has unknown key "${key}"`);
    }
  }
  if (typescript.manifest !== undefined) {
    validateStringArray("typescript.manifest", typescript.manifest, {
      patterns: true,
    });
  }
  if (typescript.defaultProjectFiles !== undefined) {
    validateStringArray(
      "typescript.defaultProjectFiles",
      typescript.defaultProjectFiles,
      { patterns: true },
    );
  }
  if (typescript.projects !== undefined) {
    validateStringArray("typescript.projects", typescript.projects);
    for (const [index, project] of typescript.projects.entries()) {
      validateRepositoryPath(`typescript.projects[${index}]`, project);
    }
  }
  if (typescript.lintProject !== undefined) {
    validateRepositoryPath("typescript.lintProject", typescript.lintProject, {
      optional: true,
    });
  }
}

function validateTypeLocality(typeLocality) {
  if (
    !typeLocality ||
    typeof typeLocality !== "object" ||
    Array.isArray(typeLocality)
  ) {
    throw configError("typeLocality must be a mapping");
  }
  for (const key of Object.keys(typeLocality)) {
    if (key !== "ignoredPrefixes") {
      throw configError(`typeLocality has unknown key "${key}"`);
    }
  }
  if (typeLocality.ignoredPrefixes !== undefined) {
    validateStringArray(
      "typeLocality.ignoredPrefixes",
      typeLocality.ignoredPrefixes,
      { patterns: true },
    );
  }
}

function validateTesting(testing) {
  if (!testing || typeof testing !== "object" || Array.isArray(testing)) {
    throw configError("testing must be a mapping");
  }
  for (const key of Object.keys(testing)) {
    if (!TESTING_KEYS.has(key)) {
      throw configError(`testing has unknown key "${key}"`);
    }
  }
  if (testing.client !== undefined) normalizeClientTesting(testing.client);
  if (testing.packages !== undefined && testing.packages !== null) {
    if (!Array.isArray(testing.packages)) throw configError("testing.packages must be an array.");
    const packages = testing.packages.map(normalizePackageTesting);
    if (new Set(packages.map((entry) => entry.path)).size !== packages.length) throw configError("testing.packages paths must be unique.");
  }
  if (testing.roots !== undefined) {
    if (!Array.isArray(testing.roots)) {
      throw configError("testing.roots must be an array");
    }
    const seenPaths = new Set();
    for (const [index, root] of testing.roots.entries()) {
      if (!root || typeof root !== "object" || Array.isArray(root)) {
        throw configError(`testing.roots[${index}] must be a mapping`);
      }
      for (const key of Object.keys(root)) {
        if (!new Set(["path", "ownership"]).has(key)) {
          throw configError(
            `testing.roots[${index}] has unknown key "${key}"`,
          );
        }
      }
      const normalizedPath = validateRepositoryPath(
        `testing.roots[${index}].path`,
        root.path,
      );
      if (seenPaths.has(normalizedPath)) {
        throw configError(
          `testing.roots must not contain duplicate path "${normalizedPath}"`,
        );
      }
      seenPaths.add(normalizedPath);
      if (!new Set(["external", "mirrored"]).has(root.ownership)) {
        throw configError(
          `testing.roots[${index}].ownership must be "external" or "mirrored"`,
        );
      }
    }
  }
  for (const name of [
    "filePatterns",
    "externalPatterns",
    "supportPatterns",
  ]) {
    if (testing[name] !== undefined) {
      validateStringArray(`testing.${name}`, testing[name], { patterns: true });
    }
  }
}

export function validateRepositoryConfigValues(config) {
  if (!config || typeof config !== "object" || Array.isArray(config)) {
    throw configError("top-level value must be a mapping");
  }

  if (config.paths !== undefined) validatePaths(config.paths);
  if (config.applications !== undefined && config.applications !== null) {
    resolveApplicationPaths(config.applications, config.paths);
  }
  if (config.testing?.client !== undefined) throw configError("Client testing belongs to applications.<id>.testing. Declare the owning application and remove testing.client.");
  if (config.architecture !== undefined) normalizeArchitecture(config.architecture);
  if (config.scaffolding != null) normalizeScaffolding(config.scaffolding);
  if (config.alias !== undefined) {
    if (typeof config.alias !== "string" || config.alias.trim() === "") {
      throw configError("alias must be a non-empty string");
    }
  }
  if (config.ignores !== undefined) {
    validateStringArray("ignores", config.ignores, { patterns: true });
  }
  if (config.typescript !== undefined) validateTypescript(config.typescript);
  if (config.typeLocality !== undefined) {
    validateTypeLocality(config.typeLocality);
  }
  if (config.packagePolicy !== undefined) {
    try {
      normalizePackagePolicy(config.packagePolicy, config.paths?.packages ?? null);
    } catch (error) {
      throw configError(error.message);
    }
  }
  if (config.testing !== undefined) validateTesting(config.testing);
  if (config.tools !== undefined) validateTools(config.tools);
  if (config.rules !== undefined) normalizeRuleControls(config.rules);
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
    path.posix.normalize(pattern.trim().replaceAll("\\", "/")).replace(/^\.\//, ""),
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
  const clientPlan = testing.client === undefined ? null : resolveClientTesting(paths, testing.client);
  const packagePlans = (testing.packages ?? []).map((entry) => resolvePackageTesting(paths, entry));
  return {
    ...(testing.client === undefined ? {} : { client: normalizeClientTesting(testing.client) }),
    ...(testing.packages === undefined ? {} : { packages: testing.packages === null ? null : testing.packages.map(normalizePackageTesting) }),
    roots: [...testing.roots.filter((root) => normalizePathValue(root.path) !== clientPlan?.featureRoot),
      ...(clientPlan?.featureRoot ? [{ path: clientPlan.featureRoot, ownership: "mirrored" }] : []),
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

function mergeConfig(parsed, root, { discoverTools = true } = {}) {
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
        : discoverTools ? detectRepositoryLayout(root).knipDirectory : DEFAULT_CONFIG.tools.knip.directory,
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

/** Read the configured contract without interpreting an unsupported architecture. */
export function readRepositoryConfig(cwd = process.cwd()) {
  const directory = resolveRepositoryRoot(cwd);
  const candidate = path.join(directory, CONFIG_FILE_NAME);

  let source;
  try {
    source = fs.readFileSync(candidate, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return { directory, parsed: undefined };
    throw configError(`could not be read: ${error.message}`);
  }

  let parsed;
  try {
    parsed = parse(source) ?? {};
  } catch (error) {
    throw configError(`contains invalid YAML: ${error.message}`);
  }

  return { directory, parsed };
}

export function resolveRepositoryConfig(parsed, directory, options) {
  if (parsed === undefined) throw new ConfigurationContractError([{ field: ".repoatlas/config.yaml", code: "missing-configuration", message: "Repository configuration is missing; no checks have run.", hint: "Run repoatlas init to generate an explicit configuration, review the detected scopes, then run check." }]);
  assertExplicitRepositoryConfig(parsed);
  validateRepositoryConfigValues(parsed);
  return { ...mergeConfig(parsed, directory, options), root: directory };
}

export function loadConfig(cwd = process.cwd()) {
  const { directory, parsed } = readRepositoryConfig(cwd);
  return resolveRepositoryConfig(parsed, directory);
}
