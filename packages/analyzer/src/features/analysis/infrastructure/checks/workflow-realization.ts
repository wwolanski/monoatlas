import fs from "node:fs";
import path from "node:path";

import ts from "typescript";

interface ExtensionEvidence {
  readonly complete: boolean;
  readonly definitions: readonly { readonly site: Site; readonly consumers: readonly Site[] }[];
  readonly unresolvedDefinitions: readonly string[];
  readonly unresolvedUses: readonly string[];
}

type Engine = "xstate" | "custom";
type Site = { readonly path: string; readonly symbol: string; readonly line?: number; readonly column?: number };
type Definition = { readonly site: Site; readonly file: string; readonly name: string };
type ImportBinding = { readonly file: string; readonly imported: string; readonly typeOnly: boolean };
type RuntimeBinding = { readonly module: string; readonly imported: string; readonly typeOnly: boolean };

function nodePosition(source: ts.SourceFile, node: ts.Node, file: string, symbol: string): Site {
  const { line, character } = source.getLineAndCharacterOfPosition(node.getStart(source));
  return { path: file, symbol, line: line + 1, column: character + 1 };
}

function unwrap(expression: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(expression) || ts.isAsExpression(expression) || ts.isSatisfiesExpression(expression) ||
      ts.isNonNullExpression(expression) || ts.isTypeAssertionExpression(expression)) expression = expression.expression;
  return expression;
}

function propertyName(name: ts.PropertyName | ts.BindingName): string | null {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)) return name.text;
  return null;
}

function exportedNames(source: ts.SourceFile): Map<string, string> {
  const names = new Map<string, string>();
  for (const statement of source.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name) {
      if (statement.modifiers?.some(({ kind }) => kind === ts.SyntaxKind.ExportKeyword)) {
        names.set(statement.modifiers.some(({ kind }) => kind === ts.SyntaxKind.DefaultKeyword) ? "default" : statement.name.text, statement.name.text);
      }
    } else if (ts.isVariableStatement(statement)) {
      if (statement.modifiers?.some(({ kind }) => kind === ts.SyntaxKind.ExportKeyword)) {
        for (const declaration of statement.declarationList.declarations) if (ts.isIdentifier(declaration.name)) names.set(declaration.name.text, declaration.name.text);
      }
    } else if (ts.isExportDeclaration(statement) && statement.exportClause && ts.isNamedExports(statement.exportClause) && !statement.moduleSpecifier) {
      for (const element of statement.exportClause.elements) names.set(element.name.text, element.propertyName?.text ?? element.name.text);
    } else if (ts.isExportAssignment(statement) && ts.isIdentifier(statement.expression)) {
      names.set("default", statement.expression.text);
    }
  }
  return names;
}

function hasTransitionShape(node: ts.Node): boolean {
  if (!ts.isObjectLiteralExpression(node)) return false;
  const keys = new Set(node.properties.flatMap((item) => ts.isPropertyAssignment(item) || ts.isMethodDeclaration(item)
    ? [propertyName(item.name)].filter((value): value is string => value !== null) : []));
  return keys.has("states") || keys.has("transitions") || (keys.has("initial") && (keys.has("on") || keys.has("events")));
}

function hasIndeterminateTransitionShape(node: ts.Node): boolean {
  if (!ts.isObjectLiteralExpression(node)) return false;
  const keys = new Set(node.properties.flatMap((item) => ts.isPropertyAssignment(item) || ts.isMethodDeclaration(item)
    ? [propertyName(item.name)].filter((value): value is string => value !== null) : []));
  return keys.has("initial") && node.properties.some((item) => ts.isSpreadAssignment(item) ||
    (ts.isPropertyAssignment(item) && ts.isComputedPropertyName(item.name)));
}

function returnedWorkflowFactoryName(node: ts.Node): string | null {
  let current: ts.Node = node;
  while (current.parent && !ts.isFunctionLike(current.parent)) {
    if (ts.isReturnStatement(current.parent) && current.parent.expression) {
      let owner = current.parent.parent;
      while (owner && !ts.isFunctionLike(owner)) owner = owner.parent;
      if (!owner) return null;
      if (ts.isFunctionDeclaration(owner) && owner.name) return owner.name.text;
      const declaration = owner.parent;
      return ts.isVariableDeclaration(declaration) && ts.isIdentifier(declaration.name) ? declaration.name.text : null;
    }
    current = current.parent;
  }
  return null;
}

function unresolvedCustomCandidates(source: ts.SourceFile): string[] {
  const candidates = new Set<string>();
  const visit = (node: ts.Node) => {
    if (ts.isReturnStatement(node) && node.expression && hasIndeterminateTransitionShape(unwrap(node.expression))) {
      let owner = node.parent;
      while (owner && !ts.isFunctionLike(owner)) owner = owner.parent;
      candidates.add(owner && "name" in owner && owner.name && ts.isIdentifier(owner.name) ? owner.name.text : "anonymous workflow factory");
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return [...candidates];
}

function definitionNodes(source: ts.SourceFile, engine: Engine): { node: ts.Node; name: string }[] {
  const result: { node: ts.Node; name: string }[] = [];
  const machineFactories = new Set<string>();
  const setupFactories = new Set<string>();
  if (engine === "xstate") {
    for (const statement of source.statements) {
      if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier) ||
          statement.moduleSpecifier.text !== "xstate" || !statement.importClause || statement.importClause.isTypeOnly) continue;
      const bindings = statement.importClause.namedBindings;
      if (!bindings || !ts.isNamedImports(bindings)) continue;
      for (const element of bindings.elements) {
        if (element.isTypeOnly) continue;
        const exported = (element.propertyName ?? element.name).text;
        if (exported === "createMachine") machineFactories.add(element.name.text);
        if (exported === "setup") setupFactories.add(element.name.text);
      }
    }
  }
  const visit = (node: ts.Node) => {
    const callee = ts.isCallExpression(node) ? unwrap(node.expression) : null;
    const setupExpression = callee && ts.isPropertyAccessExpression(callee) ? unwrap(callee.expression) : null;
    const setupCallee = setupExpression && ts.isCallExpression(setupExpression) ? unwrap(setupExpression.expression) : null;
    const machineFactoryCall = ts.isCallExpression(node) && (callee && ts.isIdentifier(callee) && machineFactories.has(callee.text) ||
      callee && ts.isPropertyAccessExpression(callee) && callee.name.text === "createMachine" && setupCallee && ts.isIdentifier(setupCallee) && setupFactories.has(setupCallee.text));
    if (machineFactoryCall && ts.isCallExpression(node)) {
      const name = ts.isVariableDeclaration(node.parent) && ts.isIdentifier(node.parent.name) ? node.parent.name.text :
        returnedWorkflowFactoryName(node) ?? callee?.getText(source) ?? "machine";
      result.push({ node, name });
    } else if (engine === "custom" && hasTransitionShape(node) && !hasWorkflowFactoryAncestor(node)) {
      const parent = node.parent;
      const name = ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name) ? parent.name.text : "workflow";
      result.push({ node, name });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  if (engine === "custom") {
    const visitFactory = (node: ts.Node) => {
      if ((ts.isFunctionDeclaration(node) && node.name) || ts.isArrowFunction(node) || ts.isFunctionExpression(node)) {
        const name = ts.isFunctionDeclaration(node) && node.name ? node.name.text : ts.isVariableDeclaration(node.parent) && ts.isIdentifier(node.parent.name)
          ? node.parent.name.text : null;
        if (name && returnsTransitionShape(node)) result.push({ node, name });
      }
      ts.forEachChild(node, visitFactory);
    };
    visitFactory(source);
  }
  return result;
}

function returnsTransitionShape(node: ts.FunctionLikeDeclaration): boolean {
  const body = node.body;
  if (!body) return false;
  let found = false;
  const visit = (candidate: ts.Node) => {
    if (found) return;
    if (ts.isReturnStatement(candidate) && candidate.expression && hasTransitionShape(unwrap(candidate.expression))) {
      found = true;
      return;
    }
    // Do not infer a factory's result from a nested callback or nested function.
    if (candidate !== body && (ts.isFunctionLike(candidate) || ts.isClassLike(candidate))) return;
    ts.forEachChild(candidate, visit);
  };
  visit(body);
  return found;
}

function hasWorkflowFactoryAncestor(node: ts.Node): boolean {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (ts.isFunctionLike(parent)) return true;
  }
  return false;
}

function importBindings(source: ts.SourceFile, file: string, root: string, definitionFiles: ReadonlySet<string>,
  resolutions: readonly ResolvedImport[]): Map<string, ImportBinding> {
  const bindings = new Map<string, ImportBinding>();
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier) || !statement.importClause) continue;
    const specifier = statement.moduleSpecifier;
    if (!ts.isStringLiteral(specifier)) continue;
    const graphResolution = resolutions.find((item) => item.source === file && item.specifier === specifier.text);
    const resolved = graphResolution ? path.resolve(root, graphResolution.target) : ts.resolveModuleName(specifier.text, path.resolve(root, file), {
      module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext,
      target: ts.ScriptTarget.Latest, allowJs: true, resolveJsonModule: true,
    }, ts.sys).resolvedModule?.resolvedFileName;
    if (!resolved || !definitionFiles.has(path.resolve(resolved))) continue;
    const clause = statement.importClause;
    if (clause.name) bindings.set(clause.name.text, { file: path.resolve(resolved), imported: "default", typeOnly: clause.isTypeOnly });
    const named = clause.namedBindings;
    if (named && ts.isNamespaceImport(named)) bindings.set(named.name.text, { file: path.resolve(resolved), imported: "*", typeOnly: clause.isTypeOnly });
    if (named && ts.isNamedImports(named)) for (const specifier of named.elements) bindings.set(specifier.name.text, {
      file: path.resolve(resolved), imported: specifier.propertyName?.text ?? specifier.name.text,
      typeOnly: clause.isTypeOnly || specifier.isTypeOnly,
    });
  }
  return bindings;
}

function runtimeBindings(source: ts.SourceFile): Map<string, RuntimeBinding> {
  const bindings = new Map<string, RuntimeBinding>();
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier) || !statement.importClause) continue;
    const clause = statement.importClause;
    const module = statement.moduleSpecifier.text;
    if (clause.name) bindings.set(clause.name.text, { module, imported: "default", typeOnly: clause.isTypeOnly });
    const named = clause.namedBindings;
    if (named && ts.isNamedImports(named)) for (const element of named.elements) bindings.set(element.name.text, {
      module, imported: element.propertyName?.text ?? element.name.text, typeOnly: clause.isTypeOnly || element.isTypeOnly,
    });
    if (named && ts.isNamespaceImport(named)) bindings.set(named.name.text, { module, imported: "*", typeOnly: clause.isTypeOnly });
  }
  return bindings;
}

interface ResolvedImport {
  readonly source: string;
  readonly specifier: string;
  readonly target: string;
}

function expressionName(expression: ts.Expression): string | null {
  expression = unwrap(expression);
  return ts.isIdentifier(expression) ? expression.text : null;
}

function actorUse(node: ts.Node, bindings: ReadonlyMap<string, ImportBinding>, definitions: ReadonlyMap<string, Definition>, engine: Engine,
  localDefinitions: ReadonlyMap<string, Definition>, runtime: ReadonlyMap<string, RuntimeBinding>): Definition | null {
  if (!ts.isCallExpression(node)) return null;
  const callee = unwrap(node.expression);
  const calleeName = ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) ? callee.name.text : "";
  const importedCallee = ts.isIdentifier(callee) ? runtime.get(callee.text) : undefined;
  const supportedHook = engine === "xstate" && importedCallee && !importedCallee.typeOnly && importedCallee.module === "@xstate/react" &&
    ["useMachine", "useActor", "useActorRef"].includes(importedCallee.imported);
  const customMethod = engine === "custom" && ts.isPropertyAccessExpression(callee) &&
    ["start", "send", "transition", "subscribe", "getSnapshot", "run", "dispatch"].includes(calleeName);
  if (!supportedHook && !customMethod) return null;
  for (const argument of node.arguments) {
    const name = expressionName(argument);
    if (name) {
      const imported = bindings.get(name);
      if (imported?.typeOnly) continue;
      const key = imported ? `${imported.file}:${imported.imported}` : null;
      const match = key ? definitions.get(key) : localDefinitions.get(name);
      if (match) return match;
    }
  }
  if (customMethod && ts.isPropertyAccessExpression(callee)) {
    const name = expressionName(callee.expression);
    const imported = name ? bindings.get(name) : undefined;
    if (imported?.typeOnly) return null;
    return imported ? definitions.get(`${imported.file}:${imported.imported}`) ?? null : localDefinitions.get(name ?? "") ?? null;
  }
  return null;
}

function definitionForExpression(expression: ts.Expression, bindings: ReadonlyMap<string, ImportBinding>, definitions: ReadonlyMap<string, Definition>,
  localDefinitions: ReadonlyMap<string, Definition>): Definition | undefined {
  const name = expressionName(expression);
  if (!name) return undefined;
  const imported = bindings.get(name);
  if (imported?.typeOnly) return undefined;
  return imported ? definitions.get(`${imported.file}:${imported.imported}`) : localDefinitions.get(name);
}

function definitionForActorArgument(expression: ts.Expression, source: ts.SourceFile, bindings: ReadonlyMap<string, ImportBinding>,
  definitions: ReadonlyMap<string, Definition>, localDefinitions: ReadonlyMap<string, Definition>): Definition | undefined {
  expression = unwrap(expression);
  const direct = definitionForExpression(expression, bindings, definitions, localDefinitions);
  if (direct || !ts.isCallExpression(expression)) return direct;
  const callee = unwrap(expression.expression);
  if (!ts.isIdentifier(callee)) return undefined;
  const imported = bindings.get(callee.text);
  if (imported?.typeOnly || (imported && shadowedRuntimeBinding(source, expression, callee.text))) return undefined;
  return definitionForExpression(callee, bindings, definitions, localDefinitions);
}

function bindingName(name: ts.BindingName): string[] {
  if (ts.isIdentifier(name)) return [name.text];
  return name.elements.flatMap((element) => ts.isOmittedExpression(element) ? [] : bindingName(element.name));
}

function shadowedRuntimeBinding(source: ts.SourceFile, call: ts.Node, name: string): boolean {
  let child: ts.Node = call;
  let parent = call.parent;
  while (parent && parent !== source) {
    if (ts.isFunctionLike(parent) && parent.parameters.some((parameter) => bindingName(parameter.name).includes(name))) return true;
    if (ts.isBlock(parent) || ts.isSourceFile(parent)) {
      for (const statement of parent.statements) {
        if (statement === child || ts.isImportDeclaration(statement)) continue;
        if ((ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) && statement.name?.text === name) return true;
        if (ts.isVariableStatement(statement) && statement.declarationList.declarations.some((declaration) => bindingName(declaration.name).includes(name))) return true;
      }
    }
    child = parent;
    parent = parent.parent;
  }
  return false;
}

function shadowedActorValue(call: ts.Node, name: string, origin: ts.Node | undefined): boolean {
  if (!origin) return true;
  let current: ts.Node | undefined = call.parent;
  while (current && current !== origin) {
    if (ts.isFunctionLike(current) && current.parameters.some((parameter) => bindingName(parameter.name).includes(name))) return true;
    if (ts.isBlock(current) || ts.isSourceFile(current)) for (const statement of current.statements) {
      if (ts.isVariableStatement(statement) && statement.declarationList.declarations.some((declaration) =>
        declaration !== origin && bindingName(declaration.name).includes(name))) return true;
      if ((ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) && statement.name?.text === name) return true;
    }
    current = current.parent;
  }
  return current !== origin;
}

function actorDeclarationScope(node: ts.Node): ts.Node {
  let current = node.parent;
  while (current && !ts.isBlock(current) && !ts.isSourceFile(current)) current = current.parent;
  return current ?? node;
}

function xstateActorUses(source: ts.SourceFile, file: string, runtime: ReadonlyMap<string, RuntimeBinding>,
  bindings: ReadonlyMap<string, ImportBinding>, definitions: ReadonlyMap<string, Definition>, localDefinitions: ReadonlyMap<string, Definition>): {
    consumers: { definition: Definition; site: Site }[]; created: Definition[]; unresolved: string[];
  } {
  const actorBindings = new Map<string, Map<ts.Node, Definition>>();
  const transfers: { from: ts.Identifier; to: ts.Identifier; scope: ts.Node }[] = [];
  const collections: { declaration: ts.VariableDeclaration; name: ts.Identifier; callback: ts.Expression }[] = [];
  const loops = new Map<string, ts.ForOfStatement[]>();
  const created: Definition[] = [];
  const unresolved: string[] = [];
  const consumers: { definition: Definition; site: Site }[] = [];
  const actorMethods = new Set(["start", "send", "getSnapshot", "subscribe", "stop"]);
  const bind = (name: ts.Identifier, scope: ts.Node, definition: Definition) => {
    const origins = actorBindings.get(name.text) ?? new Map<ts.Node, Definition>();
    if (origins.has(scope)) return false;
    origins.set(scope, definition);
    actorBindings.set(name.text, origins);
    return true;
  };
  const actorFor = (reference: ts.Identifier) => {
    const origins = actorBindings.get(reference.text);
    if (!origins) return;
    for (let node: ts.Node | undefined = reference.parent; node; node = node.parent) {
      const definition = origins.get(node);
      if (definition) return shadowedActorValue(reference, reference.text, node) ? undefined : definition;
    }
  };
  const actorFactories = new Map<string, RuntimeBinding>();
  for (const [local, binding] of runtime) if (!binding.typeOnly && binding.module === "xstate" && ["createActor", "interpret"].includes(binding.imported)) {
    actorFactories.set(local, binding);
  }
  const directHooks = new Set(["useMachine", "useActor", "useActorRef"]);
  const recordCreation = (node: ts.CallExpression, definition: Definition) => {
    created.push(definition);
    if (ts.isVariableDeclaration(node.parent) && ts.isIdentifier(node.parent.name)) {
      bind(node.parent.name, actorDeclarationScope(node.parent), definition);
    } else {
      const access = ts.isPropertyAccessExpression(node.parent) && node.parent.expression === node ? node.parent : null;
      const use = access && ts.isCallExpression(access.parent) && access.parent.expression === access ? access.parent : null;
      if (access && use && actorMethods.has(access.name.text)) {
        consumers.push({ definition, site: nodePosition(source, use, file, access.name.text) });
        if (ts.isVariableDeclaration(use.parent) && ts.isIdentifier(use.parent.name)) {
          bind(use.parent.name, actorDeclarationScope(use.parent), definition);
        }
      } else unresolved.push(`Actor for workflow ${definition.site.symbol} is created without a traceable local binding in ${file}.`);
    }
  };
  const visitCreation = (node: ts.Node) => {
    const callee = ts.isCallExpression(node) ? unwrap(node.expression) : null;
    if (ts.isCallExpression(node) && callee && ts.isIdentifier(callee)) {
      const local = callee.text;
      const factory = actorFactories.get(local);
      if (factory && !shadowedRuntimeBinding(source, node, local)) {
        const definition = node.arguments.map((argument) => definitionForActorArgument(argument, source, bindings, definitions, localDefinitions)).find(Boolean);
        if (definition) {
          recordCreation(node, definition);
        }
      }
    }
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      const initializer = unwrap(node.initializer);
      if (ts.isIdentifier(initializer)) transfers.push({ from: initializer, to: node.name, scope: actorDeclarationScope(node) });
      if (ts.isCallExpression(initializer) && ts.isPropertyAccessExpression(initializer.expression) &&
          initializer.expression.name.text === "map" && initializer.arguments[0]) {
        collections.push({ declaration: node, name: node.name, callback: unwrap(initializer.arguments[0]) });
      }
    }
    if (ts.isForOfStatement(node) && ts.isIdentifier(node.expression) && ts.isVariableDeclarationList(node.initializer)) {
      const id = node.expression.text;
      const entries = loops.get(id) ?? [];
      entries.push(node);
      loops.set(id, entries);
    }
    ts.forEachChild(node, visitCreation);
  };
  visitCreation(source);

  // Keep the lexical scope of each projected value. Multiple loops may bind
  // the same name without replacing each other's observations.
  for (const { declaration, name, callback } of actorBindings.size ? collections : []) {
    if (!ts.isArrowFunction(callback) && !ts.isFunctionExpression(callback)) continue;
    const returned: ts.Node[] = [];
    const readReturns = (node: ts.Node) => {
      if (ts.isFunctionLike(node)) return;
      if (ts.isReturnStatement(node) && node.expression) returned.push(unwrap(node.expression));
      ts.forEachChild(node, readReturns);
    };
    if (ts.isBlock(callback.body)) readReturns(callback.body);
    else returned.push(unwrap(callback.body));
    if (returned.length !== 1 || !ts.isObjectLiteralExpression(returned[0])) continue;
    const properties = new Map<string, ts.Identifier>();
    for (const property of returned[0].properties) {
      if (ts.isShorthandPropertyAssignment(property)) properties.set(property.name.text, property.name);
      if (ts.isPropertyAssignment(property)) {
        const key = propertyName(property.name);
        const value = unwrap(property.initializer);
        if (key && ts.isIdentifier(value)) properties.set(key, value);
      }
    }
    const scope = actorDeclarationScope(declaration);
    for (const loop of loops.get(name.text) ?? []) {
      if (shadowedActorValue(loop.expression, name.text, scope) || !ts.isVariableDeclarationList(loop.initializer)) continue;
      for (const variable of loop.initializer.declarations) {
        if (!ts.isObjectBindingPattern(variable.name)) continue;
        for (const binding of variable.name.elements) {
          const key = propertyName(binding.propertyName ?? binding.name);
          const from = key ? properties.get(key) : undefined;
          if (!from || !ts.isIdentifier(binding.name)) continue;
          transfers.push({ from, to: binding.name, scope: loop });
        }
      }
    }
  }
  // A transfer can only add a new binding. Each successful transfer is removed
  // from the pending list so cycles terminate without rescanning the source tree.
  let pending = transfers;
  while (actorBindings.size && pending.length) {
    let added = false;
    pending = pending.filter(({ from, to, scope }) => {
      const definition = actorFor(from);
      if (!definition) return true;
      added = bind(to, scope, definition) || added;
      return false;
    });
    if (!added) break;
  }

  const seen = new Set<string>();
  const visitUses = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && ts.isIdentifier(node.expression.expression) &&
        actorMethods.has(node.expression.name.text)) {
      const definition = actorFor(node.expression.expression);
      if (definition) {
        const site = nodePosition(source, node, file, node.expression.name.text);
        const key = `${definition.site.path}:${definition.site.line}:${site.path}:${site.line}:${site.column}`;
        if (!seen.has(key)) { seen.add(key); consumers.push({ definition, site }); }
      }
    }
    const callee = ts.isCallExpression(node) ? unwrap(node.expression) : null;
    if (ts.isCallExpression(node) && callee && ts.isIdentifier(callee)) {
      const local = callee.text;
      const binding = runtime.get(local);
      if (binding && !binding.typeOnly && binding.module === "@xstate/react" && directHooks.has(binding.imported) && !shadowedRuntimeBinding(source, node, local)) {
        const definition = node.arguments.map((argument) => definitionForExpression(argument, bindings, definitions, localDefinitions)).find(Boolean);
        if (definition) consumers.push({ definition, site: nodePosition(source, node, file, binding.imported) });
      }
    }
    ts.forEachChild(node, visitUses);
  };
  visitUses(source);
  for (const definition of created) if (!consumers.some((consumer) => consumer.definition === definition) && !unresolved.some((reason) => reason.includes(definition.site.symbol))) {
    unresolved.push(`Actor for workflow ${definition.site.symbol} is created in ${file}, but no supported actor start, send, snapshot, subscription, or UI hook use was recognized.`);
  }
  return { consumers, created, unresolved };
}

/** Collect bounded workflow definitions and runtime consumers from the selected production inventory. */
export function collectWorkflowRealization({ root, definitionFiles, productionFiles, engine, resolvedImports = [] }: {
  readonly root: string;
  readonly definitionFiles: readonly string[];
  readonly productionFiles: readonly string[];
  readonly engine: Engine;
  readonly resolvedImports?: readonly ResolvedImport[];
}): ExtensionEvidence {
  const absoluteDefinitionFiles = new Set(definitionFiles.map((file) => path.resolve(root, file)));
  const parsed = new Map<string, ts.SourceFile>();
  const unresolvedDefinitions: string[] = [];
  const unresolvedUses: string[] = [];
  const definitions = new Map<string, Definition>();
  const read = (file: string): ts.SourceFile | null => {
    const absolute = path.resolve(root, file);
    const cached = parsed.get(absolute);
    if (cached) return cached;
    try {
      const source = ts.createSourceFile(file, fs.readFileSync(absolute, "utf8"), ts.ScriptTarget.Latest, true);
      const diagnostics = (source as ts.SourceFile & { parseDiagnostics?: readonly ts.Diagnostic[] }).parseDiagnostics ?? [];
      if (diagnostics.length) throw new SyntaxError(ts.flattenDiagnosticMessageText(diagnostics[0]?.messageText ?? "Parse error", " "));
      parsed.set(absolute, source);
      return source;
    } catch {
      return null;
    }
  };
  for (const file of definitionFiles) {
    const source = read(file);
    if (!source) {
      unresolvedDefinitions.push(`Unable to parse workflow definition source ${file}.`);
      continue;
    }
    const fileDefinitions = definitionNodes(source, engine);
    const exports = exportedNames(source);
    for (const candidate of fileDefinitions) {
      const site = nodePosition(source, candidate.node, file, candidate.name);
      const absolute = path.resolve(root, file);
      // Local definitions are kept so same-file consumers can still be attributed.
      const definition = { site, file: absolute, name: candidate.name };
      definitions.set(`${absolute}:local:${candidate.name}`, definition);
      for (const [exportedName, localName] of exports) if (localName === candidate.name) definitions.set(`${absolute}:${exportedName}`, definition);
    }
    if (engine === "custom" && !fileDefinitions.length) {
      // A custom engine can have arbitrary semantics; absence of a recognized transition form is not proven absence.
      const uncertain = unresolvedCustomCandidates(source);
      if (uncertain.length) unresolvedDefinitions.push(`Unable to resolve custom transition shape in ${file}: ${uncertain.join(", ")}.`);
    }
  }
  const consumers = new Map<Definition, Site[]>();
  for (const file of productionFiles) {
    const source = read(file);
    if (!source) {
      unresolvedUses.push(`Unable to parse production workflow source ${file}.`);
      continue;
    }
    const bindings = importBindings(source, file, root, absoluteDefinitionFiles, resolvedImports);
    const runtime = runtimeBindings(source);
    const localDefinitions = [...new Set(definitions.values())].filter((definition) => definition.file === path.resolve(root, file));
    const byName = new Map<string, Definition>();
    for (const definition of localDefinitions) byName.set(definition.name, definition);
    for (const [local, binding] of bindings) {
      if (!binding.typeOnly) {
        const definition = definitions.get(`${binding.file}:${binding.imported}`);
        if (definition) byName.set(local, definition);
      }
    }
    if (engine === "xstate") {
      const observed = xstateActorUses(source, file, runtime, bindings, definitions, byName);
      for (const { definition, site } of observed.consumers) consumers.set(definition, [...(consumers.get(definition) ?? []), site]);
      unresolvedUses.push(...observed.unresolved);
    }
    const visit = (node: ts.Node) => {
      const match = actorUse(node, bindings, definitions, engine, byName, runtime);
      if (match) {
        const callee = ts.isCallExpression(node) ? unwrap(node.expression) : null;
        const symbol = callee && ts.isIdentifier(callee) ? callee.text : callee && ts.isPropertyAccessExpression(callee) ? callee.name.text : callee?.getText(source) ?? "workflow-use";
        const site = nodePosition(source, node, file, symbol);
        consumers.set(match, [...(consumers.get(match) ?? []), site]);
      }
      if (engine === "custom" && ts.isCallExpression(node)) {
        const name = expressionName(node.expression);
        const definition = name ? byName.get(name) : undefined;
        if (definition) consumers.set(definition, [...(consumers.get(definition) ?? []), nodePosition(source, node, file, name ?? "workflow-use")]);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  const evidence = [...new Set(definitions.values())].map(({ site, file, name }) => ({
    site,
    consumers: consumers.get(definitions.get(`${file}:local:${name}`) ?? { site, file, name }) ?? [],
  }));
  return { complete: unresolvedDefinitions.length === 0 && unresolvedUses.length === 0,
    definitions: evidence, unresolvedDefinitions: [...new Set(unresolvedDefinitions)], unresolvedUses: [...new Set(unresolvedUses)] };
}
