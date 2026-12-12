import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { Minimatch } from "minimatch";
import ts from "typescript";

import { testingSystemCatalog } from "#src/features/architecture/domain/testing-system.js";
import { isIgnoredPath } from "#src/features/configuration/domain/ignored-path.js";
import { createFileFactsCache } from "#src/features/repository/infrastructure/adapters/out/file-facts-cache.js";

const JS_EXTENSIONS = new Set([".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".mts", ".cts"]);
const TEST_NAME = /(?:^|\.)(?:test|spec)(?:\.[cm]?[jt]sx?)$/i;
const LEVEL_NAME = /\.(unit|integration|e2e)\.test\.[cm]?[jt]sx?$/i;
const TEST_RUNNER_MODULES = new Set(["vitest", "node:test", "@playwright/test", "playwright/test"]);
const TEST_REGISTRATION_METHODS = new Set(["concurrent", "describe", "each", "fails", "for", "it", "only", "parallel", "retry", "runIf", "sequential", "serial", "skip", "skipIf", "suite", "test", "todo"]);
const OWNER_OUTPUT_DIRECTORIES = new Set(["generated", "dist", "build", "coverage", "test-results", "playwright-report", "release", "releases"]);
const VENDOR_DIRECTORIES = new Set([".git", ".codegraph", "node_modules", "vendor", "vendors", "third_party", "third-party", "site-packages"]);
const VIRTUAL_ENV_DIRECTORIES = new Set([".venv", ".tox", ".nox"]);
const MARKED_VIRTUAL_ENV_DIRECTORIES = new Set(["venv", "env", "virtualenv"]);
const GENERATED_CACHE_DIRECTORIES = new Set(["__pycache__", ".pytest_cache", ".mypy_cache", ".ruff_cache"]);
const SCENARIO_PLACEHOLDERS = new Set(["todo", "tbd", "fixme", "placeholder", "n/a"]);
const recognizerDigest = createHash("sha256").update(fs.readFileSync(new URL(import.meta.url))).digest("hex");

function normalizePath(value) {
  return value.split(path.sep).join("/").replace(/^\.\//, "");
}

function sourceLanguage(file) {
  const extension = path.extname(file).toLowerCase();
  if (JS_EXTENSIONS.has(extension)) return "javascript";
  if (extension === ".py") return "python";
  if (extension === ".cs") return "csharp";
  return "unknown";
}

/** Return a runner identity only when the declaration names a supported native or bridge family. */
export function testingSuiteRunner(suite) {
  if (["vitest", "node-test", "playwright"].includes(suite?.runner)) return suite.runner;
  if (suite?.runner !== "external" || !testingSystemCatalog.bridgeVersions.includes(suite.bridgeVersion)) return null;
  const match = typeof suite.runnerVersion === "string" && suite.runnerVersion.match(/^(vitest|node-test|playwright)\/(.+)$/);
  return match?.[2] ? match[1] : null;
}

function testNameFacts(file, language) {
  const base = path.posix.basename(file);
  const match = base.match(LEVEL_NAME);
  const profiled = language === "python" ? /^test_.+\.py$/i.test(base) || /_test\.py$/i.test(base)
    : language === "csharp" ? /(?:tests|test)\.cs$/i.test(base) : false;
  const oldName = profiled || TEST_NAME.test(base) || /(?:^|\/)__tests__\/[^/]+\.(?:[cm]?[jt]sx?|py|cs)$/i.test(file);
  return { candidate: oldName, level: match?.[1]?.toLowerCase() ?? null, namedLevel: Boolean(match) };
}

const SCRIPT_EXTENSIONS = [".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".mts", ".cts"];

function resolveLocalScript(root, importer, specifier) {
  if (!specifier.startsWith(".")) return null;
  const base = path.resolve(path.dirname(importer), specifier);
  const candidates = path.extname(base)
    ? [base, ...([".js", ".jsx", ".mjs", ".cjs"].includes(path.extname(base))
      ? [base.slice(0, -path.extname(base).length) + ({ ".js": ".ts", ".jsx": ".tsx", ".mjs": ".mts", ".cjs": ".cts" }[path.extname(base)])]
      : [])]
    : [...SCRIPT_EXTENSIONS.map((extension) => `${base}${extension}`), ...SCRIPT_EXTENSIONS.map((extension) => path.join(base, `index${extension}`))];
  const absoluteRoot = path.resolve(root);
  return candidates.find((candidate) => {
    if (!candidate.startsWith(`${absoluteRoot}${path.sep}`)) return false;
    try {
      const stat = fs.lstatSync(candidate);
      if (!stat.isFile()) return false;
      const realRoot = fs.realpathSync(absoluteRoot);
      const realCandidate = fs.realpathSync(candidate);
      const relative = path.relative(realRoot, realCandidate);
      return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
    } catch { return false; }
  }) ?? null;
}

function runnerForModule(module) {
  if (!TEST_RUNNER_MODULES.has(module)) return null;
  return module === "node:test" ? "node-test" : module.includes("playwright") ? "playwright" : "vitest";
}

/** Resolve only statically named exports from local modules. No module code is evaluated. */
function localModuleRunnerExports(root, filename, cache, active = new Set()) {
  const absolute = path.resolve(filename);
  if (cache.has(absolute)) return cache.get(absolute);
  if (active.has(absolute)) return new Map();
  active.add(absolute);
  let sourceFile;
  try {
    const source = fs.readFileSync(absolute, "utf8");
    sourceFile = ts.createSourceFile(absolute, source, ts.ScriptTarget.Latest, true,
      /\.[cm]?[jt]sx?$/i.test(absolute) && /\.[cm]?(?:j|t)sx$/i.test(absolute) ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  } catch {
    active.delete(absolute);
    return new Map();
  }
  if (sourceFile.parseDiagnostics.length) {
    active.delete(absolute);
    return new Map();
  }

  const imported = new Map();
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || statement.importClause?.isTypeOnly || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    const module = statement.moduleSpecifier.text;
    const runner = runnerForModule(module);
    const bindings = statement.importClause?.namedBindings;
    if (runner && bindings && ts.isNamedImports(bindings)) {
      for (const element of bindings.elements) if (!element.isTypeOnly) {
        imported.set(element.name.text, { runner, importedName: element.propertyName?.text ?? element.name.text });
      }
    }
    if (!runner) {
      const target = resolveLocalScript(root, absolute, module);
      if (!target) continue;
      const exports = localModuleRunnerExports(root, target, cache, active);
      if (bindings && ts.isNamedImports(bindings)) {
        for (const element of bindings.elements) {
          if (element.isTypeOnly) continue;
          const importedName = element.propertyName?.text ?? element.name.text;
          const provenance = exports.get(importedName);
          if (provenance) imported.set(element.name.text, provenance);
        }
      }
    }
  }

  const localProvenance = new Map();
  for (const [name, provenance] of imported) localProvenance.set(name, provenance);
  for (const statement of sourceFile.statements) {
    if (!ts.isVariableStatement(statement) || !(statement.declarationList.flags & ts.NodeFlags.Const)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (!ts.isIdentifier(declaration.name) || !declaration.initializer) continue;
      let provenance = ts.isIdentifier(declaration.initializer) ? localProvenance.get(declaration.initializer.text) : null;
      if (!provenance && ts.isCallExpression(declaration.initializer) && ts.isPropertyAccessExpression(declaration.initializer.expression) &&
          declaration.initializer.expression.name.text === "extend" && ts.isIdentifier(declaration.initializer.expression.expression)) {
        const base = localProvenance.get(declaration.initializer.expression.expression.text);
        if (base?.runner === "playwright" && base.importedName === "test") provenance = base;
      }
      if (provenance) localProvenance.set(declaration.name.text, provenance);
    }
  }

  const result = new Map();
  const addExport = (localName, exportedName) => {
    const provenance = localProvenance.get(localName);
    if (provenance) result.set(exportedName, provenance);
  };
  for (const statement of sourceFile.statements) {
    if (ts.isExportDeclaration(statement)) {
      if (statement.isTypeOnly || !statement.exportClause || !ts.isNamedExports(statement.exportClause)) continue;
      const module = statement.moduleSpecifier && ts.isStringLiteral(statement.moduleSpecifier) ? statement.moduleSpecifier.text : null;
      const runner = runnerForModule(module ?? "");
      const target = module ? resolveLocalScript(root, absolute, module) : null;
      const exports = target ? localModuleRunnerExports(root, target, cache, active) : null;
      for (const element of statement.exportClause.elements) {
        if (element.isTypeOnly) continue;
        const localName = element.propertyName?.text ?? element.name.text;
        const exportedName = element.name.text;
        const provenance = runner ? { runner, importedName: localName }
          : module ? exports?.get(localName) : localProvenance.get(localName);
        if (provenance) result.set(exportedName, provenance);
      }
    } else if (ts.isVariableStatement(statement) && statement.modifiers?.some(({ kind }) => kind === ts.SyntaxKind.ExportKeyword)) {
      for (const declaration of statement.declarationList.declarations) if (ts.isIdentifier(declaration.name)) addExport(declaration.name.text, declaration.name.text);
    }
  }
  cache.set(absolute, result);
  active.delete(absolute);
  return result;
}

export function resolveLocalRunnerBindings(sourceFile, { root, filename, moduleCache = new Map() } = {}) {
  const bindings = new Map();
  if (!root || !filename) return bindings;
  const importer = path.resolve(root, filename);
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || statement.importClause?.isTypeOnly || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    const named = statement.importClause?.namedBindings;
    if (!named || !ts.isNamedImports(named)) continue;
    const target = resolveLocalScript(root, importer, statement.moduleSpecifier.text);
    if (!target) continue;
    const exports = localModuleRunnerExports(root, target, moduleCache);
    for (const element of named.elements) {
      if (element.isTypeOnly) continue;
      const importedName = element.propertyName?.text ?? element.name.text;
      const provenance = exports.get(importedName);
      if (provenance) bindings.set(element.name.text, provenance);
    }
  }
  return bindings;
}

function recognizedTestRunner(sourceFile, { root, filename, moduleCache } = {}) {
  const bindings = new Map();
  const suiteBindings = new Set();
  const namespaceBindings = new Set();
  const bindingDeclarations = new Map();
  for (const [name, { runner, importedName }] of resolveLocalRunnerBindings(sourceFile, { root, filename, moduleCache })) {
    if (["test", "it", "describe", "suite"].includes(importedName)) bindings.set(name, runner);
    if (["describe", "suite"].includes(importedName)) suiteBindings.add(name);
  }
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || statement.importClause?.isTypeOnly || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    const module = statement.moduleSpecifier.text;
    const runner = runnerForModule(module);
    if (!runner) continue;
    const named = statement.importClause?.namedBindings;
    if (named && ts.isNamedImports(named)) for (const element of named.elements) {
      if (element.isTypeOnly) continue;
      const importedName = element.propertyName?.text ?? element.name.text;
      if (["test", "it", "describe", "suite"].includes(importedName)) bindings.set(element.name.text, runner);
      if (["describe", "suite"].includes(importedName)) suiteBindings.add(element.name.text);
    }
    if (named && ts.isNamespaceImport(named)) {
      bindings.set(named.name.text, runner);
      namespaceBindings.add(named.name.text);
    }
    if (module === "node:test" && statement.importClause?.name) bindings.set(statement.importClause.name.text, runner);
  }
  let found = false;
  let topLevel = false;
  let runner = null;
  const bindingNames = (name, result = new Set()) => {
    if (ts.isIdentifier(name)) result.add(name.text);
    else if (ts.isObjectBindingPattern(name) || ts.isArrayBindingPattern(name)) {
      for (const element of name.elements) if (ts.isBindingElement(element)) bindingNames(element.name, result);
    }
    return result;
  };
  const declares = (node, name) => {
    if (ts.isVariableStatement(node)) return node.declarationList.declarations.some((declaration) =>
      bindingNames(declaration.name).has(name) && !bindingDeclarations.get(name)?.has(declaration));
    if ((ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) && node.name?.text === name) return true;
    return false;
  };
  const declaresFunctionVar = (node, name) => {
    let found = false;
    const visitVar = (child) => {
      if (child !== node && ts.isFunctionLike(child)) return;
      if (ts.isVariableDeclarationList(child) && !(child.flags & ts.NodeFlags.BlockScoped) && child.declarations.some((declaration) =>
        bindingNames(declaration.name).has(name) && !bindingDeclarations.get(name)?.has(declaration))) found = true;
      if (!found) ts.forEachChild(child, visitVar);
    };
    if (node.body) visitVar(node.body);
    return found;
  };
  const shadowsBinding = (node, name) => {
    let current = node.parent;
    while (current) {
      if (ts.isFunctionLike(current)) {
        if (current.parameters.some((parameter) => bindingNames(parameter.name).has(name))) return true;
        if ((ts.isFunctionExpression(current) || ts.isClassExpression(current)) && current.name?.text === name) return true;
        if (declaresFunctionVar(current, name)) return true;
      }
      if (ts.isCatchClause(current) && current.variableDeclaration && bindingNames(current.variableDeclaration.name).has(name)) return true;
      if (ts.isForStatement(current) || ts.isForInStatement(current) || ts.isForOfStatement(current)) {
        const declaration = current.initializer ?? current.initializer;
        if (declaration && ts.isVariableDeclarationList(declaration) && declaration.declarations.some((entry) => bindingNames(entry.name).has(name))) return true;
      }
      if (ts.isBlock(current) || ts.isSourceFile(current)) {
        if (current.statements.some((statement) => declares(statement, name))) return true;
      }
      current = current.parent;
    }
    return false;
  };
  const rememberBinding = (name, declaration) => {
    if (!bindingDeclarations.has(name)) bindingDeclarations.set(name, new Set());
    bindingDeclarations.get(name).add(declaration);
  };
  const visitRequireBindings = (node) => {
    if (ts.isVariableDeclaration(node) && node.initializer && ts.isCallExpression(node.initializer) &&
        ts.isIdentifier(node.initializer.expression) && node.initializer.expression.text === "require" &&
        !shadowsBinding(node.initializer.expression, "require") && ts.isStringLiteralLike(node.initializer.arguments[0]) &&
        node.initializer.arguments[0].text === "node:test") {
      const declaration = node;
      const runner = "node-test";
      if (ts.isIdentifier(node.name)) {
        bindings.set(node.name.text, runner);
        namespaceBindings.add(node.name.text);
        rememberBinding(node.name.text, declaration);
      } else if (ts.isObjectBindingPattern(node.name)) {
        for (const element of node.name.elements) {
          if (!ts.isIdentifier(element.name)) continue;
          const importedName = element.propertyName
            ? ts.isIdentifier(element.propertyName) || ts.isStringLiteralLike(element.propertyName)
              ? element.propertyName.text : element.propertyName.getText(sourceFile)
            : element.name.text;
          if (!["test", "it", "describe", "suite"].includes(importedName)) continue;
          bindings.set(element.name.text, runner);
          if (["describe", "suite"].includes(importedName)) suiteBindings.add(element.name.text);
          rememberBinding(element.name.text, declaration);
        }
      }
    }
    ts.forEachChild(node, visitRequireBindings);
  };
  visitRequireBindings(sourceFile);
  if (!bindings.size) return null;
  const suiteCallback = (node) => {
    const call = node.parent;
    if (!ts.isCallExpression(call) || !call.arguments.includes(node)) return false;
    let expression = call.expression;
    let namespaceMember = null;
    while (ts.isPropertyAccessExpression(expression)) {
      namespaceMember = expression.name.text;
      expression = expression.expression;
    }
    if (!ts.isIdentifier(expression)) return false;
    const binding = expression.text;
    if (shadowsBinding(expression, binding)) return false;
    if (suiteBindings.has(binding)) return true;
    return namespaceBindings.has(binding) && ["describe", "suite"].includes(namespaceMember);
  };
  const executesDuringSuiteRegistration = (node) => {
    let current = node.parent;
    while (current) {
      if (ts.isFunctionLike(current) && !suiteCallback(current)) return false;
      current = current.parent;
    }
    return true;
  };
  const visit = (node) => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const name = ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) ? callee.name.text : null;
      const methodReceiver = ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression)
        ? callee.expression.text : null;
      const directBinding = bindings.has(name) && !shadowsBinding(callee, name);
      const methodBinding = methodReceiver && bindings.has(methodReceiver) && !shadowsBinding(callee.expression, methodReceiver) && TEST_REGISTRATION_METHODS.has(name);
      if (directBinding || methodBinding) {
        found = true;
        runner = bindings.get(name) ?? bindings.get(methodReceiver);
        if (executesDuringSuiteRegistration(node)) topLevel = true;
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return found ? { runner, topLevel } : null;
}

function commentRecords(source, language, file, suppliedSourceFile = null) {
  if (language === "javascript") {
    const kind = /\.[cm]?jsx?$/i.test(file) || /\.[cm]?tsx?$/i.test(file) ?
      /\.[cm]?(?:j|t)sx$/i.test(file) ? ts.ScriptKind.TSX : ts.ScriptKind.TS : ts.ScriptKind.TS;
    const variant = kind === ts.ScriptKind.TSX ? ts.LanguageVariant.JSX : ts.LanguageVariant.Standard;
    // Reuse only a compatible parse: extension casing can select a different JSX
    // mode in runner recognition, and JSX text must never become metadata comments.
    const sourceFile = suppliedSourceFile?.languageVariant === variant ? suppliedSourceFile
      : ts.createSourceFile(file || "scenario.ts", source, ts.ScriptTarget.Latest, true, kind);
    const excluded = [];
    const opaqueKinds = new Set([
      ts.SyntaxKind.StringLiteral, ts.SyntaxKind.NoSubstitutionTemplateLiteral,
      ts.SyntaxKind.TemplateHead, ts.SyntaxKind.TemplateMiddle, ts.SyntaxKind.TemplateTail,
      ts.SyntaxKind.RegularExpressionLiteral, ts.SyntaxKind.JsxText,
    ]);
    const collectOpaque = (node) => {
      if (opaqueKinds.has(node.kind)) {
        excluded.push({ start: node.getStart(sourceFile), end: node.getEnd() });
        return;
      }
      ts.forEachChild(node, collectOpaque);
    };
    collectOpaque(sourceFile);
    excluded.sort((left, right) => left.start - right.start);
    const scanner = ts.createScanner(ts.ScriptTarget.Latest, false,
      kind === ts.ScriptKind.TSX ? ts.LanguageVariant.JSX : ts.LanguageVariant.Standard, source);
    const records = [];
    let token = scanner.scan();
    while (token !== ts.SyntaxKind.EndOfFileToken) {
      if (token === ts.SyntaxKind.MultiLineCommentTrivia || token === ts.SyntaxKind.SingleLineCommentTrivia) {
        const start = scanner.getTokenPos();
        const end = scanner.getTextPos();
        const opaque = excluded.some((range) => start >= range.start && end <= range.end);
        if (!opaque) records.push({ start, end, text: source.slice(start, end), kind: token === ts.SyntaxKind.MultiLineCommentTrivia ? "block" : "line" });
      }
      token = scanner.scan();
    }
    return { records, sourceFile };
  }
  const records = language === "python" ? pythonCommentRecords(source) : language === "csharp" ? csharpCommentRecords(source) : [];
  return { records, sourceFile: null };
}

function pythonCommentRecords(source) {
  const records = [];
  let quote = null;
  let triple = false;
  let escaped = false;
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (quote) {
      if (escaped) { escaped = false; continue; }
      if (character === "\\") { escaped = true; continue; }
      if (triple && source.startsWith(quote.repeat(3), index)) { index += 2; quote = null; triple = false; continue; }
      if (!triple && character === quote) quote = null;
      else if (!triple && character === "\n") quote = null;
      continue;
    }
    if (character === "'" || character === '"') {
      quote = character;
      triple = source.startsWith(character.repeat(3), index);
      if (triple) index += 2;
      continue;
    }
    if (character === "#") {
      const start = index;
      while (index < source.length && source[index] !== "\n") index += 1;
      records.push({ start, end: index, text: source.slice(start, index), kind: "line" });
    }
  }
  return joinAdjacentLineComments(source, records);
}

function csharpCommentRecords(source) {
  const records = [];
  for (let index = 0; index < source.length; index += 1) {
    if (source[index] === "@" && source[index + 1] === '"') { index = skipQuotedString(source, index + 1, '"', true); continue; }
    if (source[index] === "@" && source[index + 1] === "$" && source[index + 2] === '"') { index = skipQuotedString(source, index + 2, '"', true); continue; }
    if (source[index] === "'" || source[index] === '"') { index = skipQuotedString(source, index, source[index], false); continue; }
    if (source.startsWith("//", index)) {
      const start = index;
      while (index < source.length && source[index] !== "\n") index += 1;
      records.push({ start, end: index, text: source.slice(start, index), kind: "line" });
      continue;
    }
    if (source.startsWith("/*", index)) {
      const start = index;
      const close = source.indexOf("*/", index + 2);
      index = close < 0 ? source.length - 1 : close + 1;
      records.push({ start, end: index + 1, text: source.slice(start, index + 1), kind: "block" });
    }
  }
  return joinAdjacentLineComments(source, records);
}

function skipQuotedString(source, quoteStart, quote, verbatim) {
  let quoteCount = 1;
  while (source[quoteStart + quoteCount] === quote) quoteCount += 1;
  const raw = quote === '"' && quoteCount >= 3;
  for (let index = quoteStart + quoteCount; index < source.length; index += 1) {
    if (raw && source.startsWith(quote.repeat(quoteCount), index)) return index + quoteCount - 1;
    if (!raw && source[index] === quote) {
      if (verbatim && source[index + 1] === quote) { index += 1; continue; }
      if (!verbatim && source[index - 1] === "\\") continue;
      return index;
    }
    if (!raw && !verbatim && source[index] === "\\") index += 1;
  }
  return source.length - 1;
}

function joinAdjacentLineComments(source, records) {
  const joined = [];
  for (const record of records) {
    const previous = joined.at(-1);
    const between = previous ? source.slice(previous.end, record.start) : null;
    if (previous?.kind === "line" && record.kind === "line" && /^(?:\r?\n)[\t ]*$/.test(between)) {
      previous.end = record.end;
      previous.text = `${previous.text}${between}${record.text}`;
    } else joined.push({ ...record });
  }
  return joined;
}

function cleanComment(record) {
  return record.text
    .replace(/^\s*\/\*\*?/, "").replace(/\*\/\s*$/, "")
    .split(/\r?\n/).map((line) => line.replace(/^\s*(?:\*|\/\/\/|\/\/|#)\s?/, "").trim()).join("\n");
}

function parseTarget(value) {
  const parts = value.split("#");
  const owner = parts.shift();
  if (!/^(?:application|package|technical):[a-z][a-z0-9-]*$/.test(owner ?? "") && owner !== "repository") return null;
  const result = { owner };
  let lastRank = 0;
  for (const part of parts) {
    const unit = part.match(/^unit:([a-zA-Z][a-zA-Z0-9_-]*)$/);
    const responsibility = part.match(/^responsibility:([A-Za-z0-9._/-]+)$/);
    const rank = unit ? 1 : responsibility ? 2 : 0;
    if (!rank || rank <= lastRank || (responsibility && (responsibility[1].startsWith("/") || responsibility[1].split("/").some((segment) => !segment || segment === "." || segment === "..")))) return null;
    lastRank = rank;
    if (unit) result.unit = unit[1];
    if (responsibility) result.responsibility = responsibility[1];
  }
  if (owner === "repository" && (result.unit || result.responsibility)) return null;
  return result;
}

function looksLikePreamble(record) {
  const text = record.text.trim();
  return /^#!|@license\b|\blicense\b|^#\s*(?:coding[:=]|-\*-.*coding|noqa\b|type:\s*ignore\b|pylint:|mypy:|flake8:)|^\/\*!|^\/\*\s*eslint(?:-|\s)|^\/\/\s*(?:eslint(?:-|\s)|<reference\b|@ts-(?:check|nocheck|expect-error|ignore))/i.test(text);
}

function firstCodePosition(sourceFile, source, language, records) {
  if (sourceFile) return sourceFile.statements.length ? sourceFile.statements[0].getStart(sourceFile) : Infinity;
  const ranges = records.map(({ start, end }) => [start, end]);
  for (let index = 0; index < source.length; index += 1) {
    if (/\s/.test(source[index])) continue;
    const containing = ranges.find(([start, end]) => index >= start && index < end);
    if (containing) { index = containing[1] - 1; continue; }
    const lineStart = source.lastIndexOf("\n", index - 1) + 1;
    const lineEnd = source.indexOf("\n", index);
    const line = source.slice(lineStart, lineEnd < 0 ? source.length : lineEnd).trim();
    if (language === "python" && /^#!|^#\s*(?:coding[:=]|-\*-|@license|license\b)/i.test(line)) continue;
    if (language === "csharp" && /^#(?:nullable|pragma|define|undef|line|region|endregion)\b/i.test(line)) {
      index = lineEnd < 0 ? source.length : lineEnd;
      continue;
    }
    return index;
  }
  return Infinity;
}

function emptyScenarioHeader() {
  return { blocks: [], fields: null,
    facts: { headerCount: 0, positionValid: null, syntaxValid: null, declared: null, targetRefs: [], requirementRefs: [] }, issues: [] };
}

/** Parse scenario metadata into facts. It does not assess prose quality or target existence. */
export function parseScenarioHeader(source, { file = "", language = sourceLanguage(file), sourceFile: suppliedSourceFile = null } = {}) {
  const { records, sourceFile } = commentRecords(source, language, file, suppliedSourceFile);
  const blocks = [];
  const issues = [];
  for (const record of records) {
    const text = cleanComment(record);
    if (!/(?:^|\n)\s*@scenario(?:-id|\s|$)|(?:^|\n)\s*@(?:targets|flow|expect|covers)\b/m.test(text)) continue;
    const values = {};
    const rawTags = [];
    let syntaxValid = true;
    for (const line of text.split(/\r?\n/)) {
      if (!line.includes("@")) continue;
      const match = line.match(/^@(\S+)(?:\s+(.+))?$/);
      if (!match) {
        if (/^@/.test(line)) syntaxValid = false;
        continue;
      }
      const [, tag, rawValue = ""] = match;
      if (!["scenario-id", "targets", "scenario", "flow", "expect", "covers"].includes(tag) ||
          Object.hasOwn(values, tag) || !rawValue.trim()) {
        syntaxValid = false;
        issues.push({ code: "invalid-scenario-metadata", tag, path: file });
        continue;
      }
      values[tag] = rawValue.trim();
      rawTags.push({ tag, value: rawValue.trim() });
    }
    if (values["scenario-id"] && !SCENARIO_PLACEHOLDERS.has(values["scenario-id"].trim().toLowerCase()) && !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(values["scenario-id"])) {
      syntaxValid = false;
      issues.push({ code: "invalid-scenario-id", path: file });
    }
    const placeholderFields = Object.fromEntries(Object.entries(values).filter(([, value]) => SCENARIO_PLACEHOLDERS.has(value.trim().toLowerCase())).map(([tag]) => [tag, true]));
    const isPresent = (tag) => Boolean(values[tag]?.trim()) && !placeholderFields[tag];
    const targetRefs = isPresent("targets") ? values.targets.split(",").map((item) => item.trim()) : [];
    const parsedTargets = targetRefs.map(parseTarget);
    if (parsedTargets.some((target) => target === null) || targetRefs.some((target) => !target)) {
      syntaxValid = false;
      issues.push({ code: "invalid-target-reference", path: file });
    }
    const requirementRefs = isPresent("covers") ? values.covers.split(",").map((item) => item.trim()) : [];
    if (requirementRefs.some((reference) => !reference)) {
      syntaxValid = false;
      issues.push({ code: "invalid-requirement-reference", path: file });
    }
    const fieldValue = isPresent;
    const valuesForFacts = {
      ...(isPresent("scenario-id") ? { scenarioId: values["scenario-id"] } : {}),
      ...(isPresent("targets") ? { targets: values.targets } : {}),
      ...(isPresent("scenario") ? { scenario: values.scenario } : {}),
      ...(isPresent("flow") ? { flow: values.flow } : {}),
      ...(isPresent("expect") ? { expectation: values.expect } : {}),
    };
    blocks.push({
      text: record.text,
      range: { start: record.start, end: record.end },
      fields: { ...values },
      targetRefs,
      parsedTargets,
      requirementRefs,
      placeholderFields,
      facts: {
        headerCount: null,
        positionValid: false,
        syntaxValid,
        scenarioId: valuesForFacts.scenarioId ?? null,
        values: valuesForFacts,
        declared: {
          scenarioId: fieldValue("scenario-id"), targets: fieldValue("targets"),
          scenario: fieldValue("scenario"), flow: fieldValue("flow"),
          expectation: fieldValue("expect"), covers: fieldValue("covers"),
        },
      },
      tags: rawTags,
    });
  }
  const headerCount = blocks.length;
  const firstCode = firstCodePosition(sourceFile, source, language, records);
  for (const block of blocks) {
    const before = records.filter((record) => record.start < block.range.start);
    const allowed = before.every(looksLikePreamble);
    block.facts.headerCount = headerCount;
    block.facts.positionValid = block.range.start <= firstCode && allowed;
    block.facts.declared.scenarioIdUnique = null;
    if (!block.facts.positionValid) issues.push({ code: "scenario-header-position", path: file });
  }
  if (headerCount > 1) issues.push({ code: "multiple-scenario-headers", path: file, count: headerCount });
  if (headerCount === 0) return emptyScenarioHeader();
  const first = blocks[0];
  return { blocks, fields: first.fields, facts: { ...first.facts, placeholderFields: first.placeholderFields, targetRefs: first.targetRefs.map((raw, index) => ({ raw, ...(first.parsedTargets[index] ?? {}) })), requirementRefs: first.requirementRefs }, issues };
}

function defaultRole(root, file, segments, ownerRoot, testRoot, detectedTest, discoveredTest, namedCandidate, assignedTest) {
  const lower = file.toLowerCase();
  if (segments.some((part) => VENDOR_DIRECTORIES.has(part.toLowerCase())) ||
      segments.some((_, index) => isVirtualEnvironmentDirectory(root, segments.slice(0, index + 1).join("/")))) return ["vendor", "path-segment"];
  if (segments.some((part) => ["fixtures", "fixture"].includes(part.toLowerCase())) || /\.fixture\.[cm]?[jt]sx?$/i.test(file)) return ["fixture", "path-or-name"];
  if (/\.snap$/.test(lower) || segments.includes("__snapshots__")) return ["snapshot", "snapshot-path"];
  const ownerRelative = ownerRoot ? path.posix.relative(ownerRoot, file) : file;
  if (OWNER_OUTPUT_DIRECTORIES.has(ownerRelative.split("/")[0]?.toLowerCase()) ||
      segments.slice(0, -1).some((part) => GENERATED_CACHE_DIRECTORIES.has(part.toLowerCase())) ||
      /\.generated\./i.test(file)) return ["generated", "path-or-name"];
  if (segments.some((part) => part.toLowerCase() === "support")) {
    if (detectedTest || discoveredTest || namedCandidate && assignedTest) return ["test", detectedTest ? "runner-api" : assignedTest ? "assigned-support-test" : "runner-discovery"];
    return ["support", "path-segment"];
  }
  if (detectedTest || discoveredTest) return ["test", detectedTest ? "runner-api" : "runner-discovery"];
  if (/^(?:vitest|playwright|jest|eslint|tsconfig|vite)\.config\./i.test(path.posix.basename(file))) return ["setup", "recognized-config-name"];
  if (testRoot && (file === testRoot || file.startsWith(`${testRoot}/`)) &&
      /(?:^|\/)(?:setup|global-setup|global-teardown)\.[cm]?[jt]sx?$/i.test(file)) return ["setup", "recognized-config-name"];
  if (testRoot && (file === testRoot || file.startsWith(`${testRoot}/`)) && namedCandidate) return ["test", "test-name"];
  if (assignedTest) return ["unclassified-candidate", "suite-selector"];
  if (testRoot && (file === testRoot || file.startsWith(`${testRoot}/`))) return ["support", "test-root"];
  if (namedCandidate || discoveredTest) return ["unclassified-candidate", discoveredTest ? "runner-discovery" : "test-name"];
  return ["production", "default"];
}

const inside = (parent, child) => parent === "." || parent === child || child.startsWith(`${parent}/`);

function isVirtualEnvironmentDirectory(root, relative) {
  const name = relative.split("/").at(-1)?.toLowerCase();
  if (VIRTUAL_ENV_DIRECTORIES.has(name)) return true;
  if (!MARKED_VIRTUAL_ENV_DIRECTORIES.has(name)) return false;
  try {
    const marker = fs.lstatSync(path.join(root, ...relative.split("/"), "pyvenv.cfg"));
    return marker.isFile() && !marker.isSymbolicLink();
  } catch { return false; }
}

function excludedDirectoryRole(root, relative, owners, ignorePatterns) {
  const segments = relative.split("/");
  if (segments.some((part) => VENDOR_DIRECTORIES.has(part.toLowerCase())) || isVirtualEnvironmentDirectory(root, relative)) return "vendor";
  if (segments.some((part) => GENERATED_CACHE_DIRECTORIES.has(part.toLowerCase()))) return "generated";
  const ownerRoot = ownerRootFor(relative, owners);
  const ownerRelative = ownerRoot ? path.posix.relative(ownerRoot, relative) : relative;
  if (OWNER_OUTPUT_DIRECTORIES.has(ownerRelative.split("/")[0]?.toLowerCase())) return "generated";
  if (isIgnoredPath(relative, ignorePatterns)) return "ignored";
  return null;
}

function matcher(pattern, cache) {
  let compiled = cache.get(pattern);
  if (!compiled) {
    compiled = new Minimatch(pattern, { dot: true });
    cache.set(pattern, compiled);
  }
  return compiled;
}

function compileSuites(suites, cache) {
  return suites.map((suite) => ({
    suite,
    include: (suite?.files?.include ?? []).map((pattern) => matcher(pattern, cache)),
    exclude: (suite?.files?.exclude ?? []).map((pattern) => matcher(pattern, cache)),
    // A literal path ending in /** excludes the entire subtree. Other patterns
    // still apply to each candidate through the normal matcher.
    excludedTrees: (suite?.files?.exclude ?? []).filter((pattern) => /^[\w.@/-]+\/\*\*$/.test(pattern))
      .map((pattern) => pattern.slice(0, -3)),
  }));
}

function matchesAny(file, matchers) {
  return matchers.some((compiled) => compiled.match(file));
}

function pathIsInSelector(file, suites) {
  return suites.some(({ include, exclude }) => matchesAny(file, include) && !matchesAny(file, exclude));
}

function suitesBelow(directory, suites) {
  return suites.filter(({ include, excludedTrees }) => !excludedTrees.some((tree) => inside(tree, directory)) &&
    include.some((pattern) => pattern.match(directory, true)));
}

function readDirectory(root, relative, issues) {
  try { return fs.readdirSync(path.join(root, relative), { withFileTypes: true }); }
  catch (error) {
    if (error.code !== "ENOENT") issues.push({ code: "inventory-read-error", path: relative, message: error.message });
    return [];
  }
}

// Probe only directory entries, never read payload files or follow symlinks.
function selectsBoundaryFiles(root, directory, suites, issues) {
  return suites.length > 0 && readDirectory(root, directory, issues).some((entry) => {
    const child = `${directory}/${entry.name}`;
    if (entry.isDirectory()) return selectsBoundaryFiles(root, child, suitesBelow(child, suites), issues);
    return (entry.isFile() || entry.isSymbolicLink()) && pathIsInSelector(child, suites);
  });
}

function ownerSourceRootFor(file, owners, roots = ownerRootIndex(owners)) {
  const owner = indexedDeepestOwner(file, roots);
  if (!owner || owner.management !== "managed") return null;
  return (owner.sourceRoots ?? []).map((sourceRoot) => ({ owner, root: ownerRootPath(owner, sourceRoot) }))
    .filter(({ root }) => inside(root, file)).sort((left, right) => right.root.length - left.root.length)[0] ?? null;
}

function ownerTestRootFor(file, owners, roots = ownerRootIndex(owners)) {
  const owner = indexedDeepestOwner(file, roots);
  if (!owner || owner.management !== "managed") return null;
  const root = ownerRootPath(owner, owner.testRoot ?? "tests");
  return inside(root, file) ? { owner, root } : null;
}

function ownerRootIndex(owners) {
  const roots = new Map();
  for (const owner of owners) {
    const root = ownerRootPath(owner, ".");
    if (!roots.has(root)) roots.set(root, []);
    roots.get(root).push(owner);
  }
  return roots;
}

function indexedDeepestOwner(file, roots) {
  const segments = file.split("/");
  let ownersAtRoot = roots.get(".");
  let root = "";
  for (const segment of segments) {
    root = root ? `${root}/${segment}` : segment;
    if (roots.has(root)) ownersAtRoot = roots.get(root);
  }
  return ownersAtRoot?.length === 1 ? ownersAtRoot[0] : null;
}

function declaredScopeIntersects(directory, owners) {
  return owners.some((owner) => owner.management === "managed" &&
    [...(owner.sourceRoots ?? []).map((sourceRoot) => ownerRootPath(owner, sourceRoot)),
      ownerRootPath(owner, owner.testRoot ?? "tests")]
      .some((scope) => inside(directory, scope) || inside(scope, directory)));
}

function testingScopeOverridesIgnore(file, owners, suites, requiredPaths, ownerRoots = ownerRootIndex(owners), compiledSuites = compileSuites(suites, new Map())) {
  if (ownerSourceRootFor(file, owners, ownerRoots)) return true;
  const selectedOwner = ownerTestRootFor(file, owners, ownerRoots);
  if (!selectedOwner || selectedOwner.owner.management !== "managed") return false;
  if (requiredPaths.includes(file)) return true;
  return compiledSuites.some(({ suite, include, exclude }) => suite?.owner === selectedOwner.owner.owner &&
    matchesAny(file, include) && !matchesAny(file, exclude));
}

function configuredIgnoreApplies(file, options) {
  return isIgnoredPath(file, options.ignorePatterns ?? []) &&
    !testingScopeOverridesIgnore(file, options.owners ?? [], options.suites ?? [], options.requiredPaths ?? [], options.ownerRoots, options.compiledSuites);
}

function walk(root, relative, records, issues, options = {}) {
  const names = new Map();
  for (const entry of readDirectory(root, relative, issues)) {
    const key = entry.name.toLocaleLowerCase("en-US");
    const previous = names.get(key);
    if (previous && previous !== entry.name) issues.push({ code: "case-collision", path: relative || ".", names: [previous, entry.name].sort() });
    else names.set(key, entry.name);
    const child = relative ? `${relative}/${entry.name}` : entry.name;
    if (entry.isSymbolicLink()) {
      issues.push({ code: "symbolic-link", path: child });
      records.push({ path: child, role: "unknown", roleOrigin: "symbolic-link", symlink: true, language: sourceLanguage(child), executable: false, candidate: false, recognition: "unavailable" });
    } else if (entry.isDirectory()) {
      const boundaryRole = excludedDirectoryRole(root, child, options.owners, options.ignorePatterns);
      if (!boundaryRole) {
        walk(root, child, records, issues, options);
        continue;
      }
      const requiredBelow = options.requiredPaths?.some((file) => inside(child, file));
      const candidates = suitesBelow(child, options.compiledSuites);
      const cacheBoundary = child.split("/").some((part) => GENERATED_CACHE_DIRECTORIES.has(part.toLowerCase()));
      const hardBoundary = boundaryRole === "vendor" || cacheBoundary;
      const generatedOutput = boundaryRole === "generated" && !cacheBoundary;
      const selectsPayload = (hardBoundary || generatedOutput) && selectsBoundaryFiles(root, child, candidates, issues);
      const declaredScope = declaredScopeIntersects(child, options.owners ?? []);
      const pruneIgnored = boundaryRole === "ignored" && !requiredBelow && !candidates.length && !declaredScope;
      const pruneGenerated = generatedOutput && (requiredBelow || selectsPayload ||
        isIgnoredPath(child, options.ignorePatterns ?? []) && !declaredScope);
      if (hardBoundary || pruneIgnored || pruneGenerated) {
        records.push({ path: child, role: boundaryRole, roleOrigin: "excluded-directory" });
        if (selectsPayload) {
          issues.push({ code: "inventory-boundary-selector", path: child, role: boundaryRole, source: "suite-declaration" });
        }
      } else walk(root, child, records, issues, options);
    } else if (entry.isFile()) {
      const ignored = configuredIgnoreApplies(child, options);
      const selected = options.requiredPaths?.includes(child) || pathIsInSelector(child, options.compiledSuites);
      const insideDeclaredTestRoot = Boolean(ownerTestRootFor(child, options.owners ?? [], options.ownerRoots));
      if (!ignored || selected || insideDeclaredTestRoot) records.push({ path: child, stat: { size: entry.size },
        ...(insideDeclaredTestRoot ? { inventorySource: "declared-test-root" } : {}), ...(ignored ? { ignoredByConfiguration: true } : {}) });
    }
  }
}

function ownerRootPath(owner, declaredPath) {
  const ownerRoot = normalizePath(owner.root ?? ".");
  const value = normalizePath(declaredPath);
  if (ownerRoot === "." || value === ownerRoot || value.startsWith(`${ownerRoot}/`)) return value;
  return path.posix.join(ownerRoot, value);
}

function sourceRootFor(file, owners) {
  return owners.flatMap((owner) => (owner.sourceRoots ?? []).map((sourceRoot) => ({
    owner: owner.owner ?? owner.id, root: ownerRootPath(owner, sourceRoot),
  }))).filter(({ root }) => file === root || file.startsWith(`${root}/`)).sort((a, b) => b.root.length - a.root.length)[0] ?? null;
}

function testRootFor(file, owners, roots = ownerRootIndex(owners)) {
  const owner = indexedDeepestOwner(file, roots);
  if (!owner) return null;
  const root = ownerRootPath(owner, owner.testRoot ?? "tests");
  return inside(root, file) ? { owner: owner.owner ?? owner.id, root } : null;
}

function ownerRootFor(file, owners, roots = ownerRootIndex(owners)) {
  const segments = file.split("/");
  let found = null;
  let current = "";
  for (const segment of segments) {
    current = current ? `${current}/${segment}` : segment;
    if (roots.has(current)) found = current;
  }
  return found;
}

function normalizeInputPath(file, absoluteRoot) {
  if (typeof file !== "string" || file.trim() === "") return null;
  const relative = path.isAbsolute(file) ? path.relative(absoluteRoot, file) : file.replaceAll("\\", "/");
  return path.posix.normalize(relative).replace(/^\.\//, "");
}

function inputPathIssue(source, state, relative) {
  const prefix = source === "runner-discovery" ? "discovery" : source === "suite-declaration" ? "assignment" : "inventory-path";
  if (state === "outside") return { code: `${prefix}-outside-repository`, path: relative };
  if (state === "missing") return { code: `${prefix}-path-missing`, path: relative };
  if (state === "not-file") return { code: `${prefix}-path-not-file`, path: relative };
  return null;
}

function inspectRepositoryFile(root, relative, source, issues) {
  if (!relative || relative === "." || path.posix.isAbsolute(relative) || relative === ".." ||
      relative.startsWith("../") || /^[A-Za-z]:\//.test(relative)) {
    issues.push(inputPathIssue(source, "outside", relative));
    return { state: "outside" };
  }

  const segments = relative.split("/");
  let current = root;
  for (const [index, segment] of segments.entries()) {
    current = path.join(current, segment);
    let stat;
    try { stat = fs.lstatSync(current); }
    catch (error) {
      if (error.code === "ENOENT" || error.code === "ENOTDIR") {
        issues.push(inputPathIssue(source, "missing", relative));
        return { state: "missing" };
      }
      issues.push({ code: "inventory-read-error", path: relative, message: error.message });
      return { state: "unavailable" };
    }
    const final = index === segments.length - 1;
    if (stat.isSymbolicLink()) {
      if (final) issues.push({ code: "symbolic-link", path: relative });
      else issues.push({ code: "symbolic-link-parent", path: relative, parent: segments.slice(0, index + 1).join("/") });
      return { state: final ? "symlink" : "symlink-parent" };
    }
    if (!final && !stat.isDirectory()) {
      issues.push(inputPathIssue(source, "not-file", relative));
      return { state: "not-file" };
    }
    if (final) {
      if (!stat.isFile()) {
        issues.push(inputPathIssue(source, "not-file", relative));
        return { state: "not-file" };
      }
      return { state: "file", stat };
    }
  }
  return { state: "not-file" };
}

function inspectDeclaredSourceRoot(root, relative, owner, variant, expectedKind, generated, issues) {
  if (typeof relative !== "string" || !relative || path.posix.isAbsolute(relative) || relative === ".." ||
      relative.startsWith("../") || /^[A-Za-z]:\//.test(relative)) {
    issues.push({ code: "source-root-path-invalid", path: relative, owner, variant });
    return { owner, path: relative, variant, expectedKind: expectedKind ?? "file-or-directory", actualKind: "unknown", status: "unknown", generated };
  }
  const expected = expectedKind ?? "file-or-directory";
  if (relative === ".") return { owner, path: relative, variant, expectedKind: expected, actualKind: "directory",
    status: expected === "file" ? "wrong-kind" : "present", generated };
  let current = root;
  const segments = relative.split("/");
  for (const [index, segment] of segments.entries()) {
    current = path.join(current, segment);
    let stat;
    try { stat = fs.lstatSync(current); }
    catch (error) {
      if (error.code === "ENOENT" || error.code === "ENOTDIR") {
        return { owner, path: relative, variant, expectedKind: expected, actualKind: "missing", status: generated ? "unknown" : "absent", generated };
      }
      issues.push({ code: "source-root-read-error", path: relative, owner, variant, message: error.message });
      return { owner, path: relative, variant, expectedKind: expected, actualKind: "unknown", status: "unknown", generated };
    }
    if (stat.isSymbolicLink()) {
      issues.push({ code: "source-root-symbolic-link", path: relative, owner, variant });
      return { owner, path: relative, variant, expectedKind: expected, actualKind: "unknown", status: "unknown", generated };
    }
    const final = index === segments.length - 1;
    if (!final && !stat.isDirectory()) {
      return { owner, path: relative, variant, expectedKind: expected, actualKind: "blocked-by-file", status: "wrong-kind", generated };
    }
    if (final) {
      const actualKind = stat.isDirectory() ? "directory" : stat.isFile() ? "file" : "other";
      const expectedMatch = expected === "file-or-directory" ? ["file", "directory"].includes(actualKind) : actualKind === expected;
      return { owner, path: relative, variant, expectedKind: expected, actualKind,
        status: expectedMatch ? "present" : "wrong-kind", generated };
    }
  }
  return { owner, path: relative, variant, expectedKind: expected, actualKind: "unknown", status: "unknown", generated };
}

function collectSourceRootFacts(root, owners, suites, issues) {
  const facts = [];
  for (const owner of owners) {
    if (owner.management !== "managed" || !suites.some((suite) => suite.owner === owner.owner)) continue;
    const variants = [...new Set(suites.filter((suite) => suite.owner === owner.owner)
      .flatMap((suite) => (suite.variants ?? []).map(({ id }) => id)))];
    for (const sourceRoot of owner.sourceRoots ?? []) {
      const sourceRootKey = path.posix.relative(owner.root, sourceRoot) || ".";
      const selectedVariants = owner.sourceRootVariants?.[sourceRootKey] ?? variants;
      const generated = owner.generatedSourceRoots?.includes(sourceRootKey) === true;
      for (const variant of selectedVariants.length ? selectedVariants : ["default"]) {
        facts.push(inspectDeclaredSourceRoot(root, sourceRoot, owner.owner, variant,
          owner.sourceRootKinds?.[sourceRootKey], generated, issues));
      }
    }
  }
  return facts;
}

function validTestSyntaxFacts(facts) {
  return facts && (facts.runnerFacts === null || typeof facts.runnerFacts?.runner === "string" && typeof facts.runnerFacts.topLevel === "boolean") &&
    (Array.isArray(facts.scenario?.blocks) && Array.isArray(facts.scenario.issues) &&
      (facts.scenario.facts?.headerCount === 0 || facts.scenario.fields && facts.scenario.facts?.declared && facts.scenario.blocks[0]?.facts?.declared));
}

function localImportFingerprint(root, filename, cache) {
  const inputs = new Map();
  function visit(file) {
    if (inputs.has(file)) return;
    if (!cache.has(file)) {
      let source;
      try { source = fs.readFileSync(file, "utf8"); } catch { return; }
      const fingerprint = createHash("sha256").update(source).digest("hex");
      const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, false, ts.getScriptKindFromFileName(file));
      const targets = [];
      for (const statement of ast.statements) {
        if (ts.isImportDeclaration(statement) && statement.importClause?.isTypeOnly ||
            ts.isExportDeclaration(statement) && statement.isTypeOnly) continue;
        const specifier = (ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) && statement.moduleSpecifier;
        if (!specifier || !ts.isStringLiteral(specifier)) continue;
        const target = resolveLocalScript(root, file, specifier.text);
        if (target) targets.push(target);
      }
      cache.set(file, { fingerprint, targets });
    }
    const { fingerprint, targets } = cache.get(file);
    inputs.set(file, fingerprint);
    for (const target of targets) visit(target);
  }
  visit(filename);
  return createHash("sha256").update(JSON.stringify([...inputs].sort().map(([file, fingerprint]) =>
    [path.relative(root, file), fingerprint]))).digest("hex");
}

function testSyntaxFacts(root, file, language, cache, moduleCache, dependencyCache) {
  try {
    const source = fs.readFileSync(path.resolve(root, file), "utf8");
    const filename = path.resolve(root, file);
    const dependencyFingerprint = language === "javascript" ? localImportFingerprint(root, filename, dependencyCache) : "";
    const { key, facts } = cache.get({ relativePath: file, scriptKind: `${language}:${dependencyFingerprint}`, source });
    if (facts) return { runnerFacts: facts.runnerFacts, scenario: structuredClone(facts.scenario) };
    const ast = language === "javascript" ? ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true,
      file.endsWith(".tsx") || file.endsWith(".jsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS) : null;
    const observed = { runnerFacts: ast ? recognizedTestRunner(ast, { root, filename, moduleCache }) : null,
      scenario: /@(?:scenario|targets|flow|expect|covers)/.test(source)
        ? parseScenarioHeader(source, { file, language, sourceFile: ast }) : emptyScenarioHeader() };
    const parseError = ast?.parseDiagnostics.length;
    if (parseError) return { ...observed, parseError };
    cache.set(key, observed);
    return observed;
  } catch (error) {
    return { runnerFacts: null, scenario: null, parseError: error.message };
  }
}

/** Inventory the working tree, including untracked files, inside one shared test boundary. */
export function collectTestingInventory({ root, owners = [], suites = [], discoveredFiles = [], assignedTestFiles = [], filePaths = null, ignorePatterns = [], cacheDirectory, observeScript } = {}) {
  if (!root) throw new TypeError("collectTestingInventory requires a repository root.");
  const absoluteRoot = path.resolve(root);
  const records = [];
  const issues = [];
  const cache = createFileFactsCache({ root: absoluteRoot, ...(cacheDirectory ? { cacheDirectory } : {}), kind: "test-syntax",
    recognizerDigest, typescriptVersion: ts.version, validateFacts: validTestSyntaxFacts });
  const moduleCache = new Map();
  const dependencyCache = new Map();
  // A context belongs to this inventory call: repeated suites and files reuse
  // compiled Minimatch instances without retaining repository state globally.
  const globCache = new Map();
  const compiledSuites = compileSuites(suites, globCache);
  const compiledBySuite = new Map(compiledSuites.map((entry) => [entry.suite, entry]));
  const ownerRoots = ownerRootIndex(owners);
  const normalizeInputs = (values, source) => new Set(values.flatMap((file) => {
    const relative = normalizeInputPath(file, absoluteRoot);
    if (relative === null) {
      issues.push({ code: `${source}-path-invalid`, path: typeof file === "string" ? file : null });
      return [];
    }
    return [relative];
  }));
  const discovered = normalizeInputs(discoveredFiles, "discovery");
  const assigned = normalizeInputs(assignedTestFiles, "assignment");
  const requiredPaths = [...new Set([...discovered, ...assigned])];
  if (Array.isArray(filePaths)) {
    for (const input of filePaths) {
      const filename = normalizeInputPath(input, absoluteRoot);
      if (filename === null) {
        issues.push({ code: "inventory-path-invalid", path: typeof input === "string" ? input : null });
        continue;
      }
      const inspected = inspectRepositoryFile(absoluteRoot, filename, "file-inventory", issues);
      if (inspected.state === "file") records.push({ path: filename, stat: { size: inspected.stat.size },
        ...(configuredIgnoreApplies(filename, { owners, suites, compiledSuites, ownerRoots, ignorePatterns, requiredPaths }) ? { ignoredByConfiguration: true } : {}) });
      else if (inspected.state === "symlink") records.push({ path: filename, role: "unknown", roleOrigin: "symbolic-link",
        symlink: true, language: sourceLanguage(filename), executable: false, candidate: false, recognition: "unavailable" });
    }
  } else walk(absoluteRoot, "", records, issues, { owners, suites, compiledSuites, ownerRoots, ignorePatterns, requiredPaths });
  const suiteAssignments = new Map();
  for (const suite of suites) {
    if (!suite?.files?.include || typeof suite.cwd !== "string") continue;
    for (const record of records) {
      if (!record.stat) continue;
      const compiled = compiledBySuite.get(suite);
      if (matchesAny(record.path, compiled.include) && !matchesAny(record.path, compiled.exclude)) {
        assigned.add(record.path);
        if (!suiteAssignments.has(record.path)) suiteAssignments.set(record.path, []);
        suiteAssignments.get(record.path).push(suite.id);
      }
    }
  }
  const explicitByPath = new Map([...discovered].map((file) => [file, "runner-discovery"]));
  for (const file of assigned) if (!explicitByPath.has(file)) explicitByPath.set(file, "suite-declaration");
  const explicitPaths = [...explicitByPath];
  for (const [file, source] of explicitPaths) {
    if (records.some((record) => record.path === file && (record.stat || record.symlink))) continue;
    const inspected = inspectRepositoryFile(absoluteRoot, file, source, issues);
    if (inspected.state === "file") records.push({ path: file, stat: { size: inspected.stat.size },
      ...(configuredIgnoreApplies(file, { owners, suites, compiledSuites, ownerRoots, ignorePatterns, requiredPaths }) ? { ignoredByConfiguration: true } : {}) });
    else if (inspected.state === "symlink") records.push({ path: file, role: "unknown", roleOrigin: "symbolic-link",
      symlink: true, language: sourceLanguage(file), executable: false, candidate: true,
      ...(source === "runner-discovery" ? { discovered: true, recognition: "runner-discovery" } : {}) });
  }
  const explicit = new Set([...discovered, ...assigned]);
  const ignoreOptions = { owners, suites, compiledSuites, ownerRoots, ignorePatterns, requiredPaths: [...explicit] };
  const selectedRecords = records.filter((record) => !record.stat || !configuredIgnoreApplies(record.path, ignoreOptions) ||
    explicit.has(record.path) || suiteAssignments.has(record.path) || record.inventorySource === "declared-test-root" ||
    ownerTestRootFor(record.path, owners, ownerRoots));
  const files = [];
  for (const record of selectedRecords) {
    if (!record.stat) { files.push(record); continue; }
    const file = record.path;
    const language = sourceLanguage(file);
    const segments = file.split("/");
    const { candidate: namedCandidate, level } = testNameFacts(file, language);
    const { runnerFacts, scenario, parseError } = ["javascript", "python", "csharp"].includes(language)
      ? testSyntaxFacts(absoluteRoot, file, language, cache, moduleCache, dependencyCache) : { runnerFacts: null, scenario: null };
    const discoveredTest = discovered.has(file);
    const assignedTest = assigned.has(file);
    const inferredRunner = runnerFacts?.runner ?? null;
    const astTest = runnerFacts?.topLevel === true;
    const recognizedCandidate = namedCandidate || astTest || discoveredTest || assignedTest;
    const ownerRoot = ownerRootFor(file, owners, ownerRoots);
    const testRoot = testRootFor(file, owners, ownerRoots);
    const [baseRole, baseRoleOrigin] = defaultRole(absoluteRoot, file, segments, ownerRoot, testRoot?.root, astTest, discoveredTest, namedCandidate, assignedTest);
    const ignoredByConfiguration = configuredIgnoreApplies(file, ignoreOptions);
    const selectedByDeclaration = discoveredTest || assignedTest;
    const role = ignoredByConfiguration && selectedByDeclaration && !["fixture", "vendor", "generated", "snapshot"].includes(baseRole)
      ? "ignored" : baseRole;
    const roleOrigin = role === "ignored" ? "configured-ignore" : baseRoleOrigin;
    const payload = ["fixture", "vendor", "generated", "snapshot", "ignored"].includes(role);
    const candidate = recognizedCandidate && role !== "generated" && (role !== "support" || discoveredTest || namedCandidate);
    const discoveryConflict = payload && (discoveredTest || assignedTest);
    if (discoveryConflict) issues.push({ code: "payload-discovery-conflict", path: file, role,
      source: discoveredTest ? "runner-discovery" : "suite-declaration" });
    const activeSupportTest = role === "test" && ["discovered-support-test", "assigned-support-test", "runner-api", "runner-discovery"].includes(roleOrigin);
    const active = candidate && !payload && (role !== "support" || activeSupportTest) && role !== "setup";
    const ownerMatch = testRoot ?? sourceRootFor(file, owners);
    const result = {
      path: file, role, roleOrigin, owner: ownerMatch?.owner ?? null,
      sourceRoot: sourceRootFor(file, owners)?.root ?? null,
      testRoot: testRoot?.root ?? null,
      language, level: level ?? null, executable: Boolean(active), candidate: Boolean(candidate),
      recognition: discoveredTest ? "runner-discovery" : astTest ? "recognized-api" : runnerFacts ? "deferred-registration" : namedCandidate ? "legacy-name" : assignedTest ? "suite-selector" : "none",
      ...(suiteAssignments.has(file) ? { assignedSuites: [...suiteAssignments.get(file)].sort() } : {}),
      ...(testRoot ? { inventorySource: "declared-test-root" } : {}),
      ...(candidate && !suiteAssignments.has(file) ? { suiteSelectionReason: "no-declared-suite-selector-matches" } : {}),
      ...(inferredRunner ? { runner: inferredRunner } : {}),
      ...(discoveredTest ? { discovered: true } : {}),
      ...(ignoredByConfiguration ? { ignoredByConfiguration: true, ...(role !== baseRole ? { ignoredRole: baseRole } : {}) } : {}),
      ...(scenario ? { scenario } : {}),
      ...(parseError ? { parseError } : {}),
      ...(discoveryConflict ? { discoveryConflict: true } : {}),
      ...(language === "unknown" && candidate ? { limitations: ["test-language-parser-unavailable"] } : {}),
    };
    files.push(result);
  }
  const orderedFiles = files.sort((a, b) => a.path.localeCompare(b.path));
  const filesByScenarioId = new Map();
  for (const file of orderedFiles) {
    if (file.executable !== true || !file.scenario?.facts?.declared?.scenarioId) continue;
    const id = file.scenario.fields["scenario-id"];
    if (!filesByScenarioId.has(id)) filesByScenarioId.set(id, []);
    filesByScenarioId.get(id).push(file);
  }
  for (const [id, occurrences] of filesByScenarioId) {
    const first = occurrences[0].path;
    for (const [index, file] of occurrences.entries()) {
      const unique = occurrences.length === 1;
      file.scenario.facts.declared.scenarioIdUnique = unique;
      file.scenario.blocks[0].facts.declared.scenarioIdUnique = unique;
      if (index > 0) issues.push({ code: "duplicate-scenario-id", path: file.path, id, first });
    }
  }
  const inventory = { files: orderedFiles, issues, sourceRoots: collectSourceRootFacts(absoluteRoot, owners, suites, issues), capabilities: {
    javascriptAst: { status: "observed", parser: `typescript@${ts.version}` },
    pythonAst: { status: "unavailable" }, csharpAst: { status: "unavailable" },
    runnerDiscovery: discoveredFiles.length ? "observed" : "not-provided",
  } };
  if (observeScript) {
    for (const [filename, { fingerprint }] of dependencyCache) observeScript(filename, fingerprint);
  }
  Object.defineProperty(inventory, "syntaxCache", { value: cache.stats });
  return inventory;
}

