import fs from "node:fs";
import path from "node:path";

import { parse } from "yaml";

const CONFIG_FILE_NAME = "repoatlas-lint.config.yaml";

const STANDARD_IGNORES = [
  "coverage/**",
  "dist/**",
  "external_repos/**",
  "_context/**",
  "node_modules/**",
  "playwright-report/**",
  "test-results/**",
];

const TS_MANIFEST = [
  "src/**/*.ts",
  "src/**/*.tsx",
  "packages/**/*.ts",
  "packages/**/*.tsx",
  "scripts/**/*.mts",
  "test/**/*.test.ts",
  "test/**/*.test.tsx",
  "test/types/**/*.ts",
  "test/fixtures/goldenProject.ts",
];

const DEFAULT_PROJECT_FILES = [
  "test/projectSchema.test.ts",
  "test/migrateProject.test.ts",
  "test/projectDocumentContract.test.ts",
  "test/trackBinding.test.ts",
  "test/typescriptMigrationScope.test.ts",
  "test/fixtures/goldenProject.ts",
  "test/domain/animationTransport.test.ts",
  "test/export/exportAreaPresets.test.ts",
  "test/domain/animationTargets.test.ts",
  "test/domain/editorModeFeedback.test.ts",
  "test/layers/buildLibraryTree.test.ts",
  "test/modularSpriteProcessor.test.ts",
  "test/modularSpriteGrouping.test.ts",
  "test/modularSpriteWizardState.test.ts",
  "test/modularSpriteFinalize.test.ts",
  "test/modularSpriteProjectSchema.test.ts",
  "test/modularSpriteSchema.test.ts",
  "test/runtime/pathConstraint.test.ts",
  "test/runtime/physicsRig.test.ts",
  "test/runtime/skin.test.ts",
  "test/timeline/timelineTime.test.ts",
];

export const DEFAULT_CONFIG = {
  paths: {
    source: "src",
    features: "src/features",
    packages: "packages",
    tests: "test",
    tsconfig: "tsconfig.json",
  },
  alias: "@",
  ignores: STANDARD_IGNORES,
  typescript: {
    manifest: TS_MANIFEST,
    defaultProjectFiles: DEFAULT_PROJECT_FILES,
  },
  repoSpecific: {
    preset: "none",
  },
  typeLocality: {
    ignoredPrefixes: ["src/io/live2d/", "packages/adapters/live2d/"],
  },
};

function cloneDefaults(root = process.cwd()) {
  return {
    root: path.resolve(root),
    paths: { ...DEFAULT_CONFIG.paths },
    alias: DEFAULT_CONFIG.alias,
    ignores: [...DEFAULT_CONFIG.ignores],
    typescript: {
      manifest: [...DEFAULT_CONFIG.typescript.manifest],
      defaultProjectFiles: [...DEFAULT_CONFIG.typescript.defaultProjectFiles],
    },
    repoSpecific: { ...DEFAULT_CONFIG.repoSpecific },
    typeLocality: {
      ignoredPrefixes: [...DEFAULT_CONFIG.typeLocality.ignoredPrefixes],
    },
  };
}

function configError(message) {
  return new Error(`${CONFIG_FILE_NAME}: ${message}`);
}

function validatePaths(paths) {
  if (!paths || typeof paths !== "object" || Array.isArray(paths)) {
    throw configError("paths must be a mapping of path names to strings");
  }

  for (const [name, value] of Object.entries(paths)) {
    if (typeof value !== "string" || value.trim() === "") {
      throw configError(`paths.${name} must be a non-empty string`);
    }
  }
}

function validateConfig(config) {
  if (!config || typeof config !== "object" || Array.isArray(config)) {
    throw configError("top-level value must be a mapping");
  }

  if (config.paths !== undefined) validatePaths(config.paths);

  if (
    config.repoSpecific !== undefined &&
    (!config.repoSpecific ||
      typeof config.repoSpecific !== "object" ||
      Array.isArray(config.repoSpecific))
  ) {
    throw configError("repoSpecific must be a mapping");
  }

  const preset = config.repoSpecific?.preset ?? "none";
  if (preset !== "none" && preset !== "kukla2d") {
    throw configError(
      'repoSpecific.preset must be either "none" or "kukla2d"',
    );
  }
}

function mergeConfig(parsed) {
  return {
    ...cloneDefaults(),
    ...parsed,
    paths: { ...DEFAULT_CONFIG.paths, ...parsed.paths },
    ignores: parsed.ignores ?? [...DEFAULT_CONFIG.ignores],
    typescript: {
      ...DEFAULT_CONFIG.typescript,
      ...parsed.typescript,
      manifest:
        parsed.typescript?.manifest ?? [...DEFAULT_CONFIG.typescript.manifest],
      defaultProjectFiles:
        parsed.typescript?.defaultProjectFiles ??
        [...DEFAULT_CONFIG.typescript.defaultProjectFiles],
    },
    repoSpecific: {
      ...DEFAULT_CONFIG.repoSpecific,
      ...parsed.repoSpecific,
    },
    typeLocality: {
      ...DEFAULT_CONFIG.typeLocality,
      ...parsed.typeLocality,
      ignoredPrefixes:
        parsed.typeLocality?.ignoredPrefixes ??
        [...DEFAULT_CONFIG.typeLocality.ignoredPrefixes],
    },
  };
}

export function loadConfig(cwd = process.cwd()) {
  let directory = path.resolve(cwd);
  let configPath;
  while (true) {
    const candidate = path.join(directory, CONFIG_FILE_NAME);
    if (fs.existsSync(candidate)) {
      configPath = candidate;
      break;
    }
    const parent = path.dirname(directory);
    if (parent === directory) break;
    directory = parent;
  }

  let source;
  if (!configPath) return cloneDefaults(cwd);
  try {
    source = fs.readFileSync(configPath, "utf8");
  } catch (error) {
    throw configError(`could not be read: ${error.message}`);
  }

  let parsed;
  try {
    parsed = parse(source) ?? {};
  } catch (error) {
    throw configError(`contains invalid YAML: ${error.message}`);
  }

  validateConfig(parsed);
  return { ...mergeConfig(parsed), root: path.dirname(configPath) };
}

export { CONFIG_FILE_NAME };
