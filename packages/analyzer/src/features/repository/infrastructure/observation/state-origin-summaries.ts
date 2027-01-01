import ts from "typescript";

import type fs from "node:fs";

function exported(source: ts.SourceFile, declaration: ts.FunctionDeclaration, name: string): boolean {
  if (ts.getModifiers(declaration)?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword)) return true;
  return source.statements.some((statement) => ts.isExportDeclaration(statement) && !statement.isTypeOnly && !statement.moduleSpecifier &&
    statement.exportClause && ts.isNamedExports(statement.exportClause) && statement.exportClause.elements.some((item) => !item.isTypeOnly && (item.propertyName ?? item.name).text === name));
}

function isThrowGuard(statement: ts.Statement): boolean {
  if (!ts.isIfStatement(statement) || statement.elseStatement) return false;
  const branch = statement.thenStatement;
  return ts.isThrowStatement(branch) || ts.isBlock(branch) && branch.statements.length === 1 && ts.isThrowStatement(branch.statements[0]);
}

/** Recognize exported runtime context declarations from React. */
export function observeReactContextNamesWith(readFile: typeof fs.readFileSync, file: string): string[] {
  let source: ts.SourceFile;
  try { source = ts.createSourceFile(file, readFile(file, "utf8"), ts.ScriptTarget.Latest, true); }
  catch (error) {
    if (["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) return [];
    throw error;
  }
  const create = new Set<string>();
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier) || statement.moduleSpecifier.text !== "react" || statement.importClause?.isTypeOnly) continue;
    const bindings = statement.importClause?.namedBindings;
    if (bindings && ts.isNamedImports(bindings)) for (const item of bindings.elements) if (!item.isTypeOnly && (item.propertyName ?? item.name).text === "createContext") create.add(item.name.text);
  }
  return source.statements.flatMap((statement) => ts.isVariableStatement(statement) && ts.getModifiers(statement)?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword)
    ? statement.declarationList.declarations.flatMap((declaration) => ts.isIdentifier(declaration.name) && declaration.initializer &&
      ts.isCallExpression(declaration.initializer) && ts.isIdentifier(declaration.initializer.expression) && create.has(declaration.initializer.expression.text) ? [declaration.name.text] : []) : []);
}

export function observeReactContextWith(readFile: typeof fs.readFileSync, file: string, name: string): boolean {
  return observeReactContextNamesWith(readFile, file).includes(name);
}

/** Recognize a zero-argument context hook with a single, guarded return. */
export function observeContextHookWith(readFile: typeof fs.readFileSync, file: string, name: string): { file: string; name: string } | null {
  let source: ts.SourceFile;
  try { source = ts.createSourceFile(file, readFile(file, "utf8"), ts.ScriptTarget.Latest, true); }
  catch (error) {
    if (["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) return null;
    throw error;
  }
  const react = new Map<string, string>();
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier) || statement.moduleSpecifier.text !== "react" || statement.importClause?.isTypeOnly) continue;
    const bindings = statement.importClause?.namedBindings;
    if (bindings && ts.isNamedImports(bindings)) for (const item of bindings.elements) if (!item.isTypeOnly) react.set(item.name.text, (item.propertyName ?? item.name).text);
  }
  const callable = source.statements.find((statement): statement is ts.FunctionDeclaration => ts.isFunctionDeclaration(statement) && statement.name?.text === name);
  if (!callable?.body || callable.parameters.length || !exported(source, callable, name)) return null;
  const statements = callable.body.statements;
  const last = statements.at(-1);
  if (!last || !ts.isReturnStatement(last) || !last.expression || !ts.isIdentifier(last.expression)) return null;
  const returned = last.expression.text;
  let contextName: string | null = null;
  for (const statement of statements.slice(0, -1)) {
    if (isThrowGuard(statement)) continue;
    if (!ts.isVariableStatement(statement) || statement.declarationList.declarations.length !== 1) return null;
    const declaration = statement.declarationList.declarations[0];
    const value = declaration.initializer;
    if (!ts.isIdentifier(declaration.name) || declaration.name.text !== returned || !value || !ts.isCallExpression(value) || !ts.isIdentifier(value.expression) || react.get(value.expression.text) !== "useContext" || value.arguments.length !== 1 || !ts.isIdentifier(value.arguments[0])) return null;
    contextName = value.arguments[0].text;
  }
  if (!contextName) return null;
  // Only a locally defined React context is recognized. Imported contexts need
  // their own source resolution before the store contract can be inferred.
  for (const statement of source.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      const value = declaration.initializer;
      if (ts.isIdentifier(declaration.name) && declaration.name.text === contextName && value && ts.isCallExpression(value) && ts.isIdentifier(value.expression) && react.get(value.expression.text) === "createContext") return { file, name: contextName };
    }
  }
  return null;
}

type ImportedValue = { specifier: string; name: string };
type SelectorWrapperSummary = { parameter: number; source: ImportedValue; kind: "store" | "context" | "wrapper"; field?: string };

function shadowedContextNames(root: ts.Node, callable: ts.FunctionDeclaration, local: ts.FunctionDeclaration, names: ReadonlySet<string>): boolean {
  let shadowed = false;
  const visit = (node: ts.Node) => {
    if ((ts.isParameter(node) || ts.isVariableDeclaration(node)) && ts.isIdentifier(node.name) && names.has(node.name.text)) shadowed = true;
    if ((ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) && node !== callable && node !== local && node.name && names.has(node.name.text)) shadowed = true;
    if (ts.isBinaryExpression(node) && ts.isIdentifier(node.left) && names.has(node.left.text) &&
      node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && node.operatorToken.kind <= ts.SyntaxKind.LastAssignment) shadowed = true;
    ts.forEachChild(node, visit);
  };
  visit(root);
  return shadowed;
}

function contextStoreSummary(source: ts.SourceFile, store: ts.PropertyAccessExpression, callable: ts.FunctionDeclaration,
  index: number, imports: ReadonlyMap<string, ImportedValue>): SelectorWrapperSummary | null {
  const factoryCall = store.expression;
  if (!ts.isCallExpression(factoryCall) || !ts.isIdentifier(factoryCall.expression) || factoryCall.arguments.length) return null;
  const localName = factoryCall.expression.text;
  const local = source.statements.find((item): item is ts.FunctionDeclaration => ts.isFunctionDeclaration(item) && item.name?.text === localName);
  const statements = local?.body?.statements;
  if (!local || local.parameters.length || !statements || statements.length < 2) return null;
  const first = statements[0]; const last = statements.at(-1);
  if (!ts.isVariableStatement(first) || !(first.declarationList.flags & ts.NodeFlags.Const) || first.declarationList.declarations.length !== 1 ||
    !last || !ts.isReturnStatement(last) || !last.expression || !ts.isIdentifier(last.expression)) return null;
  const declaration = first.declarationList.declarations[0]; const value = declaration.initializer;
  if (!ts.isIdentifier(declaration.name) || declaration.name.text !== last.expression.text || !value || !ts.isCallExpression(value) ||
    !ts.isIdentifier(value.expression) || imports.get(value.expression.text)?.specifier !== "react" ||
    imports.get(value.expression.text)?.name !== "useContext" || value.arguments.length !== 1 || !ts.isIdentifier(value.arguments[0]) ||
    !statements.slice(1, -1).every(isThrowGuard)) return null;
  const imported = imports.get(value.arguments[0].text);
  const names = new Set([localName, value.expression.text, value.arguments[0].text]);
  return imported && !shadowedContextNames(callable, callable, local, names) && !shadowedContextNames(local, callable, local, names)
    ? { parameter: index, source: imported, kind: "context", field: store.name.text } : null;
}

/** Describe only an exported function that directly forwards a selector parameter. */
export function observeSelectorWrapperWith(readFile: typeof fs.readFileSync, file: string, name: string): SelectorWrapperSummary | null {
  let source: ts.SourceFile;
  try { source = ts.createSourceFile(file, readFile(file, "utf8"), ts.ScriptTarget.Latest, true); }
  catch (error) {
    if (["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) return null;
    throw error;
  }
  const imports = new Map<string, ImportedValue>();
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier) || statement.importClause?.isTypeOnly) continue;
    const bindings = statement.importClause?.namedBindings;
    if (bindings && ts.isNamedImports(bindings)) for (const item of bindings.elements) if (!item.isTypeOnly) imports.set(item.name.text, { specifier: statement.moduleSpecifier.text, name: (item.propertyName ?? item.name).text });
  }
  const callable = source.statements.find((statement): statement is ts.FunctionDeclaration => ts.isFunctionDeclaration(statement) && statement.name?.text === name);
  if (!callable?.body || callable.body.statements.length !== 1 || !exported(source, callable, name)) return null;
  const statement = callable.body.statements[0];
  if (!ts.isReturnStatement(statement) || !statement.expression || !ts.isCallExpression(statement.expression) || !ts.isIdentifier(statement.expression.expression)) return null;
  const call = statement.expression;
  const callee = ts.isIdentifier(call.expression) ? imports.get(call.expression.text) : undefined;
  if (!callee) return null;
  const direct = ["zustand", "zustand/react"].includes(callee.specifier) && callee.name === "useStore";
  let index = -1;
  const selected = call.arguments[direct ? 1 : 0];
  if (selected && ts.isIdentifier(selected)) index = callable.parameters.findIndex((parameter) => ts.isIdentifier(parameter.name) && parameter.name.text === selected.text);
  if (index < 0) return null;
  if (!direct) return { parameter: index, source: callee, kind: "wrapper" };
  const store = call.arguments[0];
  if (store && ts.isPropertyAccessExpression(store) && ts.isCallExpression(store.expression) && ts.isIdentifier(store.expression.expression) && !store.expression.arguments.length) {
    return contextStoreSummary(source, store, callable, index, imports);
  }
  if (store && ts.isIdentifier(store)) {
    const imported = imports.get(store.text);
    return imported ? { parameter: index, source: imported, kind: "store" } : null;
  }
  if (store && ts.isCallExpression(store) && ts.isIdentifier(store.expression)) {
    const api = imports.get(store.expression.text);
    const context = store.arguments[0];
    const imported = context && ts.isIdentifier(context) ? imports.get(context.text) : null;
    if (api?.specifier === "react" && api.name === "useContext" && imported) return { parameter: index, source: imported, kind: "context" };
  }
  return null;
}

/** Recognize a provider that passes a lazy Zustand factory result to its own context. */
export function observeContextProviderWith(readFile: typeof fs.readFileSync, file: string, contextName: string): ImportedValue | null {
  let source: ts.SourceFile;
  try { source = ts.createSourceFile(file, readFile(file, "utf8"), ts.ScriptTarget.Latest, true); }
  catch (error) {
    if (["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) return null;
    throw error;
  }
  const imports = new Map<string, ImportedValue>();
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier) || statement.importClause?.isTypeOnly) continue;
    const bindings = statement.importClause?.namedBindings;
    if (bindings && ts.isNamedImports(bindings)) for (const item of bindings.elements) if (!item.isTypeOnly) imports.set(item.name.text, { specifier: statement.moduleSpecifier.text, name: (item.propertyName ?? item.name).text });
  }
  const isReact = (node: ts.Expression, name: string) => ts.isIdentifier(node) && imports.get(node.text)?.specifier === "react" && imports.get(node.text)?.name === name;
  const context = source.statements.some((statement) => ts.isVariableStatement(statement) && statement.declarationList.declarations.some((declaration) =>
    ts.isIdentifier(declaration.name) && declaration.name.text === contextName && declaration.initializer && ts.isCallExpression(declaration.initializer) && isReact(declaration.initializer.expression, "createContext")));
  if (!context) return null;
  const providers: ImportedValue[] = [];
  let unknownProvider = false;
  for (const statement of source.statements) {
    if (!ts.isFunctionDeclaration(statement) || !statement.body) continue;
    const stores = new Map<string, ImportedValue>();
    for (const item of statement.body.statements) {
      if (!ts.isVariableStatement(item) || !(item.declarationList.flags & ts.NodeFlags.Const)) continue;
      for (const declaration of item.declarationList.declarations) {
        const initializer = declaration.initializer;
        if (!ts.isArrayBindingPattern(declaration.name) || declaration.name.elements.length !== 1 || !ts.isBindingElement(declaration.name.elements[0]) ||
          !ts.isIdentifier(declaration.name.elements[0].name) || !initializer || !ts.isCallExpression(initializer) || !isReact(initializer.expression, "useState") ||
          initializer.arguments.length !== 1 || !ts.isIdentifier(initializer.arguments[0])) continue;
        const factory = imports.get(initializer.arguments[0].text);
        if (factory) stores.set(declaration.name.elements[0].name.text, factory);
      }
    }
    const visit = (node: ts.Node) => {
      if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && ts.isPropertyAccessExpression(node.tagName) &&
        ts.isIdentifier(node.tagName.expression) && node.tagName.expression.text === contextName && node.tagName.name.text === "Provider") {
        const values = node.attributes.properties.filter((attribute) => ts.isJsxAttribute(attribute) && attribute.name.getText(source) === "value");
        const attribute = values[0];
        const expression = attribute && ts.isJsxAttribute(attribute) && attribute.initializer && ts.isJsxExpression(attribute.initializer) ? attribute.initializer.expression : null;
        const factory = expression && ts.isIdentifier(expression) ? stores.get(expression.text) : null;
        if (factory && values.length === 1 && !node.attributes.properties.some(ts.isJsxSpreadAttribute)) providers.push(factory);
        else unknownProvider = true;
      }
      if (ts.isCallExpression(node) && isReact(node.expression, "createElement") && node.arguments.length >= 2) {
        const [type, props] = node.arguments;
        if (ts.isPropertyAccessExpression(type) && ts.isIdentifier(type.expression) && type.expression.text === contextName && type.name.text === "Provider") {
          if (!ts.isObjectLiteralExpression(props)) { unknownProvider = true; return; }
          let found = false;
          for (const property of props.properties) {
            if (ts.isPropertyAssignment(property) && property.name.getText(source) === "value" && ts.isIdentifier(property.initializer)) {
              const factory = stores.get(property.initializer.text); if (factory) { providers.push(factory); found = true; }
            }
            if (ts.isShorthandPropertyAssignment(property) && property.name.text === "value") {
              const factory = stores.get("value"); if (factory) { providers.push(factory); found = true; }
            }
          }
          if (!found || props.properties.some((property) => ts.isSpreadAssignment(property))) unknownProvider = true;
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(statement.body);
  }
  const unique = new Map(providers.map((provider) => [JSON.stringify(provider), provider]));
  return !unknownProvider && unique.size === 1 ? [...unique.values()][0] : null;
}

/** Recognize a named exported, zero-argument factory returning Zustand createStore. */
export function observeZustandFactoryWith(readFile: typeof fs.readFileSync, file: string, name: string): boolean {
  let source: ts.SourceFile;
  try { source = ts.createSourceFile(file, readFile(file, "utf8"), ts.ScriptTarget.Latest, true); }
  catch (error) {
    if (["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) return false;
    throw error;
  }
  const apis = new Set<string>();
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier) || !["zustand", "zustand/vanilla"].includes(statement.moduleSpecifier.text) || statement.importClause?.isTypeOnly) continue;
    const bindings = statement.importClause?.namedBindings;
    if (bindings && ts.isNamedImports(bindings)) for (const item of bindings.elements) if (!item.isTypeOnly && (item.propertyName ?? item.name).text === "createStore") apis.add(item.name.text);
  }
  const returnsFactory = (callable: ts.FunctionDeclaration | ts.ArrowFunction) => {
    const body = callable.body;
    if (!body) return false;
    const returns = ts.isBlock(body) ? body.statements.filter(ts.isReturnStatement) : [];
    let value: ts.Node | undefined = ts.isBlock(body) ? returns.length === 1 && body.statements.at(-1) === returns[0] ? returns[0].expression : undefined : body;
    const names = new Set([...apis, "Object"]);
    let shadowed = source.statements.some((statement) => ts.isVariableStatement(statement) && statement.declarationList.declarations.some((declaration) => ts.isIdentifier(declaration.name) && declaration.name.text === "Object") || (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) && statement.name?.text === "Object");
    let nestedReturn = false;
    const visit = (node: ts.Node) => {
      if (node !== callable && (ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node))) return;
      if (ts.isReturnStatement(node) && ts.isBlock(body) && node !== returns[0]) nestedReturn = true;
      if ((ts.isParameter(node) || ts.isVariableDeclaration(node) || ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) && node !== callable && node.name && ts.isIdentifier(node.name) && names.has(node.name.text)) shadowed = true;
      if (ts.isBinaryExpression(node) && ts.isIdentifier(node.left) && names.has(node.left.text) && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && node.operatorToken.kind <= ts.SyntaxKind.LastAssignment) shadowed = true;
      ts.forEachChild(node, visit);
    };
    visit(callable);
    if (shadowed || nestedReturn || !value || !ts.isCallExpression(value)) return false;
    if (ts.isPropertyAccessExpression(value.expression) && ts.isIdentifier(value.expression.expression) && value.expression.expression.text === "Object" && value.expression.name.text === "assign") {
      if (value.arguments.length !== 2 || !ts.isObjectLiteralExpression(value.arguments[1]) || value.arguments[1].properties.some((item) => !ts.isPropertyAssignment(item) && !ts.isShorthandPropertyAssignment(item) || !ts.isIdentifier(item.name) || ["setState", "getState", "subscribe", "getInitialState"].includes(item.name.text))) return false;
      value = value.arguments[0];
    }
    if (!ts.isCallExpression(value) || !value.arguments.length) return false;
    const callee = ts.isCallExpression(value.expression) ? value.expression.expression : value.expression;
    return ts.isIdentifier(callee) && apis.has(callee.text);
  };
  for (const statement of source.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name?.text === name && exported(source, statement, name) && returnsFactory(statement)) return true;
    if (!ts.isVariableStatement(statement) || !ts.getModifiers(statement)?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (!ts.isIdentifier(declaration.name) || declaration.name.text !== name || !declaration.initializer || !ts.isArrowFunction(declaration.initializer)) continue;
      if (returnsFactory(declaration.initializer)) return true;
    }
  }
  return false;
}
