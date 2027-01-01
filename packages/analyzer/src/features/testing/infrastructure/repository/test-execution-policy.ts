import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import ts from "typescript";

import type { TestExecutionPolicyFact } from "#src/features/testing/domain/test-execution-policy.types.js";

interface TestExecutionPolicyRecognition {
  facts: TestExecutionPolicyFact[];
}

interface Input {
  root: string;
  cwd: string;
  file: string;
  source: string;
  sourceRoots: readonly string[];
}

type BuiltinModule = "fs" | "fs-promises" | "path" | "os" | "process" | "net" | "http" | "https" | "child-process" | "vitest";
type Value =
  | { kind: "module"; name: BuiltinModule }
  | { kind: "member"; module: BuiltinModule | "vitest-vi"; name: string }
  | { kind: "path-helper"; declaration: ts.FunctionLikeDeclaration }
  | { kind: "test-api"; api: "case" | "group" | "hook"; mode: "concurrent" | "sequential" | null }
  | { kind: "server" }
  | { kind: "process" | "process-env" | "env-target" | "global" | "vi" }
  | { kind: "number"; value: number }
  | { kind: "string"; value: string }
  | { kind: "path"; value: string | null; privateBase?: string | null }
  | { kind: "undefined" }
  | { kind: "array"; values: string[]; complete: boolean }
  | { kind: "object"; expression: ts.ObjectLiteralExpression }
  | { kind: "unknown" };

const UNKNOWN: Value = { kind: "unknown" };
const STATIC_RULE_IDS = ["TEST-038", "TEST-039", "TEST-040", "TEST-041", "TEST-044", "TEST-050", "TEST-051", "TEST-052"] as const;
const CALLABLE_TEST_MODIFIERS = new Set(["concurrent", "sequential", "each", "for", "only", "skip", "fails", "todo"]);
const WRITE_NAMES = new Set(["writeFile", "writeFileSync", "appendFile", "appendFileSync"]);

function builtinModule(specifier: string): BuiltinModule | null {
  const clean = specifier.startsWith("node:") ? specifier.slice("node:".length) : specifier;
  if (["fs", "fs/promises", "path", "os", "process", "net", "http", "https", "child_process", "vitest"].includes(clean)) {
    return clean === "fs/promises" ? "fs-promises" : clean === "child_process" ? "child-process" : clean as BuiltinModule;
  }
  return null;
}

const unwrap = (node: ts.Expression): ts.Expression => {
  while (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isTypeAssertionExpression(node) ||
    ts.isNonNullExpression(node) || ts.isSatisfiesExpression(node) || ts.isAwaitExpression(node)) node = node.expression;
  return node;
};

function literalString(node: ts.Expression | undefined): string | null {
  if (!node) return null;
  node = unwrap(node);
  if (ts.isStringLiteralLike(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  return null;
}

function locationOf(source: ts.SourceFile, file: string, node: ts.Node) {
  const position = source.getLineAndCharacterOfPosition(node.getStart(source));
  return { file, line: position.line + 1, column: position.character + 1 };
}

function parseKind(filename: string): ts.ScriptKind {
  const extension = path.extname(filename).toLowerCase();
  return extension === ".tsx" || extension === ".jsx" ? ts.ScriptKind.TSX :
    [".js", ".mjs", ".cjs", ".jsx"].includes(extension) ? ts.ScriptKind.JS : ts.ScriptKind.TS;
}

function inside(parent: string, candidate: string): boolean {
  const relative = path.relative(parent, candidate);
  return relative === "" || relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

/** Resolve the nearest existing parent physically, then append any not-yet-created path segments. */
function physicalPath(filename: string): string | null {
  let candidate = path.resolve(filename);
  const suffix: string[] = [];
  for (;;) {
    try {
      fs.lstatSync(candidate);
      try { return path.resolve(fs.realpathSync(candidate), ...suffix.reverse()); }
      catch { return null; }
    } catch (error) {
      if (!(error instanceof Error && "code" in error && ["ENOENT", "ENOTDIR"].includes(String(error.code)))) return null;
      const parent = path.dirname(candidate);
      if (parent === candidate) return null;
      suffix.push(path.basename(candidate));
      candidate = parent;
    }
  }
}

function importedValue(module: BuiltinModule, name: string): Value {
  if (module === "vitest") {
    if (name === "test" || name === "it") return { kind: "test-api", api: "case", mode: null };
    if (name === "describe" || name === "suite") return { kind: "test-api", api: "group", mode: null };
    if (["beforeAll", "afterAll", "beforeEach", "afterEach"].includes(name)) return { kind: "test-api", api: "hook", mode: null };
    if (name === "vi") return { kind: "vi" };
  }
  if (module === "fs" && name === "promises") return { kind: "module", name: "fs-promises" };
  if (module === "process" && name === "env") return { kind: "process-env" };
  if (module === "process" && name === "execPath") return { kind: "string", value: process.execPath };
  if (module === "process" && name === "cwd") return { kind: "member", module, name };
  return { kind: "member", module, name };
}

function memberValue(value: Value, name: string): Value {
  if (value.kind === "module") {
    if (value.name === "fs" && name === "promises") return { kind: "module", name: "fs-promises" };
    return importedValue(value.name, name);
  }
  if (value.kind === "test-api") {
    if (name === "concurrent" || name === "sequential") return { ...value, mode: name };
    if (CALLABLE_TEST_MODIFIERS.has(name)) return value;
  }
  if (value.kind === "process") {
    if (name === "env") return { kind: "process-env" };
    if (name === "chdir") return { kind: "member", module: "process", name };
    if (name === "cwd") return { kind: "member", module: "process", name: "cwd" };
    if (name === "execPath") return { kind: "string", value: process.execPath };
  }
  if (value.kind === "process-env") return { kind: "env-target" };
  if (value.kind === "global" && name === "process") return { kind: "process" };
  if (value.kind === "vi" && ["stubEnv", "stubGlobal", "unstubAllGlobals", "useFakeTimers", "useRealTimers", "setSystemTime"].includes(name)) {
    return { kind: "member", module: "vitest-vi", name };
  }
  if (value.kind === "path" && value.value !== null && name === "dirname") return { kind: "member", module: "path", name };
  return UNKNOWN;
}

function directStatements(scope: ts.Node): readonly ts.Statement[] {
  if (ts.isSourceFile(scope) || ts.isBlock(scope) || ts.isModuleBlock(scope)) return scope.statements;
  if ((ts.isForStatement(scope) || ts.isForInStatement(scope) || ts.isForOfStatement(scope)) && scope.statement && ts.isBlock(scope.statement)) return scope.statement.statements;
  return [];
}

function bindingContains(binding: ts.BindingName, name: string): boolean {
  if (ts.isIdentifier(binding)) return binding.text === name;
  return binding.elements.some((element) => ts.isBindingElement(element) && bindingContains(element.name, name));
}

function propertyName(name: ts.PropertyName | undefined): string | null {
  if (!name) return null;
  if (ts.isIdentifier(name) || ts.isStringLiteralLike(name) || ts.isNumericLiteral(name)) return name.text;
  return null;
}

function readBuiltinImport(sourceFile: ts.SourceFile, identifier: string): Value | null {
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteralLike(statement.moduleSpecifier) || !statement.importClause) continue;
    const module = builtinModule(statement.moduleSpecifier.text);
    if (!module) continue;
    const clause = statement.importClause;
    if (clause.name?.text === identifier) return { kind: "module", name: module };
    const bindings = clause.namedBindings;
    if (!bindings) continue;
    if (ts.isNamespaceImport(bindings) && bindings.name.text === identifier) return { kind: "module", name: module };
    if (ts.isNamedImports(bindings)) {
      const element = bindings.elements.find((entry) => entry.name.text === identifier);
      if (element && !element.isTypeOnly) return importedValue(module, element.propertyName?.text ?? element.name.text);
    }
  }
  return null;
}

function declarationInScope(scope: ts.Node, name: string): ts.VariableDeclaration | ts.ParameterDeclaration | ts.FunctionDeclaration | null | undefined {
  for (const statement of directStatements(scope)) {
    if (ts.isFunctionDeclaration(statement) && statement.name?.text === name) return statement;
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) if (bindingContains(declaration.name, name)) return declaration;
  }
  if (ts.isFunctionLike(scope)) {
    const parameter = scope.parameters.find(({ name: binding }) => bindingContains(binding, name));
    if (parameter) return parameter;
  }
  if ((ts.isFunctionDeclaration(scope) || ts.isClassDeclaration(scope)) && scope.name?.text === name) return null;
  return undefined;
}

function hasLocalBinding(sourceFile: ts.SourceFile, node: ts.Identifier, name: string): boolean {
  for (let scope: ts.Node | undefined = node.parent; scope; scope = scope.parent) {
    if (declarationInScope(scope, name) !== undefined) return true;
    if (ts.isSourceFile(scope)) break;
  }
  return Boolean(readBuiltinImport(sourceFile, name));
}

interface StaticValueContext { sourceFile: ts.SourceFile; root: string; file: string; cwd: string }
function createStaticValueResolver({ sourceFile, root, file, cwd }: StaticValueContext) {
  const activeDeclarations = new Set<ts.Node>();

  function resolveIdentifier(node: ts.Identifier): Value {
    for (let scope: ts.Node | undefined = node.parent; scope; scope = scope.parent) {
      const declaration = declarationInScope(scope, node.text);
      if (declaration !== undefined) {
        if (!declaration || ts.isParameter(declaration)) return UNKNOWN;
        if (ts.isFunctionDeclaration(declaration)) return { kind: "path-helper", declaration };
        if (activeDeclarations.has(declaration) || !(declaration.parent.flags & ts.NodeFlags.Const)) return UNKNOWN;
        activeDeclarations.add(declaration);
        let value: Value;
        if (ts.isIdentifier(declaration.name) && declaration.initializer && (ts.isArrowFunction(declaration.initializer) || ts.isFunctionExpression(declaration.initializer))) {
          value = { kind: "path-helper", declaration: declaration.initializer };
        }
        else if (ts.isIdentifier(declaration.name)) value = declaration.initializer ? evaluate(declaration.initializer) : UNKNOWN;
        else value = destructuredValue(declaration, node.text);
        activeDeclarations.delete(declaration);
        return value;
      }
    }
    const imported = readBuiltinImport(sourceFile, node.text);
    if (imported) return imported;
    if (node.text === "process") return { kind: "process" };
    if (["globalThis", "global", "window", "self"].includes(node.text)) return { kind: "global" };
    if (node.text === "undefined") return { kind: "undefined" };
    if (node.text === "undefined") return { kind: "undefined" };
    if (node.text === "__dirname") return { kind: "path", value: path.dirname(path.resolve(root, file)) };
    if (node.text === "test" || node.text === "it") return { kind: "test-api", api: "case", mode: null };
    if (node.text === "describe" || node.text === "suite") return { kind: "test-api", api: "group", mode: null };
    if (node.text === "vi") return { kind: "vi" };
    return UNKNOWN;
  }

  function destructuredValue(declaration: ts.VariableDeclaration, localName: string): Value {
    if (!ts.isObjectBindingPattern(declaration.name) || !declaration.initializer) return UNKNOWN;
    const element = declaration.name.elements.find((item) => ts.isBindingElement(item) && bindingContains(item.name, localName));
    if (!element || !ts.isBindingElement(element)) return UNKNOWN;
    const key = propertyName(element.propertyName) ?? (ts.isIdentifier(element.name) ? element.name.text : null);
    return key ? memberValue(evaluate(declaration.initializer), key) : UNKNOWN;
  }

  function evaluate(node: ts.Expression | undefined): Value {
    if (!node) return UNKNOWN;
    node = unwrap(node);
    if (ts.isStringLiteralLike(node) || ts.isNoSubstitutionTemplateLiteral(node)) return { kind: "string", value: node.text };
    if (ts.isNumericLiteral(node)) return { kind: "number", value: Number(node.text) };
    if (ts.isIdentifier(node)) return resolveIdentifier(node);
    if (ts.isPropertyAccessExpression(node)) {
      const target = evaluate(node.expression);
      if (target.kind === "object") {
        const property = target.expression.properties.find((entry) =>
          ts.isPropertyAssignment(entry) && propertyName(entry.name) === node.name.text);
        return property && ts.isPropertyAssignment(property) ? evaluate(property.initializer) : UNKNOWN;
      }
      return memberValue(target, node.name.text);
    }
    if (ts.isElementAccessExpression(node)) {
      const property = literalString(node.argumentExpression);
      const target = evaluate(node.expression);
      if (property === null) return UNKNOWN;
      if (target.kind === "object") {
        const member = target.expression.properties.find((entry) => ts.isPropertyAssignment(entry) && propertyName(entry.name) === property);
        return member && ts.isPropertyAssignment(member) ? evaluate(member.initializer) : UNKNOWN;
      }
      return memberValue(target, property);
    }
    if (ts.isObjectLiteralExpression(node)) return { kind: "object", expression: node };
    if (ts.isArrayLiteralExpression(node)) return arrayValue(node);
    if (ts.isPrefixUnaryExpression(node) && (node.operator === ts.SyntaxKind.PlusToken || node.operator === ts.SyntaxKind.MinusToken)) {
      const operand = evaluate(node.operand);
      return operand.kind === "number" ? { kind: "number", value: node.operator === ts.SyntaxKind.MinusToken ? -operand.value : operand.value } : UNKNOWN;
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      const left = evaluate(node.left); const right = evaluate(node.right);
      if (left.kind === "string" && right.kind === "string") return { kind: "string", value: left.value + right.value };
      if (left.kind === "number" && right.kind === "number") return { kind: "number", value: left.value + right.value };
      if (left.kind === "path" && right.kind === "string" && left.value !== null) return { kind: "path", value: left.value + right.value, privateBase: left.privateBase };
      return UNKNOWN;
    }
    if (ts.isCallExpression(node)) return callValue(node);
    if (ts.isNewExpression(node)) {
      const callee = evaluate(node.expression);
      return callee.kind === "member" && ["net", "http", "https"].includes(callee.module) && callee.name === "Server"
        ? { kind: "server" } : UNKNOWN;
    }
    return UNKNOWN;
  }

  function arrayValue(node: ts.ArrayLiteralExpression): Value {
    const values: string[] = [];
    let complete = true;
    for (const element of node.elements) {
      if (ts.isOmittedExpression(element)) { complete = false; continue; }
      if (ts.isSpreadElement(element)) {
        const spread = evaluate(element.expression);
        if (spread.kind === "array" && spread.complete) values.push(...spread.values);
        else complete = false;
        continue;
      }
      const item = evaluate(element);
      if (item.kind === "string") values.push(item.value);
      else complete = false;
    }
    return { kind: "array", values, complete };
  }

  const activePathHelpers = new Set<ts.FunctionLikeDeclaration>();
  function helperReturnValue(declaration: ts.FunctionLikeDeclaration): Value {
    const body = declaration.body;
    if (!body) return UNKNOWN;
    let result: Value;
    if (!ts.isBlock(body)) result = evaluate(body);
    else {
      // Only trust straight-line helper bodies. Branching, delegation, and
      // mutation of the returned path need a richer control-flow proof.
      if (body.statements.some((statement) => !ts.isVariableStatement(statement) && !ts.isExpressionStatement(statement) && !ts.isReturnStatement(statement))) return UNKNOWN;
      const returns = body.statements.filter(ts.isReturnStatement);
      if (returns.length !== 1 || !returns[0].expression) return UNKNOWN;
      result = evaluate(returns[0].expression);
    }
    if (result.kind === "path" && result.privateBase !== undefined) return result;
    if (result.kind === "object") {
      let hasPrivatePath = false;
      for (const property of result.expression.properties) {
        if (!ts.isPropertyAssignment(property)) return UNKNOWN;
        const value = evaluate(property.initializer);
        if (value.kind === "unknown") return UNKNOWN;
        if (value.kind === "path" && value.privateBase !== undefined) hasPrivatePath = true;
      }
      if (hasPrivatePath) return result;
    }
    return UNKNOWN;
  }

  function callValue(node: ts.CallExpression): Value {
    if (ts.isIdentifier(node.expression) && node.expression.text === "require" && !hasLocalBinding(sourceFile, node.expression, "require")) {
      const moduleName = builtinModule(literalString(node.arguments[0]) ?? "");
      return moduleName ? { kind: "module", name: moduleName } : UNKNOWN;
    }
    const callee = evaluate(node.expression);
    if (callee.kind === "path-helper") {
      if (activePathHelpers.has(callee.declaration)) return UNKNOWN;
      activePathHelpers.add(callee.declaration);
      try { return helperReturnValue(callee.declaration); }
      finally { activePathHelpers.delete(callee.declaration); }
    }
    if (callee.kind === "member") {
      if (["net", "http", "https"].includes(callee.module) && callee.name === "createServer") return { kind: "server" };
      if (["fs", "fs-promises"].includes(callee.module) && callee.name.startsWith("mkdtemp")) {
        const prefix = evaluate(node.arguments[0]);
        if (prefix.kind !== "string" && prefix.kind !== "path") return { kind: "path", value: null, privateBase: null };
        const value = prefix.value;
        const privateBase = value ? path.dirname(value) : prefix.kind === "path" ? prefix.privateBase ?? null : null;
        return { kind: "path", value: null, privateBase };
      }
      if (callee.module === "os" && callee.name === "tmpdir") return { kind: "string", value: os.tmpdir() };
      if (callee.module === "process" && callee.name === "cwd") return { kind: "string", value: cwd };
      if (callee.module === "path" && (callee.name === "join" || callee.name === "resolve" || callee.name === "dirname")) {
        const arguments_ = node.arguments.map((argument) => evaluate(argument));
        if (callee.name === "dirname" && arguments_[0]?.kind === "string") return { kind: "string", value: path.dirname(arguments_[0].value) };
        const staticParts = arguments_.map((argument) => argument.kind === "string" ? argument.value : argument.kind === "path" ? argument.value : null);
        if (staticParts.some((part) => part === null)) {
          const privateBase = arguments_.find((argument): argument is Extract<Value, {kind:"path"}> => argument.kind === "path" && argument.privateBase !== undefined)?.privateBase;
          return privateBase ? { kind: "path", value: null, privateBase } : UNKNOWN;
        }
        const parts = staticParts as string[];
        const resolved = callee.name === "resolve" ? path.resolve(cwd, ...parts) : path.join(...parts);
        const privateRoot = arguments_.find((argument): argument is Extract<Value, {kind:"path"}> => argument.kind === "path" && argument.privateBase !== undefined);
        return { kind: "path", value: resolved, ...(privateRoot ? { privateBase: privateRoot.privateBase } : {}) };
      }
    }
    if (callee.kind === "member" && callee.module === "vitest-vi" && callee.name === "stubEnv") return UNKNOWN;
    if (ts.isIdentifier(node.expression) && node.expression.text === "import") {
      const moduleName = builtinModule(literalString(node.arguments[0]) ?? "");
      return moduleName ? { kind: "module", name: moduleName } : UNKNOWN;
    }
    return UNKNOWN;
  }


  function importedModuleProperty(expression: ts.Expression): Extract<Value, {kind:"member"}> | null {
    const value = evaluate(expression);
    return value.kind === "member" ? value : null;
  }

  return { evaluate, importedModuleProperty };
}

function collectConcurrentMutationFacts({ sourceFile, file, evaluate, importedModuleProperty, facts }: {
  sourceFile: ts.SourceFile;
  file: string;
  evaluate: (node: ts.Expression | undefined) => Value;
  importedModuleProperty: (expression: ts.Expression) => Extract<Value, {kind:"member"}> | null;
  facts: TestExecutionPolicyFact[];
}): void {
  const isEnvironmentTarget = (node: ts.Expression): boolean => {
    const value = evaluate(node);
    return value.kind === "process-env" || value.kind === "env-target";
  };

  const isEnvironmentMutation = (node: ts.Node): boolean => {
    if (ts.isBinaryExpression(node) && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && node.operatorToken.kind <= ts.SyntaxKind.LastAssignment) {
      if (isEnvironmentTarget(node.left)) return true;
    }
    if (ts.isDeleteExpression(node) && isEnvironmentTarget(node.expression)) return true;
    if ((ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) &&
        (node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken) && isEnvironmentTarget(node.operand)) return true;
    if (ts.isCallExpression(node)) {
      const callee = importedModuleProperty(node.expression);
      if (callee?.module === "vitest-vi" && callee.name === "stubEnv") return true;
    }
    return false;
  };

  type StateIsolationRule = "TEST-050" | "TEST-051" | "TEST-052";
  const globalRoot = (expression: ts.Expression): boolean => {
    let node = unwrap(expression);
    while (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) node = unwrap(node.expression);
    return ts.isIdentifier(node) && evaluate(node).kind === "global";
  };
  const isProcessEnvironment = (expression: ts.Expression): boolean => {
    let node = unwrap(expression);
    const names: string[] = [];
    while (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
      names.unshift(ts.isPropertyAccessExpression(node) ? node.name.text : literalString(node.argumentExpression) ?? "");
      node = unwrap(node.expression);
    }
    return ts.isIdentifier(node) && evaluate(node).kind === "global" && names[0] === "process" && names[1] === "env";
  };
  const stateIsolationMutation = (node: ts.Node): { ruleId: StateIsolationRule; operation: string } | null => {
    if (ts.isCallExpression(node)) {
      const callee = importedModuleProperty(node.expression);
      if (callee?.module === "vitest-vi" && ["useFakeTimers", "useRealTimers", "setSystemTime"].includes(callee.name)) {
        return { ruleId: "TEST-050", operation: `vi.${callee.name}()` };
      }
      if (callee?.module === "vitest-vi" && ["stubGlobal", "unstubAllGlobals"].includes(callee.name)) {
        return { ruleId: "TEST-051", operation: `vi.${callee.name}()` };
      }
      if (callee?.module === "process" && callee.name === "chdir") return { ruleId: "TEST-052", operation: "process.chdir()" };
    }
    const target = ts.isBinaryExpression(node) && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && node.operatorToken.kind <= ts.SyntaxKind.LastAssignment
      ? node.left
      : ts.isDeleteExpression(node) ? node.expression
        : (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) &&
            (node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken) ? node.operand : null;
    if (target && globalRoot(target) && !isProcessEnvironment(target)) return { ruleId: "TEST-051", operation: `${target.getText(sourceFile)} mutation` };
    return null;
  };

  type ConcurrentMode = "concurrent" | "sequential";
  function testApi(expression: ts.Expression): Extract<Value, {kind:"test-api"}> | null {
    expression = unwrap(expression);
    if (ts.isIdentifier(expression)) {
      const value = evaluate(expression);
      return value.kind === "test-api" ? value : null;
    }
    if (ts.isPropertyAccessExpression(expression)) {
      const base = testApi(expression.expression);
      if (!base) return null;
      if (expression.name.text === "concurrent" || expression.name.text === "sequential") return { ...base, mode: expression.name.text };
      return CALLABLE_TEST_MODIFIERS.has(expression.name.text) ? base : null;
    }
    if (ts.isCallExpression(expression)) return testApi(expression.expression);
    return null;
  }

  function functionBody(node: ts.Expression): ts.Block | null {
    node = unwrap(node);
    if (ts.isArrowFunction(node)) return ts.isBlock(node.body) ? node.body : null;
    if (ts.isFunctionExpression(node)) return node.body;
    return null;
  }

  function containsConcurrentCase(node: ts.Node, groupMode: ConcurrentMode | null = null): boolean {
    if (node !== sourceFile && (ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node) || ts.isMethodDeclaration(node))) return false;
    if (ts.isCallExpression(node)) {
      const api = testApi(node.expression);
      if (api) {
        const callback = [...node.arguments].reverse().find((argument) => functionBody(argument) !== null);
        const body = callback ? functionBody(callback) : null;
        if (api.api === "group" && body) return containsConcurrentCase(body, api.mode ?? groupMode);
        if (api.api === "case" && (api.mode ?? groupMode) === "concurrent") return true;
        for (const argument of node.arguments) if (argument !== callback && containsConcurrentCase(argument, groupMode)) return true;
        return false;
      }
    }
    let found = false;
    ts.forEachChild(node, (child) => { if (!found && containsConcurrentCase(child, groupMode)) found = true; });
    return found;
  }

  function hookHasConcurrentCase(hook: ts.Node, groupMode: ConcurrentMode | null): boolean {
    for (let ancestor: ts.Node | undefined = hook.parent; ancestor; ancestor = ancestor.parent) {
      if (!ts.isFunctionLike(ancestor)) continue;
      const registration = ancestor.parent;
      if (registration && ts.isCallExpression(registration) && registration.arguments.some((argument) => unwrap(argument) === ancestor) &&
          testApi(registration.expression)?.api === "group") {
        const body = ts.isArrowFunction(ancestor) || ts.isFunctionExpression(ancestor) ? functionBody(ancestor) : null;
        return containsConcurrentCase(body ?? ancestor, groupMode);
      }
      break;
    }
    return containsConcurrentCase(sourceFile);
  }

  function visitConcurrentTests(node: ts.Node, groupMode: ConcurrentMode | null, inConcurrentCase: boolean): void {
    if (node !== sourceFile && (ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node) || ts.isMethodDeclaration(node))) return;
    if (ts.isCallExpression(node)) {
      const api = testApi(node.expression);
      if (api) {
        const callback = [...node.arguments].reverse().find((argument) => functionBody(argument) !== null);
        const body = callback ? functionBody(callback) : null;
        const explicitMode = api.mode;
        const effectiveMode = explicitMode ?? groupMode;
        if (api.api === "group") {
          if (body && callback) visitConcurrentTests(body, effectiveMode, false);
        } else if (api.api === "hook") {
          if (body && callback && hookHasConcurrentCase(node, groupMode)) {
            visitConcurrentTests(body, groupMode, true);
          }
        } else if (body && callback) {
          if (effectiveMode === "concurrent") visitConcurrentTests(body, groupMode, true);
        }
        for (const argument of node.arguments) if (argument !== callback) visitConcurrentTests(argument, groupMode, inConcurrentCase);
        return;
      }
      if (inConcurrentCase && isEnvironmentMutation(node)) {
        facts.push({ kind: "environment-mutation", concurrent: "yes", ...locationOf(sourceFile, file, node) });
      }
      if (inConcurrentCase) {
        const mutation = stateIsolationMutation(node);
        if (mutation) facts.push({ kind: "state-isolation", ...mutation, concurrent: "yes", ...locationOf(sourceFile, file, node) });
      }
    } else if (inConcurrentCase && isEnvironmentMutation(node)) {
      facts.push({ kind: "environment-mutation", concurrent: "yes", ...locationOf(sourceFile, file, node) });
    } else if (inConcurrentCase) {
      const mutation = stateIsolationMutation(node);
      if (mutation) facts.push({ kind: "state-isolation", ...mutation, concurrent: "yes", ...locationOf(sourceFile, file, node) });
    }
    ts.forEachChild(node, (child) => visitConcurrentTests(child, groupMode, inConcurrentCase));
  }

  visitConcurrentTests(sourceFile, null, false);
}

export function recognizeTestExecutionPolicy(input: Input): TestExecutionPolicyRecognition {
  const { root, cwd, file, source, sourceRoots } = input;
  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, parseKind(file));
  const diagnostics = (sourceFile as ts.SourceFile & { parseDiagnostics?: readonly ts.Diagnostic[] }).parseDiagnostics ?? [];
  if (diagnostics.length) {
    const first = diagnostics[0];
    const position = first.start === undefined ? { line: 1, column: 1 } : (() => {
      const location = sourceFile.getLineAndCharacterOfPosition(first.start);
      return { line: location.line + 1, column: location.character + 1 };
    })();
    const reason = `The file could not be parsed, so the static test policy facts are unavailable: ${ts.flattenDiagnosticMessageText(first.messageText, " ")}`;
    return { facts: STATIC_RULE_IDS.map((ruleId) => ({ kind: "recognition-unknown", ruleId, file, line: position.line, column: position.column, reason })) };
  }

  const { evaluate, importedModuleProperty } = createStaticValueResolver({ sourceFile, root, file, cwd });

  const facts: TestExecutionPolicyFact[] = [];
  const sourceRootPaths = sourceRoots.map((sourceRoot) => physicalPath(path.resolve(root, sourceRoot)));

  const writeTargetKind = (value: Value): { target: "source-root" | "shared" | "private" | "unknown"; path?: string; reason?: string } => {
    if (value.kind === "path" && value.privateBase !== undefined) {
      const privateBase = value.privateBase ? physicalPath(value.privateBase) : null;
      if (!privateBase) return { target: "unknown", reason: "The mkdtemp directory base could not be resolved physically." };
      const sourceRoot = sourceRootPaths.find((candidate): candidate is string => candidate !== null && inside(candidate, privateBase));
      return sourceRoot ? { target: "source-root", path: privateBase } : { target: "private", path: privateBase };
    }
    const raw = value.kind === "string" ? value.value : value.kind === "path" ? value.value : null;
    if (raw === null) return { target: "unknown", reason: "The recognized write has a dynamic or incomplete target." };
    const absolute = path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(cwd, raw);
    const resolved = physicalPath(absolute);
    if (!resolved) return { target: "unknown", reason: `The static target ${JSON.stringify(absolute)} could not be resolved through its existing path parents.` };
    const sourceRoot = sourceRootPaths.find((candidate): candidate is string => candidate !== null && inside(candidate, resolved));
    return sourceRoot ? { target: "source-root", path: resolved } : { target: "shared", path: resolved };
  };

  const listenPort = (node: ts.CallExpression): Extract<TestExecutionPolicyFact, {kind:"listen"}>["port"] | null => {
    const first = node.arguments[0];
    if (!first) return { status: "ephemeral" };
    const value = evaluate(first);
    if (value.kind === "object") {
      let port: ts.Expression | null = null;
      let uncertain = false;
      for (const property of value.expression.properties) {
        if (ts.isSpreadAssignment(property)) { uncertain = true; continue; }
        const key = ts.isPropertyAssignment(property) || ts.isMethodDeclaration(property) ? propertyName(property.name) : null;
        if (key === "port" && ts.isPropertyAssignment(property)) { port = property.initializer; uncertain = false; }
        else if (key === null) uncertain = true;
      }
      if (uncertain) return { status: "unknown", reason: "The listen options may set port through a spread or computed property." };
      if (!port) return { status: "ephemeral" };
      const portValue = evaluate(port);
      if (portValue.kind === "number" && portValue.value === 0) return { status: "ephemeral" };
      if (portValue.kind === "number" && portValue.value > 0) return { status: "fixed", value: portValue.value };
      if (portValue.kind === "undefined") return { status: "ephemeral" };
      return { status: "unknown", reason: "The listen options port is not a statically recognized number." };
    }
    if (value.kind === "number") return value.value === 0 ? { status: "ephemeral" } : value.value > 0 ? { status: "fixed", value: value.value } : null;
    if (value.kind === "string") return null;
    return { status: "unknown", reason: "The Node server listen port is dynamic or unsupported." };
  };

  collectConcurrentMutationFacts({ sourceFile, file, evaluate, importedModuleProperty, facts });

  function isNodeWrite(callee: ts.Expression): boolean {
    const value = evaluate(callee);
    return value.kind === "member" && ["fs", "fs-promises"].includes(value.module) && WRITE_NAMES.has(value.name);
  }

  function isNodeSpawn(callee: ts.Expression): boolean {
    const value = evaluate(callee);
    return value.kind === "member" && value.module === "child-process" && ["spawn", "execFile"].includes(value.name);
  }

  function nodeCommandKind(executable: Value, args: Value): "matlas-check" | "other" | "unknown" {
    const executableName = executable.kind === "string" ? executable.value : null;
    const executableBasename = executableName === null ? null : path.basename(executableName).toLowerCase();
    const isNode = executableName === process.execPath || executableBasename === "node" || executableBasename === "node.exe";
    const isMatlas = executableBasename !== null && ["matlas", "matlas.js", "matlas.mjs", "matlas.cjs"].includes(executableBasename);
    if (executableName !== null && !isNode && !isMatlas) return "other";
    if (args.kind !== "array" || !args.complete) return "unknown";
    const executableIndex = args.values.findIndex((argument) => {
      const basename = path.basename(argument).toLowerCase();
      return ["matlas", "matlas.js", "matlas.mjs", "matlas.cjs"].includes(basename) || argument.includes("node_modules/.bin/matlas");
    });
    if (executableIndex < 0 && !isMatlas) return "other";
    if (executableName === null) return "unknown";
    if (isMatlas) return args.values[0] === "check" ? "matlas-check" : "other";
    return path.basename(args.values[executableIndex + 1] ?? "").toLowerCase() === "check" ? "matlas-check" : "other";
  }

  function inspectNodeCall(node: ts.CallExpression): void {
    if (ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "listen" && evaluate(node.expression.expression).kind === "server") {
      const port = listenPort(node);
      if (port) facts.push({ kind: "listen", port, ...locationOf(sourceFile, file, node) });
    }
    if (isNodeWrite(node.expression)) {
      const target = writeTargetKind(evaluate(node.arguments[0]));
      facts.push({ kind: "write", ...target, ...locationOf(sourceFile, file, node) });
    }
    if (isNodeSpawn(node.expression)) {
      const executable = evaluate(node.arguments[0]);
      const argumentsValue = node.arguments[1] ? evaluate(node.arguments[1]) : { kind: "array", values: [], complete: true } satisfies Value;
      const command = nodeCommandKind(executable, argumentsValue);
      if (command === "other") return;
      if (command === "unknown") {
        facts.push({ kind: "nested-analysis", command: "unknown", args: { status: "incomplete", reason: "The recognized Node child-process call has a dynamic executable or argument array." },
          ...locationOf(sourceFile, file, node) });
        return;
      }
      if (argumentsValue.kind !== "array" || !argumentsValue.complete) {
        facts.push({ kind: "nested-analysis", command: "matlas-check", args: { status: "incomplete", reason: "The nested matlas check argument array is incomplete or dynamic." },
          ...locationOf(sourceFile, file, node) });
      } else {
        facts.push({ kind: "nested-analysis", command: "matlas-check", args: { status: "complete", values: argumentsValue.values },
          ...locationOf(sourceFile, file, node) });
      }
    }
  }

  function visitCalls(node: ts.Node): void {
    if (ts.isCallExpression(node)) inspectNodeCall(node);
    ts.forEachChild(node, visitCalls);
  }

  visitCalls(sourceFile);

  return { facts };
}
