import fs from "node:fs";
import path from "node:path";
import { createRequire, isBuiltin } from "node:module";
import { parseSource } from "./source-bindings.js";
import { featureContracts } from "./feature-contracts.js";
import { allowsAnalyzerPeer, analyzerLocation } from "./analyzer-layers.js";
import { featureEntries } from "./feature-entries.js";

export const browserApps = ["web"];
export const sourceRoots = ["packages/analyzer/src", "packages/cli/src", "packages/cli/bin", ...browserApps.map((name) => `apps/${name}/src`)];
const aliases = Object.fromEntries(browserApps.map((name) => [`@${name}/`, `apps/${name}/src/`]));

export function manifestFor(name) {
  return `${browserApps.includes(name) ? "apps" : "packages"}/${name}/package.json`;
}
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
  return fs.readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && (codePattern.test(entry.name) || entry.name.endsWith(".json")))
    .map((entry) => path.join(entry.parentPath, entry.name));
}

function parsedSource(file, cache) {
  if (!cache.has(file)) cache.set(file, parseSource(file));
  return cache.get(file);
}

function importsOf(file, cache) {
  return parsedSource(file, cache).imports;
}

function owner(file) {
  return packageRoot(file)?.split("/")[1];
}

function analyzerSourcePath(file) {
  const prefix = "packages/analyzer/src/";
  return file.startsWith(prefix) ? file.slice(prefix.length) : null;
}

function layeredLocation(file) {
  const relative = analyzerSourcePath(file);
  if (!relative) return null;
  const location = analyzerLocation(relative);
  return location.error ? null : location;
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

function sourceAddress(file) {
  return file.replace(/^(packages\/(?:analyzer|cli))\/dist\//, "$1/src/");
}

function publicExportTargets(root, manifest, report, files) {
  const targets = new Set();
  const collect = (value, exportPath) => {
    if (typeof value === "string") {
      const file = "packages/analyzer/package.json";
      const address = sourceAddress(path.posix.join("packages/analyzer", value));
      const relative = analyzerSourcePath(address);
      const rootEntry = exportPath.split(" ")[0] === "." && /^index(?:\.d\.ts|\.js)$/.test(relative);
      if (!/^\.\/(?:src|dist)\//.test(value) || value.split("/").includes("..") ||
          !(relative?.startsWith("public/") || rootEntry)) {
        report("analyzer-export-target", file, `Export ${exportPath} points outside src/public (${value}). Analyzer exports must target public facades.`);
        return;
      }
      const declaration = /\.d\.[cm]?ts$/.test(relative);
      const implementation = address.replace(/\.d\.([cm]?)ts$/, ".$1js");
      const source = declaration && files.has(address) ? address : resolveSourcePath(implementation, files);
      if (value.startsWith("./dist/")) {
        if (!fs.statSync(path.join(root, "packages/analyzer", value), { throwIfNoEntry: false })?.isFile()) {
          report("analyzer-export-target", file, `Export ${exportPath} requires built target ${value}. Rebuild the analyzer package.`);
        }
        if (!source) report("analyzer-export-target", file, `Export ${exportPath} needs one source producer for ${value}.`);
      }
      targets.add(source ? analyzerSourcePath(source) : relative);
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
          const manifestPath = manifestFor(ownerName);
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

function validateLayeredLayout(root, manifests, report, files, selected) {
  const analyzerSrc = path.join(root, "packages/analyzer/src");
  const declaredPublicTargets = publicExportTargets(root, manifests.analyzer, report, files);
  if (!fs.existsSync(analyzerSrc)) return;
  for (const entry of fs.readdirSync(analyzerSrc, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() && !entry.isDirectory()) continue;
    const relative = path.relative(analyzerSrc, path.join(entry.parentPath, entry.name)).split(path.sep).join("/");
    const file = `packages/analyzer/src/${relative}${entry.isDirectory() ? "/" : ""}`;
    if (selected && (entry.isDirectory() ? ![...selected].some((candidate) => candidate.startsWith(file)) : !selected.has(file))) continue;
    const location = analyzerLocation(relative, entry.isDirectory());
    if (location.error) {
      report("analyzer-owner-placement", file, location.error);
    } else if (location.layer === "public" && entry.isDirectory() && relative !== "public") {
      if (![...declaredPublicTargets].some((target) => target.startsWith(`${relative}/`))) {
        report("exported-public-placement", file, `Public directory ${relative.slice("public/".length)} is not declared by a package export. Add the public entrypoint to package.json exports.`);
      }
    } else if (location.layer === "public" && entry.isFile() && !declaredPublicTargets.has(relative)) {
      report("exported-public-placement", file, `Public module ${relative} is not a declared package export target. Add it to package.json exports.`);
    }
  }
}

function packageRoot(file) {
  return file.match(/^(?:apps|packages)\/[^/]+(?=\/)/)?.[0] ?? null;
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
        ? { specifier, local: sourceAddress(path.posix.join(root, expanded)) }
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
  const alias = Object.keys(aliases).find((prefix) => specifier.startsWith(prefix));
  const target = alias ? path.posix.normalize(aliases[alias] + specifier.slice(alias.length))
    : specifier.startsWith(".") ? path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier)) : null;
  return target ? [{ specifier, local: sourceAddress(target) }] : null;
}

function webLocation(file) {
  const match = file.match(/^apps\/[^/]+\/src\/features\/([^/]+)\/(.*)$/);
  return match ? { feature: match[1], layer: match[2].split("/")[0] } : null;
}

function resolveSourcePath(local, files, typeOnly = false) {
  const declaration = local.replace(/\.([cm]?)jsx?$/, ".d.$1ts");
  const generated = local === "packages/analyzer/src/features/analysis/domain/run-validators.js";
  if (generated) return files.has(declaration) && !files.has(local) && !files.has(local.replace(/js$/, "ts")) ? declaration : undefined;
  if (typeOnly && files.has(declaration)) return declaration;
  const candidates = new Set([local, local.replace(/\.([cm]?)jsx?$/, ".$1ts")]);
  if (local.startsWith("apps/")) candidates.add(local.replace(/\.jsx?$/, ".tsx"));
  const matches = [...candidates].filter((candidate) => files.has(candidate));
  return matches.length === 1 ? matches[0] : undefined;
}

function browserTarget(value) {
  if (typeof value === "string") return value;
  for (const [condition, target] of Object.entries(value ?? {})) {
    if (["browser", "import", "default"].includes(condition)) return browserTarget(target);
  }
  return null;
}

/** Validate the real source graph, including public package entrypoints and browser safety. */
export function collectArchitectureFindings(root, selection) {
  const issues = new Map();
  const selected = selection?.files ? new Set(selection.files) : null;
  const files = selected ? [...selected].filter((file) => sourceRoots.some((directory) => file.startsWith(`${directory}/`)) && (codePattern.test(file) || file.endsWith(".json")))
    : sourceRoots.flatMap((directory) => sourceFiles(path.join(root, directory)))
      .map((file) => path.relative(root, file).split(path.sep).join("/"));
  const fileSet = new Set(files);
  const sourceCache = new Map();
  const clients = browserApps.filter((name) => fs.existsSync(path.join(root, manifestFor(name))));
  const manifests = Object.fromEntries(["analyzer", "cli", ...clients, "workspace-routes"].map((name) => [name,
    JSON.parse(fs.readFileSync(path.join(root, manifestFor(name)), "utf8")),
  ]));
  const report = (name, file, message) => {
    if (!issues.has(name)) issues.set(name, []);
    issues.get(name).push({ file, message });
  };
  validatePackageExports(manifests, report);
  validateLayeredLayout(root, manifests, report, fileSet, selected);
  const contracts = featureContracts({
    files: fileSet, report, location: layeredLocation,
    read: (file) => parsedSource(path.join(root, file), sourceCache),
    resolve: (file, specifier, typeOnly) => (resolveImportEdges(file, specifier, manifests) ?? [])
      .map(({ local }) => local && resolveSourcePath(local, fileSet, typeOnly)),
  });
  contracts.inventory();
  for (const file of files) {
    if (!codePattern.test(file)) continue;
    const fromLayered = layeredLocation(file);
    if (fromLayered) contracts.inspect(file, fromLayered);
    for (const { specifier, typeOnly, names } of importsOf(path.join(root, file), sourceCache)) {
      const edges = resolveImportEdges(file, specifier, manifests);
      const dependencies = edges === null ? [specifier] : edges.filter(({ local }) => local === null).map(({ specifier: target }) => target);
      for (const dependency of dependencies) {
        if (fromLayered && (packageName(dependency) === "xstate" || dependency.startsWith("@xstate/")) &&
            !(dependency === "xstate" && fromLayered.owner === "analysis" &&
              (fromLayered.layer === "composition" || /\/application\/state\/workflows\/(run|work)-machine\.[jt]s$/.test(file)))) {
          report("inner-runtime-dependencies", file, "Use XState only in analysis application machines and composition. Keep graph helpers in tests.");
        }
        if (fromLayered?.layer === "public" || fromLayered?.entry) {
          report("thin-facades", file, "Expose external dependencies through a named contract owned by a feature.");
        }
        if (fromLayered && ["domain", "application"].includes(fromLayered.layer) &&
            (isBuiltin(dependency) || isToolExecutor(dependency))) {
          const boundary = fromLayered.layer === "domain" ? "Domain" : "Application";
          report("inner-runtime-dependencies", file, `${boundary} modules cannot depend on Node runtime modules or concrete tool executors such as ${dependency}. Keep execution in infrastructure and pass a small operation inward.`);
        }
        if (fromLayered?.layer === "infrastructure" && fromLayered.adapterGroup &&
            (fromLayered.adapterGroup === "repository" || fromLayered.adapterGroup === "inspection" ||
             /(?:\/repository|\/checks|\/operation-contracts)$/.test(fromLayered.adapterGroup)) && isLintExecutor(dependency)) {
          report("repository-lint-dependencies", file, `Repository observation modules cannot depend directly on lint executors such as ${dependency}. Keep tool execution in its adapter and pass observed facts inward.`);
        }
        if (dependency.startsWith("@monoatlas/")) {
          const target = dependency.split("/")[1];
          if (!packageExportAllows(manifests[target], dependency)) report("declared-package-exports", file, `Import ${dependency} is not a declared public package export.`);
          if (owner(file) === "analyzer") report("analyzer-package-dependencies", file, "Analyzer modules cannot depend on application packages or import their own package facade.");
          const cliCatalogTypes = typeOnly && dependency === "@monoatlas/cli/operations";
          if (browserApps.includes(owner(file)) && !cliCatalogTypes && !["@monoatlas/analyzer/architecture", "@monoatlas/analyzer/registry", "@monoatlas/analyzer/run-events", "@monoatlas/workspace-routes"].includes(dependency)) {
            report("web-analyzer-exports", file, "Use the architecture, registry, run-events or workspace route API in browser code. Import CLI operation types with import type and load catalog data at build time.");
          }
        }
      }
      for (const { local } of edges ?? []) {
        if (local === null) continue;
        const targetPath = resolveSourcePath(local, fileSet, typeOnly);
        const target = targetPath ?? local;
        const destination = layeredLocation(target);
        if (/^(?:packages\/(?:analyzer|cli)\/tests|apps\/[^/]+\/tests|tests)(?:\/|$)/.test(local)) {
          report("production-test-imports", file, `Production code imports test code through ${specifier}. Move reusable production code into its owning source module.`);
        }
        if (packageRoot(file) !== packageRoot(local)) report("cross-workspace-imports", file, `Import ${specifier} crosses a package boundary. Use the target workspace's public contract.`);
        else {
          if (specifier.startsWith(".")) report("canonical-source-imports", file, `Use the canonical ${owner(file) === "analyzer" ? "#src" : owner(file) === "cli" ? "#cli" : "@" + owner(file)}/ address for internal imports so each dependency names its source owner.`);
          if ((codePattern.test(local) || fromLayered) && !targetPath) report("local-source-resolution", file, `Import ${specifier} does not resolve to a source file.`);
        }
        if (browserApps.includes(owner(file))) {
          const from = webLocation(file);
          const to = webLocation(target);
          const shared = `${packageRoot(file)}/src/shared`;
          if (file.startsWith(shared + "/") && !target.startsWith(shared + "/")) report("web-shared-dependencies", file, `Shared code may only use local modules under ${shared}.`);
          if (from && to?.feature === from.feature && webLayers[from.layer] && !webLayers[from.layer].includes(to.layer)) report("web-layer-directions", file, `Layer ${from.layer} cannot depend on ${to.layer}. Put composition in app and pass dependencies inward.`);
        }
        if (!fromLayered || !destination || !targetPath) continue;
        for (const toLayered of contracts.edge(file, fromLayered, target, destination, names, typeOnly)) {
          if (fromLayered.adapterDirection && toLayered.adapterDirection && fromLayered.adapterDirection !== toLayered.adapterDirection) {
            report("analyzer-layer-directions", file, "Infrastructure adapters cannot depend across inbound and outbound directions. Keep adapter execution separate and wire it in composition.");
          } else if (fromLayered.layer === "application" && fromLayered.portDirection === "out" && toLayered.portDirection === "in") {
            report("analyzer-layer-directions", file, "Outbound application ports cannot depend on inbound ports. Keep port contracts separate and wire them in composition.");
          }
          const publicOperation = fromLayered.layer === "infrastructure" && fromLayered.owner !== toLayered.owner &&
            destination.entry && toLayered.publicOperation;
          if (!publicOperation && !allowedLayers[fromLayered.layer]?.includes(toLayered.layer)) {
            report("analyzer-layer-directions", file, `Analyzer ${fromLayered.layer} may import only ${allowedLayers[fromLayered.layer].join(" and ")}. Move adapter wiring to composition and inject the required operation into application.`);
          }
          if (!allowsAnalyzerPeer(fromLayered, toLayered)) {
            const fromOwner = fromLayered.adapterGroup ?? fromLayered.owner;
            const toOwner = toLayered.adapterGroup ?? toLayered.owner;
            report("analyzer-owner-dependencies", file, `Analyzer ${fromLayered.layer} owner ${fromOwner} cannot depend on ${fromLayered.layer} owner ${toOwner}. Keep module responsibilities within the declared owner dependency matrix.`);
          }
        }
      }
      if (!edges?.length && specifier.startsWith("#")) {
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
    const source = parsedSource(path.join(root, file), sourceCache);
    if (source.workerLaunch) {
      report("browser-export-dependencies", file, "Browser data exports must not launch workers. Move the worker launcher into a runtime adapter.");
    }
    if (source.computed.length) {
      report("browser-dependency-resolution", file, "A computed load prevents reviewing the browser closure. Use a literal browser-safe module address.");
    }
    for (const { specifier, typeOnly } of source.imports) {
      if (typeOnly) continue;
      const edges = resolveImportEdges(file, specifier, manifests, { conditions: ["browser", "import", "default"] });
      if (specifier.startsWith("#") && !edges?.length) {
        report("browser-dependency-resolution", file, `Browser dependency does not resolve: ${specifier}.`);
        continue;
      }
      for (const edge of edges ?? [{ specifier, local: null }]) {
        if (edge.local !== null) {
          const target = file.includes("node_modules/") ? edge.local : resolveSourcePath(edge.local, fileSet);
          if (!target || !fs.statSync(path.join(root, target), { throwIfNoEntry: false })?.isFile()) {
            report("browser-dependency-resolution", file, `Browser dependency does not resolve: ${specifier}.`);
            continue;
          }
          const entry = layeredLocation(target)?.entry;
          if (entry && featureEntries[entry]?.environment === "node") {
            report("feature-entry-audience", file, `Browser code reaches the Node entry ${entry}. Use a browser-safe entry.`);
          }
          if (!target.endsWith(".json")) checkBrowser(target);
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
          const entry = browserTarget(manifest.exports?.["."] ?? manifest.exports) ?? manifest.module ?? manifest.main;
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
  for (const file of files) {
    const entry = layeredLocation(file)?.entry;
    if (entry && featureEntries[entry]?.environment === "browser") checkBrowser(file);
  }
  const browserExports = new Set(["./architecture", "./registry",
    ...Object.keys(manifests.analyzer.exports ?? {}).filter((subpath) => manifests.analyzer.exports[subpath]?.browser)]);
  if (manifests.analyzer.name === "@monoatlas/analyzer" || manifests.analyzer.exports?.["./run-events"]) {
    browserExports.add("./run-events");
  }
  for (const subpath of browserExports) {
    const entry = manifests.analyzer.exports?.[subpath];
    const browserEntry = browserTarget(entry);
    const target = typeof browserEntry === "string" ? resolveSourcePath(sourceAddress(path.posix.join("packages/analyzer", browserEntry)), fileSet) : null;
    if (!target?.startsWith("packages/analyzer/src/public/") || !fileSet.has(target)) {
      report("browser-dependency-resolution", "packages/analyzer/package.json", `Browser export ${subpath} needs a readable source entry.`);
      continue;
    }
    checkBrowser(target);
  }
  return issues;
}
