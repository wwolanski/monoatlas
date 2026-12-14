import fs from "node:fs";
import path from "node:path";

import ts from "typescript";

import { browserValueClosure, type RepositorySystemConfig } from "#src/features/architecture/index.js";
import { seedContentFingerprint } from "#src/features/architecture/primitives.js";
import type { Manifest } from "#src/features/repository/infrastructure/observation/package-inventory.types.js";
import { resolvePackageTarget } from "#src/features/repository/infrastructure/observation/package-target.js";

type Operation = RepositorySystemConfig["operations"][string];
interface Model {
  applications: readonly { id: string; root: string; profile: { id: string } }[];
  packages: readonly { id: string; root: string; name: string; capabilities?: readonly ("browser" | "node" | "tooling")[];
    contract?: { entries: Readonly<Record<string, { source: string }>> } | null }[];
  system?: RepositorySystemConfig;
}
interface Inventory { files: readonly { path: string; testOnly?: boolean; toolingConfig?: boolean; owner?: { kind?: string; applicationId?: string; packageId?: string } | null }[] }
type ShouldRead = (rule: string, id: string, owner: string, path: string) => boolean;
type Scope = "operations" | "authenticationOperations" | "artifacts" | "consumers" | "environmentApplications";
type Scopes = Partial<Record<Scope, ReadonlySet<string>>> & { shouldReadPath?: ShouldRead; browserEdges?: Parameters<typeof browserValueClosure>[0] };
interface Context { root: string; observedPaths: Set<string>; model: Model }
interface SourceContext extends Context { inventory: Inventory; shouldReadPath: ShouldRead }
type Schema = { status: "unknown" } | { status: "absent" } | { status: "found"; value: ts.Expression };
interface SchemaContext {
  source: ts.SourceFile; routeFunction: ts.Node; expected: string; responseStatuses?: readonly number[];
}
interface FactFailure { status: "error"; error: { code: string; field: string; message: string } }
interface AuthScope {
  functionName: string; hasPreHandler: boolean; hasJwtVerify: boolean; registersPlugin: boolean; path: string;
}
interface AuthRoute { status: string; routeJwtVerify: boolean | null }
interface EnvironmentUse { key: string; builtIn: boolean; path: string; line: number }
interface EnvironmentUnknown { path: string; line?: number; reason: string }

const SOURCE_EXTENSIONS = new Set([".js", ".jsx", ".ts", ".tsx", ".mjs", ".mts", ".cjs", ".cts"]);
const VITE_BUILT_INS = new Set(["MODE", "BASE_URL", "DEV", "PROD", "SSR"]);
const HTTP_METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD"]);
const inside = (parent: string, candidate: string) => parent === "." || candidate === parent || candidate.startsWith(`${parent}/`);
const isTestSource = (filename: string) => /(?:^|\/)(?:__tests__|tests?)(?:\/|$)/i.test(filename) ||
  /\.(?:test|spec)\.[cm]?[jt]sx?$/i.test(filename) || /\.d\.[cm]?ts$/i.test(filename);
const modifiers = (node: ts.Node) => ts.canHaveModifiers(node) ? ts.getModifiers(node) ?? [] : [];
const exported = (node: ts.Node) => modifiers(node).some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword);
const textArgument = (node: ts.Node) => ts.isStringLiteralLike(node) ? node.text : null;

function factError(code: string, field: string, message: string, cause?: unknown) {
  return Object.assign(new Error(message, { cause }), { systemFactError: true, code, field });
}

function captureFact<T>(run: () => T): T | FactFailure {
  try { return run(); }
  catch (error) {
    if (!(error instanceof Error && "systemFactError" in error && error.systemFactError &&
      "code" in error && typeof error.code === "string" && "field" in error && typeof error.field === "string")) throw error;
    return { status: "error", error: { code: error.code, field: error.field, message: error.message } };
  }
}

function readText(root: string, relative: string, observedPaths: Set<string>) {
  observedPaths.add(relative);
  try {
    return { status: "read" as const, text: fs.readFileSync(path.resolve(root, relative), "utf8") };
  } catch (error) {
    if (error instanceof Error && "code" in error && (error.code === "ENOENT" || error.code === "ENOTDIR")) return { status: "missing" as const, error };
    throw factError("read-error", relative, `Could not read ${relative}: ${error instanceof Error ? error.message : String(error)}`, error);
  }
}

function parseSource(text: string, filename: string) {
  const extension = path.extname(filename).toLowerCase();
  const kind = extension === ".tsx" ? ts.ScriptKind.TSX : extension === ".jsx" ? ts.ScriptKind.JSX :
    [".js", ".mjs", ".cjs"].includes(extension) ? ts.ScriptKind.JS : ts.ScriptKind.TS;
  const source = ts.createSourceFile(filename, text, ts.ScriptTarget.Latest, true, kind);
  const diagnostic = (source as ts.SourceFile & { parseDiagnostics?: readonly ts.Diagnostic[] }).parseDiagnostics?.[0];
  if (diagnostic) {
    const detail = ts.flattenDiagnosticMessageText(diagnostic.messageText, " ");
    throw factError("source-parse-error", filename, `Could not parse ${filename}: ${detail}`);
  }
  return { source };
}

function readJson(root: string, relative: string, observedPaths: Set<string>) {
  const loaded = readText(root, relative, observedPaths);
  if (loaded.status !== "read") return loaded;
  try { return { ...loaded, status: "parsed" as const, value: JSON.parse(loaded.text) as Manifest }; }
  catch (error) { throw factError("source-parse-error", relative, `Could not parse ${relative} as JSON: ${error instanceof Error ? error.message : String(error)}`, error); }
}

function forEachNode(node: ts.Node, callback: (node: ts.Node) => void) {
  callback(node);
  ts.forEachChild(node, (child) => forEachNode(child, callback));
}

function importBindings(source: ts.SourceFile) {
  const bindings = [];
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteralLike(statement.moduleSpecifier)) continue;
    const named = statement.importClause?.namedBindings;
    if (named && ts.isNamespaceImport(named)) {
      bindings.push({ module: statement.moduleSpecifier.text, local: named.name.text, namespace: true,
        typeOnly: statement.importClause.isTypeOnly });
      continue;
    }
    if (!named || !ts.isNamedImports(named)) continue;
    for (const element of named.elements) bindings.push({
      module: statement.moduleSpecifier.text,
      imported: element.propertyName?.text ?? element.name.text,
      local: element.name.text,
      typeOnly: statement.importClause.isTypeOnly || element.isTypeOnly,
    });
  }
  return bindings;
}

function moduleReferences(source: ts.SourceFile) {
  const references = source.statements.flatMap((statement) => {
    if (ts.isImportDeclaration(statement) && ts.isStringLiteralLike(statement.moduleSpecifier)) return [statement.moduleSpecifier.text];
    if (ts.isExportDeclaration(statement) && statement.moduleSpecifier && ts.isStringLiteralLike(statement.moduleSpecifier)) return [statement.moduleSpecifier.text];
    return [];
  });
  const computedDynamic: ts.CallExpression[] = [];
  forEachNode(source, (node) => {
    if (!ts.isCallExpression(node)) return;
    if (node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      if (node.arguments.length === 1 && ts.isStringLiteralLike(node.arguments[0])) references.push(node.arguments[0].text);
      else computedDynamic.push(node);
    } else if (ts.isIdentifier(node.expression) && node.expression.text === "require" &&
        node.arguments.length === 1 && ts.isStringLiteralLike(node.arguments[0])) references.push(node.arguments[0].text);
  });
  return { references, computedDynamic };
}

function exportedFunction(source: ts.SourceFile, name: string) {
  for (const statement of source.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name?.text === name && exported(statement)) return statement;
    if (!ts.isVariableStatement(statement) || !exported(statement)) continue;
    const declaration = statement.declarationList.declarations.find((entry) => entry.name.getText(source) === name);
    if (declaration && declaration.initializer &&
        (ts.isArrowFunction(declaration.initializer) || ts.isFunctionExpression(declaration.initializer))) return declaration.initializer;
  }
  return null;
}

function schemaValue(schema: ts.Expression, role: string): Schema {
  if (!ts.isObjectLiteralExpression(schema)) return { status: "unknown" };
  if (schema.properties.some((entry) => !ts.isPropertyAssignment(entry) || ts.isComputedPropertyName(entry.name))) {
    return { status: "unknown" };
  }
  const matching = schema.properties.filter((entry): entry is ts.PropertyAssignment => ts.isPropertyAssignment(entry) &&
    ((ts.isIdentifier(entry.name) || ts.isStringLiteralLike(entry.name)) && entry.name.text === role));
  if (matching.length > 1) return { status: "unknown" };
  return matching.length ? { status: "found", value: matching[0].initializer } : { status: "absent" };
}

function routeSchema(call: ts.CallExpression, role: string): Schema {
  const options = call.arguments.slice(1, -1);
  if (options.length === 0) return { status: "absent" };
  if (options.length !== 1 || !ts.isObjectLiteralExpression(options[0])) return { status: "unknown" };
  const option = options[0];
  if (option.properties.some((entry) => !ts.isPropertyAssignment(entry) || ts.isComputedPropertyName(entry.name))) {
    return { status: "unknown" };
  }
  const schemaProperties = option.properties.filter((entry): entry is ts.PropertyAssignment => ts.isPropertyAssignment(entry) &&
    ((ts.isIdentifier(entry.name) || ts.isStringLiteralLike(entry.name)) && entry.name.text === "schema"));
  if (schemaProperties.length === 0) return { status: "absent" };
  if (schemaProperties.length !== 1) return { status: "unknown" };
  return schemaValue(schemaProperties[0].initializer, role);
}

function unwrapExpression(value: ts.Expression) {
  while (value && (ts.isParenthesizedExpression(value) || ts.isAsExpression(value) ||
      ts.isTypeAssertionExpression(value) || ts.isNonNullExpression(value) ||
      ts.isSatisfiesExpression(value))) value = value.expression;
  return value;
}

function bindingContains(name: ts.BindingName, expected: string): boolean {
  if (ts.isIdentifier(name)) return name.text === expected;
  return (ts.isObjectBindingPattern(name) || ts.isArrayBindingPattern(name)) &&
    name.elements.some((element) => ts.isBindingElement(element) && bindingContains(element.name, expected));
}

function isShadowedInRoute(routeFunction: ts.Node, expected: string) {
  let shadowed = false;
  forEachNode(routeFunction, (node) => {
    if (shadowed) return;
    if (ts.isParameter(node) || ts.isVariableDeclaration(node) || ts.isFunctionDeclaration(node) ||
        ts.isFunctionExpression(node) || ts.isClassDeclaration(node) || ts.isClassExpression(node) ||
        ts.isCatchClause(node)) {
      const name = ts.isCatchClause(node) ? node.variableDeclaration?.name : node.name;
      if (name && bindingContains(name, expected)) shadowed = true;
    }
  });
  return shadowed;
}

function aliasMayReferToImport(source: ts.SourceFile, identifier: string, expected: string) {
  let possibleAlias = false;
  forEachNode(source, (node) => {
    if (!ts.isVariableDeclaration(node) || !ts.isIdentifier(node.name) || node.name.text !== identifier || !node.initializer) return;
    const initializer = unwrapExpression(node.initializer);
    if (ts.isIdentifier(initializer) && initializer.text === expected) possibleAlias = true;
  });
  return possibleAlias;
}

function importedSchemaStatus(node: ts.Identifier, { expected, source, routeFunction }: SchemaContext) {
  if (isShadowedInRoute(routeFunction, expected)) return "unknown";
  if (node.text === expected) return "matched";
  if (aliasMayReferToImport(source, node.text, expected)) return "unknown";
  return "absent";
}

function propertyName(name: ts.PropertyName) {
  if (ts.isIdentifier(name) || ts.isStringLiteralLike(name) || ts.isNumericLiteral(name)) return name.text;
  return null;
}

function responseSchemaStatus(value: ts.Expression, { expected, source, routeFunction, responseStatuses }: SchemaContext) {
  if (!Array.isArray(responseStatuses) || responseStatuses.length === 0 ||
      responseStatuses.some((status) => !Number.isInteger(status) || status < 100 || status > 599)) return "unknown";
  const expression = unwrapExpression(value);
  if (!ts.isObjectLiteralExpression(expression)) {
    return ts.isIdentifier(expression) || ts.isCallExpression(expression) || ts.isConditionalExpression(expression) ||
      ts.isPropertyAccessExpression(expression) || ts.isElementAccessExpression(expression) ? "unknown" : "absent";
  }

  const branches = new Map<string, ts.Expression>();
  for (const property of expression.properties) {
    if (!ts.isPropertyAssignment(property) || ts.isComputedPropertyName(property.name)) return "unknown";
    const name = propertyName(property.name);
    if (name === null) return "unknown";
    branches.set(name, property.initializer);
  }

  for (const status of responseStatuses) {
    const exact = String(status);
    let branch;
    if (branches.has(exact)) branch = branches.get(exact);
    else if (branches.has(`${Math.floor(status / 100)}xx`)) return "unknown";
    else if (branches.has("default")) branch = branches.get("default");
    else return "absent";

    if (!branch) return "unknown";
    const selected = unwrapExpression(branch);
    let selectedStatus;
    if (ts.isIdentifier(selected)) {
      selectedStatus = importedSchemaStatus(selected, { expected, source, routeFunction });
    } else if (ts.isObjectLiteralExpression(selected)) {
      selectedStatus = selected.properties.some((entry) => !ts.isPropertyAssignment(entry) ||
        ts.isComputedPropertyName(entry.name)) ? "unknown" : "absent";
    } else if (ts.isCallExpression(selected) || ts.isConditionalExpression(selected) ||
        ts.isPropertyAccessExpression(selected) || ts.isElementAccessExpression(selected)) {
      selectedStatus = "unknown";
    } else selectedStatus = "absent";
    if (selectedStatus !== "matched") return selectedStatus;
  }
  return "matched";
}

function schemaValueStatus(value: ts.Expression, { role, expected, source, routeFunction, responseStatuses }: SchemaContext & { role: string }) {
  const expression = unwrapExpression(value);
  if (role === "response") {
    return responseSchemaStatus(expression, { expected, source, routeFunction, responseStatuses });
  }
  if (ts.isIdentifier(expression)) return importedSchemaStatus(expression, { expected, source, routeFunction });
  return ts.isCallExpression(expression) || ts.isConditionalExpression(expression) ||
    ts.isPropertyAccessExpression(expression) || ts.isElementAccessExpression(expression) ? "unknown" : "absent";
}

function canonicalEntrySpecifier(pkg: { name: string }, publicEntry: string) {
  return publicEntry === "." ? pkg.name : `${pkg.name}${publicEntry.slice(1)}`;
}

function manifestExports(manifest: Manifest, publicEntry: string, host = "browser") {
  if (!manifest || !Object.hasOwn(manifest, "exports")) return false;
  const types = resolvePackageTarget(manifest.exports, publicEntry, host === "node" ? ["types", "node", "import"] : ["types", "import"]);
  const runtime = resolvePackageTarget(manifest.exports, publicEntry, [host, "import"]);
  if ([types, runtime].some((target) => target.status === "blocked")) return false;
  if (types.status === "resolved" && runtime.status === "resolved") return true;
  return null;
}

function packageHasDependency(manifest: Manifest, name: string | undefined) {
  return [manifest?.dependencies, manifest?.devDependencies, manifest?.optionalDependencies, manifest?.peerDependencies]
    .some((dependencies) => name && dependencies && Object.hasOwn(dependencies, name));
}

function actualContractSchemaFacts({ root, model, contract, routeSource, operation, observedPaths }: Context & {
  contract: RepositorySystemConfig["contracts"][string]; routeSource: ReturnType<typeof readText> | null; operation: Operation;
}) {
  const pkg = model.packages.find(({ id }) => id === contract.owner);
  const packageEntry = pkg?.contract?.entries?.[contract.publicEntry];
  const expectedSpecifier = pkg ? canonicalEntrySpecifier(pkg, contract.publicEntry) : null;
  const manifestPath = pkg ? `${pkg.root}/package.json` : null;
  const packageManifest = manifestPath ? readJson(root, manifestPath, observedPaths) : { status: "missing" as const };
  if (packageManifest.status === "missing") return { status: "violation", reason: `Contract package manifest ${manifestPath} is missing.` };
  const exportStatus = manifestExports(packageManifest.value, contract.publicEntry);
  if (exportStatus === false) return { status: "violation", reason: `Contract package manifest does not publish a usable browser and types target for ${contract.publicEntry}.` };
  if (exportStatus === null) return { status: "unknown", reason: `Contract package manifest targets for ${contract.publicEntry} use unsupported export conditions.` };
  const expectedByRole = Object.entries(operation.contract.schemas);
  const exportedSchemaNames = new Set();
  for (const schema of Object.values(contract.schemas)) {
    if (!expectedByRole.some(([, exportedName]) => schema.export === exportedName)) continue;
    const sourceFact = readText(root, schema.source, observedPaths);
    if (sourceFact.status !== "read") return { status: "violation", reason: `The declared canonical schema source ${schema.source} is missing.` };
    const parsed = parseSource(sourceFact.text, schema.source);
    const names = new Set();
    for (const statement of parsed.source.statements) {
      if (ts.isVariableStatement(statement) && exported(statement)) for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name)) names.add(declaration.name.text);
      }
      if ((ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement) || ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)) &&
          exported(statement) && statement.name) names.add(statement.name.text);
      if (ts.isExportDeclaration(statement) && statement.exportClause && ts.isNamedExports(statement.exportClause)) {
        for (const element of statement.exportClause.elements) names.add(element.name.text);
      }
    }
    if (!names.has(schema.export)) return { status: "violation", reason: `Canonical contract source ${schema.source} does not export ${schema.export}.` };
    exportedSchemaNames.add(schema.export);
  }
  if (!pkg || !packageEntry?.source) return { status: "unknown", reason: `The public entry ${contract.publicEntry} has no declared source file.` };
  const entrySourcePath = path.posix.join(pkg.root, packageEntry.source);
  const entryFact = readText(root, entrySourcePath, observedPaths);
  if (entryFact.status !== "read") return { status: "violation", reason: `The public entry source ${entrySourcePath} is missing.` };
  const entryParsed = parseSource(entryFact.text, entrySourcePath);
  const entryExports = new Set();
  let hasWildcardExport = false;
  for (const statement of entryParsed.source.statements) {
    if (ts.isVariableStatement(statement) && exported(statement)) for (const declaration of statement.declarationList.declarations) {
      if (ts.isIdentifier(declaration.name)) entryExports.add(declaration.name.text);
    }
    if ((ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement) || ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)) &&
        exported(statement) && statement.name) entryExports.add(statement.name.text);
    if (ts.isExportDeclaration(statement)) {
      if (!statement.exportClause) hasWildcardExport = true;
      else if (ts.isNamedExports(statement.exportClause)) for (const element of statement.exportClause.elements) entryExports.add(element.name.text);
    }
  }
  const expectedNames = expectedByRole.map(([, exportedName]) => exportedName);
  const missingFromEntry = expectedNames.filter((name) => !entryExports.has(name));
  if (missingFromEntry.length && hasWildcardExport) return { status: "unknown", reason: "The public entry uses wildcard re-exports whose schema names cannot be resolved by this bounded checker." };
  if (missingFromEntry.length) return { status: "violation", reason: `The public entry ${contract.publicEntry} does not export declared schemas: ${missingFromEntry.join(", ")}.` };
  if (!routeSource || routeSource.status === "missing") return { status: "violation", reason: `The declared route source ${operation.source} is missing.` };
  const parsed = parseSource(routeSource.text, operation.source);
  const routeFunction = exportedFunction(parsed.source, operation.routeExport);
  if (!routeFunction) return { status: "unknown", reason: `Could not recognize exported route function ${operation.routeExport}.` };
  let routeCall: ts.CallExpression | null = null;
  let routeShapeUnknown = false;
  let recognizedRouteCall = false;
  forEachNode(routeFunction, (node) => {
    if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return;
    const method = node.expression.name.text.toUpperCase();
    if (!HTTP_METHODS.has(method)) return;
    recognizedRouteCall = true;
    if (!node.arguments.length || textArgument(node.arguments[0]) === null) { routeShapeUnknown = true; return; }
    if (method !== operation.method) return;
    if (textArgument(node.arguments[0]) === operation.path) routeCall = node;
  });
  if (!routeCall) return routeShapeUnknown
    ? { status: "unknown", reason: "The route method or full path is computed and cannot be matched statically." }
    : !recognizedRouteCall ? { status: "unknown", reason: "No directly recognized HTTP method registration was found in the declared route function." }
    : { status: "violation", reason: `The exported route does not register ${operation.method} ${operation.path}.` };
  const bindings = importBindings(parsed.source);
  const expectedBindings = new Map<string, string>();
  for (const [role, exportedName] of expectedByRole) {
    const canonicalDeclared = Object.values(contract.schemas).some(({ export: name }) => name === exportedName);
    if (!canonicalDeclared || !exportedSchemaNames.has(exportedName)) {
      return { status: "violation", reason: `Canonical contract source does not export ${exportedName}.` };
    }
    const local = bindings.find((binding) => !binding.typeOnly && binding.module === expectedSpecifier && binding.imported === exportedName)?.local;
    const namespace = bindings.find((binding) => !binding.typeOnly && binding.namespace && binding.module === expectedSpecifier);
    if (!local && namespace) return { status: "unknown",
      reason: `The route uses namespace import ${namespace.local} from ${expectedSpecifier}; member identity is outside this bounded checker.` };
    if (local) expectedBindings.set(role, local);
  }
  const actual: Record<string, string> = {};
  for (const [role, expected] of expectedBindings) {
    const schema = routeSchema(routeCall, role);
    if (schema.status === "unknown") return { status: "unknown", reason: `The route's schema.${role} binding cannot be recognized statically.`,
      ...(role === "response" ? { responseStatuses: operation.contract.responseStatuses } : {}) };
    actual[role] = schema.status === "absent" ? "absent" : schemaValueStatus(schema.value,
      { role, expected, source: parsed.source, routeFunction,
        responseStatuses: operation.contract.responseStatuses });
    if (actual[role] === "unknown") {
      return { status: "unknown",
        reason: role === "response"
          ? `The route response schema for declared status branches ${operation.contract.responseStatuses.join(", ")} cannot be proven statically.`
          : `The route schema.${role} uses a shadowed or indirect binding that cannot be proven statically.`,
        ...(role === "response" ? { responseStatuses: operation.contract.responseStatuses } : {}) };
    }
  }
  const absent = expectedByRole.filter(([role]) => !expectedBindings.has(role));
  const unbound = expectedByRole.filter(([role]) => expectedBindings.has(role) && actual[role] !== "matched");
  return absent.length || unbound.length
    ? { status: "violation", reason: `Route schema bindings must use canonical imports from ${expectedSpecifier}: ${[...absent, ...unbound]
      .map(([role, name]) => role === "response"
        ? `response[${operation.contract.responseStatuses.join(", ")}] must use ${name}`
        : `${role}=${name}`).join(", ")}.`, responseStatuses: operation.contract.responseStatuses }
    : { status: "passed", expectedSpecifier, publicEntrySource: packageEntry?.source ?? null,
      responseStatuses: operation.contract.responseStatuses };
}

function operationFacts({ root, model, operation, observedPaths }: Context & { operation: Operation }) {
  const loaded = readText(root, operation.source, observedPaths);
  return actualContractSchemaFacts({ root, model, contract: model.system!.contracts[operation.contract.id],
    routeSource: loaded.status === "read" ? loaded : null, operation, observedPaths });
}

function callsJwtVerify(node: ts.ArrowFunction | ts.FunctionExpression) {
  const requestParameter = node.parameters?.[0]?.name;
  if (!requestParameter || !ts.isIdentifier(requestParameter) || !/^(?:request|req)$/.test(requestParameter.text)) return false;
  let observed = false;
  const isVerifierAwait = (statement: ts.Statement) => {
    if (!ts.isExpressionStatement(statement) || !ts.isAwaitExpression(statement.expression)) return false;
    const call = statement.expression.expression;
    if (!ts.isCallExpression(call) || !ts.isPropertyAccessExpression(call.expression) ||
        call.expression.name.text !== "jwtVerify" || call.arguments.length !== 0) return false;
    const receiver = call.expression.expression;
    return ts.isIdentifier(receiver) && receiver.text === requestParameter.text;
  };
  for (const statement of ts.isBlock(node.body) ? node.body.statements : []) {
    if (isVerifierAwait(statement)) observed = true;
    if (ts.isTryStatement(statement) && statement.tryBlock.statements.some(isVerifierAwait)) observed = true;
  }
  return observed;
}

function callbackNode(node: ts.Expression) {
  const expression = unwrapExpression(node);
  return ts.isArrowFunction(expression) || ts.isFunctionExpression(expression) ? expression : null;
}

function preHandlerJwtVerify(routeCall: ts.CallExpression) {
  const options = routeCall?.arguments[1];
  if (!options || !ts.isObjectLiteralExpression(options)) return null;
  if (options.properties.some((entry) => !ts.isPropertyAssignment(entry) || ts.isComputedPropertyName(entry.name))) return null;
  const hookProperties = options.properties.filter((entry): entry is ts.PropertyAssignment => ts.isPropertyAssignment(entry) &&
    !ts.isComputedPropertyName(entry.name) && propertyName(entry.name) === "preHandler");
  if (!hookProperties.length) return false;
  if (hookProperties.length !== 1) return null;
  const callback = callbackNode(hookProperties[0].initializer);
  return callback ? callsJwtVerify(callback) : null;
}

function operationRouteCall(source: ts.SourceFile, operation: Operation) {
  const routeFunction = exportedFunction(source, operation.routeExport);
  if (!routeFunction) return { status: "unknown", routeFunction: null, routeCall: null };
  let matched: ts.CallExpression | null = null;
  let computed = false;
  forEachNode(routeFunction, (node) => {
    if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression) ||
        !HTTP_METHODS.has(node.expression.name.text.toUpperCase())) return;
    const routePath = node.arguments.length ? textArgument(node.arguments[0]) : null;
    if (routePath === null) computed = true;
    else if (node.expression.name.text.toUpperCase() === operation.method && routePath === operation.path) matched = node;
  });
  return matched ? { status: "matched", routeFunction, routeCall: matched }
    : { status: computed ? "unknown" : "absent", routeFunction, routeCall: null };
}

function registeredAuthenticationScopes(source: ts.SourceFile, filename: string, operation: Operation) {
  const candidates: AuthScope[] = [];
  const sourceDirectory = path.posix.dirname(operation.source).toLowerCase();
  forEachNode(source, (node) => {
    if ((!ts.isFunctionExpression(node) && !ts.isFunctionDeclaration(node)) ||
        !node.name?.text.startsWith("authenticated") || !node.name.text.endsWith("Scope")) return;
    const registration = node.parent;
    const registered = ts.isCallExpression(registration) && ts.isPropertyAccessExpression(registration.expression) &&
      registration.expression.name.text === "register" && registration.arguments.some((argument) => argument === node);
    if (!registered || !node.body) return;
    const suffix = node.name.text.slice("authenticated".length, -"Scope".length).toLowerCase();
    if (!suffix || !sourceDirectory.split("/").includes(suffix)) return;
    let hasPreHandler = false;
    let hasJwtVerify = false;
    let registersPlugin = false;
    let hookIndex = -1;
    let registerIndex = -1;
    for (const [index, statement] of node.body.statements.entries()) {
      if (!ts.isExpressionStatement(statement)) continue;
      const expression = ts.isAwaitExpression(statement.expression) ? statement.expression.expression : statement.expression;
      if (!ts.isCallExpression(expression) || !ts.isPropertyAccessExpression(expression.expression)) continue;
      const receiver = expression.expression.expression;
      if (!ts.isIdentifier(receiver) || !/^(?:scope|app)$/.test(receiver.text)) continue;
      if (expression.expression.name.text === "addHook" && expression.arguments.length === 2 &&
          textArgument(expression.arguments[0]) === "preHandler") {
        hasPreHandler = true;
        hookIndex = index;
        const callback = callbackNode(expression.arguments[1]);
        if (callback) hasJwtVerify = callsJwtVerify(callback);
      }
      if (expression.expression.name.text === "register") {
        registersPlugin = true;
        registerIndex = index;
      }
    }
    registersPlugin &&= hookIndex >= 0 && registerIndex > hookIndex;
    candidates.push({ functionName: node.name.text, hasPreHandler, hasJwtVerify, registersPlugin, path: filename });
  });
  return candidates;
}

function authenticationFacts({ root, model, inventory, operations, observedPaths, shouldReadPath }: SourceContext & { operations: RepositorySystemConfig["operations"] }) {
  const result: Record<string, FactFailure | { route: AuthRoute; scopes: AuthScope[]; sourceSelection: string }> = {};
  for (const [id, operation] of Object.entries(operations)) {
    result[id] = captureFact(() => {
    const app = model.applications.find(({ id: appId }) => appId === operation.owner);
    const candidates = inventory.files.filter((entry) => app && inside(app.root, entry.path) &&
      (!entry.owner?.applicationId || entry.owner.applicationId === app.id) &&
      SOURCE_EXTENSIONS.has(path.extname(entry.path).toLowerCase()) && !entry.testOnly && !isTestSource(entry.path));
    const eligible = candidates.filter((entry) => shouldReadPath("AUTH-002", id, operation.owner, entry.path));
    let route: AuthRoute = { status: "unknown", routeJwtVerify: null };
    const routeFile = eligible.find(({ path: filename }) => filename === operation.source);
    if (routeFile) {
      const loaded = readText(root, routeFile.path, observedPaths);
      if (loaded.status === "read") {
        const parsed = parseSource(loaded.text, routeFile.path);
        const match = operationRouteCall(parsed.source, operation);
        route = { status: match.status,
          routeJwtVerify: match.routeCall ? preHandlerJwtVerify(match.routeCall) : null };
      } else route = { status: "absent", routeJwtVerify: null };
    }
    const scopes = [];
    for (const file of eligible) {
      if (file.path === operation.source) continue;
      const loaded = readText(root, file.path, observedPaths);
      if (loaded.status !== "read") continue;
      scopes.push(...registeredAuthenticationScopes(parseSource(loaded.text, file.path).source, file.path, operation));
    }
    return { route, scopes, sourceSelection: eligible.length ? "observed" : candidates.length ? "excluded" : "empty" };
    });
  }
  return result;
}

export function consumerFacts({ root, model, inventory, consumerId, consumer, observedPaths, shouldReadPath }: SourceContext & { consumerId: string; consumer: RepositorySystemConfig["consumers"][string] }): {
  status: string; reasons: string[]; unknown: string[]; expectedSpecifier: string | null; observedSpecifiers: string[]; consumerId: string;
} {
  const contract = model.system!.contracts[consumer.contract];
  const pkg = model.packages.find(({ id }) => id === contract?.owner);
  const packageConsumer = consumer.ownerKind === "package";
  const app = packageConsumer ? undefined : model.applications.find(({ id }) => id === consumer.owner);
  const consumerPackage = packageConsumer ? model.packages.find(({ id }) => id === consumer.owner) : undefined;
  const hosts = packageConsumer
    ? [...new Set((consumerPackage?.capabilities ?? []).flatMap((capability) => capability === "tooling" ? ["node"] :
      capability === "browser" || capability === "node" ? [capability] : []))]
    : [app?.profile.id === "node-server" ? "node" : "browser"];
  const reasons = [];
  const unknown = [];
  const manifestPath = pkg ? `${pkg.root}/package.json` : null;
  const consumerRoot = app?.root ?? consumerPackage?.root;
  const consumerManifestPath = consumerRoot ? `${consumerRoot}/package.json` : null;
  const contractManifest = manifestPath && shouldReadPath("API-009", consumerId, consumer.owner, manifestPath)
    ? readJson(root, manifestPath, observedPaths) : { status: "excluded" as const };
  const appManifest = consumerManifestPath && shouldReadPath("API-009", consumerId, consumer.owner, consumerManifestPath)
    ? readJson(root, consumerManifestPath, observedPaths) : { status: "excluded" as const };
  if (contractManifest.status === "parsed") {
    if (!hosts.length) unknown.push("Consumer package does not declare a browser, Node, or tooling host for export resolution.");
    for (const host of hosts) {
      const exportStatus = manifestExports(contractManifest.value, contract.publicEntry, host);
      if (exportStatus === false) reasons.push(`Contract package manifest does not publish a usable ${host} and types target for ${contract.publicEntry}.`);
      else if (exportStatus === null) unknown.push(`Contract package manifest targets for ${contract.publicEntry} use unsupported export conditions for ${host}.`);
    }
  } else if (contractManifest.status === "missing") reasons.push(`Contract package manifest ${manifestPath} is missing.`);
  else unknown.push(`Contract package manifest ${manifestPath} is excepted from this check.`);
  if (appManifest.status === "parsed") {
    if (!packageHasDependency(appManifest.value, pkg?.name)) reasons.push(`Consumer manifest does not declare ${pkg?.name} as a dependency.`);
  } else if (appManifest.status === "missing") reasons.push(`Consumer manifest ${consumerManifestPath} is missing.`);
  else unknown.push(`Consumer package manifest ${consumerManifestPath} is excepted from this check.`);
  if (consumer.version !== contract.version) reasons.push(`Consumer declares contract version ${consumer.version}; the supported version is ${contract.version}.`);
  if (consumer.publicEntry !== contract.publicEntry) reasons.push(`Consumer declares public entry ${consumer.publicEntry}; the supported entry is ${contract.publicEntry}.`);
  const expectedSpecifier = pkg ? canonicalEntrySpecifier(pkg, contract.publicEntry) : null;
  const allowedSpecifiers = new Set(Object.values(model.system!.consumers)
    .filter((entry) => entry.owner === consumer.owner && (entry.ownerKind === "package") === packageConsumer)
    .map((entry) => model.system!.contracts[entry.contract])
    .filter((entry) => entry?.owner === contract?.owner)
    .map((entry) => canonicalEntrySpecifier(pkg!, entry.publicEntry)));
  const observedSpecifiers = [];
  let hasComputedDynamicImport = false;
  const consumerSources = inventory.files.filter((entry) => consumerRoot && inside(consumerRoot, entry.path) &&
    (!entry.owner || (packageConsumer ? entry.owner.packageId === consumer.owner : entry.owner.applicationId === consumer.owner)) &&
    SOURCE_EXTENSIONS.has(path.extname(entry.path).toLowerCase()) && !entry.testOnly && !isTestSource(entry.path));
  const eligibleSources = consumerSources.filter((entry) => shouldReadPath("API-009", consumerId, consumer.owner, entry.path));
  for (const file of eligibleSources) {
    const loaded = readText(root, file.path, observedPaths);
    if (loaded.status !== "read") throw factError("input-missing", file.path, `Consumer source ${file.path} disappeared during system analysis.`);
    const parsed = parseSource(loaded.text, file.path);
    const references = moduleReferences(parsed.source);
    hasComputedDynamicImport ||= references.computedDynamic.length > 0;
    observedSpecifiers.push(...references.references.filter((specifier) => specifier === pkg?.name || specifier.startsWith(`${pkg?.name}/`)));
  }
  if (observedSpecifiers.some((specifier) => !allowedSpecifiers.has(specifier))) {
    reasons.push(`Consumer source references a non-canonical contract package path: ${observedSpecifiers.filter((specifier) => !allowedSpecifiers.has(specifier)).join(", ")}.`);
  } else if ((!expectedSpecifier || !observedSpecifiers.includes(expectedSpecifier)) && !hasComputedDynamicImport && eligibleSources.length) {
    reasons.push(`Consumer source must reference the contract through ${expectedSpecifier}.`);
  }
  if (!eligibleSources.length) unknown.push(consumerSources.length
    ? "All consumer source files are excepted from this check."
    : "No consumer source files were observed under the declared owner.");
  if (hasComputedDynamicImport) unknown.push("Consumer source contains a computed dynamic import whose package target cannot be checked statically.");
  return { status: reasons.length ? "violation" : unknown.length ? "unknown" : "passed", reasons, unknown,
    expectedSpecifier, observedSpecifiers: [...new Set(observedSpecifiers)], consumerId };
}

function artifactFacts({ root, artifact, artifactId, observedPaths, shouldReadPath }: Omit<SourceContext, "model" | "inventory"> & { artifactId: string; artifact: RepositorySystemConfig["artifacts"][string] }) {
  const sources = [];
  for (const sourcePath of [...artifact.sources].sort()) {
    if (!shouldReadPath("ARTIFACT-001", artifactId, artifact.owner.id, sourcePath)) {
      return { status: "unknown", reason: `Declared fingerprint input ${sourcePath} is excepted from this check.` };
    }
    const loaded = readText(root, sourcePath, observedPaths);
    if (loaded.status !== "read") return { status: "violation", reasonCode: "missing-source",
      reason: `Declared fingerprint input ${sourcePath} is missing.` };
    sources.push({ path: sourcePath, content: loaded.text });
  }
  const computed = `sha256:${seedContentFingerprint(JSON.stringify(sources))}`;
  if (!shouldReadPath("ARTIFACT-001", artifactId, artifact.owner.id, artifact.path)) {
    return { status: "unknown", reason: `Generated artifact ${artifact.path} is excepted from this check.`, computed };
  }
  const loadedArtifact = readText(root, artifact.path, observedPaths);
  if (loadedArtifact.status === "missing") return { status: "violation", reasonCode: "missing-artifact",
    reason: `Generated artifact ${artifact.path} is missing.`, computed };
  if (loadedArtifact.status !== "read") return { status: "unknown", reason: `Generated artifact ${artifact.path} cannot be read.`, computed };
  let document: unknown;
  try { document = JSON.parse(loadedArtifact.text); }
  catch {
    return { status: "violation", reasonCode: "malformed-artifact",
      reason: `Generated artifact ${artifact.path} is not valid JSON.`, computed, declared: artifact.sourceFingerprint };
  }
  const embedded = document && typeof document === "object" && !Array.isArray(document) && "sourceFingerprint" in document
    ? document.sourceFingerprint ?? null : null;
  if (typeof embedded !== "string" || !/^sha256:[0-9a-f]{64}$/.test(embedded)) {
    return { status: "violation", reasonCode: "malformed-artifact",
      reason: `Generated artifact ${artifact.path} does not contain a valid sourceFingerprint.`, computed,
      declared: artifact.sourceFingerprint, embedded };
  }
  const drifted = artifact.sourceFingerprint !== computed || embedded !== computed;
  return { status: drifted ? "violation" : "passed", reasonCode: drifted ? "artifact-drift" : null,
    reason: drifted ? "The declared or embedded artifact fingerprint does not match current inputs." : null,
    computed, declared: artifact.sourceFingerprint, embedded };
}

function isImportMetaEnv(node: ts.Node) {
  return ts.isPropertyAccessExpression(node) && node.name.text === "env" && ts.isMetaProperty(node.expression) &&
    node.expression.keywordToken === ts.SyntaxKind.ImportKeyword && node.expression.name.text === "meta";
}

function browserEnvironmentReads(root: string, filename: string, observedPaths: Set<string>) {
  const uses: EnvironmentUse[] = [];
  const unknown: EnvironmentUnknown[] = [];
  const loaded = readText(root, filename, observedPaths);
  if (loaded.status !== "read") throw factError("input-missing", filename, `Browser source ${filename} disappeared during system analysis.`);
  const parsed = parseSource(loaded.text, filename);
  forEachNode(parsed.source, (node) => {
    if (ts.isPropertyAccessExpression(node) && isImportMetaEnv(node.expression)) {
      uses.push({ key: node.name.text, builtIn: VITE_BUILT_INS.has(node.name.text), path: filename, line: parsed.source.getLineAndCharacterOfPosition(node.getStart(parsed.source)).line + 1 });
    } else if (ts.isElementAccessExpression(node) && isImportMetaEnv(node.expression)) {
      const key = node.argumentExpression && textArgument(node.argumentExpression);
      if (key) uses.push({ key, builtIn: VITE_BUILT_INS.has(key), path: filename, line: parsed.source.getLineAndCharacterOfPosition(node.getStart(parsed.source)).line + 1 });
      else unknown.push({ path: filename, reason: "Computed import.meta.env access has no statically known key.", line: parsed.source.getLineAndCharacterOfPosition(node.getStart(parsed.source)).line + 1 });
    } else if (isImportMetaEnv(node)) {
      const parent = node.parent;
      const directAccess = ts.isPropertyAccessExpression(parent) && parent.expression === node ||
        ts.isElementAccessExpression(parent) && parent.expression === node;
      if (!directAccess) unknown.push({ path: filename,
        reason: "import.meta.env is used through an alias or object-level operation outside direct member access.",
        line: parsed.source.getLineAndCharacterOfPosition(node.getStart(parsed.source)).line + 1 });
    }
  });
  return { uses: [...new Map(uses.map((use) => [`${use.key}:${use.line}`, use])).values()], unknown };
}

function environmentFacts({ root, model, inventory, observedPaths, environmentApplications, browserEdges, shouldReadPath }: SourceContext & Scopes) {
  const applications: Record<string, FactFailure | { uses: EnvironmentUse[]; unknown: EnvironmentUnknown[]; paths: string[] }> = {};
  if (environmentApplications?.size === 0) return applications;
  const bySource = new Map<string, ReturnType<typeof browserEnvironmentReads>>();
  const closure = browserValueClosure(browserEdges ?? []);
  const production = inventory.files.filter((entry) => SOURCE_EXTENSIONS.has(path.extname(entry.path).toLowerCase()) &&
    !entry.testOnly && !entry.toolingConfig && !isTestSource(entry.path));
  const packages = new Set(production.filter((entry) => entry.owner?.packageId).map((entry) => entry.path));
  for (const app of model.applications.filter(({ id, profile }) => profile.id === "react-client" &&
      (!environmentApplications || environmentApplications.has(id)))) {
    applications[app.id] = captureFact(() => {
      const uses: EnvironmentUse[] = [];
      const unknown: EnvironmentUnknown[] = [];
      const roots = production.filter((entry) => entry.owner ? entry.owner.applicationId === app.id : inside(app.root, entry.path));
      const { paths, gaps } = closure(roots.map((entry) => entry.path), packages);
      const eligible = [...paths].filter((file) => shouldReadPath("ENV-002", app.id, app.id, file)).sort();
      for (const file of eligible) {
        if (gaps.has(file)) unknown.push({ path: file, reason: "An unresolved browser value dependency may hide environment reads." });
        // Hosts share syntax facts, while reachability and controls remain host-specific.
        const reads = bySource.get(file) ?? browserEnvironmentReads(root, file, observedPaths);
        bySource.set(file, reads);
        uses.push(...reads.uses);
        unknown.push(...reads.unknown);
      }
      if (!eligible.length) unknown.push({ path: app.root,
        reason: paths.size ? "All browser source files are excepted from this check." : "No browser sources were observed." });
      return { uses, unknown, paths: eligible };
    });
  }
  return applications;
}

interface SystemFacts {
  apiVersion: "monoatlas.system-facts/v1";
  operations: Record<string, FactFailure | ReturnType<typeof operationFacts>>;
  authentication: ReturnType<typeof authenticationFacts>;
  consumers: Record<string, FactFailure | ReturnType<typeof consumerFacts>>;
  artifacts: Record<string, FactFailure | ReturnType<typeof artifactFacts>>;
  environment: ReturnType<typeof environmentFacts>;
  unknown: [];
  errors: [];
  observedPaths: string[];
}

/** Collect bounded static facts only. This adapter never imports or executes repository code. */
export function collectRepositorySystemFactsWith(useConsumerFacts: typeof consumerFacts, { root, model, inventory, scopes }: { root: string; model: Model; inventory: Inventory; scopes?: Scopes }): SystemFacts {
  if (!model?.system) return { apiVersion: "monoatlas.system-facts/v1", operations: {}, authentication: {}, consumers: {}, artifacts: {}, environment: {}, unknown: [], errors: [], observedPaths: [] };
  const observedPaths = new Set<string>();
  const includes = (kind: Scope, id: string) => !scopes || scopes[kind]?.has(id);
  const shouldReadPath = scopes?.shouldReadPath ?? (() => true);
  const operations = Object.fromEntries(Object.entries(model.system.operations).filter(([id]) => includes("operations", id)).map(([id, operation]) => [id,
    captureFact(() => operationFacts({ root, model, operation, observedPaths }))]));
  const authenticationOperations = Object.fromEntries(Object.entries(model.system.operations)
    .filter(([id]) => includes("authenticationOperations", id)));
  const authentication = authenticationFacts({ root, model, inventory, operations: authenticationOperations,
    observedPaths, shouldReadPath });
  const consumers = Object.fromEntries(Object.entries(model.system.consumers).filter(([id]) => includes("consumers", id)).map(([id, consumer]) => [id,
    captureFact(() => useConsumerFacts({ root, model, inventory, consumerId: id, consumer, observedPaths, shouldReadPath }))]));
  const artifacts = Object.fromEntries(Object.entries(model.system.artifacts).filter(([id]) => includes("artifacts", id)).map(([id, artifact]) => [id,
    captureFact(() => artifactFacts({ root, artifact, artifactId: id, observedPaths, shouldReadPath }))]));
  return { apiVersion: "monoatlas.system-facts/v1", operations, authentication, consumers, artifacts,
    environment: environmentFacts({ root, model, inventory, observedPaths, environmentApplications: scopes?.environmentApplications, browserEdges: scopes?.browserEdges, shouldReadPath }),
    unknown: [], errors: [], observedPaths: [...observedPaths].sort() };
}
