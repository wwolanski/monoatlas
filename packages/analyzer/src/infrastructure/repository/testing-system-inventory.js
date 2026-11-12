import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { minimatch } from "minimatch";

const JS_EXTENSIONS = new Set([".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".mts", ".cts"]);
const TEST_NAME = /(?:^|\.)(?:test|spec)(?:\.[cm]?[jt]sx?)$/i;
const LEVEL_NAME = /\.(unit|integration|e2e)\.test\.[cm]?[jt]sx?$/i;
const TEST_RUNNER_MODULES = new Set(["vitest", "node:test", "@playwright/test", "playwright/test"]);
const TEST_REGISTRATION_METHODS = new Set(["concurrent", "describe", "each", "fails", "for", "it", "only", "parallel", "retry", "runIf", "sequential", "serial", "skip", "skipIf", "suite", "test", "todo"]);
const OWNER_OUTPUT_DIRECTORIES = new Set(["generated", "dist", "build", "coverage", "test-results", "playwright-report"]);
const SCENARIO_PLACEHOLDERS = new Set(["todo", "tbd", "fixme", "placeholder", "n/a"]);
const SKIP_WALK = new Set([".git", "node_modules", ".codegraph"]);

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

function testNameFacts(file, language) {
  const base = path.posix.basename(file);
  const match = base.match(LEVEL_NAME);
  const profiled = language === "python" ? /^test_.+\.py$/i.test(base) || /_test\.py$/i.test(base)
    : language === "csharp" ? /(?:tests|test)\.cs$/i.test(base) : false;
  const oldName = profiled || TEST_NAME.test(base) || /(?:^|\/)__tests__\/[^/]+\.(?:[cm]?[jt]sx?|py|cs)$/i.test(file);
  return { candidate: oldName, level: match?.[1]?.toLowerCase() ?? null, namedLevel: Boolean(match) };
}

function recognizedTestRunner(sourceFile) {
  const bindings = new Map();
  const suiteBindings = new Set();
  const namespaceBindings = new Set();
  const bindingDeclarations = new Map();
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier) ||
        !TEST_RUNNER_MODULES.has(statement.moduleSpecifier.text)) continue;
    const module = statement.moduleSpecifier.text;
    const runner = module === "node:test" ? "node-test" : module.includes("playwright") ? "playwright" : "vitest";
    const named = statement.importClause?.namedBindings;
    if (named && ts.isNamedImports(named)) for (const element of named.elements) {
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

function commentRecords(source, language, file) {
  if (language === "javascript") {
    const kind = /\.[cm]?jsx?$/i.test(file) || /\.[cm]?tsx?$/i.test(file) ?
      /\.[cm]?(?:j|t)sx$/i.test(file) ? ts.ScriptKind.TSX : ts.ScriptKind.TS : ts.ScriptKind.TS;
    const sourceFile = ts.createSourceFile(file || "scenario.ts", source, ts.ScriptTarget.Latest, true, kind);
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

/** Parse scenario metadata into facts. It does not assess prose quality or target existence. */
export function parseScenarioHeader(source, { file = "", language = sourceLanguage(file) } = {}) {
  const { records, sourceFile } = commentRecords(source, language, file);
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
  if (headerCount === 0) return { blocks, fields: null, facts: { headerCount, positionValid: null, syntaxValid: null, declared: null, targetRefs: [], requirementRefs: [] }, issues };
  const first = blocks[0];
  return { blocks, fields: first.fields, facts: { ...first.facts, placeholderFields: first.placeholderFields, targetRefs: first.targetRefs.map((raw, index) => ({ raw, ...(first.parsedTargets[index] ?? {}) })), requirementRefs: first.requirementRefs }, issues };
}

function defaultRole(file, segments, ownerRoot, testRoot, detectedTest, discoveredTest, namedCandidate, assignedTest) {
  const lower = file.toLowerCase();
  if (segments.some((part) => ["node_modules", "vendor", "vendors", "third_party", "third-party"].includes(part.toLowerCase()))) return ["vendor", "path-segment"];
  if (segments.some((part) => ["fixtures", "fixture"].includes(part.toLowerCase())) || /\.fixture\.[cm]?[jt]sx?$/i.test(file)) return ["fixture", "path-or-name"];
  if (/\.snap$/.test(lower) || segments.includes("__snapshots__")) return ["snapshot", "snapshot-path"];
  const ownerRelative = ownerRoot ? path.posix.relative(ownerRoot, file) : file;
  if (OWNER_OUTPUT_DIRECTORIES.has(ownerRelative.split("/")[0]?.toLowerCase()) || /\.generated\./i.test(file)) return ["generated", "path-or-name"];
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

function walk(root, relative, records, issues) {
  let entries;
  try { entries = fs.readdirSync(path.join(root, relative), { withFileTypes: true }); }
  catch (error) {
    if (error.code === "ENOENT") return;
    issues.push({ code: "inventory-read-error", path: relative, message: error.message });
    return;
  }
  const names = new Map();
  for (const entry of entries) {
    const key = entry.name.toLocaleLowerCase("en-US");
    const previous = names.get(key);
    if (previous && previous !== entry.name) issues.push({ code: "case-collision", path: relative || ".", names: [previous, entry.name].sort() });
    else names.set(key, entry.name);
    const child = relative ? `${relative}/${entry.name}` : entry.name;
    if (entry.isSymbolicLink()) {
      issues.push({ code: "symbolic-link", path: child });
      records.push({ path: child, role: "unknown", roleOrigin: "symbolic-link", symlink: true, language: sourceLanguage(child), executable: false, candidate: false, recognition: "unavailable" });
    } else if (entry.isDirectory()) {
      if (SKIP_WALK.has(entry.name)) records.push({ path: child, role: "vendor", roleOrigin: "excluded-directory" });
      else walk(root, child, records, issues);
    } else if (entry.isFile()) records.push({ path: child, stat: { size: entry.size } });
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

function testRootFor(file, owners) {
  return owners.map((owner) => ({ owner: owner.owner ?? owner.id, root: ownerRootPath(owner, owner.testRoot ?? "tests") }))
    .filter(({ root }) => file === root || file.startsWith(`${root}/`)).sort((a, b) => b.root.length - a.root.length)[0] ?? null;
}

function ownerRootFor(file, owners) {
  return owners.map((owner) => ownerRootPath(owner, "."))
    .filter((root) => file === root || file.startsWith(`${root}/`)).sort((a, b) => b.length - a.length)[0] ?? null;
}

/** Inventory a repository without following symlinks or trusting allowed filename globs. */
export function collectTestingInventory({ root, owners = [], suites = [], discoveredFiles = [], assignedTestFiles = [], filePaths = null } = {}) {
  if (!root) throw new TypeError("collectTestingInventory requires a repository root.");
  const absoluteRoot = path.resolve(root);
  const records = [];
  const issues = [];
  if (Array.isArray(filePaths)) {
    for (const file of filePaths) records.push({ path: normalizePath(path.isAbsolute(file) ? path.relative(absoluteRoot, file) : file), stat: {} });
  } else walk(absoluteRoot, "", records, issues);
  const discovered = new Set(discoveredFiles.map((file) => normalizePath(path.isAbsolute(file) ? path.relative(absoluteRoot, file) : file)));
  const assigned = new Set(assignedTestFiles.map((file) => normalizePath(path.isAbsolute(file) ? path.relative(absoluteRoot, file) : file)));
  const suiteAssignments = new Map();
  for (const suite of suites) {
    if (!suite?.files?.include || typeof suite.cwd !== "string") continue;
    for (const record of records) {
      if (!record.stat) continue;
      if (suite.files.include.some((pattern) => minimatch(record.path, pattern, { dot: true })) &&
          !suite.files.exclude?.some((pattern) => minimatch(record.path, pattern, { dot: true }))) {
        assigned.add(record.path);
        if (!suiteAssignments.has(record.path)) suiteAssignments.set(record.path, []);
        suiteAssignments.get(record.path).push(suite.id);
      }
    }
  }
  for (const file of discovered) {
    if (records.some((record) => record.path === file)) continue;
    const absolute = path.resolve(absoluteRoot, ...file.split("/"));
    const relative = normalizePath(path.relative(absoluteRoot, absolute));
    if (relative === ".." || relative.startsWith("../") || path.isAbsolute(relative)) {
      issues.push({ code: "discovery-outside-repository", path: file });
      continue;
    }
    try {
      const stat = fs.lstatSync(absolute);
      if (stat.isSymbolicLink()) {
        issues.push({ code: "symbolic-link", path: relative });
        records.push({ path: relative, role: "unknown", roleOrigin: "symbolic-link", symlink: true, language: sourceLanguage(relative), executable: false, candidate: true, discovered: true, recognition: "runner-discovery" });
      } else if (stat.isFile()) records.push({ path: relative, stat: { size: stat.size } });
      else issues.push({ code: "discovery-path-not-file", path: relative });
    } catch { issues.push({ code: "discovery-path-missing", path: relative }); }
  }
  const files = [];
  for (const record of records) {
    if (!record.stat) { files.push(record); continue; }
    const file = record.path;
    const language = sourceLanguage(file);
    const segments = file.split("/");
    const { candidate: namedCandidate, level } = testNameFacts(file, language);
    let sourceFile;
    let runnerFacts = null;
    let scenario = null;
    let parseError = null;
    if (["javascript", "python", "csharp"].includes(language)) {
      try {
        const content = fs.readFileSync(path.join(absoluteRoot, ...file.split("/")), "utf8");
        if (language === "javascript") {
          sourceFile = ts.createSourceFile(file, content, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") || file.endsWith(".jsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
          runnerFacts = recognizedTestRunner(sourceFile);
          if (sourceFile.parseDiagnostics.length) parseError = sourceFile.parseDiagnostics.length;
        }
        scenario = parseScenarioHeader(content, { file, language });
      } catch (error) { parseError = error.message; }
    }
    const discoveredTest = discovered.has(file);
    const assignedTest = assigned.has(file);
    const inferredRunner = runnerFacts?.runner ?? null;
    const astTest = runnerFacts?.topLevel === true;
    const recognizedCandidate = namedCandidate || astTest || discoveredTest || assignedTest;
    const ownerRoot = ownerRootFor(file, owners);
    const testRoot = testRootFor(file, owners);
    const [role, roleOrigin] = defaultRole(file, segments, ownerRoot, testRoot?.root, astTest, discoveredTest, namedCandidate, assignedTest);
    const payload = ["fixture", "vendor", "generated", "snapshot"].includes(role);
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
      ...(inferredRunner ? { runner: inferredRunner } : {}),
      ...(discoveredTest ? { discovered: true } : {}),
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
      file.scenario.facts.declared.scenarioIdUnique = occurrences.length === 1;
      if (index > 0) issues.push({ code: "duplicate-scenario-id", path: file.path, id, first });
    }
  }
  return { files: orderedFiles, issues, capabilities: {
    javascriptAst: { status: "observed", parser: `typescript@${ts.version}` },
    pythonAst: { status: "unavailable" }, csharpAst: { status: "unavailable" },
    runnerDiscovery: discoveredFiles.length ? "observed" : "not-provided",
  } };
}

