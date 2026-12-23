import path from "node:path";

import { seedRuntimeCatalog } from "#src/features/architecture/catalogs.js";
import { createReferenceArchitecture } from "#src/features/architecture/index.js";
import type { ArchitectureInput, PortableScope } from "#src/features/architecture/index.js";
import { assertFeatureName } from "#src/features/architecture/primitives.js";
import { isIgnoredPath } from "#src/features/configuration/index.js";
import type { StyleImportResolver } from "#src/features/repository/application/ports/in/types/style-import-port.js";
import { createResolverContext } from "#src/features/repository/application/resolver-context.js";
import type { RepositorySelection } from "#src/features/repository/domain/path-selection.types.js";
import { isStylesheet } from "#src/features/repository/domain/style-source.js";
import { observeRepositoryPath } from "#src/features/repository/infrastructure/observation/inspect-path.js";
import type { resolveModuleSpecifier } from "#src/features/repository/infrastructure/observation/module-specifier-resolver.js";
import { observeRepositorySelection } from "#src/features/repository/infrastructure/observation/path-selection.js";
import { classifyTestFile } from "#src/features/repository/infrastructure/observation/test-policy.js";

import type fs from "node:fs";

type StyleConfig = NonNullable<Parameters<typeof classifyTestFile>[1]> &
  { architecture?: ArchitectureInput;
    portableScopes?: readonly PortableScope[]; applications?: Record<string, { root?: string }>; ignores?: readonly string[]; respectGitignore?: boolean; selection?: RepositorySelection };

const isScript = (file: string) => /\.(?:[cm]?[jt]s|[jt]sx)$/.test(file) && !file.endsWith(".d.ts");
const relative = (root: string, file: string) => path.relative(root, file).split(path.sep).join("/");
const within = (file: string, parent: string) => file === parent || file.startsWith(`${parent}/`);

interface StyleInventory {
  root: string;
  source: string;
  applicationRoot: string;
  references: ReturnType<typeof createReferenceArchitecture>[];
  files: Map<string, string>;
  unknown: string[];
  bootstraps: string[];
  resolverContext: ReturnType<typeof createResolverContext>;
}

/** Observe real entries once per run. Output/dependency directories and links are never traversed. */
export function observeStyleInventoryWith(filesystem: typeof fs, config: StyleConfig): StyleInventory {
  const root = path.resolve(config.root ?? process.cwd());
  const reference = config.architecture
    ? createReferenceArchitecture({ architecture: config.architecture, paths: config.paths, featureName: "reference" }) : null;
  if (!reference && !config.portableScopes?.some((scope) => scope.portable?.extensions.ui && scope.reference)) {
    throw new TypeError("Style inventory requires a repository architecture or an enabled portable UI scope.");
  }
  const source = reference?.nodes.find((node) => node.role === "source")?.path ?? ".";
  const featureRoot = reference?.nodes.find((node) => node.role === "features")?.path ?? ".";
  const applicationRoot = Object.values(config.applications ?? {})[0]?.root ?? path.posix.dirname(source);
  const selection = config.selection ?? observeRepositorySelection(root, { respectGitignore: config.respectGitignore, ignores: config.ignores });
  const files = new Map<string, string>();
  const unknown: string[] = [];
  const featureNames = new Set(Object.keys(config.architecture?.features ?? {}));
  const portableScopes = (config.portableScopes ?? []).filter((scope) => scope.portable?.extensions.ui && scope.reference);
  const portableRoots = [...new Set([
    ...portableScopes.map((scope) => scope.root),
    ...portableScopes.flatMap((scope) => (scope.publicStyles ?? []).map((file) => path.posix.dirname(file))),
  ])];
  const requiredStyles = new Set(portableScopes.flatMap((scope) => scope.publicStyles ?? []));
  const declaredRoots = new Set([applicationRoot, ...portableScopes.map((scope) => scope.root)]);
  const boundaries = new Set(["node_modules", ".git", ".monoatlas", ".codegraph"]);
  const outputs = new Set(["dist", "build", "coverage", "playwright-report", "test-results", ".cache", ".vite"]);
  const walk = (file: string, restricted = false) => {
    const name = relative(root, file) || ".";
    if (boundaries.has(path.basename(file)) || isIgnoredPath(name, config.ignores ?? [])) return;
    const stats = filesystem.lstatSync(file);
    const required = requiredStyles.has(name);
    const requiredBelow = [...requiredStyles].some((item) => item.startsWith(`${name}/`));
    const decision = selection.classify(name, { directory: stats.isDirectory(), required });
    if (stats.isSymbolicLink()) { if (decision.visible || requiredBelow) unknown.push(name); return; }
    if (stats.isDirectory()) {
      if (!selection.mayTraverse(name) && !requiredBelow) return;
      const output = restricted || outputs.has(path.basename(file));
      const unrestricted = declaredRoots.has(name) || decision.reason === "reincluded";
      if (output && !unrestricted && !decision.tracked && !decision.reincludedBelow && !requiredBelow) return;
      if (config.paths?.tests && within(name, config.paths.tests)) return;
      if (path.posix.dirname(name) === featureRoot) featureNames.add(path.posix.basename(name));
      for (const entry of filesystem.readdirSync(file)) walk(path.join(file, entry), output && !unrestricted);
    } else if (stats.isFile() && decision.visible && (!restricted || required || decision.tracked || decision.reason === "reincluded") && (isStylesheet(name) || name.endsWith(".html") ||
      (within(name, source) || portableRoots.some((portableRoot) => within(name, portableRoot))) && isScript(name))) {
      if (!classifyTestFile(file, config, root)) files.set(name, file);
    }
  };
  // Check each ancestor before starting: a linked source root is not a trusted scope.
  let current = root;
  let exists = true;
  for (const segment of applicationRoot.split("/").filter((part) => part && part !== ".")) {
    current = path.join(current, segment);
    if (!filesystem.existsSync(current)) { exists = false; break; }
    if (filesystem.lstatSync(current).isSymbolicLink()) { unknown.push(relative(root, current)); exists = false; break; }
  }
  if (exists && reference) walk(path.resolve(root, applicationRoot));
  for (const portableRoot of portableRoots) {
    let trusted = true;
    let ancestor = root;
    for (const segment of portableRoot.split("/").filter((part) => part && part !== ".")) {
      ancestor = path.join(ancestor, segment);
      if (!filesystem.existsSync(ancestor)) { trusted = false; break; }
      if (filesystem.lstatSync(ancestor).isSymbolicLink()) { unknown.push(relative(root, ancestor)); trusted = false; break; }
    }
    if (trusted) walk(path.resolve(root, portableRoot));
  }
  const references = reference ? [reference] : [];
  references.push(...(config.portableScopes ?? []).flatMap((scope) => scope.portable?.extensions.ui && scope.reference ? [scope.reference] : []));
  for (const featureName of featureNames) {
    try { assertFeatureName(featureName, "Invalid feature name"); } catch { continue; } // STRUCTURE-007 owns invalid feature names.
    if (featureName !== "reference") references.push(createReferenceArchitecture({ architecture: config.architecture, paths: config.paths, featureName }));
  }
  const bootstrap = reference?.nodes.find((node) => node.requirement === "application-entrypoint");
  const bootstraps = bootstrap ? seedRuntimeCatalog["react-vite"].applicationEntrypoints
    .map((name) => `${path.posix.dirname(bootstrap.path)}/${name}`).filter((name) => files.has(name)) : [];
  return { root, source, applicationRoot, references, files, unknown, bootstraps, resolverContext: createResolverContext() };
}

/** CSS uses the shared module resolver, with URL roots and local CSS @import syntax normalized first. */
export function createResolveStyleImport(useResolveModuleSpecifier: typeof resolveModuleSpecifier): StyleImportResolver {
  const resolveStyleImport: StyleImportResolver = (config, inventory, file, imported) => {
    const specifier = imported.specifier;
    const clean = specifier.replace(/[?#].*$/, "");
    const resourceQuery = /\?/.test(specifier);
    const importerPath = inventory.files.get(file);
    if (specifier.startsWith("/") && !specifier.startsWith("//")) {
      const target = path.posix.join(inventory.applicationRoot, clean.slice(1));
      let resolved = false;
      try { resolved = observeRepositoryPath(inventory.root, path.resolve(inventory.root, target)).kind === "file"; }
      catch { /* An unsafe path is an unresolved local dependency. */ }
      return { ...imported, file, target, external: false, resourceQuery, resolved };
    }
    const settings = { ...config, root: inventory.root, paths: { ...config.paths, source: inventory.source } };
    let resolution = useResolveModuleSpecifier({ importerPath, specifier, settings, cwd: inventory.root, resolverContext: inventory.resolverContext });
    if (!resolution && ["css-import", "css-composes", "html-link"].includes(imported.kind) && !/^(?:[a-z]+:|\/\/)/i.test(specifier)) {
      const local = useResolveModuleSpecifier({ importerPath, specifier: `./${specifier}`, settings, cwd: inventory.root, resolverContext: inventory.resolverContext });
      if (local?.target || imported.kind === "html-link") resolution = local;
    }
    const target = resolution?.target ?? resolution?.unresolved;
    return { ...imported, file, target: target ? relative(inventory.root, target) : null,
      external: !resolution, resourceQuery, resolved: Boolean(resolution?.target) || !resolution };
  };
  return resolveStyleImport;
}
