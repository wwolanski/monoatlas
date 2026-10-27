import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import ts from "typescript";
import { seedWorkspace } from "@repoatlas/analyzer/workspace";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const source = path.join(repository, "packages/analyzer/src");
const destination = path.join(repository, "docs/archive/vision/implementation/analyzer/analyzer-m5/inventory.json");
const promiseFunctions = new Set(["analyzeRepository", "applyRepositoryChangePlan", "loadWorkspaceCustomization"]);
const mainFunctions = new Set(["analyzeRepository", "applyRepositoryChangePlan", "inspectRepositoryPath", "previewRepositoryDecision"]);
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
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-m0-exports-"));
  const previousCwd = process.cwd();
  const entries = [];
  try {
    seedWorkspace(root, { selection: { starters: false } });
    process.chdir(root);
    for (const [subpath, definition] of Object.entries(manifest.exports)) {
      const conditions = typeof definition === "string" ? { default: definition } : definition;
      const grouped = new Map();
      for (const [condition, file] of Object.entries(conditions)) {
        if (condition === "types") continue;
        const names = grouped.get(file) ?? [];
        names.push(condition);
        grouped.set(file, names);
      }
      for (const [file, names] of grouped) {
        const namespace = await import(pathToFileURL(path.join(source, "..", file)).href);
        entries.push({ subpath, conditions: names, source: file,
          ...(typeof definition === "object" && definition.types ? { types: definition.types } : {}),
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

const previousSources = new Map(JSON.parse(fs.readFileSync(new URL(
  "../../docs/archive/vision/implementation/analyzer/analyzer-m4/inventory.json", import.meta.url,
), "utf8")).sources.map((entry) => [entry.source, entry]));
const owners = {
  domain: ["architecture", "configuration", "rules", "diagnostics"],
  application: ["analysis", "inspection", "seed", "changes"],
  infrastructure: ["repository", "configuration", "eslint", "typescript", "knip", "generation", "workspace", "extensions"],
  composition: [], public: [],
};

/** Every production file has reached its final layer and responsibility owner. */
export function migrationFor(file) {
  const [layer, owner, ...rest] = file.split("/");
  if (!Object.hasOwn(owners, layer) || !owner ||
      (!["composition", "public"].includes(layer) && (!owners[layer].includes(owner) || rest.length === 0))) {
    throw new Error(`Unassigned analyzer source file: ${file}`);
  }
  return { layer, owner: ["composition", "public"].includes(layer) ? layer : owner,
    milestone: previousSources.get(file)?.milestone ?? "M5", operation: "retained", targets: [file] };
}

export function captureSourceInventory() {
  return fs.readdirSync(source, { recursive: true }).sort()
    .filter((file) => fs.statSync(path.join(source, file)).isFile())
    .map((file) => ({ source: file.split(path.sep).join("/"), sha256: sha256(fs.readFileSync(path.join(source, file))), ...migrationFor(file.split(path.sep).join("/")) }));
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

export function publicContract(entries) {
  return entries.map(({ subpath, conditions, exports, cwdSensitive }) => ({ subpath, conditions, exports, cwdSensitive }));
}

export async function createInventory() {
  const sources = captureSourceInventory();
  return {
    apiVersion: "repoatlas.restructuring-inventory/v1",
    sourceRevision: execFileSync("git", ["rev-parse", "HEAD"], { cwd: repository, encoding: "utf8" }).trim(),
    node: process.version,
    sources,
    imports: captureDependencies(sources),
    publicExports: await capturePublicExports(),
    workers: [
      { source: "infrastructure/repository/check-type-locality.mjs", target: "infrastructure/repository/check-type-locality.mjs", milestone: "M4", protocol: "Node subprocess; --format=json; cwd=consumer repository" },
      { source: "infrastructure/extensions/run-extension-check.mjs", target: "infrastructure/extensions/run-extension-check.mjs", milestone: "M4", protocol: "Node subprocess; check name + --format=json; cwd=consumer repository; loads consumer extension" },
      { source: "infrastructure/eslint/config.js", target: "infrastructure/eslint/config.js", milestone: "M2", protocol: "CWD-sensitive flat config passed to ESLint subprocess; may load consumer extension" },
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
    throw new Error("Use --write to explicitly record the current migration inventory, or --check to compare public contracts without updating it.");
  }
  const actual = await createInventory();
  if (process.argv[2] === "--write") {
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.writeFileSync(destination, `${JSON.stringify(actual, null, 2)}\n`);
    console.log(`Recorded ${actual.sources.length} files and ${actual.publicExports.length} export variants.`);
  } else {
    const expected = JSON.parse(fs.readFileSync(destination, "utf8"));
    if (!isDeepStrictEqual(publicContract(actual.publicExports), publicContract(expected.publicExports))) {
      throw new Error("Public exports or sync/async contract changed. Review the intended API migration before updating the baseline.");
    }
    const migrationMap = (inventory) => inventory.sources.map(({ source, layer, owner, milestone, operation, targets }) => ({ source, layer, owner, milestone, operation, targets }));
    if (!isDeepStrictEqual(migrationMap(actual), migrationMap(expected))) {
      throw new Error("The analyzer source inventory changed. Assign new or moved files to a migration owner and update the map explicitly.");
    }
    console.log("Public export contracts match the recorded M5 baseline; every source file has a current migration destination.");
  }
}
