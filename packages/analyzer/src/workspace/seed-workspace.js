import fs from "node:fs";
import path from "node:path";
import { stringify } from "yaml";

import { createReferenceArchitecture } from "#src/architecture/reference.js";
import { getArchitectureSeedPlan } from "#src/architecture/seed-plan.js";
import {
  createScaffoldConfig,
  createScaffoldEslintTsconfig,
} from "#src/workspace/repository-layout.js";
import { createScaffoldState } from "#src/workspace/scaffold-state.js";

const DEFAULT_PATHS = Object.freeze({
  source: "src",
  features: "src/features",
  packages: null,
  tests: null,
});

const EXTENSION_FILES = {
  ".repoatlas/README.md": `# Repository-specific RepoAtlas extension

This directory contains configuration and optional repository-owned checks.
The generated extension is intentionally empty; add rules only when the
repository has a concrete policy that the shared checks cannot express.
\n`,
  ".repoatlas/index.js": `// Keep repository-owned rules and checks here when the repository needs them.
export default {
  name: "repository-custom-rules",
  rules: {},
  checks: [],
};
`,
  ".repoatlas/package.json": `{
  "private": true,
  "type": "module"
}
`,
};

function normalizedRelativePath(value, field, { optional = false } = {}) {
  if (optional && value === null) return null;
  if (typeof value !== "string" || value.trim() === "") {
    throw new TypeError(`${field} must be a non-empty repository-relative path`);
  }
  const normalized = value.trim().replaceAll("\\", "/");
  if (
    normalized.startsWith("/") ||
    /^[A-Za-z]:\//.test(normalized) ||
    normalized.split("/").some((part) => !part || part === "." || part === "..")
  ) {
    throw new TypeError(`${field} must be a normalized path inside the repository`);
  }
  return normalized;
}

function assertPlainFeatureName(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value)) {
    throw new TypeError("featureName must be a single directory name without path separators");
  }
  return value;
}

function ensureRealDirectoryAncestors(root) {
  const absolute = path.resolve(root);
  const parsed = path.parse(absolute);
  let current = parsed.root;
  for (const part of absolute.slice(parsed.root.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    let stat;
    try {
      stat = fs.lstatSync(current);
    } catch (error) {
      if (error?.code === "ENOENT") {
        throw new Error(`Seed root does not exist: ${absolute}`);
      }
      throw error;
    }
    if (stat.isSymbolicLink()) {
      throw new Error(`Seed root contains a symbolic link: ${current}`);
    }
    if (!stat.isDirectory()) throw new Error(`Seed root is not a directory: ${current}`);
  }
  return absolute;
}

function pathParts(relativePath) {
  return relativePath.split("/").filter(Boolean);
}

function assertSafeTargetChain(root, relativePath) {
  let current = root;
  for (const part of pathParts(relativePath)) {
    current = path.join(current, part);
    let stat;
    try {
      stat = fs.lstatSync(current);
    } catch (error) {
      if (error?.code === "ENOENT") return;
      throw error;
    }
    if (stat.isSymbolicLink()) {
      throw new Error(`Seed target contains a symbolic link: ${current}`);
    }
  }
}

function createPackageJson() {
  return `${JSON.stringify(
    {
      name: "repoatlas-seeded-workspace",
      private: true,
      type: "module",
      scripts: { check: "repoatlas check" },
    },
    null,
    2,
  )}\n`;
}

function createTsconfig(paths) {
  const include = [
    `${paths.source}/**/*.ts`,
    `${paths.source}/**/*.tsx`,
    ...(paths.packages
      ? [
          `${paths.packages}/**/*.ts`,
          `${paths.packages}/**/*.tsx`,
          `${paths.packages}/**/*.mts`,
          `${paths.packages}/**/*.cts`,
        ]
      : []),
    ...(paths.tests ? [`${paths.tests}/**/*.ts`, `${paths.tests}/**/*.tsx`] : []),
  ];
  return `${JSON.stringify(
    {
      "$schema": "https://json.schemastore.org/tsconfig",
      compilerOptions: {
        target: "ES2022",
        module: "ESNext",
        moduleResolution: "Bundler",
        strict: true,
        noEmit: true,
        skipLibCheck: true,
        baseUrl: ".",
        paths: { "@/*": [`${paths.source}/*`] },
      },
      include,
      exclude: ["node_modules/**", "dist/**"],
    },
    null,
    2,
  )}\n`;
}

function createKnipConfig(paths, entrypoints) {
  const project = [
    `${paths.source}/**/*.{js,mjs,cjs,jsx,ts,tsx,mts,cts}`,
    ...(paths.packages
      ? [`${paths.packages}/**/*.{js,mjs,cjs,jsx,ts,tsx,mts,cts}`]
      : []),
    ...(paths.tests ? [`${paths.tests}/**/*.{js,mjs,cjs,jsx,ts,tsx,mts,cts}`] : []),
  ];
  return `${JSON.stringify(
    {
      "$schema": "https://unpkg.com/knip@6/schema.json",
      ignoreFiles: [".repoatlas/**"],
      project,
      entry: entrypoints,
      rules: {
        files: "warn",
        exports: "warn",
        types: "warn",
        enumMembers: "warn",
        duplicates: "warn",
        dependencies: "warn",
        devDependencies: "warn",
        cycles: "warn",
        unlisted: "error",
        unresolved: "error",
      },
    },
    null,
    2,
  )}\n`;
}

function createSeedFiles(reference, paths, selection) {
  const entrypoints = selection.entries.filter((entry) =>
    entry.reason.code === "feature-entrypoint",
  ).map((entry) => entry.path);
  const files = {
    ...EXTENSION_FILES,
    "package.json": createPackageJson(),
    "tsconfig.json": createTsconfig(paths),
    ".repoatlas/tsconfig.eslint.json": createScaffoldEslintTsconfig({
      source: paths.source,
      features: paths.features,
      packages: paths.packages,
      tests: paths.tests,
      testRoots: paths.tests ? [{ path: paths.tests, ownership: "mirrored" }] : [],
      primaryTsconfig: "tsconfig.json",
      typescriptManifest: [],
    }),
    ".repoatlas/knip.json": createKnipConfig(paths, entrypoints),
  };
  for (const entry of selection.entries) {
    if (entry.kind !== "file") continue;
    files[entry.path] = entry.reason.code === "feature-entrypoint"
      ? "// Export named symbols here when the feature has a real public API.\n" : "";
  }

  const configLayout = {
    source: paths.source,
    frontendRoot: ".",
    features: paths.features,
    packages: paths.packages,
    tests: paths.tests,
    testRoots: paths.tests ? [{ path: paths.tests, ownership: "mirrored" }] : [],
    primaryTsconfig: "tsconfig.json",
    usesFallbackTsconfig: false,
    frontendProjects: ["tsconfig.json"],
    typescriptProjects: ["tsconfig.json"],
    typescriptManifest: [
      `${paths.source}/**/*.ts`,
      `${paths.source}/**/*.tsx`,
      ...(paths.packages ? [`${paths.packages}/**/*.ts`, `${paths.packages}/**/*.tsx`] : []),
      ...(paths.tests ? [`${paths.tests}/**/*.ts`, `${paths.tests}/**/*.tsx`] : []),
    ],
    knipDirectory: null,
    unmanagedScopes: [],
  };
  files[".repoatlas/config.yaml"] =
    `${createScaffoldConfig(configLayout)}\n${stringify({ architecture: reference.architecture })}`;
  files[".repoatlas/sync-state.json"] = `${JSON.stringify(
    createScaffoldState({
      "config.yaml": files[".repoatlas/config.yaml"],
      "knip.json": files[".repoatlas/knip.json"],
      "tsconfig.eslint.json": files[".repoatlas/tsconfig.eslint.json"],
    }),
    null,
    2,
  )}\n`;
  return files;
}

function createDirectoryMarkers(reference, selection, plannedFiles) {
  const nodes = new Map(reference.nodes.map((node) => [node.path, node]));
  const directories = selection.entries.filter((entry) => entry.kind === "directory").map((entry) => entry.path);
  const filePaths = new Set(Object.keys(plannedFiles));
  const childDirectories = new Set();
  for (const directory of directories) {
    const parent = path.posix.dirname(directory);
    if (parent !== ".") childDirectories.add(parent);
  }
  for (const file of filePaths) {
    const parent = path.posix.dirname(file);
    if (parent !== ".") childDirectories.add(parent);
  }
  for (const directory of directories) {
    if (childDirectories.has(directory)) continue;
    const node = nodes.get(directory);
    const comments = [node.role, node.description]
      .flatMap((value) => String(value).split(/\r?\n/))
      .map((line) => `# ${line.trim()}`)
      .join("\n");
    plannedFiles[`${node.path}/.gitkeep`] = `${comments}\n`;
  }
  return directories;
}

function planSeed(root, options) {
  const rootPath = ensureRealDirectoryAncestors(root);
  const suppliedPaths = options.paths ?? {};
  if (!suppliedPaths || typeof suppliedPaths !== "object" || Array.isArray(suppliedPaths)) {
    throw new TypeError("paths must be a mapping of source, features, packages and tests paths");
  }
  for (const key of Object.keys(suppliedPaths)) {
    if (!Object.hasOwn(DEFAULT_PATHS, key)) {
      throw new TypeError(`paths has unknown key "${key}"`);
    }
  }
  const paths = {
    ...DEFAULT_PATHS,
    ...suppliedPaths,
  };
  for (const key of ["source", "features"]) {
    paths[key] = normalizedRelativePath(paths[key], `paths.${key}`);
  }
  for (const key of ["packages", "tests"]) {
    paths[key] = normalizedRelativePath(paths[key], `paths.${key}`, { optional: true });
  }
  const featureName = assertPlainFeatureName(options.featureName ?? "example");
  const reference = createReferenceArchitecture({
    architecture: options.architecture ?? {},
    paths,
    featureName,
  });
  const selection = getArchitectureSeedPlan(reference, { includeRoots: ["packages", "tests"].filter((role) => paths[role]) });
  const files = createSeedFiles(reference, paths, selection);
  const directories = createDirectoryMarkers(reference, selection, files);
  directories.push(".repoatlas");

  const allDirectories = new Set(directories);
  for (const file of Object.keys(files)) {
    let parent = path.posix.dirname(file);
    while (parent !== ".") {
      allDirectories.add(parent);
      parent = path.posix.dirname(parent);
    }
  }

  // Check the complete target graph before making any directory or file.
  const directoryList = [...allDirectories].sort((left, right) =>
    left.split("/").length - right.split("/").length || left.localeCompare(right),
  );
  const fileList = Object.keys(files).sort();
  const fileSet = new Set(fileList);
  for (const directory of directoryList) {
    if (fileSet.has(directory)) {
      throw new Error(`Seed path is both a file and a directory: ${directory}`);
    }
    assertSafeTargetChain(rootPath, directory);
    const absolute = path.join(rootPath, ...pathParts(directory));
    try {
      const stat = fs.lstatSync(absolute);
      if (!stat.isDirectory()) throw new Error(`Seed directory conflicts with an existing file: ${directory}`);
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
  }

  const plannedFiles = [];
  const unchangedFiles = [];
  for (const file of fileList) {
    assertSafeTargetChain(rootPath, file);
    const absolute = path.join(rootPath, ...pathParts(file));
    let stat;
    try {
      stat = fs.lstatSync(absolute);
    } catch (error) {
      if (error?.code === "ENOENT") {
        plannedFiles.push(file);
        continue;
      }
      throw error;
    }
    if (!stat.isFile()) throw new Error(`Seed file conflicts with an existing directory or special file: ${file}`);
    if (fs.readFileSync(absolute, "utf8") !== files[file]) {
      throw new Error(`Seed file already exists with different content: ${file}`);
    }
    unchangedFiles.push(file);
  }

  const newDirectories = directoryList.filter((directory) => {
    try {
      fs.lstatSync(path.join(rootPath, ...pathParts(directory)));
      return false;
    } catch (error) {
      if (error?.code === "ENOENT") return true;
      throw error;
    }
  });
  const selectedByPath = new Map(selection.entries.map((entry) => [entry.path, entry]));
  const entries = [
    ...newDirectories.map((directory) => ({ path: directory, kind: "directory" })),
    ...plannedFiles.map((file) => ({ path: file, kind: "file" })),
  ].map((entry) => {
    const selected = selectedByPath.get(entry.path);
    if (selected) return selected;
    const parent = path.posix.dirname(entry.path);
    const marker = path.posix.basename(entry.path) === ".gitkeep";
    const reason = marker
      ? { code: "directory-marker", message: `Keep the selected empty directory "${parent}" in version control.` }
      : entry.kind === "directory" && entry.path !== ".repoatlas"
        ? { code: "parent-directory", message: "Parent directory needed by a selected seed item." }
        : { code: "tooling", message: "RepoAtlas configuration or analysis tooling for the new repository." };
    return { ...entry, reason, provenance: marker ? selectedByPath.get(parent)?.provenance ?? [] : [] };
  });
  return {
    root: rootPath,
    files,
    directories: newDirectories,
    plannedFiles,
    unchangedFiles,
    architecture: reference.architecture,
    entries,
  };
}

/** Create a new RepoAtlas reference workspace after preflighting every target. */
export function seedWorkspace(root = process.cwd(), { dryRun = false, architecture = {}, paths = {}, featureName = "example" } = {}) {
  const plan = planSeed(root, { architecture, paths, featureName });
  if (dryRun) {
    return {
      apiVersion: "repoatlas.seed/v1",
      dryRun: true,
      root: plan.root,
      files: plan.plannedFiles,
      directories: plan.directories,
      unchanged: plan.unchangedFiles,
      architecture: plan.architecture,
      entries: plan.entries,
    };
  }

  const createdDirectories = [];
  const createdFiles = [];
  try {
    for (const directory of plan.directories) {
      const absolute = path.join(plan.root, ...pathParts(directory));
      fs.mkdirSync(absolute);
      createdDirectories.push(absolute);
    }
    for (const file of plan.plannedFiles) {
      assertSafeTargetChain(plan.root, file);
      const absolute = path.join(plan.root, ...pathParts(file));
      fs.writeFileSync(absolute, plan.files[file], { encoding: "utf8", flag: "wx" });
      createdFiles.push(absolute);
    }
  } catch (error) {
    for (const file of createdFiles.reverse()) fs.rmSync(file, { force: true });
    for (const directory of createdDirectories.reverse()) fs.rmdirSync(directory);
    throw error;
  }
  return {
    apiVersion: "repoatlas.seed/v1",
    dryRun: false,
    root: plan.root,
    files: plan.plannedFiles,
    directories: plan.directories,
    unchanged: plan.unchangedFiles,
    architecture: plan.architecture,
    entries: plan.entries,
  };
}
