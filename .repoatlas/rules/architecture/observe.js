import fs from "node:fs";
import path from "node:path";
import { createRequire, isBuiltin } from "node:module";
import ts from "typescript";
import { analyzerLayerOwners, analyzerOwnerDependencies } from "./analyzer-layers.js";

const sourceRoots = ["packages/analyzer/src", "packages/cli/src", "packages/cli/bin", "apps/web/src"];
const codePattern = /\.(?:[cm]?[jt]s|[jt]sx)$/;
const webLayers = { domain: ["domain"], application: ["domain", "application"], ui: ["domain", "application", "ui"] };
const allowedLayers = {
  domain: ["domain"],
  application: ["domain", "application"],
  infrastructure: ["domain", "application", "infrastructure"],
  composition: ["domain", "application", "infrastructure", "composition"],
  public: ["domain", "application", "infrastructure", "composition"],
};
const executorPackages = new Set(["eslint", "knip", "typescript", "typescript-eslint", "yaml", "execa", "cross-spawn", "oxlint", "biome"]);

function sourceFiles(directory) {
  if (!fs.existsSync(directory)) return [];
  return fs.readdirSync(directory, { recursive: true })
    .filter((file) => codePattern.test(file))
    .map((file) => path.join(directory, file));
}

function sourceDirectories(directory) {
  if (!fs.existsSync(directory)) return [];
  const directories = [];
  const visit = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const child = path.join(current, entry.name);
      directories.push(child);
      visit(child);
    }
  };
  visit(directory);
  return directories;
}

function regularFiles(directory) {
  if (!fs.existsSync(directory)) return [];
  const files = [];
  const visit = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const child = path.join(current, entry.name);
      if (entry.isDirectory()) visit(child);
      else if (entry.isFile()) files.push(child);
    }
  };
  visit(directory);
  return files;
}

function parseSource(file) {
  const source = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  const imports = [];
  const visit = (node) => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      const bindings = node.importClause?.namedBindings ?? node.exportClause;
      const namedTypesOnly = bindings && (ts.isNamedImports(bindings) || ts.isNamedExports(bindings)) &&
        !node.importClause?.name && bindings.elements.length > 0 && bindings.elements.every((element) => element.isTypeOnly);
      imports.push({ specifier: node.moduleSpecifier.text, typeOnly: Boolean(node.isTypeOnly || node.importClause?.isTypeOnly || namedTypesOnly) });
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteral(node.argument.literal)) {
      imports.push({ specifier: node.argument.literal.text, typeOnly: true });
    } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference) &&
               node.moduleReference.expression && ts.isStringLiteral(node.moduleReference.expression)) {
      imports.push({ specifier: node.moduleReference.expression.text, typeOnly: node.isTypeOnly });
    } else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || node.expression.getText(source) === "require") && node.arguments[0] && ts.isStringLiteralLike(node.arguments[0])) {
      imports.push({ specifier: node.arguments[0].text, typeOnly: false });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  const thinFacade = source.isDeclarationFile || source.statements.length > 0 && source.statements.every((statement) =>
    ts.isExportDeclaration(statement) && Boolean(statement.moduleSpecifier));
  return { imports, thinFacade };
}

function parsedSource(file, cache) {
  if (!cache.has(file)) cache.set(file, parseSource(file));
  return cache.get(file);
}

function importsOf(file, cache) {
  return parsedSource(file, cache).imports;
}

function isThinPublicFacade(file, cache) {
  return parsedSource(file, cache).thinFacade;
}

function owner(file) {
  return file.startsWith("packages/analyzer/") ? "analyzer" : file.startsWith("packages/cli/") ? "cli" : "web";
}

function analyzerSourcePath(file) {
  const prefix = "packages/analyzer/src/";
  return file.startsWith(prefix) ? file.slice(prefix.length) : null;
}

function layeredLocation(file) {
  const relative = analyzerSourcePath(file);
  if (!relative) return null;
  const [layer, ownerName] = relative.split("/");
  if (!Object.hasOwn(analyzerLayerOwners, layer)) return null;
  if (layer === "composition") return { layer, owner: layer };
  if (layer === "public") return { layer, owner: ownerName ?? layer };
  return { layer, owner: ownerName ?? null };
}

function packageName(specifier) {
  if (specifier.startsWith("@")) return specifier.split("/").slice(0, 2).join("/");
  return specifier.split("/")[0];
}

function isToolExecutor(specifier) {
  const name = packageName(specifier);
  return executorPackages.has(name) || isLintExecutor(specifier);
}

function isLintExecutor(specifier) {
  const name = packageName(specifier);
  return ["eslint", "typescript-eslint", "oxlint", "biome"].includes(name) ||
    name.startsWith("@eslint/") || name.startsWith("@oxlint/") || name.startsWith("@biomejs/") ||
    name.startsWith("@typescript-eslint/") || name.startsWith("eslint-plugin-") ||
    name.startsWith("eslint-import-resolver-") || name.startsWith("@vitest/eslint-plugin") ||
    name.startsWith("@tanstack/eslint-plugin-");
}

function publicExportTargets(manifest, report) {
  const targets = new Set();
  const collect = (value, exportPath) => {
    if (typeof value === "string") {
      const normalized = path.posix.normalize(value);
      if (!value.startsWith("./src/public/") || !normalized.startsWith("src/public/")) {
        report("analyzer-export-target", "packages/analyzer/package.json", `Export ${exportPath} points outside src/public (${value}). Analyzer exports must target public facades.`);
        return;
      }
      targets.add(normalized.slice("src/".length));
    } else if (value && typeof value === "object") {
      Object.entries(value).forEach(([condition, target]) => collect(target, `${exportPath} (${condition})`));
    }
  };
  Object.entries(manifest.exports ?? {}).forEach(([exportPath, target]) => collect(target, exportPath));
  return targets;
}

function validatePackageExports(manifests, report) {
  for (const [ownerName, manifest] of Object.entries(manifests)) {
    const visit = (target, exportPath) => {
      if (typeof target === "string") {
        const normalized = path.posix.normalize(target.replace(/^\.\//, ""));
        if (normalized === "tests" || normalized.startsWith("tests/")) {
          const manifestPath = ownerName === "web" ? "apps/web/package.json" : `packages/${ownerName}/package.json`;
          report("test-exports", manifestPath, `Export ${exportPath} exposes package test files. Keep tests out of the public package API.`);
        }
      } else if (Array.isArray(target)) {
        target.forEach((entry, index) => visit(entry, `${exportPath} (${index})`));
      } else if (target && typeof target === "object") {
        Object.entries(target).forEach(([condition, entry]) => visit(entry, `${exportPath} (${condition})`));
      }
    };
    Object.entries(manifest.exports ?? {}).forEach(([exportPath, target]) => visit(target, exportPath));
  }
}

function packageExportAllows(manifest, specifier) {
  const exports = manifest?.exports;
  if (typeof exports === "string") return specifier === packageName(specifier);
  const segments = specifier.split("/");
  const subpath = segments.slice(2).join("/");
  const requested = subpath ? `./${subpath}` : ".";
  if (Object.hasOwn(exports ?? {}, requested)) return true;
  return Object.keys(exports ?? {}).some((exportPath) => {
    const marker = exportPath.indexOf("*");
    if (marker < 0) return false;
    const prefix = exportPath.slice(0, marker);
    const suffix = exportPath.slice(marker + 1);
    return requested.startsWith(prefix) && requested.endsWith(suffix) && requested.length >= prefix.length + suffix.length;
  });
}

function validateLayeredLayout(root, manifests, report) {
  const analyzerSrc = path.join(root, "packages/analyzer/src");
  const declaredPublicTargets = publicExportTargets(manifests.analyzer, report);
  const declaredPublicDirectories = new Set([...declaredPublicTargets].map((target) => path.posix.dirname(target.slice("public/".length))).filter((directory) => directory !== "."));
  for (const directory of sourceDirectories(analyzerSrc)) {
    const relative = path.relative(analyzerSrc, directory).split(path.sep).join("/");
    const [layer, ownerName] = relative.split("/");
    if (!Object.hasOwn(analyzerLayerOwners, layer)) {
      report("analyzer-owner-placement", `packages/analyzer/src/${relative}/`, `Analyzer source directory ${layer} has no declared layer and owner. Place it under a declared layer and owner before adding code.`);
      continue;
    }
    if (layer === "composition") {
      if (ownerName) report("analyzer-owner-placement", `packages/analyzer/src/${relative}/`, `Composition has no undeclared sub-owners. Declare the owner in the layered architecture inventory before adding this directory.`);
      continue;
    }
    if (layer === "public") {
      const ownerPath = relative.split("/").slice(1).join("/");
      if (ownerPath && !declaredPublicDirectories.has(ownerPath)) report("exported-public-placement", `packages/analyzer/src/${relative}/`, `Public owner ${ownerPath} is not declared by a package export. Add the public entrypoint to package.json exports.`);
      continue;
    }
    if (ownerName && !analyzerLayerOwners[layer].includes(ownerName)) {
      report("analyzer-owner-placement", `packages/analyzer/src/${relative}/`, `Analyzer ${layer} owner ${ownerName ?? "(missing)"} is not declared. Add it to the layered architecture inventory before adding code.`);
    }
  }

  for (const absoluteFile of regularFiles(analyzerSrc)) {
    const file = path.relative(root, absoluteFile).split(path.sep).join("/");
    const sourcePath = analyzerSourcePath(file);
    if (sourcePath && !sourcePath.includes("/")) {
      report("analyzer-owner-placement", file, `Analyzer source file ${sourcePath} has no declared layer and owner. Place it under a declared layer and owner before adding code.`);
    }
    const location = layeredLocation(file);
    if (!location) continue;
    if (location.layer === "public") {
      const relativeOwnerPath = analyzerSourcePath(file).split("/").slice(1, -1).join("/");
      if (relativeOwnerPath && !declaredPublicDirectories.has(relativeOwnerPath)) report("exported-public-placement", file, `Public owner ${relativeOwnerPath} is not declared by a package export. Add the public entrypoint to package.json exports.`);
      const publicTarget = analyzerSourcePath(file);
      if (!declaredPublicTargets.has(publicTarget)) report("exported-public-placement", file, `Public module ${publicTarget} is not a declared package export target. Add it to package.json exports.`);
    } else if (location.layer !== "composition" && (!location.owner || !analyzerLayerOwners[location.layer].includes(location.owner))) {
      report("analyzer-owner-placement", file, `Analyzer ${location.layer} owner ${location.owner ?? "(missing)"} is not declared. Add it to the layered architecture inventory before adding code.`);
    }
  }
}

function packageRoot(file) {
  if (file.startsWith("packages/analyzer/")) return "packages/analyzer";
  if (file.startsWith("packages/cli/")) return "packages/cli";
  if (file.startsWith("apps/web/")) return "apps/web";
  return null;
}

function aliasMatches(alias, specifier) {
  const marker = alias.indexOf("*");
  if (marker < 0) return alias === specifier ? "" : null;
  const prefix = alias.slice(0, marker);
  const suffix = alias.slice(marker + 1);
  if (!specifier.startsWith(prefix) || !specifier.endsWith(suffix) || specifier.length < prefix.length + suffix.length) return null;
  return specifier.slice(prefix.length, specifier.length - suffix.length);
}

function packageImportTargets(file, specifier, manifests, conditions) {
  const root = packageRoot(file);
  const imports = root && manifests[owner(file)]?.imports;
  if (!imports) return null;
  const matches = Object.entries(imports)
    .map(([alias, target]) => ({ alias, target, substitution: aliasMatches(alias, specifier) }))
    .filter(({ substitution }) => substitution !== null)
    .sort((left, right) => {
      const leftExact = !left.alias.includes("*");
      const rightExact = !right.alias.includes("*");
      if (leftExact !== rightExact) return Number(rightExact) - Number(leftExact);
      const leftPrefix = left.alias.indexOf("*");
      const rightPrefix = right.alias.indexOf("*");
      return rightPrefix - leftPrefix || right.alias.length - left.alias.length;
    });
  const match = matches[0];
  if (!match) return null;
  const targets = [];
  const collect = (value) => {
    if (typeof value === "string") {
      const expanded = value.split("*").join(match.substitution);
      targets.push(expanded.startsWith(".")
        ? { specifier, local: path.posix.normalize(path.posix.join(root, expanded)) }
        : { specifier: expanded, local: null });
      return true;
    }
    if (Array.isArray(value)) {
      if (conditions) {
        for (const entry of value) if (collect(entry)) return true;
        return false;
      }
      value.forEach(collect);
      return value.length > 0;
    }
    else if (value && typeof value === "object") {
      if (conditions) {
        for (const [condition, entry] of Object.entries(value)) {
          if (conditions.includes(condition) && collect(entry)) return true;
        }
        return false;
      }
      Object.values(value).forEach(collect);
      return Object.keys(value).length > 0;
    }
    return false;
  };
  collect(match.target);
  return [...new Map(targets.map((target) => [JSON.stringify(target), target])).values()];
}

function resolveImportEdges(file, specifier, manifests, options) {
  if (specifier.startsWith("#")) return packageImportTargets(file, specifier, manifests, options?.conditions);
  const aliases = { "@web/": "apps/web/src/" };
  const alias = Object.keys(aliases).find((prefix) => specifier.startsWith(prefix));
  const target = alias ? path.posix.normalize(aliases[alias] + specifier.slice(alias.length))
    : specifier.startsWith(".") ? path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier)) : null;
  return target ? [{ specifier, local: target }] : null;
}

function webLocation(file) {
  const match = file.match(/^apps\/web\/src\/features\/([^/]+)\/(.*)$/);
  return match ? { feature: match[1], layer: match[2].split("/")[0] } : null;
}

function isFeatureEntrypoint(layer) {
  return /^index\.(?:[cm]?[jt]s|[jt]sx)$/.test(layer);
}

function resolveSourcePath(local, files) {
  const candidates = [
    local,
    local.replace(/\.jsx?$/, ".ts"),
    local.replace(/\.jsx?$/, ".d.ts"),
    local.replace(/\.jsx?$/, ".tsx"),
    local.replace(/\.([cm])js$/, ".$1ts"),
    local.replace(/\.([cm])js$/, ".d.$1ts"),
  ];
  return candidates.find((candidate) => files.has(candidate));
}

/** Validate the real source graph, including public package entrypoints and browser safety. */
export function collectArchitectureFindings(root) {
  const issues = new Map();
  const files = sourceRoots.flatMap((directory) => sourceFiles(path.join(root, directory)))
    .map((file) => path.relative(root, file).split(path.sep).join("/"));
  const fileSet = new Set(files);
  const sourceCache = new Map();
  const manifests = Object.fromEntries(["analyzer", "cli", "web", "workspace-routes"].map((name) => [name,
    JSON.parse(fs.readFileSync(path.join(root, name === "web" ? "apps/web/package.json" : `packages/${name}/package.json`), "utf8")),
  ]));
  const graph = new Map();
  const report = (name, file, message) => {
    if (!issues.has(name)) issues.set(name, []);
    issues.get(name).push({ file, message });
  };
  validatePackageExports(manifests, report);
  validateLayeredLayout(root, manifests, report);
  for (const file of files) {
    graph.set(file, []);
    const fromLayered = layeredLocation(file);
    if (fromLayered?.layer === "public" && !isThinPublicFacade(path.join(root, file), sourceCache)) {
      report("thin-facades", file, "Public modules must be thin re-export facades. Move implementation into a layer or composition module and re-export it here.");
    }
    for (const { specifier, typeOnly } of importsOf(path.join(root, file), sourceCache)) {
      const edges = resolveImportEdges(file, specifier, manifests);
      const dependencies = edges === null ? [specifier] : edges.filter(({ local }) => local === null).map(({ specifier: target }) => target);
      for (const dependency of dependencies) {
        if (fromLayered && ["domain", "application"].includes(fromLayered.layer) &&
            (isBuiltin(dependency) || isToolExecutor(dependency))) {
          const boundary = fromLayered.layer === "domain" ? "Domain" : "Application";
          report("inner-runtime-dependencies", file, `${boundary} modules cannot depend on Node runtime modules or concrete tool executors such as ${dependency}. Keep execution in infrastructure and pass a small operation inward.`);
        }
        if (fromLayered?.layer === "infrastructure" && fromLayered.owner === "repository" && isLintExecutor(dependency)) {
          report("repository-lint-dependencies", file, `Repository observation modules cannot depend directly on lint executors such as ${dependency}. Keep tool execution in its adapter and pass observed facts inward.`);
        }
        if (owner(file) === "web" && isBuiltin(dependency)) report("web-node-dependencies", file, "Browser code cannot import Node runtime modules.");
        if (dependency.startsWith("@repoatlas/")) {
          const target = dependency.split("/")[1];
          if (!packageExportAllows(manifests[target], dependency)) report("declared-package-exports", file, `Import ${dependency} is not a declared public package export.`);
          if (owner(file) === "analyzer") report("analyzer-package-dependencies", file, "Analyzer modules cannot depend on application packages or import their own package facade.");
          const cliCatalogTypes = typeOnly && dependency === "@repoatlas/cli/operations";
          if (owner(file) === "web" && !cliCatalogTypes && !["@repoatlas/analyzer/architecture", "@repoatlas/analyzer/registry", "@repoatlas/workspace-routes"].includes(dependency)) {
            report("web-analyzer-exports", file, "Use the architecture, registry or workspace route API in browser code. Import CLI operation types with import type and load catalog data at build time.");
          }
        }
      }
      for (const { local } of edges ?? []) {
        if (local === null) continue;
        const targetPath = resolveSourcePath(local, fileSet);
        const target = targetPath ?? local;
        const toLayered = layeredLocation(target);
        if (specifier.startsWith(".")) report("canonical-source-imports", file, `Use the canonical ${owner(file) === "analyzer" ? "#src" : owner(file) === "cli" ? "#cli" : "@web"}/ address for internal imports so each dependency names its source owner.`);
        if (/^(?:packages\/(?:analyzer|cli)\/tests|apps\/web\/tests|tests)(?:\/|$)/.test(local)) {
          report("production-test-imports", file, `Production code imports test code through ${specifier}. Move reusable production code into its owning source module.`);
        }
        if (owner(file) !== owner(local)) report("cross-workspace-imports", file, `Import ${specifier} crosses a package boundary. Use the target package's declared export.`);
        if (codePattern.test(local) && !fileSet.has(target)) report("local-source-resolution", file, `Import ${specifier} does not resolve to a source file.`);
        if (fileSet.has(target) && !typeOnly) graph.get(file).push(target);
        if (owner(file) === "web") {
          const from = webLocation(file);
          const to = webLocation(target);
          if (file.includes("/shared/") && !target.startsWith("apps/web/src/shared/")) report("web-shared-dependencies", file, "Shared code must remain independent of app and features.");
          if (from && target.startsWith("apps/web/src/app/")) report("web-feature-app-dependencies", file, "Features must receive application composition through their public contract; they cannot import app.");
          if (to && !from && !isFeatureEntrypoint(to.layer)) report("web-feature-entrypoints", file, `Consume feature ${to.feature} through its index public API.`);
          if (from && to?.feature === from.feature && !isFeatureEntrypoint(from.layer) && isFeatureEntrypoint(to.layer)) report("web-self-entrypoints", file, "Feature internals must import their owner directly instead of their own public API.");
          if (from && to?.feature === from.feature && webLayers[from.layer] && !webLayers[from.layer].includes(to.layer)) report("web-layer-directions", file, `Layer ${from.layer} cannot depend on ${to.layer}. Put composition in app and pass dependencies inward.`);
        }
        if (fromLayered && toLayered) {
          if (fromLayered.layer === "public" && toLayered.layer === "public") {
            report("facade-to-facade", file, "Public facades cannot depend on other public facades. Re-export the underlying layer module directly.");
          } else if (fromLayered.layer !== "public" && toLayered.layer === "public") {
            report("internal-facade-imports", file, "Analyzer internals cannot import public facades. Import the owning layer or composition module directly.");
          }
          if (!allowedLayers[fromLayered.layer]?.includes(toLayered.layer)) {
            report("analyzer-layer-directions", file, `Analyzer ${fromLayered.layer} may import only ${allowedLayers[fromLayered.layer].join(" and ")}. Move adapter wiring to composition and inject the required operation into application.`);
          }
          if (fromLayered.layer === toLayered.layer && fromLayered.owner !== toLayered.owner &&
              analyzerOwnerDependencies[fromLayered.layer] &&
              !analyzerOwnerDependencies[fromLayered.layer][fromLayered.owner]?.includes(toLayered.owner)) {
            report("analyzer-owner-dependencies", file, `Analyzer ${fromLayered.layer} owner ${fromLayered.owner} cannot depend on ${fromLayered.layer} owner ${toLayered.owner}. Keep module responsibilities within the declared owner dependency matrix.`);
          }
        } else if (local.startsWith("packages/analyzer/src/") && (!fromLayered || !toLayered)) {
          report("analyzer-owner-placement", file, `Analyzer imports must stay inside declared layers and owners (${file} → ${targetPath ?? local}). Place the module under its architectural owner.`);
        }
      }
      if (edges === null && specifier.startsWith("#")) {
        report("declared-import-aliases", file, `Internal import alias ${specifier} is not declared by its owning package. Use a declared source or test alias.`);
      }
    }
  }
  // Browser-safe exports must stay safe transitively, even when the web build tree-shakes them.
  const visitedBrowser = new Set();
  // The shared selector matcher is a pure dependency. Audit its complete
  // installed dependency graph instead of maintaining a second glob grammar.
  const browserPureDependencies = new Set(["minimatch", "brace-expansion", "balanced-match"]);
  const checkBrowser = (file) => {
    if (visitedBrowser.has(file)) return;
    visitedBrowser.add(file);
    for (const { specifier, typeOnly } of importsOf(path.join(root, file), sourceCache)) {
      if (typeOnly) continue;
      const edges = resolveImportEdges(file, specifier, manifests, { conditions: ["browser", "import", "default"] });
      for (const edge of edges ?? [{ specifier, local: null }]) {
        if (edge.local !== null) {
          const target = resolveSourcePath(edge.local, fileSet) ?? edge.local;
          if (fileSet.has(target) || file.includes("node_modules/") || target.includes("node_modules/")) {
            if (fs.existsSync(path.join(root, target))) checkBrowser(target);
            else report("browser-dependency-resolution", file, `Browser dependency does not resolve: ${specifier}.`);
          }
          continue;
        }
        if (isBuiltin(edge.specifier)) {
          report("browser-export-dependencies", file, "This module is reachable from a browser export and cannot import Node runtime modules.");
          continue;
        }
        if (!browserPureDependencies.has(edge.specifier)) {
          report("browser-export-dependencies", file, `Browser data exports must remain independent of runtime packages such as ${edge.specifier}. Keep adapters in the runtime and pass their inputs to pure local transformations.`);
          continue;
        }
        try {
          const require = createRequire(path.join(root, file));
          const manifestPath = require.resolve(`${edge.specifier}/package.json`);
          const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
          const browserEntry = (value) => typeof value === "string" ? value
            : value && typeof value === "object" ? ["browser", "import", "default"].map((condition) => browserEntry(value[condition])).find(Boolean) : null;
          const entry = browserEntry(manifest.exports?.["."] ?? manifest.exports) ?? manifest.module ?? manifest.main;
          if (!entry) throw Object.assign(new Error("No supported browser/import entry."), { code: "BROWSER_EXPORT_UNAVAILABLE" });
          const resolved = path.resolve(path.dirname(manifestPath), entry);
          const target = path.relative(root, resolved).split(path.sep).join("/");
          if (fs.existsSync(path.join(root, target))) checkBrowser(target);
          else report("browser-dependency-resolution", file, `Browser dependency does not resolve: ${edge.specifier}.`);
        } catch (error) {
          report("browser-dependency-resolution", file, `Declared pure browser dependency ${edge.specifier} is unavailable: ${error.code}.`);
        }
      }
    }
  };
  for (const subpath of ["./architecture", "./registry"]) {
    const entry = manifests.analyzer.exports?.[subpath];
    const browserEntry = typeof entry === "string" ? entry : entry?.browser;
    const target = typeof browserEntry === "string" ? path.posix.join("packages/analyzer", browserEntry) : null;
    if (!target?.startsWith("packages/analyzer/src/public/") || !fileSet.has(target)) {
      report("browser-dependency-resolution", "packages/analyzer/package.json", `Browser export ${subpath} needs a readable source entry.`);
      continue;
    }
    checkBrowser(target);
  }
  const visited = new Set();
  const active = [];
  const visit = (file) => {
    if (active.includes(file)) {
      report("runtime-cycles", file, `Runtime import cycle: ${[...active.slice(active.indexOf(file)), file].join(" -> ")}. Extract the shared contract or inject the dependency.`);
      return;
    }
    if (visited.has(file)) return;
    active.push(file);
    for (const target of graph.get(file) ?? []) visit(target);
    active.pop();
    visited.add(file);
  };
  for (const file of files) visit(file);
  return issues;
}
