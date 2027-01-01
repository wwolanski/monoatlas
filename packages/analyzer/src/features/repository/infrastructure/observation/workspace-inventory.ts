import fs from "node:fs";
import path from "node:path";

import { minimatch } from "minimatch";
import semver from "semver";

import type { RepositoryModel, TestingSystemModel } from "#src/features/architecture/index.js";
import { resolvePackageRoles, resolveRepositoryOwner, resolveTestingSystem } from "#src/features/architecture/index.js";
import { matchesPathGlob } from "#src/features/architecture/primitives.js";
import { CONFIG_DIRECTORY, CONFIG_FILE_NAME } from "#src/features/configuration/index.js";
import { requiredInventoryPathsWith } from "#src/features/repository/domain/inventory-paths.js";
import type { InventoryPathConfig } from "#src/features/repository/domain/inventory-paths.types.js";
import type { RepositorySelection } from "#src/features/repository/domain/path-selection.types.js";
import { matchesWorkspace } from "#src/features/repository/domain/workspace-membership.js";
import { rootToolingConfigGlob } from "#src/features/repository/domain/workspace-tool-contract.js";
import { fileContentDigest } from "#src/features/repository/infrastructure/observation/analysis-snapshot.js";
import type { Manifest } from "#src/features/repository/infrastructure/observation/package-inventory.types.js";
import { observeRepositorySelection } from "#src/features/repository/infrastructure/observation/path-selection.js";
import { testFilePatterns } from "#src/features/repository/infrastructure/observation/test-policy.js";
import type { collectTestingInventory } from "#src/features/repository/infrastructure/observation/testing-system-inventory.js";
import type { Issue, TestFile, WorkspaceInventory, WorkspaceNode } from "#src/features/repository/infrastructure/observation/workspace-inventory.types.js";
import { resolveWorkspacePatterns } from "#src/features/repository/infrastructure/observation/workspace-patterns.js";
import { getRuleControl } from "#src/features/rules/controls.js";

import type { createHash } from "node:crypto";
interface WalkOptions {
  visiblePath?: (relative: string) => boolean;
  selection?: RepositorySelection;
  fingerprintSelection?: RepositorySelection;
  excluded?: WorkspaceInventory["excluded"];
  requiredAncestors?: Set<string>;
  requiredPaths?: Set<string>;
  requiredPatterns?: string[];
  declaredAncestors?: Set<string>;
  declaredRoots?: Set<string>;
  filterIgnoredFiles?: boolean;
  ignoredPaths?: Map<string, boolean>;
  ignorePatterns?: readonly string[];
}
type FingerprintConfig = InventoryPathConfig;
interface InventoryOptions {
  root: string;
  config: {
    model: RepositoryModel;
    workspaces: RepositoryModel["workspaces"];
    testingSystem?: RepositoryModel["testingSystem"];
    tooling: { ignores: readonly string[]; respectGitignore?: boolean; paths?: Parameters<typeof testFilePatterns>[0]; testing?: Parameters<typeof testFilePatterns>[1] };
  };
  visiblePath?: WalkOptions["visiblePath"];
  cacheDirectory?: string;
  selection?: RepositorySelection;
  scriptDependencies?: Parameters<typeof collectTestingInventory>[0]["scriptDependencies"];
  observeScript?: (filename: string, fingerprint: string) => void;
}

const omittedDirectories = new Set(["node_modules", ".git", ".codegraph", "dist", "build", "coverage", ".cache", ".vite"]);
const neverTraverseDirectories = new Set(["node_modules", ".git", ".codegraph"]);
const sourcePattern = /\.(?:[cm]?[jt]sx?)$/;
const inside = (parent: string, child: string) => parent === "." || parent === child || child.startsWith(`${parent}/`);
const localTarballPattern = /\.(?:tgz|tar\.gz)$/i;
const inventoryPathDependencies = { join: (...paths: string[]) => path.posix.join(...paths), configDirectory: CONFIG_DIRECTORY, configFile: CONFIG_FILE_NAME, getRuleControl };
const requiredInventoryPaths = requiredInventoryPathsWith.bind(undefined, inventoryPathDependencies);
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

function omitWalkDirectory(entry: fs.Dirent, relative: string, options: WalkOptions, decision: ReturnType<RepositorySelection["classify"]> | undefined, ignored: boolean, requiredBelow: boolean): boolean {
  const outputDecision = entry.isDirectory() && omittedDirectories.has(entry.name)
    ? decision ?? options.fingerprintSelection?.classify(relative, { directory: true }) : undefined;
  if (entry.isDirectory() && (omittedDirectories.has(entry.name) || ignored) &&
      !options.declaredAncestors?.has(relative) && !requiredBelow && !(!ignored && (outputDecision?.tracked || outputDecision?.reason === "reincluded" || outputDecision?.reincludedBelow)) &&
      !options.requiredPatterns?.some((pattern) => mayMatchBelow(relative, pattern))) {
    if (decision?.visible) options.excluded?.push({ path: relative, reason: ignored ? "configured-ignore" : "conventional-output", workspaceId: null });
    return true;
  }
  return false;
}

function selectWalkEntry(entry: fs.Dirent, relative: string, options: WalkOptions, parentIgnored: boolean, outputRestricted: boolean) {
  if (relative === ".monoatlas/.cache") return null;
  if (options.visiblePath && !options.visiblePath(relative)) return null;
  if (entry.isDirectory() && neverTraverseDirectories.has(entry.name)) return null;
  const requiredBelow = options.requiredAncestors?.has(relative) ?? false;
  const required = options.requiredPaths?.has(relative) ?? false;
  const decision = options.selection?.classify(relative, { directory: entry.isDirectory(), required });
  const explicitRoot = options.declaredRoots?.has(relative) ?? false;
  const openedOutput = entry.isDirectory() && omittedDirectories.has(entry.name);
  const unrestricted = explicitRoot || decision?.reason === "reincluded";
  if (decision && !decision.visible) {
    if (decision.reason === "technical-boundary") return null;
    options.excluded?.push({ path: relative, reason: decision.reason, workspaceId: null, ...(decision.rule ? { rule: decision.rule } : {}) });
    if (!entry.isDirectory() || (!requiredBelow && !options.declaredAncestors?.has(relative) && !options.selection?.mayTraverse(relative))) return null;
  }
  if (outputRestricted && decision && !unrestricted && !decision.tracked && !decision.reincludedBelow && !required && !requiredBelow && !options.declaredAncestors?.has(relative)) {
    if (decision.visible) options.excluded?.push({ path: relative, reason: "conventional-output", workspaceId: null });
    return null;
  }
  // A required descendant can force traversal of an ignored directory.
  // Carry its status down instead of rematching every ancestor per file.
  const ignored = parentIgnored || ((entry.isDirectory() || !!options.filterIgnoredFiles) &&
    !!options.ignorePatterns?.length && (options.ignoredPaths?.get(relative) ?? matchesIgnore(relative, options.ignorePatterns)));
  if (!parentIgnored) options.ignoredPaths?.set(relative, ignored);
  if (omitWalkDirectory(entry, relative, options, decision, ignored, requiredBelow)) return null;
  return { ignored, unrestricted, openedOutput, decision, requiredBelow };
}

/** Never traverse source symlinks or node_modules; installer links are resolved separately. */
function walk(root: string, issues: Issue[], directory = ".", result: string[] = [], directories: string[] = [], options: WalkOptions = {}, parentIgnored = false, outputRestricted = false) {
  for (const entry of fs.readdirSync(path.resolve(root, directory), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const relative = directory === "." ? entry.name : `${directory}/${entry.name}`;
    const selected = selectWalkEntry(entry, relative, options, parentIgnored, outputRestricted);
    if (!selected) continue;
    const { ignored, unrestricted, openedOutput, decision, requiredBelow } = selected;
    if (entry.isSymbolicLink()) {
      if (relative.split("/").includes("node_modules")) continue;
      const requiredSymlink = requiredBelow ||
        options.requiredPatterns?.some((pattern) => minimatch(relative, pattern, { dot: true }) || mayMatchBelow(relative, pattern));
      if (!options.filterIgnoredFiles || !ignored || requiredSymlink) {
        issues.push({ field: relative, code: "source-symlink", message: "Source symlinks are not traversed or included in workspace observations; installer links inside node_modules are permitted." });
      }
    } else if (entry.isDirectory()) {
      if ((!decision || decision.visible) && (!options.filterIgnoredFiles || !ignored)) directories.push(relative);
      const restrictChildren = !!options.selection && !unrestricted && (outputRestricted || openedOutput);
      walk(root, issues, relative, result, directories, options, ignored, restrictChildren);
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
export function discoverWorkspaceInventoryWith(useCollectTestingInventory: typeof collectTestingInventory, { root, config, visiblePath, cacheDirectory, observeScript, scriptDependencies, selection: providedSelection }: InventoryOptions): WorkspaceInventory {
  const issues: Issue[] = [];
  const directories: string[] = [];
  const declaredRoots = Object.values(config.workspaces).map((workspace) => workspace.root);
  const requiredPaths = requiredInventoryPaths(root, config);
  const selection = providedSelection ?? observeRepositorySelection(root, { respectGitignore: config.tooling.respectGitignore, requiredPaths });
  const excluded: WorkspaceInventory["excluded"] = [];
  const allFiles = walk(root, issues, ".", [], directories, {
    selection, excluded, requiredPaths: new Set(requiredPaths), requiredAncestors: ancestors(requiredPaths),
    declaredAncestors: ancestors(declaredRoots), declaredRoots: new Set(declaredRoots),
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
  const collectDeclaredWorkspaces = () => {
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
  };
  collectDeclaredWorkspaces();
  const checkUndeclaredManifests = () => {
    for (const filename of manifests) {
      if (nodes.some((node) => node.manifestPath === filename)) continue;
      if (nodes.some((node) => !node.managed && inside(node.root, filename))) continue;
      const directory = path.posix.dirname(filename);
      issues.push({ field: filename, code: matchesWorkspace(directory, patterns) ? "undeclared-workspace" : "nested-manifest",
        message: "Declare this manifest as an application, package or unmanaged workspace before analysis." });
    }
  };
  checkUndeclaredManifests();
  const names = new Map<string, string | null>();
  const checkWorkspaceNames = () => {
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
  };
  checkWorkspaceNames();
  const checkWorkspaceDependency = (node: WorkspaceNode, field: string, name: string, range: unknown) => {
      if (typeof range !== "string") { issues.push({ field: `${node.manifestPath}#${field}.${name}`, code: "dependency-specifier", message: "Dependency range must be a string." }); return; }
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
          return;
        }
        const location = repositoryPath(root, absolute);
        if (!target || location !== target.root) issues.push({ field: `${node.manifestPath}#${field}.${name}`, code: "workspace-link", message: "Local dependency must point to its declared workspace owner inside this repository." });
      }
  };
  const checkWorkspaceDependencies = () => {
    for (const node of nodes.filter((entry) => entry.managed)) for (const field of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]) {
      for (const [name, range] of Object.entries(node.manifest[field] ?? {})) checkWorkspaceDependency(node, field, name, range);
    }
  };
  checkWorkspaceDependencies();
  const inventory: WorkspaceInventory = { apiVersion: "monoatlas.workspace-inventory/v1", root, manager, nodes, issues, files: [], excluded, selection: selection.summary };
  Object.defineProperty(inventory, "repositorySelection", { value: selection });
  const observedModel = { ...model, packages: model.packages.map((pkg) => ({ ...pkg, observedRoles: resolvePackageRoles(pkg, directories) })) };
  const sourceFiles = allFiles.filter((value) => sourcePattern.test(value));
  const checkToolingEntries = () => {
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
  };
  checkToolingEntries();
  // Keep the glob matching inputs out of serialized reports and provider payloads.
  Object.defineProperty(inventory, "assetFiles", {
    value: allFiles.filter((filename) => !sourcePattern.test(filename) &&
      workspaceNodeForPath(inventory, filename)?.managed && !ignoredPath(filename, config.tooling.ignores)),
  });
  const resolvedTesting: TestingSystemModel | null = config.testingSystem ? resolveTestingSystem(model, config.testingSystem) : null;
  const testingInventory = resolvedTesting ? useCollectTestingInventory({ root,
    owners: resolvedTesting.owners, suites: resolvedTesting.suites, filePaths: sourceFiles, selection,
    ignorePatterns: config.tooling.ignores, cacheDirectory, observeScript, scriptDependencies,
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
    const ignored = ignoredPath(filename, config.tooling.ignores);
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
  const requiredPaths = new Set(requiredInventoryPaths(root, config));
  const requiredPatterns = new Set([`${CONFIG_DIRECTORY}/**/*.yaml`, `${CONFIG_DIRECTORY}/**/*.yml`]);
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
export function workspaceInputFingerprintWith(newHash: typeof createHash, root: string, observedPaths: readonly string[] = [], config: FingerprintConfig | null = null,
  memo?: { fileDigests?: Map<string, string>; ignoredPaths: Map<string, boolean> }): string {
  const directories: string[] = [];
  const issues: Issue[] = [];
  const inputs = fingerprintInputs(root, observedPaths, config);
  const selection = observeRepositorySelection(root, { respectGitignore: config?.tooling?.respectGitignore, requiredPaths: [...inputs.requiredPaths] });
  memo?.ignoredPaths.clear();
  const options = { ...inputs, ignoredPaths: memo?.ignoredPaths, fingerprintSelection: selection };
  const buffer = Buffer.allocUnsafe(256 * 1024);
  const files = walk(root, issues, ".", [], directories, options);
  const hash = newHash("sha256");
  hash.update(`selection:${selection.digest}\0`);
  for (const directory of directories) hash.update(`directory:${directory}\0`);
  for (const issue of issues) hash.update(`unobserved:${issue.code}:${issue.field}\0`);
  for (const filename of files) hash.update(filename).update("\0").update(fileContentDigest(path.join(root, filename), buffer, memo?.fileDigests)).update("\0");
  for (const filename of [...new Set(observedPaths)].sort()) {
    const absolute = path.resolve(root, filename);
    hash.update(absolute).update("\0");
    try {
      const target = fs.realpathSync(absolute);
      if (target !== absolute) hash.update(target).update("\0");
      hash.update(fileContentDigest(target, buffer, memo?.fileDigests));
    } catch (error) { hash.update((error as NodeJS.ErrnoException).code ?? (error instanceof Error ? error.message : String(error))); }
    hash.update("\0");
  }
  return hash.digest("hex");
}
