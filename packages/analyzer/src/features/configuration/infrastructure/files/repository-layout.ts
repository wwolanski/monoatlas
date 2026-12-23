import fs from "node:fs";
import path from "node:path";

import ts from "typescript";

import { readPackageManifest, scanPackageInventory } from "#src/features/repository/observations.js";
import { observeRepositorySelection } from "#src/features/repository/selection.js";
import type { RepositorySelection } from "#src/features/repository/selection.js";
import { matchesWorkspace, resolveWorkspacePatterns } from "#src/features/repository/workspace.js";

type Visibility = (file: string) => boolean;
interface LayoutOptions {
  paths?: { source?: string; features?: string | null; packages?: string | null; tests?: string | null; tsconfig?: string | null };
  managedWorkspaceRoots?: readonly string[];
  visiblePath?: Visibility;
  selection?: RepositorySelection;
  workspacePatterns?: readonly string[];
}

interface RepositoryLayout {
  source: string;
  frontendRoot: string;
  features: string | null | undefined;
  packages: string | null | undefined;
  tests: string | null | undefined;
  testRoots: { path: string; ownership: "external" | "mirrored" }[];
  knipDirectory: string | null;
  typeRoots: string[];
  types: string[];
  primaryTsconfig: string;
  usesFallbackTsconfig: boolean;
  frontendProjects: string[];
  typescriptProjects: string[];
  typescriptManifest: string[];
  workspacePatterns: readonly string[];
  workspaceDirectories: string[];
  unmanagedScopes: string[];
}

const MONOATLAS_TSCONFIG = ".monoatlas/tsconfig.json";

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

function isDirectory(root: string, relativePath: string) {
  try {
    return fs.statSync(path.join(root, relativePath)).isDirectory();
  } catch {
    return false;
  }
}

function isFile(root: string, relativePath: string) {
  try {
    return fs.statSync(path.join(root, relativePath)).isFile();
  } catch {
    return false;
  }
}

function firstDirectory(root: string, candidates: readonly string[], visiblePath?: Visibility) {
  return candidates.find((candidate) => (!visiblePath || visiblePath(candidate)) && isDirectory(root, candidate)) ?? null;
}

function detectSourceDirectory(root: string, workspaceDirectories: readonly string[], visiblePath?: Visibility) {
  const workspaceCandidates = workspaceDirectories
    .flatMap((directory) => ["src", "app", "source"].map((leaf) => path.posix.join(directory, leaf)));
  const existing = unique([...SOURCE_CANDIDATES, ...workspaceCandidates]).filter((candidate) =>
    (!visiblePath || visiblePath(candidate)) && isDirectory(root, candidate),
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
      const hasReact = Object.hasOwn(dependencies, "react");
      const namedFrontend = ["client", "frontend", "web", "www"].includes(path.posix.basename(owner));
      return {
        candidate,
        score: (hasReact ? 100 : 0) + (namedFrontend ? 25 : 0) - index,
      };
    })
    .sort((left, right) => right.score - left.score)[0].candidate;
}

function unique(values: readonly (string | null)[]) {
  return [...new Set(values.filter((value): value is string => Boolean(value)))];
}

function isMapping(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readJsonFile(filePath: string) {
  try {
    const manifest: unknown = JSON.parse(fs.readFileSync(filePath, "utf8"));
    if (!isMapping(manifest)) return null;
    return {
      dependencies: isMapping(manifest.dependencies) ? manifest.dependencies : {},
      devDependencies: isMapping(manifest.devDependencies) ? manifest.devDependencies : {},
    };
  } catch {
    return null;
  }
}

function packageWorkspacePatterns(root: string) {
  const manifestPath = path.join(root, "package.json");
  if (!fs.existsSync(manifestPath)) return [];
  const manifest = readPackageManifest({ relative: ".", manifestPath });
  const { patterns, issue } = resolveWorkspacePatterns(root, manifest);
  if (issue) throw new TypeError(`${issue.field}: ${issue.message}`);
  return patterns;
}

export function workspacePackageDirectories(root: string, patterns: readonly string[], visiblePath: Visibility | undefined, selection?: RepositorySelection): string[] {
  const found = new Set<string>();
  const scopes = new Set<string>();
  for (const pattern of patterns) {
    if (pattern.startsWith("!") || path.posix.isAbsolute(pattern)) continue;
    const parts = pattern.split("/");
    if (parts.includes("..")) continue;
    const wildcard = parts.findIndex((part) => /[?*\u005B{(]/.test(part));
    scopes.add(parts.slice(0, wildcard === -1 ? parts.length : wildcard).join("/") || ".");
  }
  for (const scope of scopes) {
    const inventory = scanPackageInventory(root, { scope, visiblePath, selection });
    for (const packageEntry of inventory.packages) {
      if (packageEntry.relative === "." || found.has(packageEntry.relative) ||
          !matchesWorkspace(packageEntry.relative, patterns)) continue;
      readPackageManifest(packageEntry);
      found.add(packageEntry.relative);
    }
  }
  return [...found].sort();
}

function tsconfigFilesInDirectory(root: string, directory: string, visiblePath: Visibility | undefined) {
  try {
    return fs
      .readdirSync(path.join(root, directory), { withFileTypes: true })
      .filter(
        (entry) =>
          entry.isFile() &&
          TSCONFIG_NAME.test(entry.name) &&
          (!visiblePath || visiblePath(path.posix.join(directory, entry.name))) &&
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

function collectPackageTsconfigs(root: string, packagesDirectory: string | null | undefined, visiblePath: Visibility | undefined, selection?: RepositorySelection) {
  if (!packagesDirectory) return [];
  const inventory = scanPackageInventory(root, { scope: packagesDirectory, visiblePath, selection });
  return unique(inventory.directories.flatMap((directory) =>
    tsconfigFilesInDirectory(root, directory, visiblePath),
  )).sort();
}

function patternsFromTsconfigs(root: string, projects: readonly string[]) {
  const patterns = [];
  for (const project of projects) {
    const filePath = path.join(root, project);
    try {
      const parsed = ts.parseConfigFileTextToJson(
        filePath,
        fs.readFileSync(filePath, "utf8"),
      );
      const config: unknown = parsed.config;
      if (parsed.error || !isMapping(config) || !Array.isArray(config.include)) continue;
      const directory = path.posix.dirname(project);
      for (const include of config.include) {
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

function testDirectoryCandidates(source: string) {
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

function childDirectoryNames(root: string, relativePath: string) {
  try {
    return fs
      .readdirSync(path.join(root, relativePath), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
  } catch {
    return [];
  }
}

function mirrorsFeatures(root: string, testRoot: string, featureNames: ReadonlySet<string>) {
  if (featureNames.size === 0) return false;
  return childDirectoryNames(root, testRoot).some((name) =>
    featureNames.has(name),
  );
}

function detectTestRoots(root: string, features: string | null | undefined, candidates: readonly string[]) {
  const featureNames = new Set(
    features ? childDirectoryNames(root, features) : [],
  );
  const result: { path: string; ownership: "external" | "mirrored" }[] = [];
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

function packageDirectoryCandidates(source: string) {
  if (source === ".") return ["."];
  const parent = path.posix.dirname(source);
  return unique([".", parent === "." ? source : parent, source]);
}

function detectPackageDirectories(root: string, source: string) {
  return packageDirectoryCandidates(source).filter((directory) =>
    isFile(root, path.posix.join(directory, "package.json")),
  );
}

function typeRootsForPackages(packageDirectories: readonly string[]) {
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

function typeNameFromPackage(packageName: string) {
  if (!packageName.startsWith("@types/")) return null;
  return packageName.slice("@types/".length).replace("__", "/");
}

function typesForPackages(root: string, packageDirectories: readonly string[]) {
  const types: (string | null)[] = [];
  for (const directory of packageDirectories) {
    const manifestPath = path.join(root, directory, "package.json");
    const manifest = readPackageManifest({ relative: directory, manifestPath });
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

    const tsconfigPath = path.join(root, directory, "tsconfig.json");
    try {
      const parsed = ts.parseConfigFileTextToJson(
        tsconfigPath,
        fs.readFileSync(tsconfigPath, "utf8"),
      );
      const config: unknown = parsed.config;
      if (!parsed.error && isMapping(config) && isMapping(config.compilerOptions) && Array.isArray(config.compilerOptions.types)) {
        for (const name of config.compilerOptions.types) if (typeof name === "string") types.push(name);
      }
    } catch {
      // A package does not need its own tsconfig. The MonoAtlas project is
      // generated independently when this optional hint is unavailable.
    }
  }
  return unique(types);
}

function sourcePackageDirectory(source: string, packageDirectories: readonly string[]) {
  if (source === ".") return null;
  return (
    [...packageDirectories]
      .filter((directory) => directory !== ".")
      .sort((left, right) => right.length - left.length)[0] ?? null
  );
}

export function detectRepositoryLayoutWith(useWorkspacePackageDirectories: typeof workspacePackageDirectories, root: string, { paths = {}, managedWorkspaceRoots, visiblePath, selection: providedSelection,
  workspacePatterns = packageWorkspacePatterns(root) }: LayoutOptions = {}): RepositoryLayout {
  const selection = providedSelection ?? observeRepositorySelection(root);
  const automaticVisibility: Visibility = (candidate) => selection.classify(candidate, { directory: isDirectory(root, candidate) }).visible;
  const selectedVisibility: Visibility = (candidate) => (!visiblePath || visiblePath(candidate)) && automaticVisibility(candidate);
  const workspaceDirectories = useWorkspacePackageDirectories(root, workspacePatterns, visiblePath, selection);
  const source = paths.source ?? detectSourceDirectory(root, workspaceDirectories, selectedVisibility);
  const frontendRoot = source === "." ? "." : path.posix.dirname(source);
  const features = Object.hasOwn(paths, "features") ? paths.features : firstDirectory(
    root,
    unique([
      source === "." ? "features" : `${source}/features`,
      "features",
    ]),
    selectedVisibility,
  );
  const packages = Object.hasOwn(paths, "packages") ? paths.packages : firstDirectory(root, ["packages", "shared", "libs"], selectedVisibility);
  const testCandidates = testDirectoryCandidates(source);
  const tests = Object.hasOwn(paths, "tests") ? paths.tests : firstDirectory(root, testCandidates, selectedVisibility);
  const testRoots = detectTestRoots(root, features, testCandidates.filter(selectedVisibility));
  const packageDirectories = detectPackageDirectories(root, source);
  const configuredTsconfig =
    typeof paths.tsconfig === "string"
      ? path.posix.normalize(paths.tsconfig.replaceAll("\\", "/"))
      : null;
  const hasExistingConfiguredTsconfig =
    configuredTsconfig !== null &&
    configuredTsconfig !== MONOATLAS_TSCONFIG &&
    isFile(root, configuredTsconfig);
  const configuredProjectDirectory = hasExistingConfiguredTsconfig
    ? path.posix.dirname(configuredTsconfig)
    : null;
  const sourceProjects = unique([
    ...(hasExistingConfiguredTsconfig ? [configuredTsconfig] : []),
    ...tsconfigFilesInDirectory(root, frontendRoot, selectedVisibility),
    ...(configuredProjectDirectory === null
      ? []
      : tsconfigFilesInDirectory(root, configuredProjectDirectory, selectedVisibility)),
  ]);
  const usesFallbackTsconfig = sourceProjects.length === 0;
  const frontendProjects = unique([
    ...(usesFallbackTsconfig ? [MONOATLAS_TSCONFIG] : sourceProjects),
    ...testRoots.flatMap((testRoot) =>
      tsconfigFilesInDirectory(root, testRoot.path, selectedVisibility),
    ),
  ]);
  const packageProjects = managedWorkspaceRoots === undefined
    ? collectPackageTsconfigs(root, packages, selectedVisibility, selection)
    : unique(managedWorkspaceRoots.flatMap((workspaceRoot) =>
      tsconfigFilesInDirectory(root, workspaceRoot, selectedVisibility),
    )).sort();
  const typescriptProjects = unique([...frontendProjects, ...packageProjects]);
  const primaryTsconfig = hasExistingConfiguredTsconfig
    ? configuredTsconfig
    : sourceProjects[0] ?? MONOATLAS_TSCONFIG;
  const unmanagedScopes = UNMANAGED_SCOPE_CANDIDATES.filter((candidate) =>
    selectedVisibility(candidate) && isDirectory(root, candidate),
  ).filter((candidate) => candidate !== frontendRoot && !managedWorkspaceRoots?.includes(candidate));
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
