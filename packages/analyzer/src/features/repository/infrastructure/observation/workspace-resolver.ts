import fs from "node:fs";
import { isBuiltin } from "node:module";
import path from "node:path";

import semver from "semver";
import ts from "typescript";

import type { RepositoryOwner } from "#src/features/architecture/index.js";
import { resolveClientTesting, resolvePackageTesting, typeDeclarationPackageName } from "#src/features/architecture/index.js";
import { matchesPathGlob } from "#src/features/architecture/primitives.js";
import type { Manifest } from "#src/features/repository/infrastructure/observation/package-inventory.types.js";
import { resolvePackageTarget } from "#src/features/repository/infrastructure/observation/package-target.js";
import { typeScriptPathTargets } from "#src/features/repository/infrastructure/observation/typescript-paths.js";
import { typeScriptProjectMembership } from "#src/features/repository/infrastructure/observation/typescript-project-membership.js";
import type { Membership } from "#src/features/repository/infrastructure/observation/typescript-project-membership.types.js";
import { repositoryPath, workspaceNodeForPath } from "#src/features/repository/infrastructure/observation/workspace-inventory.js";
import type { WorkspaceNode } from "#src/features/repository/infrastructure/observation/workspace-inventory.types.js";
import type { Project, Resolution, ResolverConfig, ResolverOptions } from "#src/features/repository/infrastructure/observation/workspace-resolver.types.js";

type FileExists = (filename: string) => boolean;
type Installation = { root: string; manifestPath: string; manifest: Manifest } | { error: string } | null;
type Lookup = (importer: string, name: string) => Installation;
interface ResolutionRequest {
  path: string; specifier: string | null; kind?: string; form?: string; host?: string; testOnly?: boolean;
  reachedByTypeScriptTestRunner?: boolean;
}

const sourceExtensions = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs", ".d.ts", ".d.mts", ".d.cts"];
const localTarballPattern = /\.(?:tgz|tar\.gz)$/i;
const inside = (parent: string, filename: string) => { const relative = path.relative(parent, filename); return !relative.startsWith("..") && !path.isAbsolute(relative); };
const packageName = (specifier: string) => specifier.startsWith("@") ? specifier.split("/").slice(0, 2).join("/") : specifier.split("/")[0];
const dependencySections = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"] as const;

function installedTypeProvider(importer: string, importerManifest: Manifest, importedPackage: string, installedNode: Lookup, fileExists: FileExists) {
  const providerName = typeDeclarationPackageName(importedPackage);
  const declaration = dependencySections
    .map((section) => ({ section, range: importerManifest[section]?.[providerName] }))
    .find(({ range }) => typeof range === "string");
  if (!declaration) return null;

  const installed = installedNode(importer, providerName);
  if (!installed || "error" in installed || installed.manifest.name !== providerName ||
      !semver.valid(installed.manifest.version) || semver.validRange(declaration.range) &&
      !semver.satisfies(installed.manifest.version!, declaration.range!)) return null;

  const entry = installed.manifest.types ?? installed.manifest.typings ?? "index.d.ts";
  if (typeof entry !== "string" || entry.length === 0) return null;
  const target = path.resolve(installed.root, entry);
  if (!inside(installed.root, target) || !/\.d\.(?:ts|mts|cts)$/i.test(target) || !fileExists(target)) return null;

  return {
    target,
    packageName: providerName,
    dependencySection: declaration.section,
    installedManifest: installed.manifestPath,
    installedVersion: installed.manifest.version,
  };
}

function sourceCandidates(filename: string, host: string, form = "import", kind = "value") {
  const extension = path.extname(filename);
  const alternatives: Record<string, string[]> = { ".js": [".ts", ".tsx"], ".mjs": [".mts"], ".cjs": [".cts"] };
  if (extension) {
    const stem = filename.slice(0, -extension.length);
    const candidates = [filename, ...(alternatives[extension] ?? []).map((ext) => `${stem}${ext}`)];
    const declarations: Record<string, string> = { ".js": ".d.ts", ".mjs": ".d.mts", ".cjs": ".d.cts" };
    if (kind === "type" && declarations[extension]) candidates.push(`${stem}${declarations[extension]}`);
    return candidates;
  }
  if (form === "require") return [filename, ...[".js", ".json", ".node"].map((ext) => filename + ext), ...[".js", ".json", ".node"].map((ext) => path.join(filename, `index${ext}`))];
  if (host === "node") return [filename];
  return [filename, ...sourceExtensions.map((ext) => filename + ext), ...sourceExtensions.map((ext) => path.join(filename, `index${ext}`))];
}

// Only the two self-hosted distributions mirror src. Consumer contracts continue
// to use their declared TypeScript projects and package entrypoints.
function selfHostedPackage(node: WorkspaceNode) {
  return node?.packageContract == null && ["analyzer", "cli"].includes(node?.id) &&
    node.root === "packages/" + node.id && node.manifest.name === "@monoatlas/" + node.id;
}

function distributionSources(root: string, node: WorkspaceNode, target: string, kind: string, fileExists: FileExists) {
  if (!selfHostedPackage(node)) return null;
  const output = path.resolve(root, node.root, "dist");
  if (!inside(output, target)) return null;
  const source = path.resolve(root, node.root, "src", path.relative(output, target));
  if (source.endsWith(".json")) return [source].filter(fileExists);
  const runtime = source.replace(/\.d\.(m?)ts$/, ".$1js");
  if (!/\.m?js$/.test(runtime)) return [];
  const sources = [runtime, runtime.replace(/js$/, "ts")].filter(fileExists);
  const declaration = runtime.replace(/\.(m?)js$/, ".d.$1ts");
  // This validator is generated directly into dist from the protocol schemas.
  const generated = node.id === "analyzer" && path.relative(output, target) === path.join("features", "analysis", "domain", "run-validators.js");
  if (generated) return fileExists(declaration) ? [...sources, declaration] : [];
  if (kind === "type" && fileExists(declaration)) {
    if (sources.some((candidate) => candidate.endsWith("ts"))) return [...sources, declaration];
    return [declaration];
  }
  return sources;
}

function sourceForOutput(target: string, node: WorkspaceNode, membership: Membership<Project>, fileExists: FileExists) {
  const candidates = new Set<string>();
  for (const project of membership.projectsForOutput(target, node?.id)) {
    const { outDir, declarationDir, rootDir } = project.options;
    if (!rootDir) continue;
    for (const output of [outDir, declarationDir].filter((value): value is string => !!value)) {
      if (!inside(output, target)) continue;
      const relative = path.relative(output, target).replace(/(?:\.d)?\.(?:[cm]?[jt]sx?)$/, "");
      for (const extension of sourceExtensions) {
        const filename = path.resolve(rootDir, relative + extension);
        if (membership.hasFile(project, filename) && fileExists(filename)) candidates.add(filename);
      }
    }
  }
  return [...candidates];
}

function createInstalledNodeLookup(root: string, fileExists: FileExists) {
  const lookupCache = new Map<string, Installation>();
  const manifestCache = new Map<string, {manifest: Manifest} | {error: string}>();
  return (importer: string, name: string): Installation => {
    const start = path.dirname(path.resolve(root, importer));
    const key = JSON.stringify([start, name]);
    if (lookupCache.has(key)) return lookupCache.get(key)!;

    let directory = start;
    let result: Installation = null;
    while (inside(root, directory)) {
      const entry = path.join(directory, "node_modules", name);
      const filename = path.join(entry, "package.json");
      if (fileExists(filename)) {
        let parsed = manifestCache.get(filename);
        if (!parsed) {
          try { parsed = { manifest: JSON.parse(fs.readFileSync(filename, "utf8")) as Manifest }; }
          catch (error) { parsed = { error: error instanceof Error ? error.message : String(error) }; }
          manifestCache.set(filename, parsed);
        }
        if ("error" in parsed) result = { error: parsed.error };
        else {
          try { result = { root: fs.realpathSync(entry), manifest: parsed.manifest, manifestPath: filename }; }
          catch (error) { result = { error: error instanceof Error ? error.message : String(error) }; }
        }
        break;
      }
      const parent = path.dirname(directory);
      if (parent === directory) break;
      directory = parent;
    }
    lookupCache.set(key, result);
    return result;
  };
}

function packageScriptUsesTsx(root: string, importerNode: WorkspaceNode, importer: string, installedNode: Lookup) {
  const manifest = importerNode?.manifest;
  const declared = dependencySections.map((section) => manifest?.[section]?.tsx).find((range) => typeof range === "string");
  const installed = declared ? installedNode(importer, "tsx") : null;
  if (!installed || "error" in installed || installed.manifest.name !== "tsx" || !semver.valid(installed.manifest.version) ||
      !semver.validRange(declared) || !semver.satisfies(installed.manifest.version!, declared!)) return false;
  const scripts = manifest?.scripts;
  if (!scripts || typeof scripts !== "object" || Array.isArray(scripts)) return false;
  const expected = path.resolve(root, importer);
  const runsExactImporter = (command: string) => {
    if (typeof command !== "string" || /[;&|<>`$()'"\\\n\r]/.test(command)) return false;
    const args = command.trim().split(/\s+/);
    if (args[0] === "tsx") return args.length === 2 && path.resolve(root, importerNode.root ?? ".", args[1]) === expected;
    if (args[0] !== "node") return false;
    let index = 1;
    let tsxLoaders = 0;
    while (index < args.length) {
      const argument = args[index];
      if (/^--(?:env-file(?:-if-exists)?|conditions)=\S+$/.test(argument)) { index += 1; continue; }
      if (argument === "--import" && args[index + 1] === "tsx") { tsxLoaders += 1; index += 2; continue; }
      if (argument === "--import=tsx") { tsxLoaders += 1; index += 1; continue; }
      if (argument.startsWith("-")) return false;
      return tsxLoaders === 1 && index === args.length - 1 && path.resolve(root, importerNode.root ?? ".", argument) === expected;
    }
    return false;
  };
  return Object.values(scripts).some(runsExactImporter);
}

function testScriptResolvesTypeScript(importerNode: WorkspaceNode, importer: string, relativeImporter: string): boolean {
  const script = importerNode?.manifest?.scripts?.test;
  if (typeof script !== "string" || /[;&|<>`$()'"\\\n\r]/.test(script)) return false;
  const [executable, ...args] = script.trim().split(/\s+/);
  let index = 0;
  if (executable === "tsx") {
    if (args[index++] !== "--test") return false;
  } else if (executable === "node") {
    let hasTsxLoader = false;
    while (index < args.length && args[index] !== "--test") {
      const argument = args[index++];
      if (/^--(?:env-file(?:-if-exists)?|conditions)=\S+$/.test(argument)) continue;
      if (argument === "--import" && args[index] === "tsx") {
        index += 1;
        hasTsxLoader = true;
        continue;
      }
      if (argument === "--import=tsx") {
        hasTsxLoader = true;
        continue;
      }
      return false;
    }
    if (!hasTsxLoader || args[index++] !== "--test") return false;
  } else return false;

  const patterns = args.slice(index);
  if (patterns.length === 0 || !importerNode || !importer.startsWith(`${importerNode.root === "." ? "" : `${importerNode.root}/`}`)) return false;
  return patterns.some((pattern: string) => typeof pattern === "string" && !pattern.startsWith("-") && !pattern.includes("\\") &&
    pattern.split("/").every((part) => part && part !== "." && part !== "..") && matchesPathGlob(relativeImporter, pattern));
}

function testRunnerResolvesTypeScript(config: ResolverConfig | undefined, importerNode: WorkspaceNode, importer: string) {
  const testingSystem = config?.testingSystem ?? config?.model?.testingSystem;
  const declaredOwner: (RepositoryOwner & { id?: string }) | null = importerNode.owner;
  const testingOwner = importerNode?.id === "$root" || declaredOwner?.kind === "repository" ? "repository"
    : declaredOwner?.kind === "package" ? `package:${declaredOwner.packageId ?? declaredOwner.id}`
      : declaredOwner?.kind === "technical" ? `technical:${declaredOwner.technicalId ?? declaredOwner.id}`
        : declaredOwner?.kind === "application" || declaredOwner?.kind === "business-unit"
          ? `application:${declaredOwner.applicationId ?? declaredOwner.id}` : null;
  if (testingOwner && Array.isArray(testingSystem?.suites)) {
    const matchesSuite = testingSystem.suites.some((suite: NonNullable<ResolverConfig["testingSystem"]>["suites"][number]) => {
      if (suite?.runner !== "vitest" || suite.owner !== testingOwner || !Array.isArray(suite.files?.include)) return false;
      const included = suite.files.include.some((pattern: string) => typeof pattern === "string" &&
        matchesPathGlob(importer, pattern));
      const excluded = (suite.files.exclude ?? []).some((pattern: string) => typeof pattern === "string" &&
        matchesPathGlob(importer, pattern));
      return included && !excluded;
    });
    if (matchesSuite) return true;
  }
  const application = config?.model?.applications?.find((entry) => entry.workspaceId === importerNode?.id);
  const relativeImporter = importerNode?.root === "." ? importer : importer?.slice(importerNode.root.length + 1);
  if (application?.profile?.id === "react-client" && application.testing) {
    const testing = resolveClientTesting(application.paths, application.testing);
    return testing.include.some((pattern) => matchesPathGlob(importer, pattern)) &&
      !testing.exclude.some((pattern) => matchesPathGlob(importer, pattern));
  }
  const packageTesting = config?.tooling?.testing?.packages?.find(({ path: packagePath }) => packagePath === importerNode?.root);
  if (packageTesting) {
    const testing = resolvePackageTesting(config!.tooling.paths, packageTesting);
    return testing.include.some((pattern) => matchesPathGlob(importer, pattern)) &&
      !testing.exclude.some((pattern) => matchesPathGlob(importer, pattern));
  }
  return testScriptResolvesTypeScript(importerNode, importer, relativeImporter);
}

interface MissingTargetOptions {
  target: string; via: string | undefined; runtimeNeedsExact: boolean; direct: string | undefined; mapped: string[];
  root: string; projectMembership: Membership<Project>; fileExists: FileExists; base: Omit<Resolution, "status">;
}

function resolveMissingTarget({ target, via, runtimeNeedsExact, direct, mapped, root, projectMembership, fileExists, base }: MissingTargetOptions): Resolution | undefined {
  if (!fileExists(target) && (via === "package-export" || runtimeNeedsExact && path.extname(target))) {
    // A .js specifier in TS source names its emitted peer, not JS beside the .ts file.
    if (via !== "package-export" && direct) {
      const outputs = projectMembership.projectsForFile(direct).filter((project) => project.options.rootDir && project.options.outDir)
        .map((project) => path.resolve(project.options.outDir!, path.relative(project.options.rootDir!, direct).replace(/\.(?:[cm]?tsx?)$/, path.extname(target))));
      const uniqueOutputs = [...new Set(outputs)];
      if (uniqueOutputs.length === 1) {
        return { ...base, target: repositoryPath(root, uniqueOutputs[0]), status: fileExists(uniqueOutputs[0]) ? "resolved" : "missing-artifact",
          reason: fileExists(uniqueOutputs[0]) ? undefined : "The emitted Node import target is absent; check does not build it." };
      }
      return { ...base, status: "unknown", reason: "A Node source import needs an unambiguous explicit rootDir/outDir mapping." };
    }
    return { ...base, status: mapped.length === 1 || direct ? "missing-artifact" : "unresolved", reason: "The runtime/type export target is absent; check does not build it." };
  }
  return undefined;
}

interface TypeScriptSourceOptions {
  root: string; target: string; direct: string | undefined; via: string | undefined; targetNode: WorkspaceNode | null | undefined;
  importerNode: WorkspaceNode; importer: string; absoluteImporter: string; candidates: string[]; testOnly: boolean;
  reachedByTypeScriptTestRunner: boolean; runtimeNeedsExact: boolean; config: ResolverConfig | undefined;
  projectMembership: Membership<Project>; typeScriptTests: Set<string>; installedNode: Lookup; fileExists: FileExists;
  base: Omit<Resolution, "status">;
}

function resolveTypeScriptSource({ root, target, direct, via, targetNode, importerNode, importer, absoluteImporter, candidates,
  testOnly, reachedByTypeScriptTestRunner, runtimeNeedsExact, config, projectMembership, typeScriptTests, installedNode,
  fileExists, base }: TypeScriptSourceOptions): Resolution | undefined {
  if (!fileExists(target) && runtimeNeedsExact && direct &&
      /\.(?:tsx?|mts|cts)$/.test(direct) && !/\.d\.[cm]?ts$/i.test(direct) && path.extname(target)) {
    const localRelative = via === "relative" && targetNode?.id === importerNode?.id;
    const ownerProjects = localRelative ? projectMembership.projectsForFile(absoluteImporter)
      .filter((project) => project.workspaceId === importerNode.id) : [];
    const bundledSource = ownerProjects.length > 0 && ownerProjects.every((project) =>
      project.options.moduleResolution === ts.ModuleResolutionKind.Bundler && project.options.noEmit === true &&
      !project.options.outDir && projectMembership.hasFile(project, direct));
    const crossWorkspaceRelative = via === "relative" && targetNode?.managed &&
      path.extname(target) === ".js" && candidates.length === 1;
    const observedTestSource = (localRelative || crossWorkspaceRelative) && typeScriptTests.has(importer);
    const reachedTestSource = via === "relative" && targetNode?.managed && candidates.length === 1 && reachedByTypeScriptTestRunner;
    const testSource = testOnly && (observedTestSource || reachedTestSource ||
      testRunnerResolvesTypeScript(config, importerNode, importer));
    const toolingSource = !bundledSource && !testSource && packageScriptUsesTsx(root, importerNode, importer, installedNode);
    if (bundledSource || testSource || toolingSource) {
      const sourcePath = repositoryPath(root, direct);
      return { ...base, target: sourcePath, sourceTarget: sourcePath, status: "resolved",
        ...(bundledSource ? { sourceMode: "typescript-bundler" } : testSource ? { sourceMode: "typescript-test-runner" }
          : toolingSource ? { sourceMode: "tsx-script" } : {}) };
    }
  }
  return undefined;
}

interface DistributionTargetOptions {
  root: string; targetNode: WorkspaceNode; mapped: string[]; target: string; via: string | undefined; kind: string;
  base: Omit<Resolution, "status">; fileExists: FileExists;
}

function resolveDistributionTarget({ root, targetNode, mapped, target, via, kind, base, fileExists }: DistributionTargetOptions): Resolution {
  if (mapped.length !== 1) return { ...base, sourceTarget: null, status: mapped.length ? "unknown" : "unresolved",
    reason: mapped.length ? "Distribution target has multiple source producers." : "Distribution target has no source producer." };
  const realPackage = fs.realpathSync(path.resolve(root, targetNode.root));
  if (!inside(realPackage, fs.realpathSync(mapped[0]))) {
    return { ...base, sourceTarget: null, status: "unknown", reason: "Distribution source escapes the package." };
  }
  const artifact = via === "package-import" && kind === "type" && /\.d\.m?ts$/.test(mapped[0]) ? target.replace(/\.(m?)js$/, ".d.$1ts") : target;
  if (!fileExists(artifact)) return { ...base, status: "missing-artifact", reason: "The mirrored package target is absent. Rebuild the package." };
  if (!inside(realPackage, fs.realpathSync(artifact))) {
    return { ...base, status: "unknown", reason: "Distribution artifact escapes the package." };
  }
  return { ...base, target: repositoryPath(root, artifact), status: "resolved" };
}

function hasUnrecognizedModuleQuery(specifier: string): boolean {
  return specifier.includes("?") || specifier.includes("#") && (!specifier.startsWith("#") || specifier.indexOf("#", 1) >= 0);
}

function aliasTarget(specifier: string, importer: string, membership: Membership<Project>, root: string) {
  const targets = new Set<string>();
  for (const project of membership.projectsForFile(importer)) {
    for (const target of typeScriptPathTargets(specifier, project.options, path.resolve(root, project.path))) targets.add(target);
  }
  return [...targets];
}

/** One per-run resolver for all workspace graph observations. No install or emit. */
export function createWorkspaceResolverWith(useTypeScriptProjectMembership: typeof typeScriptProjectMembership, { root, inventory, projects = [], resolverContext, config, observeFile }: ResolverOptions): { resolve(this: void, request: ResolutionRequest, depth?: number): Resolution; projectsForFile(filename: string): Project[] } {
  const cache = resolverContext.cache("workspace-resolution", () => new Map<string, Resolution>());
  const fileCache = new Map<string, boolean>();
  const fileExists = (filename: string) => {
    const resolved = path.resolve(filename);
    if (fileCache.has(resolved)) return fileCache.get(resolved)!;
    let exists = false;
    try {
      if (fs.existsSync(resolved)) exists = fs.statSync(resolved).isFile();
    } catch { exists = false; }
    fileCache.set(resolved, exists);
    observeFile?.(filename, exists);
    return exists;
  };
  const installedNode = createInstalledNodeLookup(root, fileExists);
  const projectMembership = useTypeScriptProjectMembership(projects, resolverContext);
  const typeScriptTests = new Set(inventory.files?.filter(({ executesTypeScript }) => executesTypeScript).map(({ path }) => path));
  const resolve = ({ path: importer, specifier, kind = "value", form = "import", host = "node", testOnly = false,
    reachedByTypeScriptTestRunner = false }: ResolutionRequest, depth = 0): Resolution => {
    const key = JSON.stringify([importer, specifier, kind, form, host, testOnly, reachedByTypeScriptTestRunner]);
    if (depth === 0 && cache.has(key)) return cache.get(key)!;
    const finish = (result: Resolution) => { if (depth === 0) cache.set(key, result); return result; };
    if (typeof specifier !== "string" || depth > 12) return finish({ status: "unknown", reason: "Computed or recursive module target.", conditions: [] });
    const importerNode = workspaceNodeForPath(inventory, importer);
    if (!importerNode) return finish({ status: "unknown", reason: "No workspace owns this importer.", conditions: [] });
    const conditions = [...(kind === "type" ? ["types"] : []), host, form === "require" ? "require" : "import", "default"];
    if (isBuiltin(specifier)) return finish({ status: "builtin", target: specifier, packageName: null, conditions });
    const assetMatch = specifier.match(/\?(url&no-inline|url|raw)$/);
    const assetQuery = assetMatch?.[1] ?? null;
    const moduleSpecifier = assetMatch ? specifier.slice(0, -assetMatch[0].length) : specifier;
    if (hasUnrecognizedModuleQuery(moduleSpecifier)) {
      return finish({ status: "unknown", reason: "Unrecognized module query or fragment.", conditions });
    }
    if (/^[a-zA-Z][\w+.-]*:/.test(moduleSpecifier) || moduleSpecifier.startsWith("/")) return finish({ status: "unknown", reason: "URL, absolute or custom module loader.", conditions });
    const absoluteImporter = path.resolve(root, importer);
    const selfAlias = selfHostedPackage(importerNode) && moduleSpecifier.startsWith(importerNode.id === "cli" ? "#cli/" : "#src/");
    const selfExport = moduleSpecifier.startsWith("@monoatlas/") && inventory.nodes.some((node) =>
      selfHostedPackage(node) && node.manifest.name === packageName(moduleSpecifier));
    const aliases = selfAlias || selfExport ? [] : aliasTarget(moduleSpecifier, absoluteImporter, projectMembership, root);
    if (testOnly && importerNode.id === "analyzer" && selfHostedPackage(importerNode) && moduleSpecifier.startsWith("#tests/")) {
      const tests = path.resolve(root, importerNode.root, "tests");
      const fixture = path.resolve(tests, moduleSpecifier.slice("#tests/".length));
      if (!inside(tests, fixture)) return finish({ status: "unknown", reason: "Test alias escapes the package test directory.", conditions });
      if (!aliases.length) aliases.push(fixture);
    }
    if (!aliases.length && config && moduleSpecifier.startsWith(`${config.tooling.alias}/`)) {
      const app = config.model.applications.find((entry) => entry.workspaceId === importerNode.id);
      const sourceRoot = app?.paths.source ?? (importerNode.id === "$root" ? config.tooling.paths.source : null);
      if (sourceRoot) aliases.push(path.resolve(root, sourceRoot, moduleSpecifier.slice(config.tooling.alias.length + 1)));
    }
    let target!: string;
    let via: string | undefined;
    let publicEntry: boolean | null = null;
    let targetNode: WorkspaceNode | null | undefined;
    let targetPackage: string | undefined;
    let selectedConditions = conditions;
    let external: Exclude<Installation, { error: string }> = null;
    if (aliases.length) {
      const existing = [...new Set(aliases.flatMap((filename) => assetQuery ? [filename] : sourceCandidates(filename, "browser")).filter(fileExists))];
      if (existing.length !== 1) return finish({ status: "unknown", reason: "TS paths mapping has no unique source target.", conditions, candidates: existing });
      target = existing[0]; via = "ts-paths";
    } else if (moduleSpecifier.startsWith(".")) {
      target = path.resolve(path.dirname(absoluteImporter), moduleSpecifier); via = "relative";
    } else if (moduleSpecifier.startsWith("#")) {
      const selection = resolvePackageTarget(importerNode.manifest.imports, moduleSpecifier, conditions, { imports: true });
      if (selection.status !== "resolved") return finish({ ...selection, status: selection.status === "absent" ? "unresolved" : selection.status });
      if (!selection.target.startsWith("./")) return finish({ ...resolve({ path: importer,
        specifier: `${selection.target}${assetQuery ? `?${assetQuery}` : ""}`, kind, form, host, testOnly }, depth + 1), via: "package-import", conditions: selection.conditions });
      target = path.resolve(root, importerNode.root, selection.target); via = "package-import";
      selectedConditions = selection.conditions;
    } else {
      const resolvePackage = (): Resolution | undefined => {
        targetPackage = packageName(moduleSpecifier);
        targetNode = inventory.nodes.find((node) => node.manifest.name === targetPackage);
        // Runtime imports from another workspace still require an installed link.
        const installed = installedNode(importer, targetPackage);
        if (installed && "error" in installed) return finish({ status: "unknown", reason: installed.error, packageName: targetPackage, conditions });
        const declared = dependencySections.map((field) => importerNode.manifest[field]?.[targetPackage!]).find(Boolean);
        const localTarball = typeof declared === "string" && declared.startsWith("file:") && localTarballPattern.test(declared.slice("file:".length));
        if (targetNode && targetNode.id !== importerNode.id) {
          if (!installed || installed.root !== fs.realpathSync(path.resolve(root, targetNode.root))) {
            if (installed && !/^(?:workspace|file|link):/.test(declared ?? "")) targetNode = null;
            else {
            return finish({ status: "unresolved", reason: "Workspace link is missing or points to another installation; run the selected package manager explicitly.", packageName: targetPackage,
              toWorkspaceId: targetNode.id, toOwner: targetNode.owner, conditions });
            }
          }
        }
        external = targetNode ? null : installed;
        const manifest = targetNode?.manifest ?? installed?.manifest;
        const validateInstalledPackage = (): Resolution | undefined => {
          if (external && manifest && localTarball && manifest.name !== targetPackage) {
            return finish({ status: "unresolved", reason: `Installed package identity ${manifest.name ?? "<missing>"} does not match ${targetPackage}.`, packageName: targetPackage, conditions });
          }
          if (external && manifest && localTarball && !semver.valid(manifest.version)) {
            return finish({ status: "unresolved", reason: `Installed ${targetPackage} has an invalid or missing version: ${manifest.version ?? "<missing>"}.`, packageName: targetPackage, conditions });
          }
          if (manifest && targetNode?.id !== importerNode.id && semver.validRange(declared) &&
              (!semver.valid(manifest.version) || !semver.satisfies(manifest.version!, declared!))) {
            return finish({ status: "unresolved", reason: `Installed ${targetPackage}@${manifest.version} does not satisfy ${declared}.`, packageName: targetPackage, conditions });
          }
          return undefined;
        };
        const invalidPackage = validateInstalledPackage();
        if (invalidPackage) return invalidPackage;
        const subpath = moduleSpecifier === targetPackage ? "." : `.${moduleSpecifier.slice(targetPackage.length)}`;
        if (kind === "type" && !assetQuery && moduleSpecifier === targetPackage && !targetNode && !manifest) {
          const typeProvider = installedTypeProvider(importer, importerNode.manifest, targetPackage, installedNode, fileExists);
          if (typeProvider) return finish({
            status: "resolved",
            target: typeProvider.target,
            sourceTarget: null,
            toWorkspaceId: null,
            toOwner: null,
            packageName: targetPackage,
            public: true,
            via: "types-package",
            conditions,
            installedManifest: typeProvider.installedManifest,
            installedVersion: typeProvider.installedVersion,
            declarationProvider: {
              kind: "types",
              packageName: typeProvider.packageName,
              dependencySection: typeProvider.dependencySection,
              installedManifest: typeProvider.installedManifest,
              installedVersion: typeProvider.installedVersion,
            },
          });
        }
        if (!manifest) return finish({ status: "unresolved", reason: "Dependency is not installed for this importer.", packageName: targetPackage, conditions });
        const selection = resolvePackageTarget(manifest.exports, subpath, conditions);
        if (!["resolved", "absent"].includes(selection.status)) return finish({ ...selection, public: selection.status === "blocked" ? false : null, packageName: targetPackage, toWorkspaceId: targetNode?.id ?? null, toOwner: targetNode?.owner ?? null });
        let entry = selection.target;
        if (selection.status === "absent") entry = subpath === "." ? kind === "type" ? manifest.types ?? manifest.typings ?? manifest.main ?? "./index.js" : manifest.main ?? "./index.js" : subpath;
        const packageRoot = targetNode ? path.resolve(root, targetNode.root) : installed!.root;
        target = path.resolve(packageRoot, entry!);
        if (!inside(packageRoot, target)) return finish({ status: "unknown", reason: "Export target escapes the package.", conditions });
        publicEntry = true; via = selection.status === "absent" ? "package-main" : "package-export"; selectedConditions = selection.conditions;
        return undefined;
      };
      const packageResult = resolvePackage();
      if (packageResult) return packageResult;
    }
    const resolveTarget = (): Resolution => {
      if (!inside(root, target) && !external) return finish({ status: "unknown", reason: "Source target escapes the repository.", conditions });
      targetNode ??= !external && inside(root, target) ? workspaceNodeForPath(inventory, repositoryPath(root, target)) : null;
      // A lexical alias/relative crossing into a package is legal only at a declared source entry.
      if (targetNode?.owner?.kind === "package" && targetNode.id !== importerNode.id && publicEntry === null) {
        const packageNode = targetNode;
        const entries = packageNode.packagePolicy?.sourceEntrypoints ?? [];
        publicEntry = entries.some((entry) => sourceCandidates(path.resolve(root, packageNode.root, entry), "browser").includes(target));
      }
      const candidates = assetQuery ? [target].filter(fileExists) : sourceCandidates(target, via === "package-export" ? "node" : host,
        via === "package-export" ? "import" : via === "package-main" ? "require" : form, kind).filter(fileExists);
      const direct = candidates[0];
      const distribution = !assetQuery && targetNode ? distributionSources(root, targetNode, target, kind, fileExists) : null;
      const mapped = distribution ?? (!assetQuery && targetNode ? sourceForOutput(target, targetNode, projectMembership, fileExists) : []);
      const sourceTarget = assetQuery ? null : mapped.length === 1 ? mapped[0] : direct;
      const base = { target: inside(root, target) ? repositoryPath(root, target) : target,
        sourceTarget: sourceTarget && inside(root, sourceTarget) ? repositoryPath(root, sourceTarget) : null,
        toWorkspaceId: targetNode?.id ?? null, toOwner: targetNode?.owner ?? null,
        packageName: targetPackage ?? null, public: publicEntry, via, conditions: selectedConditions,
        ...(assetQuery ? { asset: true, assetQuery } : {}),
        ...(external ? { installedManifest: external.manifestPath, installedVersion: external.manifest.version } : {}) };
      if (assetQuery) return direct
        ? finish({ ...base, status: "resolved" })
        : finish({ ...base, status: "unresolved", reason: "Explicit asset import target does not exist." });
      const distributionResult = distribution && targetNode
        ? resolveDistributionTarget({ root, targetNode, mapped, target, via, kind, base, fileExists }) : undefined;
      if (distributionResult) return finish(distributionResult);
      if (mapped.length > 1) return finish({ ...base, status: "unknown", reason: "Output maps to multiple TS sources." });
      const runtimeNeedsExact = host === "node" && kind === "value" && form !== "require";
      const sourceResult = resolveTypeScriptSource({ root, target, direct, via, targetNode, importerNode, importer, absoluteImporter,
        candidates, testOnly, reachedByTypeScriptTestRunner, runtimeNeedsExact, config, projectMembership, typeScriptTests, installedNode, fileExists, base });
      if (sourceResult) return finish(sourceResult);
      const missingResult = resolveMissingTarget({ target, via, runtimeNeedsExact, direct, mapped, root, projectMembership, fileExists, base });
      if (missingResult) return finish(missingResult);
      if (!direct) return finish({ ...base, status: "unresolved", reason: "No target file matches the selected host." });
      return finish({ ...base, target: inside(root, direct) ? repositoryPath(root, direct) : direct, status: "resolved" });
    };
    return resolveTarget();
  };
  return { resolve, projectsForFile: projectMembership.projectsForFile };
}

export const createWorkspaceResolver = createWorkspaceResolverWith.bind(undefined, typeScriptProjectMembership);
