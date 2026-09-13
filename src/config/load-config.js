import fs from "node:fs";
import path from "node:path";

import { parse } from "yaml";

import { normalizeRuleControls } from "./rule-controls.js";

const CONFIG_FILE_NAME = ".repoatlas/config.yaml";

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
];

const DEFAULT_PROJECT_FILES = [];

const DEFAULT_TOOLS = {
  eslint: { enabled: true },
  typecheck: { enabled: true, project: "tsconfig.json" },
  knip: { enabled: true, config: ".repoatlas/knip.json" },
  output: { format: "text" },
};

const TOOL_KEYS = new Set(["eslint", "typecheck", "knip", "output"]);
const TOOL_CONFIG_KEYS = {
  eslint: new Set(["enabled"]),
  typecheck: new Set(["enabled", "project"]),
  knip: new Set(["enabled", "config"]),
  output: new Set(["format"]),
};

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
  typeLocality: {
    ignoredPrefixes: [],
  },
  tools: DEFAULT_TOOLS,
  rules: {},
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
    typeLocality: {
      ignoredPrefixes: [...DEFAULT_CONFIG.typeLocality.ignoredPrefixes],
    },
    tools: {
      eslint: { ...DEFAULT_CONFIG.tools.eslint },
      typecheck: { ...DEFAULT_CONFIG.tools.typecheck },
      knip: { ...DEFAULT_CONFIG.tools.knip },
      output: { ...DEFAULT_CONFIG.tools.output },
    },
    rules: {},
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

  for (const field of ["project", "config"]) {
    if (value[field] !== undefined &&
        (typeof value[field] !== "string" || value[field].trim() === "")) {
      throw configError(`tools.${name}.${field} must be a non-empty string`);
    }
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

function validateConfig(config) {
  if (!config || typeof config !== "object" || Array.isArray(config)) {
    throw configError("top-level value must be a mapping");
  }

  if (config.paths !== undefined) validatePaths(config.paths);
  if (config.tools !== undefined) validateTools(config.tools);
  if (config.rules !== undefined) normalizeRuleControls(config.rules);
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
    typeLocality: {
      ...DEFAULT_CONFIG.typeLocality,
      ...parsed.typeLocality,
      ignoredPrefixes:
        parsed.typeLocality?.ignoredPrefixes ??
        [...DEFAULT_CONFIG.typeLocality.ignoredPrefixes],
    },
    tools: {
      eslint: {
        ...DEFAULT_CONFIG.tools.eslint,
        ...(parsed.tools?.eslint ?? {}),
      },
      typecheck: {
        ...DEFAULT_CONFIG.tools.typecheck,
        ...(parsed.tools?.typecheck ?? {}),
      },
      knip: {
        ...DEFAULT_CONFIG.tools.knip,
        ...(parsed.tools?.knip ?? {}),
      },
      output: {
        ...DEFAULT_CONFIG.tools.output,
        ...(parsed.tools?.output ?? {}),
      },
    },
    rules: normalizeRuleControls(parsed.rules ?? {}),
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
  return { ...mergeConfig(parsed), root: directory };
}

export { CONFIG_FILE_NAME };
