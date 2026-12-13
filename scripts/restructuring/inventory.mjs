import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import { seedWorkspace } from "@monoatlas/analyzer/workspace";
import { analyzerLocation } from "../../.monoatlas/rules/architecture/analyzer-layers.js";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const source = path.join(repository, "packages/analyzer/src");
const destination = path.join(repository, "tmp/restructuring/source-inventory.json");
const promiseFunctions = new Set(["analyzeRepository", "applyRepositoryChangePlan", "loadWorkspaceCustomization",
  "inspectTestingSystem", "discoverTestingSystem", "runTestingSystem", "verifyTestingEvidence", "importTestingEvidence"]);
const mainFunctions = new Set(["analyzeRepository", "applyRepositoryChangePlan", "inspectRepositoryPath", "previewRepositoryDecision",
  "getAgentContext", "compareAnalysisReports"]);
const diagnosticNames = new Set(["checkerCertainties", "createDiagnostic", "diagnosticSeverities", "diagnosticsSummary", "formatDiagnostic"]);
const sha256 = (value) => createHash("sha256").update(value).digest("hex");

function targetExport(subpath, name) {
  if (["createConfig", "createExtensionRuleConfig"].includes(name)) return "./eslint";
  if (name === "loadWorkspaceCustomization") return "./workspace";
  if (subpath === "./eslint/config" && name !== "default") return "./config";
  if (subpath !== ".") return subpath;
  if (mainFunctions.has(name)) return ".";
  if (diagnosticNames.has(name)) return "./core";
  if (name === "defineRepoExtension") return "./extension";
  if (name === "lintMessageRegistry") return "./registry";
  return "./providers";
}

function description(name, value, subpath) {
  const kind = typeof value === "function"
    ? /^class\s/.test(Function.prototype.toString.call(value)) ? "class" : "function"
    : Array.isArray(value) ? "array" : typeof value;
  return {
    name,
    kind,
    callStyle: kind !== "function" ? null
      : promiseFunctions.has(name) || value.constructor.name === "AsyncFunction" ? "promise" : "sync",
    targetSubpath: targetExport(subpath, name),
  };
}

/** Read every runtime condition in the exports map; never import a .d.ts file. */
export async function capturePublicExports() {
  const manifest = JSON.parse(fs.readFileSync(path.join(source, "../package.json"), "utf8"));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-public-exports-"));
  const previousCwd = process.cwd();
  const entries = [];
  try {
    seedWorkspace(root, { selection: { starters: false } });
    process.chdir(root);
    for (const [subpath, definition] of Object.entries(manifest.exports)) {
      const conditions = typeof definition === "string" ? { default: definition } : definition;
      const grouped = new Map();
      for (const [condition, target] of Object.entries(conditions)) {
        const file = typeof target === "string" ? target : target.default;
        if (condition === "types") continue;
        const names = grouped.get(file) ?? [];
        names.push(condition);
        grouped.set(file, names);
      }
      for (const [file, names] of grouped) {
        const namespace = await import(pathToFileURL(path.join(source, "..", file)).href);
        entries.push({ subpath, conditions: names, source: file,
          ...((conditions[names[0]]?.types ?? conditions.types) ? { types: conditions[names[0]]?.types ?? conditions.types } : {}),
          cwdSensitive: subpath === "./eslint/config",
          exports: Object.entries(namespace).map(([name, value]) => description(name, value, subpath)),
        });
      }
    }
  } finally {
    process.chdir(previousCwd);
    fs.rmSync(root, { recursive: true, force: true });
  }
  return entries;
}

/** Resolve the current layer and responsibility owner for a production file. */
export function ownerFor(file) {
  const { layer, owner, error } = analyzerLocation(file);
  if (error) throw new Error(`Unassigned analyzer source file: ${file}. ${error}`);
  return { layer, owner };
}

export function captureSourceInventory() {
  return fs.readdirSync(source, { recursive: true }).sort()
    .filter((file) => fs.statSync(path.join(source, file)).isFile())
    .map((file) => ({ source: file.split(path.sep).join("/"), sha256: sha256(fs.readFileSync(path.join(source, file))),
      ...ownerFor(file.split(path.sep).join("/")) }));
}

function captureDependencies(sources) {
  const byPath = new Map(sources.map((entry) => [entry.source, entry]));
  const imports = [];
  for (const item of sources.filter((entry) => /\.(?:[cm]?js|tsx?)$/.test(entry.source))) {
    const parsed = ts.createSourceFile(item.source, fs.readFileSync(path.join(source, item.source), "utf8"), ts.ScriptTarget.Latest, true);
    const record = (node, specifier, typeOnly) => {
      const local = specifier.startsWith("#src/") ? specifier.slice(5)
        : specifier.startsWith(".") ? path.posix.normalize(path.posix.join(path.posix.dirname(item.source), specifier)) : null;
      if (local === null) return;
      const to = [local, local.replace(/\.js$/, ".ts"), local.replace(/\.js$/, ".tsx"), local.replace(/\.js$/, ".d.ts")].find((candidate) => byPath.has(candidate));
      if (!to) throw new Error(`Unresolved inventory import ${item.source} -> ${specifier}`);
      imports.push({ from: item.source, to, specifier, line: parsed.getLineAndCharacterOfPosition(node.getStart()).line + 1,
        typeOnly });
    };
    const visit = (node) => {
      if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
        const bindings = node.importClause?.namedBindings ?? node.exportClause;
        const namedTypesOnly = bindings && (ts.isNamedImports(bindings) || ts.isNamedExports(bindings)) &&
          !node.importClause?.name && bindings.elements.length > 0 && bindings.elements.every((element) => element.isTypeOnly);
        record(node, node.moduleSpecifier.text, Boolean(node.isTypeOnly || node.importClause?.isTypeOnly || namedTypesOnly));
      } else if (ts.isCallExpression(node) &&
          (node.expression.kind === ts.SyntaxKind.ImportKeyword || node.expression.getText(parsed) === "require") &&
          node.arguments[0] && ts.isStringLiteral(node.arguments[0])) {
        record(node, node.arguments[0].text, false);
      }
      ts.forEachChild(node, visit);
    };
    visit(parsed);
  }
  return imports;
}

export async function createInventory() {
  const sources = captureSourceInventory();
  return {
    apiVersion: "monoatlas.source-inventory/v1",
    sources,
    imports: captureDependencies(sources),
    publicExports: await capturePublicExports(),
    workers: [
      { source: "features/analysis/infrastructure/adapters/out/extensions/run-extension-check.mjs", target: "features/analysis/infrastructure/adapters/out/extensions/run-extension-check.mjs", protocol: "Node subprocess; check name + --format=json; cwd=consumer repository; loads consumer extension" },
      { source: "features/analysis/infrastructure/adapters/out/eslint/config.js", target: "features/analysis/infrastructure/adapters/out/eslint/config.js", protocol: "CWD-sensitive flat config passed to ESLint subprocess; may load consumer extension" },
    ],
    externalRuntimes: [
      { provider: "eslint", protocol: "Node subprocess; package-resolved ESLint bin, owned flat config and JSON formatter" },
      { provider: "typescript", protocol: "Consumer TypeScript library, or a package-resolved tsc subprocess fallback; noEmit" },
      { provider: "knip", protocol: "Node subprocess; package-resolved Knip CLI with JSON reporter" },
    ],
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 3 || !["--write", "--check"].includes(process.argv[2])) {
    throw new Error("Use --check to validate the current source inventory, or --write to save a report under tmp/restructuring/.");
  }
  const actual = await createInventory();
  if (process.argv[2] === "--write") {
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.writeFileSync(destination, `${JSON.stringify(actual, null, 2)}\n`);
    console.log(`Saved current source inventory: ${actual.sources.length} files and ${actual.publicExports.length} export variants.`);
  } else {
    if (actual.apiVersion !== "monoatlas.source-inventory/v1" || actual.sources.length === 0 ||
        actual.publicExports.length === 0 || actual.sources.some(({ source, layer, owner }) => !source || !layer || !owner)) {
      throw new Error("The current analyzer source inventory is incomplete.");
    }
    console.log(`Current public export modules load; ${actual.sources.length} source files have assigned owners.`);
  }
}
