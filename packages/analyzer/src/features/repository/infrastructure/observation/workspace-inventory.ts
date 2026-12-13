import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { minimatch } from "minimatch";
import semver from "semver";

import type { RepositoryModel, RepositoryOwner, RepositoryPackage, TestingSystemModel } from "#src/features/architecture/index.js";
import { resolvePackageRoles, resolveRepositoryOwner, resolveTestingSystem } from "#src/features/architecture/index.js";
import { matchesPathGlob } from "#src/features/architecture/primitives.js";
import { CONFIG_DIRECTORY, CONFIG_FILE_NAME } from "#src/features/configuration/index.js";
import { rootToolingConfigGlob } from "#src/features/repository/domain/workspace-tool-contract.js";
import type { Manifest } from "#src/features/repository/infrastructure/observation/package-inventory.js";
import { testFilePatterns } from "#src/features/repository/infrastructure/observation/test-policy.js";
import { collectTestingInventory } from "#src/features/repository/infrastructure/observation/testing-system-inventory.js";
import { matchesWorkspace, resolveWorkspacePatterns } from "#src/features/repository/infrastructure/observation/workspace-patterns.js";

interface Issue { field: string | null; code: string; message: string }
interface WalkOptions {
  visiblePath?: (relative: string) => boolean;
  requiredAncestors?: Set<string>;
  requiredPaths?: Set<string>;
  requiredPatterns?: string[];
  declaredAncestors?: Set<string>;
  filterIgnoredFiles?: boolean;
  ignorePatterns?: readonly string[];
}
interface FingerprintConfig {
  workspaces?: RepositoryModel["workspaces"];
  tooling?: {
    ignores?: readonly string[];
    tools?: { knip?: {config?: string | null}; typecheck?: { projects?: readonly string[]; project?: string } };
    typescript?: {projects?: readonly string[]; lintProject?: string | null};
  };
}
interface InventoryOptions {
  root: string;
  config: {
    model: RepositoryModel;
    workspaces: RepositoryModel["workspaces"];
    testingSystem?: RepositoryModel["testingSystem"];
    tooling: { ignores: readonly string[]; paths?: Parameters<typeof testFilePatterns>[0]; testing?: Parameters<typeof testFilePatterns>[1] };
  };
  visiblePath?: WalkOptions["visiblePath"];
  cacheDirectory?: string;
  observeScript?: (filename: string, fingerprint: string) => void;
}

export interface WorkspaceNode {
  id: string;
  workspaceId: string;
  root: string;
  manifestPath: string | null;
  manifest: Manifest;
  managed: boolean;
  owner: RepositoryOwner | null;
  technical?: boolean;
  language?: string;
  profile?: RepositoryModel["applications"][number]["profile"] | null;
  sourceRoot?: string | null;
  capabilities?: RepositoryPackage["capabilities"];
  packagePolicy: RepositoryPackage["policy"] | null;
  observedRoles?: Readonly<Record<string, string>>;
  packageContract?: RepositoryPackage["contract"] | null;
  toolingEntries?: readonly string[];
}
type Host = "browser" | "node";
interface WorkspaceFile {
  path: string; workspaceId: string; owner: RepositoryOwner | null; role?: string | null;
  toolingConfig: boolean; testOnly: boolean; executesTypeScript?: boolean; host: Host; hosts?: Host[];
}
interface TestFile {
  path: string; executable?: boolean; assignedSuites?: readonly string[];
  role: string; roleOrigin?: string; owner?: string | null;
}
export interface WorkspaceInventory {
  apiVersion: "monoatlas.workspace-inventory/v1";
  root: string;
  manager: { name: string; declaration: string | null; lockfiles: string[] };
  nodes: WorkspaceNode[];
  issues: Issue[];
  files: WorkspaceFile[];
  excluded: { path: string; reason: string; workspaceId: string | null }[];
  assetFiles?: string[];
  directories?: string[];
  testingFiles?: Map<string, TestFile>;
  testSyntaxCache?: object;
}




const omittedDirectories = new Set(["node_modules", ".git", ".codegraph", "dist", "build", "coverage", ".cache", ".vite"]);
const neverTraverseDirectories = new Set(["node_modules", ".git", ".codegraph"]);
const sourcePattern = /\.(?:[cm]?[jt]sx?)$/;
const inside = (parent: string, child: string) => parent === "." || parent === child || child.startsWith(`${parent}/`);
const localTarballPattern = /\.(?:tgz|tar\.gz)$/i;
const lockfileNames = new Set(["package-lock.json", "npm-shrinkwrap.json", "pnpm-lock.yaml", "yarn.lock"]);
export const repositoryPath = (root: string, filename: string): string => path.relative(root, filename).split(path.sep).join("/") || ".";

function matchesIgnore(filename: string, patterns: readonly string[]) {
  const probe = `${filename}/__monoatlas_ignore_probe__`;
  return patterns.some((pattern) => matchesPathGlob(filename, pattern) || matchesPathGlob(probe, pattern));
}

function ignoredPath(filename: string, patterns: readonly string[]) {
  let current = filename.replace(/\/$/, "");
  while (current && current !== ".") {
    if (matchesIgnore(current, patterns)) return true;
    current = path.posix.dirname(current);
  }
  return false;
}

function ancestors(paths: Iterable<string>) {
  const result = new Set(["."]);
  for (let filename of paths) {
    while (!result.has(filename)) {
      result.add(filename);
      filename = path.posix.dirname(filename);
    }
  }
  return result;
}

function mayMatchBelow(directory: string, pattern: string) {
  if (pattern.startsWith("!")) return false;
  const prefix = pattern.split(/[*!?[]/, 1)[0].replace(/\/$/, "");
  if (!prefix) return true;
  return inside(directory, prefix) || inside(prefix, directory);
}

function readManifest(root: string, filename: string, issues: Issue[]): Manifest {
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(root, filename), "utf8")) as Manifest;
    if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) throw new Error("Expected a JSON object.");
    return manifest;
  } catch (error) {
    issues.push({ field: filename, code: "manifest-error", message: (error instanceof Error ? error.message : String(error)) });
    return {};
  }
}

/** Never traverse source symlinks or node_modules; installer links are resolved separately. */
function walk(root: string, issues: Issue[], directory = ".", result: string[] = [], directories: string[] = [], options: WalkOptions = {}, parentIgnored = false) {
  for (const entry of fs.readdirSync(path.resolve(root, directory), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const relative = directory === "." ? entry.name : `${directory}/${entry.name}`;
    if (relative === ".monoatlas/.cache") continue;
    if (options.visiblePath && !options.visiblePath(relative)) continue;
    if (entry.isDirectory() && neverTraverseDirectories.has(entry.name)) continue;
    const requiredBelow = options.requiredAncestors?.has(relative) ?? false;
    // A required descendant can force traversal of an ignored directory.
    // Carry its status down instead of rematching every ancestor per file.
    const ignored = parentIgnored || ((entry.isDirectory() || options.filterIgnoredFiles) &&
      !!options.ignorePatterns?.length && matchesIgnore(relative, options.ignorePatterns));
    if (entry.isDirectory() && (omittedDirectories.has(entry.name) || ignored) &&
        !options.declaredAncestors?.has(relative) && !requiredBelow &&
        !options.requiredPatterns?.some((pattern) => mayMatchBelow(relative, pattern))) continue;
    if (entry.isSymbolicLink()) {
      if (relative.split("/").includes("node_modules")) continue;
      const requiredSymlink = requiredBelow ||
        options.requiredPatterns?.some((pattern) => minimatch(relative, pattern, { dot: true }) || mayMatchBelow(relative, pattern));
      if (!options.filterIgnoredFiles || !ignored || requiredSymlink) {
        issues.push({ field: relative, code: "source-symlink", message: "Source symlinks are not traversed or included in workspace observations; installer links inside node_modules are permitted." });
      }
    } else if (entry.isDirectory()) {
      if (!options.filterIgnoredFiles || !ignored) directories.push(relative);
      walk(root, issues, relative, result, directories, options, ignored);
    }
    else if (entry.isFile()) {
      if (!options.filterIgnoredFiles || options.requiredPaths?.has(relative) ||
          !ignored ||
          options.requiredPatterns?.some((pattern) => matchesPathGlob(relative, pattern))) result.push(relative);
    }
  }
  return result;
}

function workspacePatterns(root: string, manifest: Manifest, issues: Issue[]) {
  const { manager: detected, patterns, issue, lockfiles, hasPnpmWorkspace } = resolveWorkspacePatterns(root, manifest);
  if (!["npm", "pnpm"].includes(detected) || fs.existsSync(path.join(root, ".pnp.cjs")) || fs.existsSync(path.join(root, ".pnp.js"))) {
    issues.push({ field: "package.json#packageManager", code: "unsupported-manager", message: "R2 supports npm and pnpm with node_modules; this manager/layout is unsupported." });
  }
  const expectedLocks = detected === "pnpm" ? ["pnpm-lock.yaml"] : ["package-lock.json", "npm-shrinkwrap.json"];
  if (lockfiles.some((file) => !expectedLocks.includes(file)) || lockfiles.length > 1 || detected === "npm" && hasPnpmWorkspace) {
    issues.push({ field: "package.json#packageManager", code: "manager-conflict", message: `Package manager and workspace/lockfile metadata conflict: ${detected}, ${lockfiles.join(", ")}${hasPnpmWorkspace ? ", pnpm-workspace.yaml" : ""}.` });
  }
  if (issue) issues.push(issue);
  return { manager: { name: detected, declaration: manifest.packageManager ?? null, lockfiles }, patterns };
}

export function workspaceNodeForPath<T extends {root: string}>(inventory: { nodes: readonly T[] }, filename: string): T | null {
  let owner: T | null = null;
  for (const node of inventory.nodes) {
    if ((!owner || node.root.length > owner.root.length) && inside(node.root, filename)) owner = node;
  }
  return owner;
}

/** Manifest ownership is independent of architecture roles and install hoisting. */
export function discoverWorkspaceInventory({ root, config, visiblePath, cacheDirectory, observeScript }: InventoryOptions): WorkspaceInventory {
  const issues: Issue[] = [];
  const directories: string[] = [];
  const declaredRoots = Object.values(config.workspaces).map((workspace) => workspace.root);
  const allFiles = walk(root, issues, ".", [], directories, {
    declaredAncestors: ancestors(declaredRoots),
    ignorePatterns: config.tooling.ignores,
    visiblePath,
  });
  const rootWorkspace = Object.values(config.workspaces).find((workspace) => workspace.root === ".");
  const rootManifestIsAuxiliary = rootWorkspace?.manifest === null;
  const npmRepository = !rootManifestIsAuxiliary &&
    (fs.existsSync(path.join(root, "package.json")) || config.model.applications.length > 0 || config.model.packages.length > 0);
  const manifest = npmRepository ? readManifest(root, "package.json", issues) : {};
  const { manager, patterns } = npmRepository ? workspacePatterns(root, manifest, issues)
    : { manager: { name: "none", declaration: null, lockfiles: [] }, patterns: [] };
  const model = config.model;
  const hasDeclaredRootWorkspace = Object.values(config.workspaces).some((workspace) => workspace.root === ".");
  const nodes: WorkspaceNode[] = hasDeclaredRootWorkspace ? [] : [{ id: "$root", workspaceId: "$root", root: ".", manifestPath: npmRepository ? "package.json" : null, manifest,
    owner: { kind: "repository" }, managed: true, packagePolicy: null, ...(!npmRepository ? { technical: true } : {}) }];
  const auxiliaryManifests = new Set(Object.values(config.workspaces)
    .filter((workspace) => workspace.manifest === null)
    .map((workspace) => workspace.root === "." ? "package.json" : `${workspace.root}/package.json`));
  const declaredManifests = new Set(["package.json", ...Object.values(config.workspaces).map((workspace) => workspace.manifest)]);
  const manifests = allFiles.filter((filename) => !auxiliaryManifests.has(filename) && filename !== ".monoatlas/package.json" && filename.endsWith("/package.json") &&
    (declaredManifests.has(filename) || !ignoredPath(filename, config.tooling.ignores)));
  for (const [workspaceId, declaration] of Object.entries(config.workspaces).sort(([a], [b]) => a.localeCompare(b))) {
    const app = model.applications.find((value) => value.workspaceId === workspaceId);
    const pkg = model.packages.find((value) => value.workspaceId === workspaceId);
    const unmanaged = model.unmanaged.find((value) => value.workspaceId === workspaceId);
    const technical = (model.technical ?? []).find((value) => value.workspaceId === workspaceId);
    const node = { id: workspaceId, workspaceId, ...declaration,
      manifestPath: declaration.manifest, manifest: declaration.manifest === null ? {} : readManifest(root, declaration.manifest, issues),
      owner: app?.owner ?? pkg?.owner ?? technical?.owner ?? null, managed: !unmanaged,
      ...(technical ? { technical: true, language: technical.language } : {}),
      profile: app?.profile ?? null, sourceRoot: app?.paths.source ?? null,
      capabilities: pkg?.capabilities ?? [], packagePolicy: pkg?.policy ?? null,
      ...(pkg?.policy.layout === "auto" ? { observedRoles: resolvePackageRoles(pkg, directories) } : {}),
      packageContract: pkg?.contract ?? null };
    if (pkg && node.manifest.name !== pkg.name) issues.push({ field: declaration.manifest, code: "package-name-mismatch", message: `Expected declared package name ${pkg.name}; found ${node.manifest.name ?? "no name"}.` });
    if (declaration.root !== "." && !matchesWorkspace(declaration.root, patterns) && !unmanaged && !technical) issues.push({ field: declaration.manifest, code: "unregistered-workspace", message: "Managed workspace must be registered in the selected package manager workspace configuration." });
    nodes.push(node);
  }
  for (const filename of manifests) {
    if (nodes.some((node) => node.manifestPath === filename)) continue;
    if (nodes.some((node) => !node.managed && inside(node.root, filename))) continue;
    const directory = path.posix.dirname(filename);
    issues.push({ field: filename, code: matchesWorkspace(directory, patterns) ? "undeclared-workspace" : "nested-manifest",
      message: "Declare this manifest as an application, package or unmanaged workspace before analysis." });
  }
  const names = new Map<string, string | null>();
  for (const node of nodes) {
    const name = node.manifest.name;
    if (typeof name !== "string" || !name) {
      if (node.managed && !node.technical) issues.push({ field: node.manifestPath, code: "missing-package-name", message: "Every managed manifest needs an unambiguous package name." });
      continue;
    }
    if (names.has(name)) issues.push({ field: node.manifestPath, code: "duplicate-package-name", message: `Package name ${name} is also owned by ${names.get(name)}.` });
    names.set(name, node.manifestPath);
    if (node.root !== "." && node.managed) {
      const localManager = node.manifest.packageManager?.split("@")[0];
      const nestedLocks = ["package-lock.json", "npm-shrinkwrap.json", "pnpm-lock.yaml", "yarn.lock"].filter((file) => fs.existsSync(path.resolve(root, node.root, file)));
      if (localManager && localManager !== manager.name || nestedLocks.length) issues.push({ field: node.manifestPath, code: "nested-manager", message: "A managed workspace shares the repository package manager and lockfile; declare an independent nested project unmanaged." });
    }
  }
  for (const node of nodes.filter((entry) => entry.managed)) for (const field of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]) {
    for (const [name, range] of Object.entries(node.manifest[field] ?? {})) {
      if (typeof range !== "string") { issues.push({ field: `${node.manifestPath}#${field}.${name}`, code: "dependency-specifier", message: "Dependency range must be a string." }); continue; }
      const target = nodes.find((entry) => entry.manifest.name === name);
      if (range.startsWith("workspace:")) {
        const version = range.slice(10);
        if (!target || !["*", "^", "~"].includes(version) && (!semver.validRange(version) || !semver.satisfies(target.manifest.version ?? "0.0.0", version))) {
          issues.push({ field: `${node.manifestPath}#${field}.${name}`, code: "workspace-dependency", message: "The workspace dependency must identify an existing workspace with a matching version." });
        }
      } else if (/^(?:file|link):/.test(range)) {
        const localPath = range.slice(range.indexOf(":") + 1);
        const absolute = path.resolve(root, node.root, localPath);
        if (range.startsWith("file:") && localTarballPattern.test(localPath)) {
          let isFile = false;
          try { isFile = fs.statSync(absolute).isFile(); } catch {
            // Missing or unreadable tarballs are reported as an inventory issue.
          }
          if (!isFile) issues.push({ field: `${node.manifestPath}#${field}.${name}`, code: "dependency-tarball",
            message: `Local package tarball must exist as a regular .tgz or .tar.gz file: ${localPath}.` });
          continue;
        }
        const location = repositoryPath(root, absolute);
        if (!target || location !== target.root) issues.push({ field: `${node.manifestPath}#${field}.${name}`, code: "workspace-link", message: "Local dependency must point to its declared workspace owner inside this repository." });
      }
    }
  }
  const inventory: WorkspaceInventory = { apiVersion: "monoatlas.workspace-inventory/v1", root, manager, nodes, issues, files: [], excluded: [] };
  const observedModel = { ...model, packages: model.packages.map((pkg) => ({ ...pkg, observedRoles: resolvePackageRoles(pkg, directories) })) };
  const sourceFiles = allFiles.filter((value) => sourcePattern.test(value));
  if (!visiblePath && nodes.some((node) => node.managed && node.toolingEntries?.length)) {
    const observed = new Set(sourceFiles);
    for (const node of nodes.filter(({ managed }) => managed)) {
      for (const entry of node.toolingEntries ?? []) {
        const file = path.posix.join(node.root, entry);
        if (!observed.has(file) || ignoredPath(file, config.tooling.ignores)) {
          issues.push({ field: `workspaces.${node.id}.toolingEntries`, code: "unavailable-tooling-entry",
            message: `Tooling entry ${file} must be an observed source file. Check its path and repository ignores.` });
        }
      }
    }
  }
  // Keep the glob matching inputs out of serialized reports and provider payloads.
  Object.defineProperty(inventory, "assetFiles", {
    value: allFiles.filter((filename) => !sourcePattern.test(filename) &&
      workspaceNodeForPath(inventory, filename)?.managed && !ignoredPath(filename, config.tooling.ignores)),
  });
  const resolvedTesting: TestingSystemModel | null = config.testingSystem ? resolveTestingSystem(model, config.testingSystem) : null;
  const testingInventory = resolvedTesting ? collectTestingInventory({ root,
    owners: resolvedTesting.owners, suites: resolvedTesting.suites, filePaths: sourceFiles,
    ignorePatterns: config.tooling.ignores, cacheDirectory, observeScript,
  }) : null;
  const testingFiles: WorkspaceInventory["testingFiles"] | null = testingInventory ? new Map(testingInventory.files.map((file: TestFile) => [file.path, file])) : null;
  if (testingFiles) Object.defineProperty(inventory, "testingFiles", { value: testingFiles });
  if (testingInventory) Object.defineProperty(inventory, "testSyntaxCache", { value: testingInventory.syntaxCache });
  const typeScriptSuites = new Map(resolvedTesting?.suites
    .filter((suite) => suite.runner === "vitest" || suite.runner === "playwright" ||
      suite.runner === "external" && suite.runnerVersion.startsWith("playwright/") &&
      semver.valid(suite.runnerVersion.slice("playwright/".length)))
    .map((suite) => [suite.id, suite.owner]));
  const testingOnlyRoles = new Set(["test", "support", "fixture", "setup", "snapshot", "unclassified-candidate"]);
  const legacyTestPatterns = testingFiles ? [] : testFilePatterns(config.tooling.paths, config.tooling.testing);
  inventory.directories = directories;
  for (const filename of sourceFiles) {
    const node = workspaceNodeForPath(inventory, filename);
    const ignored = config.tooling.ignores.some((pattern) => matchesPathGlob(filename, pattern));
    if (!node?.managed || ignored) { inventory.excluded.push({ path: filename, reason: ignored ? "configured-ignore" : "unmanaged", workspaceId: node?.id ?? null }); continue; }
    const location = resolveRepositoryOwner(observedModel, filename);
    const testFile = testingFiles?.get(filename);
    const executesTypeScript = testFile?.executable && testFile.assignedSuites?.some((suiteId) =>
      typeScriptSuites.has(suiteId) && typeScriptSuites.get(suiteId) === testFile.owner);
    const workspaceFile = path.posix.relative(node.root, filename);
    inventory.files.push({ path: filename, workspaceId: node.id, owner: location.owner ?? node.owner, role: location.role,
      toolingConfig: node.toolingEntries?.includes(workspaceFile) === true ||
        (!workspaceFile.includes("/") && matchesPathGlob(workspaceFile.toLowerCase(), rootToolingConfigGlob)),
      testOnly: testingFiles ? !!testFile && testingOnlyRoles.has(testFile.role) &&
        (testFile.role !== "unclassified-candidate" || testFile.roleOrigin === "suite-selector")
        : legacyTestPatterns.some((pattern) => matchesPathGlob(filename, pattern)) ||
          /(?:^|\/)(?:tests?|__tests__|fixtures|__fixtures__)(?:\/|$)|\.(?:test|spec)\.[^.]+$/.test(filename),
      ...(executesTypeScript ? { executesTypeScript: true } : {}),
      host: node.profile?.id === "react-client" || node.capabilities?.includes("browser") && !node.capabilities.includes("node") ? "browser" : "node",
      hosts: node.capabilities?.length ? [...new Set(node.capabilities.map((capability) => capability === "browser" ? "browser" : "node"))] : [node.profile?.id === "react-client" ? "browser" : "node"] });
  }
  return inventory;
}

function fingerprintInputs(root: string, observedPaths: readonly string[], config: FingerprintConfig | null) {
  const workspaceRoots = Object.values(config?.workspaces ?? {}).map((workspace) => workspace.root);
  const requiredPaths = new Set(["package.json", CONFIG_FILE_NAME, `${CONFIG_DIRECTORY}/index.js`, `${CONFIG_DIRECTORY}/package.json`]);
  const requiredPatterns = new Set([`${CONFIG_DIRECTORY}/**/*.yaml`, `${CONFIG_DIRECTORY}/**/*.yml`]);
  for (const workspace of Object.values(config?.workspaces ?? {})) {
    if (workspace.manifest !== null) requiredPaths.add(workspace.manifest);
    for (const filename of lockfileNames) requiredPaths.add(`${workspace.root}/${filename}`);
  }
  for (const filename of lockfileNames) requiredPaths.add(filename);
  const tooling = config?.tooling;
  if (typeof tooling?.tools?.knip?.config === "string") requiredPaths.add(tooling.tools.knip.config);
  const projectPatterns = [
    ...(tooling?.typescript?.projects ?? []),
    tooling?.typescript?.lintProject,
    ...(tooling?.tools?.typecheck?.projects ?? []),
    tooling?.tools?.typecheck?.project,
  ].filter((value): value is string => typeof value === "string" && value.length > 0);
  for (const pattern of projectPatterns) {
    if (/[*!?[]/.test(pattern)) requiredPatterns.add(pattern);
    else requiredPaths.add(pattern);
  }
  for (const filename of observedPaths) {
    if (typeof filename !== "string") continue;
    const absolute = path.resolve(root, filename);
    const relative = repositoryPath(root, absolute);
    if (relative !== ".." && !relative.startsWith("../") && !path.isAbsolute(relative)) requiredPaths.add(relative);
  }
  return { declaredAncestors: ancestors(workspaceRoots), requiredPaths, requiredAncestors: ancestors(requiredPaths), requiredPatterns: [...requiredPatterns],
    ignorePatterns: tooling?.ignores ?? [], filterIgnoredFiles: Boolean(tooling?.ignores?.length) };
}

/** Re-enumeration includes additions/deletions, not just the files seen at start. */
export function workspaceInputFingerprint(root: string, observedPaths: readonly string[] = [], config: FingerprintConfig | null = null): string {
  const directories: string[] = [];
  const issues: Issue[] = [];
  const options = fingerprintInputs(root, observedPaths, config);
  const files = walk(root, issues, ".", [], directories, options);
  const hash = createHash("sha256");
  for (const directory of directories) hash.update(`directory:${directory}\0`);
  for (const issue of issues) hash.update(`unobserved:${issue.code}:${issue.field}\0`);
  for (const filename of files) hash.update(filename).update("\0").update(fs.readFileSync(path.join(root, filename))).update("\0");
  for (const filename of [...new Set(observedPaths)].sort()) {
    const absolute = path.resolve(root, filename);
    hash.update(absolute).update("\0");
    try {
      const target = fs.realpathSync(absolute);
      if (target !== absolute) hash.update(target).update("\0");
      hash.update(fs.readFileSync(target));
    } catch (error) { hash.update((error as NodeJS.ErrnoException).code ?? (error instanceof Error ? error.message : String(error))); }
    hash.update("\0");
  }
  return hash.digest("hex");
}
