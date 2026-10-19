import fs from "node:fs";
import path from "node:path";
import { isBuiltin } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));
const sourceRoots = ["packages/analyzer/src", "packages/cli/src", "packages/cli/bin", "apps/web/src"];
const codePattern = /\.(?:[cm]?js|tsx?)$/;
const webLayers = { domain: ["domain"], application: ["domain", "application"], ui: ["domain", "application", "ui"] };
const analyzerModules = {
  analysis: ["architecture", "checks", "config", "core", "providers", "registry", "repository", "workspace"],
  architecture: [],
  checks: ["config", "registry", "repository", "workspace"],
  repository: ["config"],
  core: [],
  registry: [],
  testing: [],
  config: ["architecture", "eslint-rules", "repository", "extension", "registry", "testing", "workspace"],
  "eslint-rules": ["config", "registry", "repository", "testing"],
  eslint: ["config", "eslint-rules", "workspace"],
  extension: ["config", "registry"],
  providers: ["architecture", "config", "core", "repository", "testing"],
  workspace: ["architecture", "config", "eslint-rules", "repository", "extension"],
  "index.js": ["analysis", "core", "extension", "providers", "registry"],
};

function sourceFiles(directory) {
  if (!fs.existsSync(directory)) return [];
  return fs.readdirSync(directory, { recursive: true })
    .filter((file) => codePattern.test(file))
    .map((file) => path.join(directory, file));
}

function importsOf(file) {
  const source = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  const imports = [];
  const visit = (node) => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      const bindings = node.importClause?.namedBindings ?? node.exportClause;
      const namedTypesOnly = bindings && (ts.isNamedImports(bindings) || ts.isNamedExports(bindings)) &&
        !node.importClause?.name && bindings.elements.length > 0 && bindings.elements.every((element) => element.isTypeOnly);
      imports.push({ specifier: node.moduleSpecifier.text, typeOnly: Boolean(node.isTypeOnly || node.importClause?.isTypeOnly || namedTypesOnly) });
    } else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || node.expression.getText(source) === "require") && node.arguments[0] && ts.isStringLiteral(node.arguments[0])) {
      imports.push({ specifier: node.arguments[0].text, typeOnly: false });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return imports;
}

function owner(file) {
  return file.startsWith("packages/analyzer/") ? "analyzer" : file.startsWith("packages/cli/") ? "cli" : "web";
}

function resolveLocal(file, specifier) {
  const aliases = { "#src/": "packages/analyzer/src/", "#cli/": "packages/cli/src/", "@web/": "apps/web/src/" };
  const alias = Object.keys(aliases).find((prefix) => specifier.startsWith(prefix));
  const target = alias ? aliases[alias] + specifier.slice(alias.length) : specifier.startsWith(".") ? path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier)) : null;
  return target;
}

function webLocation(file) {
  const match = file.match(/^apps\/web\/src\/features\/([^/]+)\/(.*)$/);
  return match ? { feature: match[1], layer: match[2].split("/")[0] } : null;
}

/** Validate the real source graph, including public package entrypoints and browser safety. */
export function getArchitectureIssues(root = repositoryRoot) {
  const issues = [];
  const files = sourceRoots.flatMap((directory) => sourceFiles(path.join(root, directory)))
    .map((file) => path.relative(root, file).split(path.sep).join("/"));
  const fileSet = new Set(files);
  const manifests = Object.fromEntries(["analyzer", "cli", "web"].map((name) => [name,
    JSON.parse(fs.readFileSync(path.join(root, name === "web" ? "apps/web/package.json" : `packages/${name}/package.json`), "utf8")),
  ]));
  const graph = new Map();
  const report = (file, message) => issues.push(`${file}: ${message}`);
  for (const file of files) {
    graph.set(file, []);
    for (const { specifier, typeOnly } of importsOf(path.join(root, file))) {
      const local = resolveLocal(file, specifier);
      if (local) {
        if (specifier.startsWith(".")) report(file, `Use the canonical ${owner(file) === "analyzer" ? "#src" : owner(file) === "cli" ? "#cli" : "@web"}/ address for internal imports so each dependency names its source owner.`);
        const resolved = fileSet.has(local) ? local : local.replace(/\.js$/, ".ts");
        const target = fileSet.has(resolved) ? resolved : local.replace(/\.js$/, ".tsx");
        if (owner(file) !== owner(local)) report(file, `Import ${specifier} crosses a package boundary. Use the target package's declared export.`);
        if (/^(?:packages\/(?:analyzer|cli)\/tests|apps\/web\/tests|tests)\//.test(local)) report(file, `Production code imports test code through ${specifier}. Move reusable production code into its owning source module.`);
        if (codePattern.test(local) && !fileSet.has(target)) report(file, `Import ${specifier} does not resolve to a source file.`);
        if (fileSet.has(target) && !typeOnly) graph.get(file).push(target);
        if (owner(file) === "web") {
          const from = webLocation(file);
          const to = webLocation(target);
          if (file.includes("/shared/") && !target.startsWith("apps/web/src/shared/")) report(file, "Shared code must remain independent of app and features.");
          if (from && target.startsWith("apps/web/src/app/")) report(file, "Features must receive application composition through their public contract; they cannot import app.");
          if (to && from?.feature !== to.feature && to.layer !== "index.ts") report(file, `Consume feature ${to.feature} through its index.js public API.`);
          if (from && to?.feature === from.feature && from.layer !== "index.ts" && to.layer === "index.ts") report(file, "Feature internals must import their owner directly instead of their own public API.");
          if (from && to?.feature === from.feature && webLayers[from.layer] && !webLayers[from.layer].includes(to.layer)) report(file, `Layer ${from.layer} cannot depend on ${to.layer}. Put composition in app and pass dependencies inward.`);
        }
      } else if (specifier.startsWith("@repoatlas/")) {
        const target = specifier.split("/")[1];
        const subpath = specifier.split("/").slice(2).join("/");
        if (!manifests[target] || !Object.hasOwn(manifests[target].exports ?? {}, subpath ? `./${subpath}` : ".")) report(file, `Import ${specifier} is not a declared public package export.`);
        if (owner(file) === "analyzer") report(file, "Analyzer modules cannot depend on application packages or import their own package facade.");
        if (owner(file) === "web" && !["@repoatlas/analyzer/architecture", "@repoatlas/analyzer/registry"].includes(specifier)) report(file, "Browser code may consume the architecture and registry data APIs. Keep Node analysis in the analyzer runtime.");
      } else if (owner(file) === "web" && isBuiltin(specifier)) {
        report(file, "Browser code cannot import Node runtime modules.");
      }
      if (/^(?:#src\/|\.)/.test(specifier) && owner(file) === "analyzer") {
        const module = file.split("/")[3];
        const targetModule = local?.split("/")[3];
        if (targetModule && module !== targetModule && !analyzerModules[module]?.includes(targetModule)) report(file, `Analyzer module ${module} cannot depend on ${targetModule}. Keep orchestration in analysis; extract the lower-level contract to its owner and inject dependencies from the caller.`);
      }
    }
  }
  // Browser-safe exports must stay safe transitively, even when the web build tree-shakes them.
  const visitedBrowser = new Set();
  const checkBrowser = (file) => {
    if (visitedBrowser.has(file)) return;
    visitedBrowser.add(file);
    for (const { specifier } of importsOf(path.join(root, file))) {
      if (isBuiltin(specifier)) report(file, "This module is reachable from a browser export and cannot import Node runtime modules.");
      const target = resolveLocal(file, specifier);
      if (!target && !isBuiltin(specifier)) report(file, `Browser data exports must remain independent of runtime packages such as ${specifier}. Keep adapters in the runtime and pass their inputs to pure local transformations.`);
      if (target && fileSet.has(target)) checkBrowser(target);
    }
  };
  for (const subpath of ["./architecture", "./registry"]) {
    const entry = manifests.analyzer.exports[subpath];
    checkBrowser(`packages/analyzer/${(typeof entry === "string" ? entry : entry.browser).replace(/^\.\//, "")}`);
  }
  const visited = new Set();
  const active = [];
  const visit = (file) => {
    if (active.includes(file)) {
      report(file, `Runtime import cycle: ${[...active.slice(active.indexOf(file)), file].join(" -> ")}. Extract the shared contract or inject the dependency.`);
      return;
    }
    if (visited.has(file)) return;
    active.push(file);
    for (const target of graph.get(file) ?? []) visit(target);
    active.pop();
    visited.add(file);
  };
  for (const file of files) visit(file);
  return [...new Set(issues)].sort();
}

if (path.resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url)) {
  const issues = getArchitectureIssues();
  if (issues.length) {
    console.error(issues.join("\n"));
    process.exitCode = 1;
  } else console.log("Architecture boundaries: packages, feature layers, browser exports and runtime import graph are valid.");
}
