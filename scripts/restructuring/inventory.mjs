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
const destination = path.join(repository, "docs/vision/implementation/analyzer-m4/inventory.json");
const promiseFunctions = new Set(["analyzeRepository", "applyRepositoryChangePlan", "loadWorkspaceCustomization"]);
const mainFunctions = new Set(["analyzeRepository", "applyRepositoryChangePlan", "inspectRepositoryPath"]);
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

const splitFiles = {
  "config/load-config.js": ["M2", ["domain/configuration/values.js", "infrastructure/configuration/load-config.js"]],
  "config/rule-controls.js": ["M2", ["domain/rules/rule-controls.js", "infrastructure/repository/rule-paths.js"]],
  "config/create-config.js": ["M2", ["infrastructure/eslint/create-config.js", "composition/eslint.js"]],
  "extension/index.js": ["M2", ["domain/rules/extensions.js", "infrastructure/eslint/extension-config.js", "public/extension.js"]],
  "workspace/workspace.js": ["M2", ["infrastructure/workspace/scaffold.js", "infrastructure/extensions/load-extension.js"]],
  "workspace/repository-layout.js": ["M2", ["infrastructure/configuration/repository-layout.js", "infrastructure/generation/discovered-tooling.js"]],
  "architecture/seed-project.js": ["M3", ["domain/architecture/scaffolding.js", "application/seed/seed-project.js"]],
  "architecture/seed-runtime.js": ["M3", ["domain/architecture/seed-runtime.js", "infrastructure/generation/seed-runtime.js"]],
  "architecture/change-comparison.js": ["M3", ["domain/architecture/change-comparison.js", "application/changes/change-comparison.js"]],
  "analysis/analyze-repository.js": ["M4", ["application/analysis/analyze-repository.js", "composition/analysis.js"]],
  "workspace/execute-change-plan.js": ["M5", ["application/changes/execute-change-plan.js", "infrastructure/workspace/change-transaction.js"]],
  "workspace/sync-workspace.js": ["M5", ["application/changes/sync-workspace.js", "infrastructure/workspace/sync-files.js"]],
  "workspace/seed-workspace.js": ["M5", ["application/seed/seed-workspace.js", "infrastructure/workspace/seed-files.js"]],
  "registry/inspect-rule.js": ["M2", ["domain/rules/inspection.js", "infrastructure/configuration/rule-validation.js"]],
  "testing/test-policy.js": ["M5", ["domain/configuration/testing-policy.js", "infrastructure/repository/test-file-classification.js"]],
};

/** Exhaustive per-file destination, including the files which need responsibility splits. */
export function migrationFor(file) {
  if (/^(?:domain|application|infrastructure|composition|public)\//.test(file)) {
    const migratedInM3 = file.startsWith("domain/architecture/") || file.startsWith("application/seed/") ||
      file === "application/changes/change-comparison.js" || file === "composition/architecture.js" ||
      file.startsWith("public/architecture.") || file.startsWith("infrastructure/generation/") && file !== "infrastructure/generation/discovered-tooling.js";
    const migratedInM4 = file.startsWith("application/analysis/") ||
      ["composition/analysis.js", "infrastructure/repository/analysis-stage.js", "infrastructure/repository/control-coverage.js", "public/providers.js"].includes(file) ||
      file.startsWith("infrastructure/knip/") || file.startsWith("infrastructure/typescript/") ||
      file.startsWith("infrastructure/repository/checks/") ||
      ["check-type-locality.mjs", "type-locality.mjs"].some((name) => file === `infrastructure/repository/${name}`) ||
      ["analysis-stage.js", "lint-runner.js", "lint-diagnostics.js"].some((name) => file === `infrastructure/eslint/${name}`) ||
      ["extension-check.js", "run-extension-check.mjs"].some((name) => file === `infrastructure/extensions/${name}`);
    return { milestone: migratedInM4 ? "M4" : migratedInM3 ? "M3" : "M2", operation: "retained", targets: [file] };
  }
  if (splitFiles[file]) {
    const [milestone, targets] = splitFiles[file];
    return { milestone, operation: "split", targets };
  }
  const owner = file.split("/")[0];
  const remainder = file.slice(owner.length + 1);
  let milestone, target;
  if (file === "index.js") { milestone = "M2"; target = "public/index.js"; }
  else if (/^(?:architecture|config|core|eslint|providers|registry|workspace)\/index\.(?:js|d\.ts)$/.test(file)) {
    milestone = owner === "architecture" ? "M3" : ["workspace", "providers"].includes(owner) ? "M5" : "M2";
    target = `public/${owner}.${file.endsWith(".d.ts") ? "d.ts" : "js"}`;
  } else if (owner === "architecture") {
    milestone = "M3";
    target = /(?:seed-(?:source|tooling|templates|import|runtime-adapters)|-seed(?:-source|-tooling)?\.|-runtime-source\.)/.test(remainder)
      ? `infrastructure/generation/${remainder}`
      : /^(?:seed-plan|seed-presets|seed-project)\./.test(remainder)
        ? `application/seed/${remainder}` : `domain/architecture/${remainder}`;
  } else if (owner === "core") { milestone = "M2"; target = `domain/diagnostics/${remainder}`; }
  else if (owner === "registry") { milestone = "M2"; target = `domain/rules/${remainder}`; }
  else if (owner === "config") {
    milestone = "M2";
    target = /^(?:explicit-config|package-policy)\./.test(remainder) ? `domain/configuration/${remainder}`
      : remainder === "change-policy.js" ? `domain/rules/${remainder}`
        : remainder === "validate-layout.js" ? `infrastructure/configuration/${remainder}`
          : `infrastructure/eslint/${remainder}`;
  } else if (owner === "analysis") {
    milestone = "M5";
    target = remainder === "lint-runner.js" ? "infrastructure/eslint/lint-runner.js"
      : remainder === "lint-diagnostics.js" ? "infrastructure/eslint/lint-diagnostics.js"
        : remainder === "inspect-repository-path.js" ? "application/inspection/inspect-repository-path.js"
          : remainder === "apply-repository-change.js" ? "composition/apply-repository-change.js"
            : `application/analysis/${remainder}`;
  } else if (owner === "repository") { milestone = "M5"; target = `infrastructure/repository/${remainder}`; }
  else if (owner === "eslint-rules") { milestone = "M5"; target = `infrastructure/eslint/rules/${remainder}`; }
  else if (owner === "eslint") { milestone = "M2"; target = `infrastructure/eslint/${remainder}`; }
  else if (owner === "testing") { milestone = "M5"; target = `domain/configuration/${remainder}`; }
  else if (owner === "providers") {
    milestone = "M4";
    target = ["knip.js", "typecheck.js"].includes(remainder)
      ? `infrastructure/${remainder === "knip.js" ? "knip" : "typescript"}/${remainder}`
      : `infrastructure/repository/checks/${remainder}`;
  } else if (owner === "checks") {
    milestone = "M4";
    target = `infrastructure/${remainder.includes("extension") ? "extensions" : "repository"}/${remainder}`;
  } else if (owner === "workspace") {
    milestone = "M5";
    target = remainder === "repository-root.js" ? `infrastructure/repository/${remainder}`
      : /^(?:plan-|state-change-tasks)/.test(remainder) ? `application/changes/${remainder}`
        : `infrastructure/workspace/${remainder}`;
  } else throw new Error(`Unassigned analyzer source file: ${file}`);
  return { milestone, operation: "move", targets: [target] };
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
      const owner = item.source.split("/")[0];
      const targetOwner = to.split("/")[0];
      imports.push({ from: item.source, to, specifier, line: parsed.getLineAndCharacterOfPosition(node.getStart()).line + 1,
        typeOnly, ...(owner !== targetOwner ? { removeBy: `M${Math.max(Number(item.milestone.slice(1)), Number(byPath.get(to).milestone.slice(1)))}` } : {}) });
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
    const migrationMap = (inventory) => inventory.sources.map(({ source, milestone, operation, targets }) => ({ source, milestone, operation, targets }));
    if (!isDeepStrictEqual(migrationMap(actual), migrationMap(expected))) {
      throw new Error("The analyzer source inventory changed. Assign new or moved files to a migration owner and update the map explicitly.");
    }
    console.log("Public export contracts match the recorded M4 baseline; every source file has a current migration destination.");
  }
}
