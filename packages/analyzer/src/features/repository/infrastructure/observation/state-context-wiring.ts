import path from "node:path";

import ts from "typescript";

import type { Settings } from "#src/features/repository/application/ports/in/types/module-resolution-settings-port.js";
import type { StateContextWiringInput } from "#src/features/repository/application/ports/in/types/state-context-wiring-port.js";

import type fs from "node:fs";
import type { Dirent } from "node:fs";

type FileSystem = Pick<typeof fs, "readFileSync" | "readdirSync" | "realpathSync">;
type Resolver = (input: { importerPath: string; specifier: string; settings: Settings; cwd: string; kind: "value" }) => { target: string | null } | null;
type Import = { from: string; name: string };
type Candidate = { file: string; source: ts.SourceFile; imports: Map<string, Import>; provider: ts.JsxOpeningLikeElement };
type Index = { candidates: Candidate[]; incomplete: boolean };
const sourceExtensions = /\.[cm]?[jt]sx?$/i;
const testSuffix = /(?:^|[.-])(?:test|spec|stories)\.[cm]?[jt]sx?$/i;

function importsOf(source: ts.SourceFile): Map<string, Import> {
  const imports = new Map<string, Import>();
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier) || statement.importClause?.isTypeOnly) continue;
    const bindings = statement.importClause?.namedBindings;
    if (bindings && ts.isNamedImports(bindings)) for (const item of bindings.elements) if (!item.isTypeOnly) {
      imports.set(item.name.text, { from: statement.moduleSpecifier.text, name: (item.propertyName ?? item.name).text });
    }
  }
  return imports;
}
function sourceFile(io: FileSystem, file: string): ts.SourceFile | null {
  try { return ts.createSourceFile(file, io.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true); }
  catch (error) {
    if (["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) return null;
    throw error;
  }
}
function buildIndex(io: FileSystem, directories: readonly string[]): Index {
  const files = new Set<string>();
  let incomplete = false;
  const walk = (directory: string) => {
    let entries: Dirent[];
    try { entries = io.readdirSync(directory, { withFileTypes: true }); }
    catch (error) {
      if (["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) return;
      incomplete = true; return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".") || ["node_modules", "__tests__", "tests"].includes(entry.name)) continue;
      const target = path.join(directory, entry.name);
      if (entry.isDirectory()) walk(target);
      else if (entry.isFile() && sourceExtensions.test(entry.name) && !testSuffix.test(entry.name) && !/\.d\.[cm]?ts$/i.test(entry.name)) files.add(target);
      else if (entry.isSymbolicLink()) incomplete = true;
      if (files.size > 2000) { incomplete = true; return; }
    }
  };
  for (const directory of directories) walk(directory);
  const candidates: Candidate[] = [];
  for (const file of [...files].sort()) {
    const source = sourceFile(io, file);
    if (!source) { incomplete = true; continue; }
    const imports = importsOf(source);
    const visit = (node: ts.Node) => {
      if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
        (ts.isIdentifier(node.tagName) || ts.isPropertyAccessExpression(node.tagName) && node.tagName.name.text === "Provider" && ts.isIdentifier(node.tagName.expression))) {
        candidates.push({ file, source, imports, provider: node });
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return { candidates, incomplete };
}
function resolves(resolver: Resolver, settings: Settings, cwd: string, file: string, imported: Import, target: string): boolean {
  const result = resolver({ importerPath: file, specifier: imported.from, settings, cwd, kind: "value" });
  return Boolean(result?.target && path.resolve(result.target) === path.resolve(target));
}
function hookFactoryIndex(source: ts.SourceFile, name: string): number | null {
  const imports = importsOf(source);
  const callable = source.statements.find((statement): statement is ts.FunctionDeclaration => ts.isFunctionDeclaration(statement) && statement.name?.text === name);
  if (!callable?.body || !ts.getModifiers(callable)?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword)) return null;
  const returns = callable.body.statements.filter(ts.isReturnStatement);
  const returned = returns.length === 1 ? returns[0].expression : null;
  if (!returned || !ts.isObjectLiteralExpression(returned) || !returned.properties.some((item) => ts.isShorthandPropertyAssignment(item) && item.name.text === "store")) return null;
  for (const statement of callable.body.statements) {
    if (!ts.isVariableStatement(statement) || !(statement.declarationList.flags & ts.NodeFlags.Const)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (!ts.isArrayBindingPattern(declaration.name) || declaration.name.elements.length !== 2) continue;
      const [first, second] = declaration.name.elements;
      if (!ts.isBindingElement(first) || !ts.isIdentifier(first.name) || first.name.text !== "store" || !ts.isBindingElement(second) || !ts.isIdentifier(second.name)) continue;
      const setter = second.name.text;
      const init = declaration.initializer;
      if (!init || !ts.isCallExpression(init) || !ts.isIdentifier(init.expression) || imports.get(init.expression.text)?.from !== "react" || imports.get(init.expression.text)?.name !== "useState" || init.arguments.length !== 1) continue;
      const lazy = init.arguments[0];
      if (!ts.isArrowFunction(lazy) || lazy.parameters.length || !ts.isCallExpression(lazy.body) || !ts.isIdentifier(lazy.body.expression)) continue;
      const parameter = lazy.body.expression.text;
      const index = callable.parameters.findIndex((item) => ts.isIdentifier(item.name) && item.name.text === parameter);
      if (index < 0) continue;
      const factoryResult = (expression: ts.Expression): boolean => {
        if (ts.isCallExpression(expression) && ts.isIdentifier(expression.expression) && expression.expression.text === parameter) return true;
        if (!ts.isIdentifier(expression)) return false;
        let statement: ts.Node = expression;
        while (statement.parent && !ts.isStatement(statement)) statement = statement.parent;
        if (!ts.isStatement(statement) || !ts.isBlock(statement.parent)) return false;
        const prior = statement.parent.statements.slice(0, statement.parent.statements.indexOf(statement));
        const declarations = prior.flatMap((item) => ts.isVariableStatement(item) && Boolean(item.declarationList.flags & ts.NodeFlags.Const)
          ? [...item.declarationList.declarations] : []).filter((item) => ts.isIdentifier(item.name) && item.name.text === expression.text);
        const value = declarations.length === 1 ? declarations[0].initializer : null;
        return !!value && ts.isCallExpression(value) && ts.isIdentifier(value.expression) && value.expression.text === parameter;
      };
      let unsafe = false;
      const visit = (node: ts.Node) => {
        if (ts.isParameter(node) && node !== callable.parameters[index] && ts.isIdentifier(node.name) && ["store", setter, parameter].includes(node.name.text)) unsafe = true;
        if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && ["store", setter, parameter].includes(node.name.text)) unsafe = true;
        if (ts.isBindingElement(node) && node !== first && node !== second && ts.isIdentifier(node.name) && ["store", setter, parameter].includes(node.name.text)) unsafe = true;
        if (ts.isIdentifier(node) && node.text === setter && node !== second.name) {
          const parent = node.parent;
          if (!ts.isCallExpression(parent) || parent.expression !== node || parent.arguments.length !== 1 || !factoryResult(parent.arguments[0])) unsafe = true;
        }
        if (ts.isBinaryExpression(node) && ts.isIdentifier(node.left) && ["store", parameter].includes(node.left.text) && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && node.operatorToken.kind <= ts.SyntaxKind.LastAssignment) unsafe = true;
        ts.forEachChild(node, visit);
      };
      visit(callable.body);
      if (!unsafe) return index;
    }
  }
  return null;
}

function memoizedStore(memo: ts.CallExpression, declarations: readonly ts.VariableDeclaration[], imports: ReadonlyMap<string, Import>) {
  const factory = memo.arguments[0];
  if (!factory || !ts.isArrowFunction(factory) || factory.parameters.length) return null;
  const object = ts.isParenthesizedExpression(factory.body) ? factory.body.expression : factory.body;
  if (!ts.isObjectLiteralExpression(object) ||
      !object.properties.every((item) => ts.isPropertyAssignment(item) || ts.isShorthandPropertyAssignment(item))) return null;
  const fields = object.properties.filter((item) => item.name && ts.isIdentifier(item.name) && item.name.text === "store");
  if (fields.length !== 1) return null;
  const field = fields[0];
  const storeValue = ts.isShorthandPropertyAssignment(field) ? field.name : ts.isPropertyAssignment(field) ? field.initializer : undefined;
  if (!storeValue || !ts.isIdentifier(storeValue)) return null;
  for (const storeBinding of declarations) {
    if (!ts.isArrayBindingPattern(storeBinding.name) || storeBinding.name.elements.length !== 1) continue;
    const element = storeBinding.name.elements[0];
    if (!ts.isBindingElement(element) || !ts.isIdentifier(element.name) || element.name.text !== storeValue.text) continue;
    const init = storeBinding.initializer;
    if (!init || !ts.isCallExpression(init) || !ts.isIdentifier(init.expression) || init.arguments.length !== 1) return null;
    const hook = imports.get(init.expression.text);
    if (hook?.from !== "react" || hook.name !== "useState") return null;
    const lazy = init.arguments[0];
    if (!ts.isArrowFunction(lazy) || lazy.parameters.length || !ts.isCallExpression(lazy.body) || !ts.isIdentifier(lazy.body.expression)) return null;
    return { created: lazy.body.expression, storeValue, storeBinding, stateHook: init.expression.text, element };
  }
  return null;
}

function hasUnsafeMemoReferences(root: ts.Node, names: ReadonlySet<string>, valueDeclaration: ts.VariableDeclaration,
  storeBinding: ts.VariableDeclaration, storeElement: ts.BindingElement, storeValue: ts.Identifier): boolean {
  let unsafe = false;
  const visit = (node: ts.Node) => {
    if ((ts.isVariableDeclaration(node) || ts.isParameter(node)) && node !== valueDeclaration && node !== storeBinding && ts.isIdentifier(node.name) && names.has(node.name.text)) unsafe = true;
    if (ts.isBindingElement(node) && node !== storeElement && ts.isIdentifier(node.name) && names.has(node.name.text)) unsafe = true;
    if ((ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) && node !== root && node.name && names.has(node.name.text)) unsafe = true;
    if (ts.isBinaryExpression(node) && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && node.operatorToken.kind <= ts.SyntaxKind.LastAssignment &&
      (ts.isIdentifier(node.left) && names.has(node.left.text) || ts.isPropertyAccessExpression(node.left) && ts.isIdentifier(node.left.expression) && node.left.expression.text === storeValue.text)) unsafe = true;
    ts.forEachChild(node, visit);
  };
  visit(root);
  return unsafe;
}

function bindingShadowsName(binding: ts.BindingName, names: ReadonlySet<string | null>): boolean {
  return ts.isIdentifier(binding) ? names.has(binding.text)
    : binding.elements.some(item => ts.isBindingElement(item) && bindingShadowsName(item.name, names));
}

function hasShadowedProviderNames(root: ts.Node, names: ReadonlySet<string | null>): boolean {
  let shadowed = false;
  const visit = (node: ts.Node) => {
    if ((ts.isVariableDeclaration(node) || ts.isParameter(node)) && bindingShadowsName(node.name, names)) shadowed = true;
    if ((ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) && node.name && names.has(node.name.text)) shadowed = true;
    ts.forEachChild(node, visit);
  };
  visit(root);
  return shadowed;
}

type WiringMatch = { file: string; name: string; field?: string };
type CandidateResult = { match: WiringMatch | null; unknown: boolean };
type IsInScope = (file: string) => boolean;

function inspectMemoizedCandidate(candidate: Candidate, parent: ts.FunctionDeclaration, expression: ts.Identifier,
  valueDeclaration: ts.VariableDeclaration | undefined, memo: ts.CallExpression, resolver: Resolver, settings: Settings,
  cwd: string, local: string, inScope: IsInScope): CandidateResult {
  if (!ts.isIdentifier(memo.expression)) return { match: null, unknown: true };
  const declarations = parent.body!.statements.flatMap(statement => ts.isVariableStatement(statement) && Boolean(statement.declarationList.flags & ts.NodeFlags.Const)
    ? [...statement.declarationList.declarations] : []);
  const store = memoizedStore(memo, declarations, candidate.imports);
  if (!store) return { match: null, unknown: true };
  const { created, storeValue, storeBinding, stateHook } = store;
  const importedFactory = candidate.imports.get(created.text);
  const file = importedFactory && resolver({ importerPath: candidate.file, specifier: importedFactory.from, settings, cwd, kind: "value" })?.target;
  if (!file || !importedFactory || !inScope(file) || !valueDeclaration) return { match: null, unknown: true };
  const names = new Set([local, memo.expression.text, stateHook, created.text, storeValue.text, expression.text]);
  if (hasUnsafeMemoReferences(parent, names, valueDeclaration, storeBinding, store.element, expression)) return { match: null, unknown: true };
  return { match: { file, name: importedFactory.name, field: "store" }, unknown: false };
}

function inspectHookCandidate(io: FileSystem, candidate: Candidate, parent: ts.FunctionDeclaration, expression: ts.Identifier,
  resolver: Resolver, settings: Settings, cwd: string, local: string, inScope: IsInScope): CandidateResult {
  const declarations = parent.body!.statements.flatMap(statement => ts.isVariableStatement(statement) && Boolean(statement.declarationList.flags & ts.NodeFlags.Const)
    ? [...statement.declarationList.declarations] : []);
  const binding = declarations.find(declaration => ts.isObjectBindingPattern(declaration.name) && declaration.name.elements.some(item =>
    ts.isIdentifier(item.name) && item.name.text === expression.text && (!item.propertyName || ts.isIdentifier(item.propertyName) && item.propertyName.text === "store")));
  const call = binding?.initializer;
  if (!call || !ts.isCallExpression(call) || !ts.isIdentifier(call.expression)) return { match: null, unknown: true };
  const hook = candidate.imports.get(call.expression.text);
  const hookFile = hook && resolver({ importerPath: candidate.file, specifier: hook.from, settings, cwd, kind: "value" })?.target;
  const hookSource = hookFile && inScope(hookFile) && sourceFile(io, hookFile);
  const parameter = hookSource && hook ? hookFactoryIndex(hookSource, hook.name) : null;
  const factory = parameter === null ? null : call.arguments[parameter];
  const factoryImport = factory && ts.isIdentifier(factory) ? candidate.imports.get(factory.text) : null;
  const file = factoryImport && resolver({ importerPath: candidate.file, specifier: factoryImport.from, settings, cwd, kind: "value" })?.target;
  if (!file || !factoryImport || !inScope(file)) return { match: null, unknown: true };
  const names = new Set([local, call.expression.text, factory && ts.isIdentifier(factory) ? factory.text : null]);
  if (hasShadowedProviderNames(parent, names)) return { match: null, unknown: true };
  return { match: { file, name: factoryImport.name }, unknown: false };
}

function inspectCandidate(io: FileSystem, resolver: Resolver, settings: Settings, cwd: string,
  candidate: Candidate, contextName: string, contextFile: string, inScope: IsInScope): CandidateResult {
  const tag = candidate.provider.tagName;
  const local = ts.isIdentifier(tag) ? tag.text : ts.isPropertyAccessExpression(tag) && ts.isIdentifier(tag.expression) ? tag.expression.text : null;
  const imported = local && candidate.imports.get(local);
  if (!imported || imported.name !== contextName || !resolves(resolver, settings, cwd, candidate.file, imported, contextFile)) return { match: null, unknown: false };
  const values = candidate.provider.attributes.properties.filter(item => ts.isJsxAttribute(item) && item.name.getText(candidate.source) === "value");
  const value = values[0];
  const expression = value && ts.isJsxAttribute(value) && value.initializer && ts.isJsxExpression(value.initializer) ? value.initializer.expression : null;
  if (values.length !== 1 || !expression || !ts.isIdentifier(expression) || candidate.provider.attributes.properties.some(ts.isJsxSpreadAttribute)) return { match: null, unknown: true };
  let parent: ts.Node | undefined = candidate.provider.parent;
  while (parent && !ts.isFunctionDeclaration(parent)) parent = parent.parent;
  if (!parent || !ts.isFunctionDeclaration(parent) || !parent.body) return { match: null, unknown: true };
  const declarations = parent.body.statements.flatMap(statement => ts.isVariableStatement(statement) && Boolean(statement.declarationList.flags & ts.NodeFlags.Const)
    ? [...statement.declarationList.declarations] : []);
  const valueDeclaration = declarations.find(declaration => ts.isIdentifier(declaration.name) && declaration.name.text === expression.text);
  const memo = valueDeclaration?.initializer;
  if (memo && ts.isCallExpression(memo) && ts.isIdentifier(memo.expression) && candidate.imports.get(memo.expression.text)?.from === "react" &&
    candidate.imports.get(memo.expression.text)?.name === "useMemo" && memo.arguments.length === 2) {
    return inspectMemoizedCandidate(candidate, parent, expression, valueDeclaration, memo, resolver, settings, cwd, local, inScope);
  }
  return inspectHookCandidate(io, candidate, parent, expression, resolver, settings, cwd, local, inScope);
}

/** Resolve a split context provider only through an owned, bounded workspace hook. */
export function observeStateContextWiringWith(io: FileSystem, resolver: Resolver, input: StateContextWiringInput): { file: string; name: string; field?: string } | null {
  const cache = input.settings.resolverContext?.cache("state-context-wiring-results", () => new Map<string, { file: string; name: string; field?: string } | null>());
  const key = JSON.stringify([input.cwd, input.scopeRoot, input.directories, input.contextFile, input.contextName]);
  if (cache?.has(key)) return cache.get(key) ?? null;
  const result = observeWiring(io, resolver, input);
  cache?.set(key, result);
  return result;
}
function observeWiring(io: FileSystem, resolver: Resolver, input: StateContextWiringInput): { file: string; name: string; field?: string } | null {
  const { settings, cwd, contextFile, contextName } = input;
  let physicalRoot: string;
  try { physicalRoot = io.realpathSync(input.scopeRoot); } catch { return null; }
  const inScope = (file: string) => {
    try { const relative = path.relative(physicalRoot, io.realpathSync(file)); return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative); }
    catch { return false; }
  };
  const directories = [...new Set(input.directories.map((directory) => path.resolve(directory)))].sort();
  const cache = settings.resolverContext?.cache("state-context-provider-index", () => new Map<string, Index>());
  const key = JSON.stringify(directories);
  let index = cache?.get(key);
  if (!index) { index = buildIndex(io, directories); cache?.set(key, index); }
  if (index.incomplete) return null;
  const matches: WiringMatch[] = [];
  let unknown = false;
  for (const candidate of index.candidates) {
    const result = inspectCandidate(io, resolver, settings, cwd, candidate, contextName, contextFile, inScope);
    if (result.unknown) unknown = true;
    if (result.match) matches.push(result.match);
  }
  const unique = new Map(matches.map((item) => [JSON.stringify(item), item]));
  return !unknown && unique.size === 1 ? [...unique.values()][0] : null;
}
