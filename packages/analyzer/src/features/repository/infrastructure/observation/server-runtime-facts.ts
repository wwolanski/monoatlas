import fs from "node:fs";
import path from "node:path";

import ts from "typescript";

import type { ServerArchitectureConfig } from "#src/features/architecture/index.js";
import type { resolveModuleSpecifier } from "#src/features/repository/infrastructure/observation/module-specifier-resolver.js";

const slash = (value: string) => value.split(path.sep).join("/");
interface Application { root: string; architecture: ServerArchitectureConfig }
interface Inputs {
  root?: string; files?: readonly string[]; application?: Application; settings?: object;
  graph?: { edges?: readonly { host?: string | null; status?: string; sourceTarget?: string | null; path: string; specifier?: string | null }[] };
}
interface Site { path: string; line: number; column: number }
interface Handler { path: string | null; export: string | null }
interface Resolution extends Handler { status: "resolved" | "not-callable" | "missing" | "unknown" }
interface Registration extends Site {
  id: unknown; handler: Handler | null; handlerResolution: string;
  conditional: boolean; reachable: boolean | "unknown"; inConfiguredEntry: boolean;
  queue?: unknown; schedule?: Record<string, unknown> | null; scheduleKnown?: boolean;
  invocations?: number; customRecurringClock?: boolean;
}
interface Output {
  entry: string; entryConditional: boolean; startup: string; startupCalls: number; registrations: Registration[];
  incomplete: (Site & { fields: string[]; reason: string })[];
  adapterBindings?: (Site & { adapter: Handler | null; adapterResolution: string })[];
}
interface Binding { file: string; node: ts.Node & { body?: ts.Node; parameters?: readonly ts.ParameterDeclaration[] } }
interface Source { file: string; parsed: ts.SourceFile; failed: boolean }
interface Import { specifier: string; name: string }
interface ModuleInfo {
  file: string; record: Source; declarations: Map<string, ts.Node>;
  imports: Map<string, Import>; exports: Map<string, (Import & { local?: never }) | { local: string; specifier?: never }>;
  starExports: string[];
}
type Value = { known: false } | { known: true; value: string | number | boolean | Record<string, unknown> };
function unwrap(node: ts.Node): ts.Node;
function unwrap(node: ts.Node | undefined | null): ts.Node | undefined | null;
function unwrap(node: ts.Node | undefined | null) {
  while (node && (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isTypeAssertionExpression(node) ||
    ts.isNonNullExpression(node) || ts.isSatisfiesExpression(node))) node = node.expression;
  return node;
}

function conditionalFlow(node: ts.Node) {
  return ts.isIfStatement(node) || ts.isConditionalExpression(node) || ts.isSwitchStatement(node) ||
    ts.isIterationStatement(node, false) || ts.isCatchClause(node) || ("questionDotToken" in node && Boolean(node.questionDotToken)) ||
    ts.isBinaryExpression(node) && [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken,
      ts.SyntaxKind.QuestionQuestionToken].includes(node.operatorToken.kind);
}

const recurringClockMethods = new Set(["setInterval", "every", "scheduleRecurring", "repeat"]);

function recurringClockCall(node: ts.Node): node is ts.CallExpression {
  if (!ts.isCallExpression(node)) return false;
  const callee = unwrap(node.expression);
  const method = ts.isIdentifier(callee) ? callee.text
    : ts.isPropertyAccessExpression(callee) ? callee.name.text : null;
  const base = ts.isPropertyAccessExpression(callee) ? unwrap(callee.expression) : null;
  const receiver = base && ts.isIdentifier(base) ? base.text : "";
  return method === "setInterval" ||
    ["every", "scheduleRecurring", "repeat"].includes(method ?? "") && /clock|timer|scheduler/i.test(receiver);
}

function invokesRecurringCallbackWork(callback: ts.Node) {
  if (!callback || !ts.isFunctionLike(callback) || !("body" in callback) || !callback.body) return false;
  let invokesWork = false;
  const visit = (node: ts.Node) => {
    if (node !== callback && ts.isFunctionLike(node)) return;
    const callee = ts.isCallExpression(node) ? unwrap(node.expression) : undefined;
    if (callee && !recurringClockMethods.has(
      ts.isPropertyAccessExpression(callee) ? callee.name.text :
        ts.isIdentifier(callee) ? callee.text : "")) invokesWork = true;
    ts.forEachChild(node, visit);
  };
  visit(callback.body);
  return invokesWork;
}

function hasLifecycleStop(owner: ts.Node & { body?: ts.Node }, handle: string | null) {
  if (!owner?.body || !handle) return false;
  const containsStop = (root: ts.Node) => {
    let stopped = false;
    const visit = (node: ts.Node) => {
      if (stopped || node !== root && ts.isFunctionLike(node)) return;
      if (ts.isCallExpression(node)) {
        const callee = unwrap(node.expression);
        const method = ts.isIdentifier(callee) ? callee.text
          : ts.isPropertyAccessExpression(callee) ? callee.name.text : "";
        if ((method === "clearInterval" || ["clear", "cancel", "stop"].includes(method)) &&
            node.arguments.some((argument) => { const name = unwrap(argument); return ts.isIdentifier(name) && name.text === handle; })) {
          stopped = true;
          return;
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(root);
    return stopped;
  };

  let found = false;
  const visit = (node: ts.Node) => {
    if (found || node !== owner.body && ts.isFunctionLike(node)) return;
    if (ts.isReturnStatement(node)) {
      const returned = unwrap(node.expression);
      if (returned && (ts.isArrowFunction(returned) || ts.isFunctionExpression(returned)) && containsStop(returned.body)) {
        found = true;
        return;
      }
    }
    if (ts.isCallExpression(node)) {
      const callee = unwrap(node.expression);
      const method = ts.isPropertyAccessExpression(callee) ? callee.name.text : "";
      const hookName = unwrap(node.arguments[0]);
      const callback = unwrap(node.arguments[1]);
      const lifecycle = hookName && ts.isStringLiteralLike(hookName) &&
        /close|shutdown|stop|dispose/i.test(hookName.text);
      if (["addHook", "on"].includes(method) && lifecycle && callback &&
          (ts.isArrowFunction(callback) || ts.isFunctionExpression(callback)) && containsStop(callback.body)) {
        found = true;
        return;
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(owner.body);
  return found;
}

function createRuntimeSourceResolver({ repositoryRoot, graph, settings, useResolveModuleSpecifier, errors }: {
  repositoryRoot: string; graph: Inputs["graph"]; settings: object;
  useResolveModuleSpecifier: typeof resolveModuleSpecifier; errors: { path: string; message: string }[];
}) {
  const sourceCache = new Map<string, Source | null>();
  const moduleCache = new Map<string, ModuleInfo>();
  const graphImports = new Map<string, Set<string>>();
  for (const edge of graph?.edges ?? []) {
    if (edge.host !== "node" || edge.status !== "resolved" || !edge.sourceTarget) continue;
    const key = JSON.stringify([edge.path, edge.specifier]);
    if (!graphImports.has(key)) graphImports.set(key, new Set());
    graphImports.get(key)!.add(edge.sourceTarget);
  }

  const relative = (file: string) => slash(path.relative(repositoryRoot, path.resolve(file)));
  function source(file: string) {
    const absolute = path.resolve(file);
    if (sourceCache.has(absolute)) return sourceCache.get(absolute);
    try {
      const text = fs.readFileSync(absolute, "utf8");
      const extension = path.extname(absolute).toLowerCase();
      const kind = extension === ".tsx" ? ts.ScriptKind.TSX : extension === ".jsx" ? ts.ScriptKind.JSX
        : [".ts", ".mts", ".cts"].includes(extension) ? ts.ScriptKind.TS : ts.ScriptKind.JS;
      const parsed = ts.createSourceFile(absolute, text, ts.ScriptTarget.Latest, true, kind);
      const record = { file: absolute, parsed, failed: ((parsed as ts.SourceFile & { parseDiagnostics?: ts.Diagnostic[] }).parseDiagnostics ?? []).length > 0 };
      sourceCache.set(absolute, record);
      if (record.failed) errors.push({ path: relative(absolute), message: "Could not parse runtime registration source." });
      return record;
    } catch (error) {
      sourceCache.set(absolute, null);
      errors.push({ path: relative(absolute), message: `Could not read runtime registration source: ${(error instanceof Error ? error.message : String(error))}` });
      return null;
    }
  }

  function importTarget(importer: string, specifier: string) {
    const observed = graphImports.get(JSON.stringify([relative(importer), specifier]));
    if (observed && observed.size > 1) return null;
    const resolved = observed ? null : useResolveModuleSpecifier({ importerPath: importer, specifier,
      settings: { ...settings, root: repositoryRoot }, cwd: repositoryRoot });
    const target = observed?.values().next().value ?? (resolved?.kind !== "package" ? resolved?.target : null);
    if (typeof target !== "string") return null;
    const absolute = path.resolve(repositoryRoot, target);
    return absolute.startsWith(`${repositoryRoot}${path.sep}`) ? absolute : null;
  }

  function collectModuleImports(statement: ts.ImportDeclaration, imports: ModuleInfo["imports"]) {
    if (!ts.isStringLiteral(statement.moduleSpecifier)) return;
    const clause = statement.importClause;
    if (!clause) return;
    if (clause.name) imports.set(clause.name.text, { specifier: statement.moduleSpecifier.text, name: "default" });
    if (clause.namedBindings && ts.isNamespaceImport(clause.namedBindings)) imports.set(clause.namedBindings.name.text,
      { specifier: statement.moduleSpecifier.text, name: "*" });
    else if (clause.namedBindings && ts.isNamedImports(clause.namedBindings)) for (const item of clause.namedBindings.elements) {
      imports.set(item.name.text, { specifier: statement.moduleSpecifier.text, name: (item.propertyName ?? item.name).text });
    }
  }

  function moduleInfo(file: string) {
    const absolute = path.resolve(file);
    if (moduleCache.has(absolute)) return moduleCache.get(absolute);
    const record = source(absolute);
    if (!record || record.failed) return null;
    const declarations: ModuleInfo["declarations"] = new Map();
    const imports: ModuleInfo["imports"] = new Map();
    const exports: ModuleInfo["exports"] = new Map();
    const starExports: string[] = [];
    const module: ModuleInfo = { file: absolute, record, declarations, imports, exports, starExports };
    moduleCache.set(absolute, module);
    for (const statement of record.parsed.statements) {
      if (ts.isImportDeclaration(statement)) collectModuleImports(statement, imports);
      if ((ts.isFunctionDeclaration(statement) || ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement) ||
        ts.isClassDeclaration(statement) || ts.isEnumDeclaration(statement)) && statement.name) declarations.set(statement.name.text, statement);
      if (ts.isVariableStatement(statement)) for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name)) declarations.set(declaration.name.text, declaration);
      }
      if (ts.isExportDeclaration(statement) && statement.exportClause && ts.isNamedExports(statement.exportClause)) {
        const specifier = statement.moduleSpecifier && ts.isStringLiteral(statement.moduleSpecifier) ? statement.moduleSpecifier.text : null;
        for (const item of statement.exportClause.elements) exports.set(item.name.text,
          specifier ? { specifier, name: (item.propertyName ?? item.name).text } : { local: (item.propertyName ?? item.name).text });
      }
      if (ts.isExportDeclaration(statement) && !statement.isTypeOnly && !statement.exportClause &&
          statement.moduleSpecifier && ts.isStringLiteral(statement.moduleSpecifier)) {
        starExports.push(statement.moduleSpecifier.text);
      }
      if (ts.canHaveModifiers(statement) && statement.modifiers?.some(({ kind }) => kind === ts.SyntaxKind.ExportKeyword)) {
        if (ts.isFunctionDeclaration(statement) && statement.name) exports.set(statement.name.text, { local: statement.name.text });
        if ((ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement) || ts.isClassDeclaration(statement) ||
          ts.isEnumDeclaration(statement)) && statement.name) exports.set(statement.name.text, { local: statement.name.text });
        if (ts.isVariableStatement(statement)) for (const declaration of statement.declarationList.declarations) {
          if (ts.isIdentifier(declaration.name)) exports.set(declaration.name.text, { local: declaration.name.text });
        }
      }
    }
    return module;
  }

  function resolveExport(file: string, name: string, seen = new Set<string>()): Binding | null {
    const key = `${path.resolve(file)}:${name}`;
    if (seen.has(key)) return null;
    const next = new Set(seen).add(key);
    const module = moduleInfo(file);
    const entry = module?.exports.get(name);
    if (module && entry?.local) return resolveLocal(module.file, entry.local, next);
    if (module && entry?.specifier) {
      const target = importTarget(module.file, entry.specifier);
      return target ? resolveExport(target, entry.name, next) : null;
    }
    if (!module || name === "default") return null;
    const candidates = new Map<ts.Node, Binding>();
    for (const specifier of module.starExports) {
      const target = importTarget(module.file, specifier);
      const binding = target && resolveExport(target, name, next);
      if (binding) candidates.set(binding.node, binding);
    }
    return candidates.size === 1 ? candidates.values().next().value ?? null : null;
  }

  function resolveLocal(file: string, name: string, seen = new Set<string>()): Binding | null {
    const key = `${path.resolve(file)}#${name}`;
    if (seen.has(key)) return null;
    const next = new Set(seen).add(key);
    const module = moduleInfo(file);
    const declaration = module?.declarations.get(name);
    if (module && declaration) return { file: module.file, node: declaration };
    const imported = module?.imports.get(name);
    const target = module && imported && importTarget(module.file, imported.specifier);
    return target ? resolveExport(target, imported.name, next) : null;
  }

  return { relative, source, importTarget, moduleInfo, resolveExport, resolveLocal };
}

function createRuntimeValueResolver({ application, repositoryRoot, resolver }: {
  application: Application; repositoryRoot: string; resolver: ReturnType<typeof createRuntimeSourceResolver>;
}) {
  const { relative, source, importTarget, moduleInfo, resolveExport, resolveLocal } = resolver;
  function lexicalBinding(file: string, identifier: ts.Identifier) {
    const name = identifier.text;
    for (let scope = identifier.parent; scope && !ts.isSourceFile(scope); scope = scope.parent) {
      if (ts.isFunctionLike(scope)) {
        const parameter = scope.parameters?.find(({ name: binding }) => ts.isIdentifier(binding) && binding.text === name);
        if (parameter) return { file, node: parameter };
      }
      if (!ts.isBlock(scope)) continue;
      for (const statement of scope.statements) {
        if (ts.isFunctionDeclaration(statement) && statement.name?.text === name) return { file, node: statement };
        if (ts.isVariableStatement(statement)) {
          const declaration = statement.declarationList.declarations.find(({ name: binding }) => ts.isIdentifier(binding) && binding.text === name);
          if (declaration) return { file, node: declaration };
        }
      }
    }
    return null;
  }

  function resolveFunction(file: string, expression: ts.Node | null | undefined, seen = new Set<ts.Node>()): Binding | null {
    const node = unwrap(expression);
    if (node && (ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isFunctionDeclaration(node))) return { file, node };
    if (!node || !ts.isIdentifier(node)) return null;
    const resolved = lexicalBinding(file, node) ?? resolveLocal(file, node.text);
    if (!resolved) return null;
    const declaration = resolved.node;
    if (seen.has(declaration)) return null;
    if (ts.isFunctionDeclaration(declaration)) return { ...resolved, node: declaration };
    if (ts.isVariableDeclaration(declaration) && declaration.initializer) {
      return resolveFunction(resolved.file, declaration.initializer, new Set(seen).add(declaration));
    }
    return null;
  }

  function staticValue(file: string, expression: ts.Node | null | undefined, seen = new Set<string>()): Value {
    const node = unwrap(expression);
    if (!node) return { known: false };
    if (ts.isStringLiteralLike(node)) return { known: true, value: node.text };
    if (ts.isNumericLiteral(node)) return { known: true, value: Number(node.text) };
    if (node.kind === ts.SyntaxKind.TrueKeyword) return { known: true, value: true };
    if (node.kind === ts.SyntaxKind.FalseKeyword) return { known: true, value: false };
    if (ts.isObjectLiteralExpression(node)) {
      const value: Record<string, unknown> = {};
      for (const property of node.properties) {
        if (!ts.isPropertyAssignment(property) || !property.name || !(ts.isIdentifier(property.name) || ts.isStringLiteralLike(property.name))) return { known: false };
        const item = staticValue(file, property.initializer, seen);
        if (!item.known) return { known: false };
        value[property.name.text] = item.value;
      }
      return { known: true, value };
    }
    if (ts.isIdentifier(node)) {
      const key = `${path.resolve(file)}:${node.text}`;
      if (seen.has(key)) return { known: false };
      const resolved = lexicalBinding(file, node) ?? resolveLocal(file, node.text);
      if (resolved && ts.isVariableDeclaration(resolved.node) && resolved.node.initializer) {
        return staticValue(resolved.file, resolved.node.initializer, new Set(seen).add(key));
      }
    }
    return { known: false };
  }

  function objectFields(file: string, expression: ts.Node | null | undefined, seen = new Set<string>()): { properties: Map<string, ts.Expression>; complete: boolean } | null {
    const node = unwrap(expression);
    if (node && ts.isObjectLiteralExpression(node)) {
      const properties = new Map<string, ts.Expression>();
      let complete = true;
      for (const property of node.properties) {
        if (ts.isSpreadAssignment(property)) { complete = false; continue; }
        if (ts.isPropertyAssignment(property) && property.name && (ts.isIdentifier(property.name) || ts.isStringLiteralLike(property.name))) {
          properties.set(property.name.text, property.initializer);
        } else if (ts.isShorthandPropertyAssignment(property)) properties.set(property.name.text, property.name);
        else complete = false;
      }
      return { properties, complete };
    }
    if (node && ts.isIdentifier(node)) {
      const key = `${path.resolve(file)}:${node.text}`;
      if (seen.has(key)) return null;
      const resolved = lexicalBinding(file, node) ?? resolveLocal(file, node.text);
      if (resolved && ts.isVariableDeclaration(resolved.node) && resolved.node.initializer) {
        return objectFields(resolved.file, resolved.node.initializer, new Set(seen).add(key));
      }
    }
    return null;
  }

  function location(file: string, node: ts.Node) {
    const parsed = source(file)?.parsed ?? node.getSourceFile();
    const start = node.getStart(parsed);
    const position = parsed.getLineAndCharacterOfPosition(start);
    return { path: relative(file), line: position.line + 1, column: position.character + 1 };
  }

  function identityOfHandler(file: string, expression: ts.Node | null | undefined, seen = new Set<string>()): Resolution {
    const node = unwrap(expression);
    if (!node) return { status: "unknown", path: null, export: null };
    if (ts.isCallExpression(node)) return { status: "not-callable", path: null, export: null };
    if (!ts.isIdentifier(node)) return { status: "unknown", path: null, export: null };
    const key = `${path.resolve(file)}:${node.text}`;
    if (seen.has(key)) return { status: "unknown", path: null, export: null };
    const lexical = lexicalBinding(file, node);
    if (lexical) {
      if (ts.isVariableDeclaration(lexical.node) && lexical.node.initializer) {
        return identityOfHandler(file, lexical.node.initializer, new Set(seen).add(key));
      }
      return { status: "unknown", path: null, export: null };
    }
    const imported = moduleInfo(file)?.imports.get(node.text);
    const target = imported && importTarget(file, imported.specifier);
    if (target) {
      if (imported.name === "default") return { status: "missing", path: relative(target), export: imported.name };
      const exported = imported.name === "*" ? null : resolveExport(target, imported.name);
      if (!exported) return { status: moduleInfo(target)?.starExports.length ? "unknown" : "missing",
        path: relative(target), export: imported.name };
      const callable = resolveFunction(exported.file, exported.node);
      const declaration = exported.node;
      const initializer = ts.isVariableDeclaration(declaration) ? unwrap(declaration.initializer) : null;
      const explicitFunctionType = ts.isVariableDeclaration(declaration) && declaration.type && ts.isFunctionTypeNode(declaration.type);
      const knownNonCallable = initializer && (ts.isLiteralExpression(initializer) || ts.isObjectLiteralExpression(initializer) ||
        ts.isArrayLiteralExpression(initializer) || [ts.SyntaxKind.TrueKeyword, ts.SyntaxKind.FalseKeyword, ts.SyntaxKind.NullKeyword].includes(initializer.kind));
      const status = callable || explicitFunctionType ? "resolved" : knownNonCallable ? "not-callable" : "unknown";
      return { status, path: relative(target), export: imported.name };
    }
    const local = lexicalBinding(file, node) ?? resolveLocal(file, node.text);
    if (local && ts.isVariableDeclaration(local.node) && local.node.initializer) return identityOfHandler(local.file,
      local.node.initializer, new Set(seen).add(key));
    return { status: "unknown", path: null, export: null };
  }

  function identityOfFactory(file: string, expression: ts.Node | null | undefined, seen = new Set<string>()): Resolution {
    const node = unwrap(expression);
    if (!node) return { status: "unknown", path: null, export: null };
    if (ts.isAwaitExpression(node)) return identityOfFactory(file, node.expression, seen);
    if (ts.isCallExpression(node)) return identityOfHandler(file, node.expression);
    if (!ts.isIdentifier(node)) return { status: "unknown", path: null, export: null };
    const key = `${path.resolve(file)}:${node.text}`;
    if (seen.has(key)) return { status: "unknown", path: null, export: null };
    const local = lexicalBinding(file, node) ?? resolveLocal(file, node.text);
    if (local && ts.isVariableDeclaration(local.node) && local.node.initializer) {
      return identityOfFactory(local.file, local.node.initializer, new Set(seen).add(key));
    }
    const identity = identityOfHandler(file, node);
    if (identity.status === "resolved") return { ...identity, status: "not-callable" };
    return { status: "unknown", path: null, export: null };
  }

  function isCanonicalRuntimeType(file: string, typeNode: ts.TypeNode | undefined, expectedType: string) {
    if (!typeNode || !ts.isTypeReferenceNode(typeNode) || !ts.isIdentifier(typeNode.typeName)) return false;
    const imported = moduleInfo(file)?.imports.get(typeNode.typeName.text);
    if (imported?.name !== expectedType) return false;
    const target = importTarget(file, imported.specifier);
    const shared = application.architecture.directories?.shared ?? "src/shared";
    const expectedFile = path.resolve(repositoryRoot, application.root, shared, "server-runtime.types.ts");
    const exportedType = target && resolveExport(target, imported.name);
    return target === expectedFile && !!exportedType && (ts.isInterfaceDeclaration(exportedType.node) || ts.isTypeAliasDeclaration(exportedType.node));
  }

  return { resolveFunction, staticValue, objectFields, location, identityOfHandler, identityOfFactory, isCanonicalRuntimeType };
}

function createRegistrationWalker({ kind, output, source, location, objectFields, staticValue, identityOfHandler, resolveFunction }: {
  kind: "schedule" | "workers"; output: Output;
  source: ReturnType<typeof createRuntimeSourceResolver>["source"];
  location: ReturnType<typeof createRuntimeValueResolver>["location"];
  objectFields: ReturnType<typeof createRuntimeValueResolver>["objectFields"];
  staticValue: ReturnType<typeof createRuntimeValueResolver>["staticValue"];
  identityOfHandler: ReturnType<typeof createRuntimeValueResolver>["identityOfHandler"];
  resolveFunction: ReturnType<typeof createRuntimeValueResolver>["resolveFunction"];
}) {
  const activeFunctions = new Set<string>();
  const registrationFacts = new Map<string, Registration>();
  function walkFunction(fn: Binding, receiver: string | null, uncertain = false, entryOwned = false) {
    const identity = `${fn.file}:${fn.node.pos}:${receiver ?? ""}:${uncertain}:${entryOwned}`;
    if (activeFunctions.has(identity)) {
      output.incomplete.push({ ...location(fn.file, fn.node), fields: ["reachability"],
        reason: "Recursive registration setup prevents a complete static call count." });
      if (entryOwned) output.entryConditional = true;
      return;
    }
    const fileRecord = source(fn.file);
    if (!fileRecord || fileRecord.failed || !fn.node.body) return;
    activeFunctions.add(identity);
    const receiverAliases = new Set(receiver ? [receiver] : []);
    function recordRegistration(call: ts.CallExpression, branchUncertain: boolean) {
    const object = objectFields(fn.file, call.arguments[0]);
    const fields = object?.properties ?? new Map<string, ts.Expression>();
    const value = (name: string, from = fn.file): Value => object?.complete && fields.has(name)
      ? staticValue(from, fields.get(name)) : { known: false };
    const id = value("id");
    const handlerIdentity = identityOfHandler(fn.file, fields.get("handler"));
    const handler = handlerIdentity.status === "resolved" ? { path: handlerIdentity.path, export: handlerIdentity.export } : null;
    const row: Registration = { ...location(fn.file, call), id: id.known ? id.value : null, handler, handlerResolution: handlerIdentity.status,
      conditional: branchUncertain, reachable: false, inConfiguredEntry: entryOwned };
    if (kind === "schedule") {
      const scheduleNode = object?.complete ? fields.get("schedule") : null;
      const scheduleFields = objectFields(fn.file, scheduleNode);
      if (scheduleFields?.complete) {
        row.schedule = {};
        for (const [field, expression] of scheduleFields.properties) {
          const scheduleValue = staticValue(fn.file, expression);
          row.schedule[field] = scheduleValue.known ? scheduleValue.value : null;
        }
        if (!Object.keys(row.schedule).length) row.schedule = null;
      } else {
        const schedule = value("schedule");
        row.schedule = schedule.known && schedule.value && typeof schedule.value === "object" ? schedule.value : null;
        if (scheduleFields && !scheduleFields.complete) row.scheduleKnown = false;
      }
    } else {
      const queue = value("queue");
      row.queue = queue.known ? queue.value : null;
    }
    if (branchUncertain) {
      if (entryOwned) output.entryConditional = true;
      output.incomplete.push({ ...location(fn.file, call), fields: ["reachability"], reason: "The registration is inside a conditional branch, so execution is not proven." });
    }
    const registrationKey = `${row.path}:${row.line}:${row.column}`;
    if (registrationFacts.has(registrationKey)) {
      registrationFacts.get(registrationKey)!.invocations! += 1;
    } else {
      row.invocations = 1;
      registrationFacts.set(registrationKey, row);
      output.registrations.push(row);
    }
    const incompleteFields = [];
    if (!id.known) incompleteFields.push("id");
    if (!handler) incompleteFields.push("handler");
    if (kind === "schedule" && !row.schedule) incompleteFields.push("schedule");
    if (kind === "schedule" && row.scheduleKnown === false) incompleteFields.push("schedule");
    if (kind === "schedule" && row.schedule && Object.values(row.schedule).some((item) => item === null)) {
      for (const [field, fieldValue] of Object.entries(row.schedule)) if (fieldValue === null) incompleteFields.push(field);
    }
    if (kind === "workers" && !row.queue) incompleteFields.push("queue");
    if (incompleteFields.length) output.incomplete.push({ ...location(fn.file, call), fields: [...new Set(incompleteFields)],
      reason: "The registration contains dynamic or unresolved values." });
    }
    function walk(node: ts.Node, scopeReceiver = receiver, branchUncertain = uncertain) {
      if (!node) return;
      if (conditionalFlow(node)) branchUncertain = true;
      if (ts.isCallExpression(node)) {
        const call = node;
        const callee = unwrap(call.expression);
        let registration = false;
        let receiverNode;
        if (callee && ts.isPropertyAccessExpression(callee)) {
          const method = callee.name.text;
          const expected = kind === "schedule" ? "schedule" : "register";
          if (method === expected) receiverNode = unwrap(callee.expression);
        }
        if (receiverNode && ts.isIdentifier(receiverNode) && receiverAliases.has(receiverNode.text)) {
          registration = true;
          recordRegistration(call, branchUncertain);
        }

        if (!registration) {
          const called = resolveFunction(fn.file, callee);
          if (called) {
            let passedReceiver = null;
            if (called.node.parameters?.length && call.arguments.length) {
              const argument = unwrap(call.arguments[0]);
              if (argument && ts.isIdentifier(argument) && argument.text === scopeReceiver) {
                const name = called.node.parameters[0].name;
                passedReceiver = ts.isIdentifier(name) ? name.text : null;
              }
            }
            walkFunction(called, passedReceiver ?? scopeReceiver, branchUncertain, entryOwned);
          } else if (callee && ts.isPropertyAccessExpression(callee) && callee.name.text === "forEach") {
            // Iteration callbacks may perform registrations but their execution count is data-dependent.
            if (entryOwned) output.entryConditional = true;
            for (const arg of call.arguments) if (ts.isFunctionLike(unwrap(arg))) walkFunction({ file: fn.file, node: unwrap(arg) }, scopeReceiver, true, entryOwned);
          }
        }
      }
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
        const initializer = unwrap(node.initializer);
        if (initializer && ts.isIdentifier(initializer) && receiverAliases.has(initializer.text)) receiverAliases.add(node.name.text);
      }
      if (ts.isFunctionLike(node) && node !== fn.node) return;
      ts.forEachChild(node, (child) => walk(child, scopeReceiver, branchUncertain));
    }
    walk(fn.node.body);
    activeFunctions.delete(identity);
  }

  return walkFunction;
}

/** Collect bounded schedule and worker registration facts without executing application code. */
export function collectServerRuntimeFactsWith(useResolveModuleSpecifier: typeof resolveModuleSpecifier, { root, files, application: input, graph, settings = {} }: Inputs = {}): { schedule: Output; workers: Output; errors: { path: string; message: string; }[]; } {
  const result: { schedule: Output; workers: Output; errors: { path: string; message: string }[] } = {
    schedule: { entry: "unknown", entryConditional: false, startup: "missing", startupCalls: 0, registrations: [], incomplete: [] },
    workers: { entry: "unknown", entryConditional: false, startup: "missing", startupCalls: 0, registrations: [], incomplete: [], adapterBindings: [] },
    errors: [],
  };
  if (typeof root !== "string" || !Array.isArray(files) || !input?.architecture) {
    result.errors.push({ path: "", message: "A repository root, file path list and resolved application are required." });
    return result;
  }

  const application = input;
  const sourceFiles = files;
  const repositoryRoot = path.resolve(root);
  const resolver = createRuntimeSourceResolver({
    repositoryRoot, graph, settings, useResolveModuleSpecifier, errors: result.errors,
  });
  const { relative, source, moduleInfo, resolveExport } = resolver;
  const { resolveFunction, staticValue, objectFields, location, identityOfHandler, identityOfFactory, isCanonicalRuntimeType } =
    createRuntimeValueResolver({ application, repositoryRoot, resolver });

  function inspect(kind: "schedule" | "workers", config: ServerArchitectureConfig["schedule" | "workers"]) {
    const output = result[kind];
    const bootstrapFile = config ? path.resolve(repositoryRoot, application.root, config.bootstrap.file) : null;
    const bootstrap = bootstrapFile ? moduleInfo(bootstrapFile) : null;
    const bootstrapFunction = config && bootstrap && config.bootstrap.export
      ? resolveExport(bootstrapFile!, config.bootstrap.export)
      : null;
    const entryFile = config ? path.resolve(repositoryRoot, application.root, config.entry.file) : null;
    const entryFunction = entryFile && config ? resolveExport(entryFile, config.entry.export) : null;
    if (!entryFunction) {
      output.entry = "unknown";
      if (config) {
        output.startup = "unknown";
        output.incomplete.push({ path: relative(entryFile!), line: 1, column: 1, fields: ["entry"], reason: "Configured registration entry could not be resolved." });
      }
    } else {
      output.entry = "verified";
    }
    const entryParameter = entryFunction?.node.parameters?.[0]?.name;
    const receiverName = entryParameter && ts.isIdentifier(entryParameter) ? entryParameter.text : null;
    if (config && entryFunction && !receiverName) {
      output.startup = "unknown";
      output.incomplete.push({ ...location(entryFunction.file, entryFunction.node), fields: ["receiver"], reason: "The configured registration entry must receive a named runtime interface parameter." });
    }

    const walkFunction = createRegistrationWalker({ kind, output, source, location, objectFields, staticValue, identityOfHandler, resolveFunction });

    // Analyze the declared registration entry even when bootstrap has not wired it in.
    if (config && entryFunction && receiverName) walkFunction(entryFunction, receiverName, false, true);

    // Find registrations owned by other application files through their explicit runtime port type.
    const expectedType = kind === "schedule" ? "Scheduler" : "WorkerRegistry";
    for (const candidate of sourceFiles) {
      if (typeof candidate !== "string") continue;
      const file = path.resolve(repositoryRoot, candidate);
      const filePath = relative(file);
      if (application.root !== "." && !(filePath === application.root || filePath.startsWith(`${application.root}/`))) continue;
      const record = source(file);
      if (!record || record.failed) continue;
      function findTypedFunctions(node: ts.Node) {
        if (ts.isFunctionLike(node) && node.parameters?.length) {
          const parameter = node.parameters[0];
          const annotation = parameter.type;
          const receiver = parameter.name && ts.isIdentifier(parameter.name) ? parameter.name.text : null;
          if (receiver && isCanonicalRuntimeType(file, annotation, expectedType) &&
            !(entryFunction && file === entryFunction.file && node.pos === entryFunction.node.pos)) {
            walkFunction({ file, node }, receiver);
            return;
          }
        }
        ts.forEachChild(node, findTypedFunctions);
      }
      findTypedFunctions(record.parsed);
    }

    if (!config || !bootstrap || !entryFunction || !receiverName) {
      if (config) output.startup = "unknown";
      return;
    }
    if (config.bootstrap.export && !bootstrapFunction) {
      output.startup = "unknown";
      return;
    }

    // The exported registration entry must be reached through a direct call from bootstrap.
    // walkFunction above records calls, while this targeted walk confirms that call and follows
    // the configured entry with the supplied runtime receiver.
    const bootstrapRoot = config.bootstrap.export ? bootstrapFunction : { file: bootstrapFile!, node: { body: bootstrap.record.parsed, pos: 0 } };
    let foundCalls = 0;
    let callUncertain = false;
    let callMissingRuntime = false;
    let recursiveBootstrap = false;
    const activeBootstrapFunctions = new Set<string>();
    function findEntryCalls(fn: { file: string; node: { pos: number; body?: ts.Node } }, uncertain = false) {
      const id = `${fn.file}:${fn.node.pos}:${uncertain}`;
      if (activeBootstrapFunctions.has(id)) { recursiveBootstrap = true; return; }
      const record = source(fn.file);
      if (!record || record.failed) return;
      activeBootstrapFunctions.add(id);
      function visit(node: ts.Node | undefined, branch = uncertain) {
        if (!node) return;
        if (conditionalFlow(node)) branch = true;
        if (ts.isCallExpression(node)) {
          const callee = unwrap(node.expression);
          const resolved = resolveFunction(fn.file, callee);
          if (resolved && entryFunction && resolved.file === entryFunction.file && resolved.node.pos === entryFunction.node.pos) {
            foundCalls += 1;
            callUncertain ||= branch;
            callMissingRuntime ||= node.arguments.length === 0;
            if (kind === "workers") {
              const adapterIdentity = identityOfFactory(fn.file, node.arguments[0]);
              output.adapterBindings!.push({ ...location(fn.file, node), adapter: adapterIdentity.status === "resolved"
                ? { path: adapterIdentity.path, export: adapterIdentity.export } : null, adapterResolution: adapterIdentity.status });
            }
          } else if (resolved) findEntryCalls(resolved, branch);
          else for (const argument of node.arguments) {
            const callback = unwrap(argument);
            if (ts.isArrowFunction(callback) || ts.isFunctionExpression(callback)) {
              findEntryCalls({ file: fn.file, node: callback }, true);
            }
          }
        }
        if (ts.isFunctionLike(node) && node !== fn.node) return;
        ts.forEachChild(node, (child) => visit(child, branch));
      }
      visit(fn.node.body);
      activeBootstrapFunctions.delete(id);
    }
    if (bootstrapRoot) findEntryCalls(bootstrapRoot);
    output.startupCalls = foundCalls;
    output.startup = foundCalls === 0 ? "missing" : callUncertain || callMissingRuntime || recursiveBootstrap ? "unknown" : "verified";
    for (const registration of output.registrations) {
      if (!registration.inConfiguredEntry) continue;
      registration.reachable = registration.conditional || output.startup === "unknown"
        ? "unknown" : output.startup === "verified" ? true : false;
    }
  }

  inspect("schedule", application.architecture.schedule);
  inspect("workers", application.architecture.workers);
  // Recognize a narrow class of hand-written recurring clocks independently of
  // the configured Scheduler interface. Keep these facts separate from jobs:
  // they establish ownership (003/007), not a declared timing contract.
  const configuredScheduleEntry = application.architecture.schedule?.entry?.file
    ? path.posix.normalize(path.posix.join(application.root === "." ? "" : application.root,
      application.architecture.schedule.entry.file)) : null;
  for (const candidate of sourceFiles) {
    if (typeof candidate !== "string") continue;
    const file = path.resolve(repositoryRoot, candidate);
    const filePath = relative(file);
    if (application.root !== "." && !filePath.startsWith(`${application.root}/`)) continue;
    const record = source(file);
    if (!record || record.failed) continue;
    function findRecurringClock(node: ts.Node) {
      if (recurringClockCall(node)) {
        const callback = unwrap(node.arguments[0]);
        const declaration = ts.isVariableDeclaration(node.parent) && unwrap(node.parent.initializer) === node
          ? node.parent : null;
        const handle = declaration && ts.isIdentifier(declaration.name) ? declaration.name.text : null;
        let owner = node.parent;
        while (owner && !ts.isFunctionLike(owner)) owner = owner.parent;
        if (hasLifecycleStop(owner, handle) && invokesRecurringCallbackWork(callback)) {
          result.schedule.registrations.push({ ...location(file, node), id: null,
            handler: null, handlerResolution: "unknown", schedule: null, conditional: false,
            reachable: "unknown", inConfiguredEntry: filePath === configuredScheduleEntry,
            customRecurringClock: true, invocations: 1 });
        }
      }
      ts.forEachChild(node, findRecurringClock);
    }
    findRecurringClock(record.parsed);
  }
  return result;
}
