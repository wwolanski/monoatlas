import fs from "node:fs";
import path from "node:path";

import ts from "typescript";

import { checkerFor, hasIndirectTransportEndpoint } from "#src/features/analysis/infrastructure/checks/backend-transport.js";

interface EvidenceSite {
  readonly path: string;
  readonly symbol: string;
  readonly line?: number;
  readonly column?: number;
}
interface ExtensionEvidence {
  readonly complete: boolean;
  readonly definitions: readonly { readonly site: EvidenceSite; readonly consumers: readonly EvidenceSite[] }[];
  readonly unresolvedDefinitions: readonly string[];
  readonly unresolvedUses: readonly string[];
}

interface BackendRealizationInput {
  readonly definitionPaths: readonly string[];
  readonly productionFiles: readonly string[];
  readonly importEdges?: readonly {
    readonly from: string;
    readonly target?: string | null;
    readonly specifier?: string | null;
    readonly line?: number;
    readonly column?: number;
  }[];
  readonly backendFiles?: readonly string[];
  readonly transportPath?: string;
  readonly extension: "backend-integration" | "server-cache";
  readonly mechanism?: string;
}

type Definition = { site: EvidenceSite; sourceFile: string; exportedName: string; kind: "backend" | "cache"; classDefinition: boolean; linkedToBackend: boolean; linkedOptions?: boolean };
type ImportBinding = { importedName: string; localName: string; namespace: boolean };
type ImportDeclaration = { specifier: string; bindings: readonly ImportBinding[]; node: ts.ImportDeclaration };
type BackendExports = ReadonlyMap<string, ReadonlySet<string>>;

const slash = (value: string) => value.split(path.sep).join("/");

function parse(root: string, file: string): { source: ts.SourceFile | null; reason?: string } {
  const absolute = path.resolve(root, file);
  try {
    const info = fs.statSync(absolute);
    if (!info.isFile()) return { source: null, reason: `${file} is not a regular source file.` };
    const source = ts.createSourceFile(file, fs.readFileSync(absolute, "utf8"), ts.ScriptTarget.Latest, true);
    const diagnostic = (source as ts.SourceFile & { parseDiagnostics?: readonly ts.Diagnostic[] }).parseDiagnostics?.[0];
    if (diagnostic) return { source: null, reason: `Unable to parse ${file}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, " ")}` };
    return { source };
  } catch (error) {
    return { source: null, reason: `Unable to inspect ${file}: ${error instanceof Error ? error.message : String(error)}` };
  }
}

function parseCached(root: string, file: string, cache: Map<string, ts.SourceFile>): { source: ts.SourceFile | null; reason?: string } {
  const found = cache.get(file);
  if (found) return { source: found };
  const result = parse(root, file);
  if (result.source) cache.set(file, result.source);
  return result;
}

function location(source: ts.SourceFile, node: ts.Node, file: string, symbol: string): EvidenceSite {
  const { line, character } = source.getLineAndCharacterOfPosition(node.getStart(source));
  return { path: file, symbol, line: line + 1, column: character + 1 };
}

function callable(node: ts.Node): boolean {
  return ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node) || ts.isArrowFunction(node) || ts.isFunctionExpression(node) ||
    ts.isMethodSignature(node) || ts.isFunctionTypeNode(node);
}

function parentCallable(node: ts.Node): ts.Node | null {
  let current: ts.Node | undefined = node.parent;
  while (current && !callable(current)) current = current.parent;
  return current ?? null;
}

function callableName(node: ts.Node): string {
  if ((ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)) && node.name) return node.name.getText();
  const parent = node.parent;
  if (ts.isVariableDeclaration(parent) && parent.name) return parent.name.getText();
  if (ts.isPropertyAssignment(parent)) return parent.name.getText();
  return "default";
}

function exported(statement: ts.Statement): boolean {
  return Boolean(ts.canHaveModifiers(statement) && ts.getModifiers(statement)?.some(({ kind }) => kind === ts.SyntaxKind.ExportKeyword));
}

function endpointArgument(expression: ts.Expression, source: ts.SourceFile): boolean {
  if (ts.isStringLiteralLike(expression)) return expression.text.startsWith("/");
  if (ts.isNoSubstitutionTemplateLiteral(expression)) return expression.text.startsWith("/");
  if (ts.isTemplateExpression(expression)) return expression.head.text.startsWith("/");
  if (ts.isBinaryExpression(expression) && expression.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    return endpointArgument(expression.left, source) || endpointArgument(expression.right, source);
  }
  if (ts.isCallExpression(expression) && ts.isIdentifier(expression.expression)) {
    const helperName = expression.expression.text;
    const helper = source.statements.find((statement) => ts.isVariableStatement(statement) && statement.declarationList.declarations.some((decl) =>
      ts.isIdentifier(decl.name) && decl.name.text === helperName));
    if (helper && ts.isVariableStatement(helper)) {
      const declaration = helper.declarationList.declarations.find((decl) => ts.isIdentifier(decl.name) && decl.name.text === helperName);
      if (declaration?.initializer) {
        let endpoint = false;
        const visit = (node: ts.Node) => {
          if (ts.isStringLiteralLike(node) && node.text.startsWith("/")) endpoint = true;
          if (ts.isTemplateExpression(node) && node.head.text.startsWith("/")) endpoint = true;
          ts.forEachChild(node, visit);
        };
        visit(declaration.initializer);
        if (endpoint) return true;
      }
    }
  }
  return false;
}

function hasTransportEndpoint(statement: ts.Node, source: ts.SourceFile): boolean {
  const directTransportNames = new Set<string>();
  const sharedClientNames = new Set<string>();
  const axiosNames = new Set<string>();
  const clientMethods = new Set(["get", "post", "put", "patch", "delete", "request"]);
  for (const declaration of source.statements) {
    if (!ts.isImportDeclaration(declaration) || !ts.isStringLiteral(declaration.moduleSpecifier) || !declaration.importClause || declaration.importClause.isTypeOnly) continue;
    const module = declaration.moduleSpecifier.text;
    const axiosModule = /(?:^|\/)axios$/.test(module);
    const sharedModule = /(?:http\/client(?:\.[cm]?[jt]sx?)?|http\/_fetch-json(?:\.example)?(?:\.[cm]?[jt]sx?)?|infrastructure\/http\/client(?:\.[cm]?[jt]sx?)?)$/.test(module);
    if (!axiosModule && !sharedModule) continue;
    if (declaration.importClause.name) {
      (axiosModule ? axiosNames : sharedClientNames).add(declaration.importClause.name.text);
      directTransportNames.add(declaration.importClause.name.text);
    }
    const bindings = declaration.importClause.namedBindings;
    if (bindings && ts.isNamespaceImport(bindings)) {
      (axiosModule ? axiosNames : sharedClientNames).add(bindings.name.text);
    }
    if (bindings && ts.isNamedImports(bindings)) for (const binding of bindings.elements) {
      if (binding.isTypeOnly) continue;
      const imported = binding.propertyName?.text ?? binding.name.text;
      if (axiosModule && (imported === "default" || clientMethods.has(imported))) {
        axiosNames.add(binding.name.text);
        if (imported === "default" || clientMethods.has(imported)) directTransportNames.add(binding.name.text);
      } else if (sharedModule && ["request", "requestConditional", "requestResponse", "requestJson", "fetchJson"].includes(imported)) {
        directTransportNames.add(binding.name.text);
      }
    }
  }
  const createdClients = new Set<string>();
  const findCreatedClients = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && ts.isCallExpression(node.initializer) &&
        ts.isPropertyAccessExpression(node.initializer.expression) && node.initializer.expression.name.text === "create" &&
        ts.isIdentifier(node.initializer.expression.expression) && axiosNames.has(node.initializer.expression.expression.text)) {
      createdClients.add(node.name.text);
    }
    ts.forEachChild(node, findCreatedClients);
  };
  findCreatedClients(source);
  const shadowedFetch = (): boolean => source.statements.some((statement) => {
    if (ts.isImportDeclaration(statement) && statement.importClause) {
      const clause = statement.importClause;
      return clause.name?.text === "fetch" || Boolean(clause.namedBindings && (ts.isNamespaceImport(clause.namedBindings)
        ? clause.namedBindings.name.text === "fetch"
        : clause.namedBindings.elements.some((element) => element.name.text === "fetch")));
    }
    if (ts.isVariableStatement(statement) && statement.declarationList.declarations.some((declaration) =>
      ts.isIdentifier(declaration.name) && declaration.name.text === "fetch")) return true;
    return (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) && statement.name?.text === "fetch";
  });
  const moduleShadowsFetch = shadowedFetch();
  const fetchIsShadowedAt = (node: ts.Node): boolean => {
    if (moduleShadowsFetch) return true;
    let current: ts.Node | undefined = node.parent;
    while (current && !ts.isSourceFile(current)) {
      if ((ts.isFunctionDeclaration(current) || ts.isFunctionExpression(current) || ts.isArrowFunction(current) || ts.isMethodDeclaration(current)) &&
          (current.parameters.some((parameter) => ts.isIdentifier(parameter.name) && parameter.name.text === "fetch") ||
            (() => {
              let found = false;
              const inspect = (child: ts.Node) => {
                if (ts.isVariableDeclaration(child) && ts.isIdentifier(child.name) && child.name.text === "fetch") found = true;
                ts.forEachChild(child, inspect);
              };
              if ("body" in current && current.body) inspect(current.body);
              return found;
            })())) return true;
      current = current.parent;
    }
    return false;
  };
  let observed = false;
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      const call = node.expression;
      const method = ts.isPropertyAccessExpression(call) ? call.name.text : "";
      const receiver = ts.isPropertyAccessExpression(call) && ts.isIdentifier(call.expression) ? call.expression.text : "";
      const importedTransport = ts.isIdentifier(call) && directTransportNames.has(call.text);
      const importedClientMethod = ts.isPropertyAccessExpression(call) && clientMethods.has(method) &&
        (sharedClientNames.has(receiver) || axiosNames.has(receiver) || createdClients.has(receiver));
      const namespaceTransport = ts.isPropertyAccessExpression(call) &&
        ((sharedClientNames.has(receiver) && ["request", "requestConditional", "requestResponse", "requestJson", "fetchJson"].includes(method)) ||
          axiosNames.has(receiver) && clientMethods.has(method));
      const builtInFetch = ts.isIdentifier(call) && call.text === "fetch" && !fetchIsShadowedAt(node);
      if ((importedTransport || importedClientMethod || namespaceTransport || builtInFetch) &&
          node.arguments.some((argument) => endpointArgument(argument, source))) observed = true;
    }
    ts.forEachChild(node, visit);
  };
  visit(statement);
  return observed;
}

function imports(source: ts.SourceFile): ImportDeclaration[] {
  const result: ImportDeclaration[] = [];
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier) || !statement.importClause || statement.importClause.isTypeOnly) continue;
    const bindings: ImportBinding[] = [];
    const clause = statement.importClause;
    if (clause.name) bindings.push({ importedName: "default", localName: clause.name.text, namespace: false });
    if (clause.namedBindings && ts.isNamespaceImport(clause.namedBindings)) {
      bindings.push({ importedName: "*", localName: clause.namedBindings.name.text, namespace: true });
    } else if (clause.namedBindings) {
      for (const element of clause.namedBindings.elements) {
        if (!element.isTypeOnly) bindings.push({ importedName: element.propertyName?.text ?? element.name.text, localName: element.name.text, namespace: false });
      }
    }
    if (bindings.length) result.push({ specifier: statement.moduleSpecifier.text, bindings, node: statement });
  }
  return result;
}

function hasCacheOperation(statement: ts.Statement, source: ts.SourceFile, mechanism: string): boolean {
  const knownOptionBindings = new Set<string>();
  for (const imported of imports(source)) {
    if (!/(?:^|\/)@tanstack\/(?:react-query|query-core)$/.test(imported.specifier)) continue;
    for (const binding of imported.bindings) if (["queryOptions", "useQuery", "useMutation", "queryClient"].includes(binding.importedName)) {
      knownOptionBindings.add(binding.localName);
    }
  }
  let observed = false;
  const visit = (node: ts.Node) => {
    if (ts.isObjectLiteralExpression(node)) {
      const propertyNames = new Set(node.properties.flatMap((property) => {
        if (!ts.isPropertyAssignment(property)) return [];
        return ts.isIdentifier(property.name) || ts.isStringLiteral(property.name) ? [property.name.text] : [];
      }));
      if (propertyNames.has("queryKey") && (propertyNames.has("queryFn") || propertyNames.has("mutationFn"))) observed = true;
    }
    if (ts.isCallExpression(node)) {
      if (ts.isIdentifier(node.expression) && knownOptionBindings.has(node.expression.text)) observed = true;
      if (ts.isPropertyAccessExpression(node.expression) &&
          ["getQueryData", "setQueryData", "invalidateQueries", "removeQueries", "resetQueries", "refetchQueries", "fetchQuery", "ensureQueryData"].includes(node.expression.name.text)) observed = true;
    }
    ts.forEachChild(node, visit);
  };
  visit(statement);
  return observed || mechanism !== "tanstack-query";
}

function selectedClientImports(file: string, input: BackendRealizationInput): ReadonlySet<string> {
  const imports = new Set<string>();
  if (!input.transportPath) return imports;
  for (const edge of input.importEdges ?? []) {
    if (edge.from === file && edge.specifier && edge.target === input.transportPath) imports.add(edge.specifier);
  }
  return imports;
}

function candidate(statement: ts.Statement, source: ts.SourceFile, file: string, extension: BackendRealizationInput["extension"],
  clientImports: ReadonlySet<string>, mechanism?: string): Definition | null {
  if (!exported(statement)) return null;
  const cache = extension === "server-cache";
  const mechanismName = (mechanism ?? "").toLowerCase();
  let declaration: ts.Node | null = null;
  let name = "default";
  if (ts.isFunctionDeclaration(statement) && statement.body) {
    declaration = statement.name ?? statement;
    name = statement.name?.text ?? "default";
  } else if (ts.isClassDeclaration(statement) && statement.members.length) {
    declaration = statement.name ?? statement;
    name = statement.name?.text ?? "default";
  } else if (ts.isVariableStatement(statement)) {
    for (const entry of statement.declarationList.declarations) {
      const init = entry.initializer;
      if (!init || !ts.isIdentifier(entry.name)) continue;
      const fn = ts.isArrowFunction(init) || ts.isFunctionExpression(init);
      const object = ts.isObjectLiteralExpression(init);
      if (fn || object || ts.isCallExpression(init)) { declaration = entry.name; name = entry.name.text; break; }
    }
  } else if (ts.isExportAssignment(statement) && !statement.isExportEquals) {
    declaration = statement.expression;
  }
  if (!declaration) return null;
  const transportCall = !cache && (hasTransportEndpoint(statement, source) || hasIndirectTransportEndpoint(statement, source, clientImports));
  const cacheCall = cache && hasCacheOperation(statement, source, mechanismName.includes("tanstack") ? "tanstack-query" : mechanismName);
  if (cache && !cacheCall) return null;
  if (!cache && !transportCall) return null;
  return { site: location(source, declaration, file, name), sourceFile: file, exportedName: name, kind: cache ? "cache" : "backend",
    classDefinition: ts.isClassDeclaration(statement), linkedToBackend: true };
}

function methodCallOn(node: ts.Node, variable: string): boolean {
  let called = false;
  const visit = (child: ts.Node) => {
    if (ts.isCallExpression(child) && ts.isPropertyAccessExpression(child.expression) &&
        ts.isIdentifier(child.expression.expression) && child.expression.expression.text === variable) called = true;
    ts.forEachChild(child, visit);
  };
  visit(node);
  return called;
}

function ownedBackendExports(root: string, files: readonly string[], input: BackendRealizationInput,
  parsed: Map<string, ts.SourceFile>): Map<string, Set<string>> {
  const edges = input.importEdges;
  const result = new Map<string, Set<string>>();
  for (const file of files) {
    const source = parseCached(root, file, parsed).source;
    if (!source) continue;
    const clientImports = selectedClientImports(file, input);
    for (const statement of source.statements) {
      const definition = candidate(statement, source, file, "backend-integration", clientImports);
      if (definition) result.set(file, new Set([...(result.get(file) ?? []), definition.exportedName]));
    }
  }
  let changed = true;
  while (changed) {
    changed = false;
    for (const [file, source] of parsed) {
      const exports = result.get(file) ?? new Set<string>();
      const fileImports = imports(source).flatMap((imported) => {
        const target = resolveTarget(root, file, imported.specifier, edges);
        const names = target ? result.get(target) : undefined;
        return names ? imported.bindings.filter((binding) => binding.namespace || names.has(binding.importedName))
          .map((binding) => ({ binding, names })) : [];
      });
      for (const statement of source.statements) {
        const name = executableExportName(statement);
        if (!name || exports.has(name) || !fileImports.some(({ binding, names }) => calledOwnedExport(statement, binding, names))) continue;
        exports.add(name);
        changed = true;
      }
      if (exports.size) result.set(file, exports);
    }
  }
  return result;
}

function executableExportName(statement: ts.Statement): string | null {
  if (!exported(statement)) return null;
  if (ts.isFunctionDeclaration(statement) && statement.body) return statement.name?.text ?? "default";
  if (ts.isClassDeclaration(statement) && statement.members.length) return statement.name?.text ?? "default";
  if (ts.isVariableStatement(statement)) {
    return statement.declarationList.declarations.find((declaration) => ts.isIdentifier(declaration.name) && declaration.initializer &&
      (ts.isArrowFunction(declaration.initializer) || ts.isFunctionExpression(declaration.initializer) ||
        ts.isObjectLiteralExpression(declaration.initializer) || ts.isCallExpression(declaration.initializer)))?.name.getText() ?? null;
  }
  return null;
}

function calledOwnedExport(node: ts.Node, binding: ImportBinding, exportedNames: ReadonlySet<string>): boolean {
  let called = false;
  const visit = (child: ts.Node) => {
    if (ts.isCallExpression(child) || ts.isNewExpression(child)) {
      const expression = child.expression;
      const direct = !binding.namespace && ts.isIdentifier(expression) && expression.text === binding.localName;
      const member = ts.isPropertyAccessExpression(expression) && ts.isIdentifier(expression.expression) &&
        expression.expression.text === binding.localName && (binding.namespace ? exportedNames.has(expression.name.text) : true);
      const nestedMember = ts.isPropertyAccessExpression(expression) && ts.isPropertyAccessExpression(expression.expression) &&
        ts.isIdentifier(expression.expression.expression) && expression.expression.expression.text === binding.localName &&
        binding.namespace && exportedNames.has(expression.expression.name.text);
      if (direct || member || nestedMember) called = true;
    }
    ts.forEachChild(child, visit);
  };
  visit(node);
  return called;
}

function hasApiLinkedQueryKey(root: string, keyTarget: string, keyName: string, productionFiles: readonly string[],
  backendExports: BackendExports, edges: BackendRealizationInput["importEdges"], parsedSources: Map<string, ts.SourceFile>): boolean {
  for (const file of productionFiles) {
    const parsed = parseCached(root, file, parsedSources).source;
    if (!parsed) continue;
    const keyBindings = new Set<string>();
    const backendBindings: { binding: ImportBinding; names: ReadonlySet<string> }[] = [];
    for (const imported of imports(parsed)) {
      const target = resolveTarget(root, file, imported.specifier, edges);
      if (!target) continue;
      for (const binding of imported.bindings) {
        if (target === keyTarget && binding.importedName === keyName) keyBindings.add(binding.localName);
        const names = backendExports.get(target);
        if (names && (binding.namespace || names.has(binding.importedName))) backendBindings.push({ binding, names });
      }
    }
    if (!keyBindings.size || !backendBindings.length) continue;
    let linked = false;
    const visit = (node: ts.Node) => {
      if (ts.isObjectLiteralExpression(node)) {
        const keyOption = node.properties.some((property) => ts.isPropertyAssignment(property) &&
          (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name)) && property.name.text === "queryKey" &&
          ts.isIdentifier(property.initializer) && keyBindings.has(property.initializer.text));
        const queryOption = node.properties.find((property): property is ts.PropertyAssignment => ts.isPropertyAssignment(property) && ts.isIdentifier(property.name) &&
          ["queryFn", "mutationFn"].includes(property.name.text) &&
          (ts.isArrowFunction(property.initializer) || ts.isFunctionExpression(property.initializer)));
        if (keyOption && queryOption && backendBindings.some(({ binding, names }) =>
          queryOperationUsesBackend(root, file, parsed, queryOption.initializer, binding, names, productionFiles, edges, parsedSources))) linked = true;
      }
      ts.forEachChild(node, visit);
    };
    visit(parsed);
    if (linked) return true;
  }
  return false;
}

function callableDeclaration(source: ts.SourceFile, name: string): ts.Node | null {
  for (const statement of source.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name?.text === name) return statement;
    if (ts.isVariableStatement(statement)) for (const declaration of statement.declarationList.declarations) {
      if (ts.isIdentifier(declaration.name) && declaration.name.text === name && declaration.initializer &&
          (ts.isArrowFunction(declaration.initializer) || ts.isFunctionExpression(declaration.initializer))) return declaration.initializer;
    }
  }
  return null;
}

function shadowsBindingAt(node: ts.Node, name: string): boolean {
  for (let scope: ts.Node | undefined = node.parent; scope && !ts.isSourceFile(scope); scope = scope.parent) {
    if ((ts.isFunctionDeclaration(scope) || ts.isFunctionExpression(scope) || ts.isArrowFunction(scope) || ts.isMethodDeclaration(scope)) &&
        scope.parameters.some((parameter) => ts.isIdentifier(parameter.name) && parameter.name.text === name)) return true;
    if (ts.isBlock(scope)) {
      for (const statement of scope.statements) {
        if (ts.isVariableStatement(statement) && statement.declarationList.declarations.some((declaration) =>
          ts.isIdentifier(declaration.name) && declaration.name.text === name)) return true;
        if ((ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) && statement.name?.text === name) return true;
      }
    }
  }
  return false;
}

function optionsFactoryArgument(argument: ts.Expression, source: ts.SourceFile, memoNames: ReadonlySet<string>): ts.Expression | undefined {
  if (!ts.isIdentifier(argument)) return argument;
  for (let scope: ts.Node | undefined = argument.parent; scope && !ts.isSourceFile(scope); scope = scope.parent) {
    if (!ts.isBlock(scope)) continue;
    const declaration = scope.statements.filter(ts.isVariableStatement)
      .flatMap((entry) => [...entry.declarationList.declarations])
      .find((entry) => ts.isIdentifier(entry.name) && entry.name.text === argument.text && entry.getStart(source) < argument.getStart(source));
    if (!declaration) continue;
    const value = declaration.initializer;
    if (!value || !ts.isCallExpression(value) || !ts.isIdentifier(value.expression) ||
        !memoNames.has(value.expression.text) || shadowsBindingAt(value, value.expression.text)) return value;
    const callback = value.arguments[0];
    return callback && ts.isArrowFunction(callback) && !ts.isBlock(callback.body) ? callback.body : undefined;
  }
  return undefined;
}

// Trace an options factory parameter only when its result is passed directly to a
// TanStack hook and the corresponding argument is derived from an owned backend.
function linkedOptionsConsumer(root: string, statement: ts.Statement, file: string, productionFiles: readonly string[],
  backendExports: BackendExports, input: BackendRealizationInput, parsed: Map<string, ts.SourceFile>): boolean {
  const edges = input.importEdges;
  if (!ts.isFunctionDeclaration(statement) || !statement.name || !statement.body) return false;
  const parameterIndexes = new Map<number, Set<string>>();
  const inspectOptions = (node: ts.Node) => {
    if (ts.isObjectLiteralExpression(node) && node.properties.some((p) => ts.isPropertyAssignment(p) &&
      ts.isIdentifier(p.name) && p.name.text === "queryKey")) {
      for (const property of node.properties) {
        if (!ts.isPropertyAssignment(property) || !ts.isIdentifier(property.name) || property.name.text !== "queryFn" ||
            !(ts.isArrowFunction(property.initializer) || ts.isFunctionExpression(property.initializer))) continue;
        statement.parameters.forEach((parameter, index) => {
          if (!ts.isIdentifier(parameter.name)) return;
          const parameterName = parameter.name.text;
          const findMethods = (child: ts.Node) => {
            if (ts.isCallExpression(child) && ts.isPropertyAccessExpression(child.expression) &&
                ts.isIdentifier(child.expression.expression) && child.expression.expression.text === parameterName) {
              let shadowed = false;
              for (let ancestor = child.parent; ancestor && ancestor !== statement; ancestor = ancestor.parent) {
                if ((ts.isFunctionExpression(ancestor) || ts.isArrowFunction(ancestor) || ts.isFunctionDeclaration(ancestor)) &&
                    ancestor.parameters.some((entry) => ts.isIdentifier(entry.name) && entry.name.text === parameterName)) shadowed = true;
              }
              if (!shadowed) parameterIndexes.set(index, new Set([...(parameterIndexes.get(index) ?? []), child.expression.name.text]));
            }
            ts.forEachChild(child, findMethods);
          };
          findMethods(property.initializer);
        });
      }
    }
    ts.forEachChild(node, inspectOptions);
  };
  inspectOptions(statement.body);
  if (!parameterIndexes.size) return false;
  for (const consumerFile of productionFiles) {
    if (consumerFile === file) continue;
    const source = parseCached(root, consumerFile, parsed).source;
    if (!source) continue;
    const optionNames = new Set<string>();
    const queryNames = new Set<string>();
    const owned: { binding: ImportBinding; names: ReadonlySet<string> }[] = [];
    const memoNames = new Set<string>();
    for (const imported of imports(source)) {
      const target = resolveTarget(root, consumerFile, imported.specifier, edges);
      for (const binding of imported.bindings) {
        if (target === file && !binding.namespace && binding.importedName === statement.name.text) optionNames.add(binding.localName);
        if (imported.specifier === "@tanstack/react-query" && ["useQuery", "useInfiniteQuery"].includes(binding.importedName)) queryNames.add(binding.localName);
        if (imported.specifier === "react" && binding.importedName === "useMemo") memoNames.add(binding.localName);
        const names = target && backendExports.get(target);
        if (names && (binding.namespace || names.has(binding.importedName))) owned.push({ binding, names });
      }
    }
    if (!optionNames.size || !queryNames.size || !owned.length) continue;
    let found = false;
    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && queryNames.has(node.expression.text) && !shadowsBindingAt(node, node.expression.text)) {
        const options = node.arguments[0];
        if (options && ts.isCallExpression(options) && ts.isIdentifier(options.expression) && optionNames.has(options.expression.text) && !shadowsBindingAt(options, options.expression.text)) {
          for (const [index, methods] of parameterIndexes) {
            const argument = options.arguments[index];
            if (!argument) continue;
            const factoryProvidesMethods = (value: ts.Expression): boolean => {
              if (!ts.isCallExpression(value) || !ts.isIdentifier(value.expression)) return false;
              const factoryName = value.expression.text;
              if (shadowsBindingAt(value, factoryName)) return false;
              for (const imported of imports(source)) {
                const target = resolveTarget(root, consumerFile, imported.specifier, edges);
                const binding = imported.bindings.find((entry) => !entry.namespace && entry.localName === factoryName);
                if (!target || !binding || !backendExports.get(target)?.has(binding.importedName)) continue;
                const factorySource = parseCached(root, target, parsed).source;
                const factory = factorySource && callableDeclaration(factorySource, binding.importedName);
                if (!factorySource || !factory || !(ts.isFunctionDeclaration(factory) || ts.isArrowFunction(factory) || ts.isFunctionExpression(factory))) continue;
                const clientImports = selectedClientImports(target, input);
                const returns: ts.ObjectLiteralExpression[] = [];
                if (factory.body && ts.isObjectLiteralExpression(factory.body)) returns.push(factory.body);
                else if (factory.body && ts.isBlock(factory.body)) for (const item of factory.body.statements) {
                  if (ts.isReturnStatement(item) && item.expression && ts.isObjectLiteralExpression(item.expression)) returns.push(item.expression);
                }
                if (returns.some((object) => [...methods].every((method) => object.properties.some((property) =>
                  (ts.isMethodDeclaration(property) || ts.isPropertyAssignment(property)) && property.name.getText(factorySource) === method &&
                  (hasTransportEndpoint(property, factorySource) || hasIndirectTransportEndpoint(property, factorySource, clientImports)))))) return true;
              }
              return false;
            };
            const value = optionsFactoryArgument(argument, source, memoNames);
            if (value && factoryProvidesMethods(value)) found = true;
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    if (found) return true;
  }
  return false;
}

function hasApiLinkedCacheDefinition(root: string, statement: ts.Statement, source: ts.SourceFile, file: string,
  backendExports: BackendExports, cacheFiles: ReadonlySet<string>, productionFiles: readonly string[],
  edges: BackendRealizationInput["importEdges"], tanstack: boolean, parsedSources: Map<string, ts.SourceFile>): boolean {
  if (!backendExports.size) return false;
  const backendBindings: { binding: ImportBinding; names: ReadonlySet<string> }[] = [];
  const ownedCacheBindings = new Map<string, { target: string; importedName: string }>();
  for (const imported of imports(source)) {
    const target = resolveTarget(root, file, imported.specifier, edges);
    if (!target) continue;
    for (const binding of imported.bindings) {
      const names = backendExports.get(target);
      if (names && (binding.namespace || names.has(binding.importedName))) backendBindings.push({ binding, names });
      if (!binding.namespace && cacheFiles.has(target)) ownedCacheBindings.set(binding.localName, { target, importedName: binding.importedName });
    }
  }
  if (!backendBindings.length && !ownedCacheBindings.size) return false;
  const candidateNodes: ts.Node[] = [];
  const visit = (node: ts.Node) => {
    if (tanstack && ts.isPropertyAssignment(node) && ts.isIdentifier(node.name) && ["queryFn", "mutationFn"].includes(node.name.text) &&
        (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))) candidateNodes.push(node.initializer);
    else if (!tanstack && node === statement) candidateNodes.push(node);
    ts.forEachChild(node, visit);
  };
  visit(statement);
  const queryOperationIsApiLinked = candidateNodes.some((node) => backendBindings.some(({ binding, names }) => calledOwnedExport(node, binding, names)));
  if (queryOperationIsApiLinked) return true;
  if (!tanstack || !ownedCacheBindings.size) return false;
  let observedInvalidation = false;
  const visitInvalidation = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) &&
        ["invalidateQueries", "removeQueries", "resetQueries", "refetchQueries", "setQueryData"].includes(node.expression.name.text)) {
      const input = node.arguments[0];
      if (input && ts.isObjectLiteralExpression(input) && input.properties.some((property) =>
        ts.isPropertyAssignment(property) && (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name)) && property.name.text === "queryKey" &&
        ts.isIdentifier(property.initializer) && ownedCacheBindings.has(property.initializer.text) &&
        hasApiLinkedQueryKey(root, ownedCacheBindings.get(property.initializer.text)!.target,
          ownedCacheBindings.get(property.initializer.text)!.importedName, productionFiles, backendExports, edges, parsedSources))) observedInvalidation = true;
    }
    ts.forEachChild(node, visitInvalidation);
  };
  visitInvalidation(statement);
  return observedInvalidation;
}

function callableParameter(source: ts.SourceFile, callable: ts.Node, index: number): string | null {
  if (!(ts.isFunctionDeclaration(callable) || ts.isFunctionExpression(callable) || ts.isArrowFunction(callable) || ts.isMethodDeclaration(callable))) return null;
  const parameter = callable.parameters[index]?.name;
  return parameter && ts.isIdentifier(parameter) ? parameter.text : null;
}

function queryOperationUsesBackend(root: string, file: string, source: ts.SourceFile, queryOperation: ts.Node,
  backendBinding: ImportBinding, backendNames: ReadonlySet<string>, productionFiles: readonly string[],
  edges: BackendRealizationInput["importEdges"], parsedSources: Map<string, ts.SourceFile>): boolean {
  if (calledOwnedExport(queryOperation, backendBinding, backendNames)) return true;
  const applicationImports = imports(source);
  let linked = false;
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      for (const imported of applicationImports) {
        const target = resolveTarget(root, file, imported.specifier, edges);
        if (!target || !productionFiles.includes(target)) continue;
        for (const applicationBinding of imported.bindings) {
          if (applicationBinding.namespace || applicationBinding.localName !== node.expression.text) continue;
          const argumentIndex = node.arguments.findIndex((argument) => {
            if (ts.isIdentifier(argument)) return !backendBinding.namespace && argument.text === backendBinding.localName;
            return backendBinding.namespace && ts.isPropertyAccessExpression(argument) &&
              ts.isIdentifier(argument.expression) && argument.expression.text === backendBinding.localName &&
              backendNames.has(argument.name.text);
          });
          if (argumentIndex < 0) continue;
          const targetSource = parseCached(root, target, parsedSources).source;
          const useCase = targetSource && callableDeclaration(targetSource, applicationBinding.importedName);
          const parameter = useCase && callableParameter(targetSource, useCase, argumentIndex);
          if (useCase && parameter && methodCallOn(useCase, parameter)) linked = true;
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(queryOperation);
  return linked;
}

function propBinding(source: ts.SourceFile, component: string, prop: string): { callable: ts.Node; localName: string } | null {
  const callable = callableDeclaration(source, component);
  if (!callable || !(ts.isFunctionDeclaration(callable) || ts.isFunctionExpression(callable) || ts.isArrowFunction(callable))) return null;
  const pattern = callable.parameters[0]?.name;
  if (!pattern || !ts.isObjectBindingPattern(pattern)) return null;
  const binding = pattern.elements.find((entry) => (entry.propertyName?.getText(source) ?? entry.name.getText(source)) === prop);
  return binding && ts.isIdentifier(binding.name) ? { callable, localName: binding.name.text } : null;
}

function traceForwardedProp(root: string, componentFile: string, componentName: string, prop: string,
  productionFiles: readonly string[], edges: BackendRealizationInput["importEdges"], parsedSources: Map<string, ts.SourceFile>): EvidenceSite | null {
  const parsedComponent = parseCached(root, componentFile, parsedSources).source;
  if (!parsedComponent) return null;
  const binding = propBinding(parsedComponent, componentName, prop);
  if (!binding) return null;
  for (const imported of imports(parsedComponent)) {
    for (const targetImport of imported.bindings) {
      if (targetImport.namespace) continue;
      let forwardedIndex = -1;
      const visit = (node: ts.Node) => {
        if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === targetImport.localName &&
            node.arguments.some((argument) => ts.isIdentifier(argument) && argument.text === binding.localName)) {
          forwardedIndex = node.arguments.findIndex((argument) => ts.isIdentifier(argument) && argument.text === binding.localName);
        }
        ts.forEachChild(node, visit);
      };
      visit(binding.callable);
      if (forwardedIndex < 0) continue;
      const target = resolveTarget(root, componentFile, imported.specifier, edges);
      if (!target || !productionFiles.includes(target)) continue;
      const targetSource = parseCached(root, target, parsedSources).source;
      const targetCallable = targetSource && callableDeclaration(targetSource, targetImport.importedName);
      if (!targetSource || !targetCallable) continue;
      const parameter = callableParameter(targetSource, targetCallable, forwardedIndex);
      if (parameter && methodCallOn(targetCallable, parameter)) return location(targetSource, targetCallable, target, targetImport.importedName);
    }
  }
  return null;
}

function classConsumer(root: string, file: string, source: ts.SourceFile, knownImports: readonly ImportDeclaration[], binding: ImportBinding,
  definition: Definition, productionFiles: readonly string[], edges: BackendRealizationInput["importEdges"], parsedSources: Map<string, ts.SourceFile>): {
    consumer: EvidenceSite | null; unresolvedUses: string[];
  } {
  const instances = new Set<string>();
  const constructorUse = (node: ts.Node) => {
    if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === binding.localName &&
        ts.isVariableDeclaration(node.parent) && ts.isIdentifier(node.parent.name)) instances.add(node.parent.name.text);
    ts.forEachChild(node, constructorUse);
  };
  constructorUse(source);
  let changed = true;
  while (changed) {
    changed = false;
    const addAliases = (node: ts.Node) => {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && ts.isIdentifier(node.initializer) &&
          instances.has(node.initializer.text) && !instances.has(node.name.text)) {
        instances.add(node.name.text);
        changed = true;
      }
      ts.forEachChild(node, addAliases);
    };
    addAliases(source);
  }
  let directConsumer: ts.Node | null = null;
  const visitMethods = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) &&
        ts.isIdentifier(node.expression.expression) && instances.has(node.expression.expression.text)) directConsumer = parentCallable(node);
    ts.forEachChild(node, visitMethods);
  };
  visitMethods(source);
  if (directConsumer) return { consumer: location(source, directConsumer, file, callableName(directConsumer)), unresolvedUses: [] };
  const unresolvedUses: string[] = [];
  let consumerSite: EvidenceSite | null = null;
  for (const statement of source.statements) {
    const inspectJsx = (element: ts.Node) => {
      const tagName = ts.isJsxOpeningElement(element) || ts.isJsxSelfClosingElement(element) ? element.tagName : null;
      const attrs = ts.isJsxOpeningElement(element) || ts.isJsxSelfClosingElement(element) ? element.attributes.properties : [];
      if (tagName && ts.isIdentifier(tagName)) for (const attribute of attrs) {
        if (!ts.isJsxAttribute(attribute) || !ts.isIdentifier(attribute.name) || !instances.has(attribute.initializer &&
          ts.isJsxExpression(attribute.initializer) && attribute.initializer.expression && ts.isIdentifier(attribute.initializer.expression)
            ? attribute.initializer.expression.text : "")) continue;
        const componentImport = knownImports.find(({ bindings }) => bindings.some(({ localName }) => localName === tagName.text));
        if (!componentImport) continue;
        const target = resolveTarget(root, file, componentImport.specifier, edges);
        if (!target || !productionFiles.includes(target)) continue;
        const consumer = traceForwardedProp(root, target, tagName.text, attribute.name.text, productionFiles, edges, parsedSources);
        if (consumer) consumerSite = consumer;
        else unresolvedUses.push(`Unable to trace ${definition.exportedName} instance through ${target} prop ${attribute.name.text}.`);
      }
      ts.forEachChild(element, inspectJsx);
    };
    inspectJsx(statement);
  }
  return { consumer: consumerSite, unresolvedUses };
}

// Follow a locally named callback passed in an object argument to an imported
// callable, and require the corresponding destructured parameter to be called.
function forwardedCallbackConsumer(root: string, file: string, source: ts.SourceFile, callback: ts.Node,
  knownImports: readonly ImportDeclaration[], productionFiles: readonly string[], edges: BackendRealizationInput["importEdges"],
  parsed: Map<string, ts.SourceFile>): EvidenceSite | null | undefined {
  let value: ts.Node = callback;
  if (ts.isCallExpression(value.parent) && value.parent.arguments.includes(value as ts.Expression)) value = value.parent;
  if (!ts.isVariableDeclaration(value.parent) || value.parent.initializer !== value || !ts.isIdentifier(value.parent.name)) return undefined;
  const callbackSymbol = checkerFor(source).getSymbolAtLocation(value.parent.name);
  if (!callbackSymbol) return undefined;
  // A local callback may be returned by a view or passed directly to a native
  // handler. Only replace that evidence when we can inspect a forwarded slot.
  let result: EvidenceSite | null | undefined;
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && !shadowsBindingAt(node, node.expression.text)) {
      for (const imported of knownImports) for (const binding of imported.bindings) {
        if (binding.namespace || binding.localName !== node.expression.text) continue;
        const target = resolveTarget(root, file, imported.specifier, edges);
        if (!target || !productionFiles.includes(target)) continue;
        const targetSource = parseCached(root, target, parsed).source;
        const targetCallable = targetSource && callableDeclaration(targetSource, binding.importedName);
        if (!targetSource || !targetCallable || !(ts.isFunctionDeclaration(targetCallable) || ts.isFunctionExpression(targetCallable) || ts.isArrowFunction(targetCallable))) continue;
        node.arguments.forEach((argument, index) => {
          if (!ts.isObjectLiteralExpression(argument)) return;
          const parameter = targetCallable.parameters[index]?.name;
          if (!parameter || !ts.isObjectBindingPattern(parameter)) return;
          for (const property of argument.properties) {
            const localChecker = checkerFor(source);
            const symbol = ts.isShorthandPropertyAssignment(property) ? localChecker.getShorthandAssignmentValueSymbol(property) :
              ts.isPropertyAssignment(property) && ts.isIdentifier(property.initializer) ? localChecker.getSymbolAtLocation(property.initializer) : undefined;
            if (symbol !== callbackSymbol || !property.name || !ts.isIdentifier(property.name)) continue;
            const propName = property.name.text;
            const entry = parameter.elements.find((element) => (element.propertyName ?? element.name).getText(targetSource) === propName);
            if (!entry || !ts.isIdentifier(entry.name)) continue;
            result ??= null;
            const targetChecker = checkerFor(targetSource);
            const parameterSymbol = targetChecker.getSymbolAtLocation(entry.name);
            if (!parameterSymbol || !targetCallable.body) continue;
            const invoked = (child: ts.Node): boolean =>
              ts.isCallExpression(child) && ts.isIdentifier(child.expression) && targetChecker.getSymbolAtLocation(child.expression) === parameterSymbol ||
              ts.forEachChild(child, invoked) === true;
            if (invoked(targetCallable.body)) result = location(targetSource, targetCallable, target, binding.importedName);
          }
        });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return result;
}

function resolveTarget(root: string, importer: string, specifier: string, edges: BackendRealizationInput["importEdges"]): string | null {
  const edge = edges?.find(({ from, specifier: edgeSpecifier }) => from === importer && edgeSpecifier === specifier);
  if (edge?.target) return slash(path.isAbsolute(edge.target) ? path.relative(root, edge.target) : edge.target);
  if (!specifier.startsWith(".")) return null;
  const base = path.resolve(root, path.dirname(importer), specifier);
  const emittedSource = /\.js$/i.test(base) ? base.replace(/\.js$/i, ".ts") : /\.mjs$/i.test(base) ? base.replace(/\.mjs$/i, ".mts") : null;
  const candidates = [base, ...(emittedSource ? [emittedSource, emittedSource.replace(/\.ts$/i, ".tsx")] : []),
    ...[".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"].map((ext) => base + ext),
    ...["index.ts", "index.tsx", "index.mts", "index.js"].map((file) => path.join(base, file))];
  const found = candidates.find((candidatePath) => {
    try { return fs.statSync(candidatePath).isFile(); } catch { return false; }
  });
  return found ? slash(path.relative(root, found)) : null;
}

/** Observe recognized backend or cache definitions and only consumers connected by value imports and calls. */
export function observeBackendRealizationSources(root: string, input: BackendRealizationInput): ExtensionEvidence {
  const definitions: Definition[] = [];
  const unresolvedDefinitions: string[] = [];
  const unresolvedUses: string[] = [];
  const definitionPaths = [...new Set(input.definitionPaths.map(slash))];
  const productionFiles = [...new Set(input.productionFiles.map(slash))];
  const parsed = new Map<string, ts.SourceFile>();
  const backendFiles = input.backendFiles?.map((entry) => slash(path.isAbsolute(entry) ? path.relative(root, entry) : entry));
  for (const file of new Set([...definitionPaths, ...productionFiles, ...(backendFiles ?? [])])) parseCached(root, file, parsed);
  const backendExports = input.extension === "server-cache" && backendFiles
    ? ownedBackendExports(root, backendFiles, input, parsed) : new Map<string, Set<string>>();

  for (const file of definitionPaths) {
    const result = parseCached(root, file, parsed);
    if (!result.source) { unresolvedDefinitions.push(result.reason ?? `Unable to inspect ${file}.`); continue; }
    parsed.set(file, result.source);
    const clientImports = selectedClientImports(file, input);
    for (const statement of result.source.statements) {
      const found = candidate(statement, result.source, file, input.extension, clientImports, input.mechanism);
      if (found) {
        if (input.extension === "server-cache" && backendFiles) {
          found.linkedOptions = (input.mechanism ?? "").toLowerCase().includes("tanstack") &&
            linkedOptionsConsumer(root, statement, file, productionFiles, backendExports, input, parsed);
          found.linkedToBackend = found.linkedOptions || hasApiLinkedCacheDefinition(root, statement, result.source, file, backendExports,
            new Set(definitionPaths), productionFiles, input.importEdges, (input.mechanism ?? "").toLowerCase().includes("tanstack"), parsed);
          if (!found.linkedToBackend) continue;
        }
        definitions.push(found);
      }
    }
  }

  const consumersByDefinition = new Map(definitions.map(({ site }) => [site.path + "#" + site.symbol, [] as EvidenceSite[]]));
  const definitionByModule = new Map<string, Definition[]>();
  for (const definition of definitions) definitionByModule.set(definition.sourceFile, [...(definitionByModule.get(definition.sourceFile) ?? []), definition]);

  for (const file of productionFiles) {
    const result = parseCached(root, file, parsed);
    if (!result.source) { unresolvedUses.push(result.reason ?? `Unable to inspect ${file}.`); continue; }
    const source = result.source;
    const knownImports = imports(source);
    for (const imported of knownImports) {
      const target = resolveTarget(root, file, imported.specifier, input.importEdges);
      if (!target) {
        if (input.importEdges?.some(({ from, specifier }) => from === file && specifier === imported.specifier && !input.importEdges?.find((edge) => edge.from === file && edge.specifier === imported.specifier)?.target)) {
          unresolvedUses.push(`Unable to resolve production import ${imported.specifier} in ${file}.`);
        }
        continue;
      }
      const candidates = definitionByModule.get(target);
      if (!candidates?.length) continue;
      for (const binding of imported.bindings) {
        const selected = binding.namespace ? candidates : candidates.filter(({ exportedName }) => exportedName === binding.importedName);
        const inspectDefinition = (definition: Definition) => {
          if (definition.kind === "cache" && input.backendFiles && !definition.linkedToBackend) return;
          let used = false;
          let consumer: EvidenceSite | null = null;
          if (definition.classDefinition) {
            const traced = classConsumer(root, file, source, knownImports, binding, definition, productionFiles, input.importEdges, parsed);
            unresolvedUses.push(...traced.unresolvedUses);
            if (traced.consumer) consumersByDefinition.get(definition.site.path + "#" + definition.site.symbol)?.push(traced.consumer);
            return;
          }
          const callSite = (node: ts.Node) => {
            if (!ts.isCallExpression(node) && !ts.isNewExpression(node)) return;
            const expression = node.expression;
            const matches = !binding.namespace
              ? ts.isIdentifier(expression) && expression.text === binding.localName ||
                ts.isPropertyAccessExpression(expression) && ts.isIdentifier(expression.expression) && expression.expression.text === binding.localName
              : ts.isPropertyAccessExpression(expression) && ts.isIdentifier(expression.expression) &&
                expression.expression.text === binding.localName && expression.name.text === definition.exportedName ||
                ts.isPropertyAccessExpression(expression) && ts.isPropertyAccessExpression(expression.expression) &&
                ts.isIdentifier(expression.expression.expression) && expression.expression.expression.text === binding.localName &&
                expression.expression.name.text === definition.exportedName;
            if (!matches || shadowsBindingAt(node, binding.localName)) return;
            if (definition.linkedOptions) {
              const hook = node.parent;
              if (!ts.isCallExpression(hook) || hook.arguments[0] !== node || !ts.isIdentifier(hook.expression) ||
                  !knownImports.some((entry) => entry.specifier === "@tanstack/react-query" && entry.bindings.some((item) =>
                    ["useQuery", "useInfiniteQuery"].includes(item.importedName) && item.localName === (hook.expression as ts.Identifier).text)) ||
                  shadowsBindingAt(hook, hook.expression.text)) return;
            }
            const enclosing = parentCallable(node);
            if (definition.kind === "cache" && enclosing && (ts.isArrowFunction(enclosing) || ts.isFunctionExpression(enclosing))) {
              const forwarded = forwardedCallbackConsumer(root, file, source, enclosing, knownImports, productionFiles, input.importEdges, parsed);
              if (forwarded === null) return;
              if (forwarded) { used = true; consumer = forwarded; return; }
            }
            used = true;
            consumer = location(source, enclosing ?? node, file, enclosing ? callableName(enclosing) : "module");
          };
          const visit = (node: ts.Node) => { callSite(node); ts.forEachChild(node, visit); };
          visit(source);
          if (used && consumer) consumersByDefinition.get(definition.site.path + "#" + definition.site.symbol)?.push(consumer);
        };
        for (const definition of selected) inspectDefinition(definition);
      }
    }
  }

  const evidence = definitions.map(({ site }) => ({ site, consumers: dedupeSites(consumersByDefinition.get(site.path + "#" + site.symbol) ?? []) }));
  return { complete: unresolvedDefinitions.length === 0 && unresolvedUses.length === 0, definitions: evidence,
    unresolvedDefinitions: [...new Set(unresolvedDefinitions)], unresolvedUses: [...new Set(unresolvedUses)] };
}

function dedupeSites(sites: readonly EvidenceSite[]): EvidenceSite[] {
  const unique = new Map(sites.map((site) => [`${site.path}:${site.line}:${site.column}:${site.symbol}`, site]));
  return [...unique.values()];
}
