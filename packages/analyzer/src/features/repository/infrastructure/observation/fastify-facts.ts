import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import ts from "typescript";

import type { RepositoryOwner } from "#src/features/architecture/index.js";
import { joinFastifyUrl as joinUrl, resolveServerLocation } from "#src/features/architecture/index.js";
import { isConfiguredAliasSpecifier } from "#src/features/repository/domain/module-specifier-contract.js";
import type { resolveModuleSpecifier } from "#src/features/repository/infrastructure/observation/module-specifier-resolver.js";

interface Entry { file: string; export: string }
interface Unit { id: string; path: string; owner?: RepositoryOwner }
interface Application {
  id: string; workspaceId?: string; root: string; roles?: object; owner?: RepositoryOwner;
  units?: readonly Unit[];
  architecture?: { fastify?: { entry?: Entry }; directories?: { units?: string; plugins?: string } };
}
interface Options {
  root?: string; files?: readonly string[]; application?: Application; settings?: { root?: string; alias?: string; resolverContext?: object };
  graph?: { edges?: readonly { host?: string | null; status?: string; sourceTarget?: string | null; path: string;
    specifier?: string | null; toWorkspaceId?: string | null }[] };
  entry?: Entry; includeInputs?: boolean; entryOnly?: boolean; bootstrap?: string;
}
interface Site { path: string; line: number; column: number; reachable: boolean }
interface Route extends Site {
  method: string; url: string; synthetic?: boolean; handlerReturnsSwagger?: boolean;
  schema: Record<string, unknown>; owner: RepositoryOwner;
}
interface Registration extends Site {
  target: string; implementationTarget?: string; prefix: string | null; scope: string; prefixKnown: boolean;
}
interface Lifecycle extends Site { kind: "signal" | "listen"; signal?: string }
interface PluginOptions extends Site {
  plugin: string; scope: string; conditionallyReachable?: boolean;
  options: unknown; optionsKnown: boolean; optionsUnknownFields: string[];
}
interface CorsGuard extends Site { scope: string; origin: unknown; originKnown: boolean; statusCode: number }
interface Logging extends Site { scope: string; logger: unknown; loggerKnown: boolean; loggerUnknownFields: string[] }
interface Incomplete extends Site { reason: string; ruleIds: string[]; registrationScope?: string }
interface Facts {
  routes: Route[]; registrations: Registration[]; lifecycle: Lifecycle[]; options: PluginOptions[];
  corsGuards: CorsGuard[]; logging: Logging[]; unknown: Incomplete[];
  errors: { path: string; line?: number; column?: number; message: string }[];
  entryObserved?: boolean; inputs?: { path: string; fingerprint: string | null }[];
}
interface Source { source: ts.SourceFile; file: string; text: string; fingerprint?: string }
interface Imported { specifier: string; name: string; typeOnly: boolean; namespace?: boolean }
type Exported = { kind: "local"; name: string } | { kind: "expression"; node: ts.Node } |
  { kind: "reexport"; name: string; specifier: string };
interface ModuleInfo {
  file: string; record: Source; imports: Map<string, Imported>; declarations: Map<string, ts.Node>;
  exports: Map<string, Exported>; starExports: { kind: "star"; specifier: string }[];
}
interface SymbolInfo { file: string; name: string; node?: ts.Node; kind?: "fastify-import" }
type Resolution = { status: "resolved"; value: SymbolInfo } | { status: "missing" | "unknown" };
type Value = { known: boolean; value?: unknown; unknownFields?: string[] };
type Property = { found: true; known: true; node: ts.Node; state: State } |
  { found: false; known: boolean; node?: never; state?: never } |
  { found: true; known: false; node?: never; state?: never };
type Prefix = { known: true; value: string } | { known: false; value?: never };
type FunctionNode = ts.FunctionDeclaration | ts.ArrowFunction | ts.FunctionExpression;
interface Plugin {
  file: string; node: FunctionNode; name: string; registrationTarget?: string | null;
  unresolvedExport?: false; state?: State; isFastifyPlugin?: boolean;
}
type FunctionTarget = Plugin | { unresolvedExport: true; file: string; name: string; node?: never };
interface Instance {
  kind: "instance"; scope: string; schemas: Map<string, unknown>;
  fastifyRootId?: string; exposeHeadRoutes?: boolean | null;
}
type Unresolved = { kind: "unresolved-instance"; file: string; reason?: string; name?: string };
type Binding = Instance | Unresolved | (Plugin & { kind: "plugin" }) |
  { kind: "fastify-type"; name: string } |
  { kind: "unknown" | "fastify-factory" | "fastify-namespace" | "fastify-dynamic-factory" | "fastify-dynamic-namespace"; file?: string } |
  { kind: "value"; node: ts.Node; env: Environment; file: string } |
  { kind: "static-value"; value: unknown } |
  { kind: "method"; method: string; instance: Instance | Unresolved } |
  { kind: "declaration"; node: ts.Node; file: string; env?: Environment } |
  { kind: "import-function"; specifier: string; file: string | null; name: string } |
  (Imported & { kind: "import"; file: string });
interface Context {
  scope: string; prefix: string; prefixKnown: boolean; registrationId: string; staticIteration?: string;
  schemas: Map<string, unknown>; roots: Set<Instance>; isEntry: boolean; reachable: boolean;
  conditional?: boolean; bootstrapFactory?: FunctionNode | null;
}
interface State {
  file: string; env: Environment; scope: string; context: Context;
  functionNode?: FunctionNode; factoryReturnSeen?: Set<string>;
}
type Completion = "exit" | "conditional-exit" | undefined;

const SOURCE_EXTENSIONS = new Set([".cjs", ".cts", ".js", ".jsx", ".mjs", ".mts", ".ts", ".tsx"]);
const ROUTE_SCHEMA_RULES: Record<string, string[]> = {
  body: ["HTTP-002"],
  params: ["HTTP-003"],
  querystring: ["HTTP-004"],
  response: ["HTTP-005", "HTTP-006"],
};
const ALL_SCHEMA_RULES = Object.values(ROUTE_SCHEMA_RULES).flat();
const routeMethods = new Set(["get", "post", "put", "patch", "delete", "head", "options", "trace", "all"]);
const slash = (value: string) => value.split(path.sep).join("/");
const identifier = (node: ts.Node | undefined) => node && ts.isIdentifier(node) ? node.text : null;

function unwrap(node: ts.Node): ts.Node;
function unwrap(node: ts.Node | undefined | null): ts.Node | undefined | null;
function unwrap(node: ts.Node | undefined | null) {
  while (node && (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isTypeAssertionExpression(node) ||
    ts.isSatisfiesExpression(node) || ts.isNonNullExpression(node)) ) node = node.expression;
  return node;
}

function propertyName(node: ts.Node | undefined) {
  if (!node) return null;
  if (ts.isIdentifier(node) || ts.isStringLiteral(node) || ts.isNumericLiteral(node)) return node.text;
  if (ts.isComputedPropertyName(node) && ts.isStringLiteral(node.expression)) return node.expression.text;
  return null;
}

function declarationName(node: ts.Node) {
  if (ts.isVariableDeclaration(node) || ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) return identifier(node.name);
  return null;
}

class Environment {
  readonly values = new Map<string, Binding>();
  readonly parent: Environment | null;
  readonly scope: string | null;

  constructor(parent: Environment | null = null, scope: string | null = null) {
    this.parent = parent;
    this.scope = scope;
  }

  set(name: string, value: Binding) { if (name) this.values.set(name, value); }

  get(name: string): Binding | undefined {
    if (!name) return undefined;
    if (this.values.has(name)) return this.values.get(name);
    return this.parent?.get(name);
  }
}

/** Collect bounded Fastify syntax facts without executing application code. */
export function collectFastifyFactsWith(useResolveModuleSpecifier: typeof resolveModuleSpecifier, { root, files, application: input, graph, settings = {}, includeInputs = false,
  entry = input?.architecture?.fastify?.entry, entryOnly = false, bootstrap }: Options = {}): Facts {
  const routes: Route[] = [];
  const registrations: Registration[] = [];
  const lifecycle: Lifecycle[] = [];
  const optionRegistrations: PluginOptions[] = [];
  const corsGuards: CorsGuard[] = [];
  const loggingConfigurations: Logging[] = [];
  const unknown: Incomplete[] = [];
  const errors: { path: string; line?: number; column?: number; message: string }[] = [];
  if (typeof root !== "string" || !Array.isArray(files) || !input || typeof input !== "object") {
    return { routes, registrations, lifecycle, options: optionRegistrations, corsGuards, logging: loggingConfigurations,
      unknown, errors: [{ path: "", message: "A repository root, file path array, and resolved application are required." }] };
  }

  const application = input;
  const repositoryRoot = path.resolve(root);
  const knownFiles = new Set<string>();
  const sourceCache = new Map<string, Source | null>();
  const jsonCache = new Map<string, { fingerprint: string | null; result: Value }>();
  const moduleCache = new Map<string, ModuleInfo>();
  const parseFailed = new Set<string>();
  const visitedPlugins = new Set<string>();
  const activePlugins = new Set<string>();
  const activeHelpers = new Set<string>();
  const unknownKeys = new Set<string>();
  const routeKeys = new Set<string>();
  const manualHeadRoutes = new Set<string>();
  const registrationKeys = new Set<string>();
  const optionKeys = new Set<string>();
  const lifecycleKeys = new Set<string>();
  const loggingKeys = new Set<string>();
  let bootstrapObserved = false;
  const workspaceImports = new Map<string, Set<string>>();
  for (const edge of graph?.edges ?? []) {
    if (edge.host !== "node" || edge.status !== "resolved" || !edge.toWorkspaceId || !edge.sourceTarget) continue;
    const key = JSON.stringify([edge.path, edge.specifier]);
    if (!workspaceImports.has(key)) workspaceImports.set(key, new Set<string>());
    workspaceImports.get(key)!.add(edge.sourceTarget);
  }

  const relative = (file: string) => slash(path.relative(repositoryRoot, path.resolve(file)));
  const emitUnknown = (file: string, node: ts.Node | null, reason: string, ruleIds: string[], reachable = true, registrationScope?: string) => {
    const start = node?.getStart?.(sourceCache.get(file)?.source) ?? node?.pos ?? 0;
    const location = node?.getSourceFile?.() ?? sourceCache.get(file)?.source;
    const { line, character } = location?.getLineAndCharacterOfPosition(start) ?? { line: 0, character: 0 };
    const row = { path: relative(file), line: line + 1, column: character + 1, reason,
      ruleIds: [...new Set(ruleIds)], reachable, ...(registrationScope ? { registrationScope } : {}) };
    const key = `${row.path}:${row.line}:${row.column}:${row.ruleIds.join(",")}:${reason}:${reachable}:${registrationScope ?? ""}`;
    if (!unknownKeys.has(key)) { unknownKeys.add(key); unknown.push(row); }
  };

  const emitEntryUnknown = (reason: string) => {
    const row = { path: application.root ?? "", line: 1, column: 1, reason,
      ruleIds: ["HTTP-007", "HTTP-008"], reachable: true };
    const key = `${row.path}:1:1:${row.ruleIds.join(",")}:${reason}`;
    if (!unknownKeys.has(key)) { unknownKeys.add(key); unknown.push(row); }
  };

  function loadSource(file: string, requestedBy = file) {
    const absolute = path.resolve(file);
    const ext = path.extname(absolute).toLowerCase();
    if (!SOURCE_EXTENSIONS.has(ext)) return null;
    if (sourceCache.has(absolute)) return sourceCache.get(absolute);
    try {
      const bytes = fs.readFileSync(absolute);
      const text = bytes.toString("utf8");
      const scriptKind = ext === ".tsx" ? ts.ScriptKind.TSX : ext === ".jsx" ? ts.ScriptKind.JSX
        : [".ts", ".mts", ".cts"].includes(ext) ? ts.ScriptKind.TS : ts.ScriptKind.JS;
      const source = ts.createSourceFile(absolute, text, ts.ScriptTarget.Latest, true, scriptKind);
      const record = { file: absolute, source, text,
        ...(includeInputs ? { fingerprint: `sha256:${createHash("sha256").update(bytes).digest("hex")}` } : {}) };
      sourceCache.set(absolute, record);
      for (const diagnostic of (source as ts.SourceFile & { parseDiagnostics?: ts.Diagnostic[] }).parseDiagnostics ?? []) {
        parseFailed.add(absolute);
        const pos = diagnostic.start ?? 0;
        const { line, character } = source.getLineAndCharacterOfPosition(pos);
        errors.push({ path: relative(absolute), line: line + 1, column: character + 1,
          message: ts.flattenDiagnosticMessageText(diagnostic.messageText, " ") });
      }
      return record;
    } catch (error) {
      const row = { path: relative(absolute), message: `Could not read Fastify source: ${error instanceof Error ? error.message : String(error)}` };
      errors.push(row);
      if (requestedBy !== absolute) emitUnknown(requestedBy, null, `Imported source ${relative(absolute)} could not be read.`, ["HTTP-008"]);
      sourceCache.set(absolute, null);
      return null;
    }
  }

  function importTarget(importer: string, specifier: string) {
    const observed = workspaceImports.get(JSON.stringify([relative(importer), specifier]));
    if (observed && observed.size > 1) return null;
    const result = observed ? null
      : useResolveModuleSpecifier({ importerPath: importer, specifier, settings: { ...settings, root: repositoryRoot } as NonNullable<Parameters<typeof resolveModuleSpecifier>[0]>["settings"], cwd: repositoryRoot });
    const source = observed?.values().next().value ?? (result?.kind !== "package" ? result?.target : null);
    if (!source) return null;
    const target = path.resolve(repositoryRoot, source);
    return target.startsWith(`${repositoryRoot}${path.sep}`) ? target : null;
  }

  function readJsonImport(file: string) {
    if (!jsonCache.has(file)) {
      let fingerprint = null;
      let result: Value = { known: false };
      try {
        const bytes = fs.readFileSync(file);
        if (includeInputs) fingerprint = `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
        result = { known: true, value: JSON.parse(bytes.toString("utf8")) };
      } catch {
        // An unavailable or invalid JSON import cannot establish schema evidence.
      }
      jsonCache.set(file, { fingerprint, result });
    }
    return jsonCache.get(file)!.result;
  }

  function moduleInfo(file: string) {
    const absolute = path.resolve(file);
    if (moduleCache.has(absolute)) return moduleCache.get(absolute);
    const record = loadSource(absolute);
    if (!record || parseFailed.has(absolute)) return null;
    const imports = new Map<string, Imported>();
    const declarations = new Map<string, ts.Node>();
    const exports = new Map<string, Exported>();
    const starExports: ModuleInfo["starExports"] = [];
    const module: ModuleInfo = { file: absolute, record, imports, declarations, exports, starExports };
    moduleCache.set(absolute, module);

    for (const statement of record.source.statements) {
      if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)) {
        const specifier = statement.moduleSpecifier.text;
        const clause = statement.importClause;
        if (!clause) continue;
        if (clause.name) imports.set(clause.name.text, { specifier, name: "default", typeOnly: clause.isTypeOnly });
        if (clause.namedBindings && ts.isNamespaceImport(clause.namedBindings)) {
          imports.set(clause.namedBindings.name.text, { specifier, name: "*", namespace: true, typeOnly: clause.isTypeOnly });
        } else if (clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
          for (const item of clause.namedBindings.elements) imports.set(item.name.text,
            { specifier, name: (item.propertyName ?? item.name).text, typeOnly: clause.isTypeOnly || item.isTypeOnly });
        }
      }
      const declaration = ts.isVariableStatement(statement) ? statement.declarationList.declarations
        : [statement].filter((node) => ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node));
      for (const node of declaration) {
        const name = declarationName(node);
        if (name) declarations.set(name, node);
      }
      if (ts.isExportDeclaration(statement)) {
        const from = statement.moduleSpecifier && ts.isStringLiteral(statement.moduleSpecifier) ? statement.moduleSpecifier.text : null;
        if (!statement.exportClause && from) starExports.push({ kind: "star", specifier: from });
        else if (statement.exportClause && ts.isNamedExports(statement.exportClause)) {
          for (const item of statement.exportClause.elements) exports.set(item.name.text,
            from ? { kind: "reexport", specifier: from, name: (item.propertyName ?? item.name).text }
              : { kind: "local", name: (item.propertyName ?? item.name).text });
        }
      }
      const mods = ts.canHaveModifiers(statement) ? statement.modifiers ?? [] : [];
      const isExported = mods.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword);
      const isDefault = mods.some((modifier) => modifier.kind === ts.SyntaxKind.DefaultKeyword);
      if (isExported) {
        if (ts.isVariableStatement(statement)) for (const node of statement.declarationList.declarations) {
          const name = declarationName(node);
          if (name) exports.set(isDefault ? "default" : name, { kind: "local", name });
        } else if ((ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) && statement.name) {
          exports.set(isDefault ? "default" : statement.name.text, { kind: "local", name: statement.name.text });
        }
      }
      if (ts.isExportAssignment(statement) && !statement.isExportEquals) exports.set("default", { kind: "expression", node: statement.expression });
    }
    return module;
  }

  function resolveLocal(file: string, name: string, seen = new Set<string>()) {
    const result = resolveLocalResult(file, name, seen);
    return result.status === "resolved" ? result.value : null;
  }

  function resolveLocalResult(file: string, name: string, seen = new Set<string>()): Resolution {
    const absolute = path.resolve(file);
    const key = `${absolute}:${name}`;
    if (seen.has(key)) return { status: "unknown" };
    const next = new Set(seen).add(key);
    const module = moduleInfo(absolute);
    if (!module) return { status: "unknown" };
    if (module.declarations.has(name)) {
      return { status: "resolved", value: { file: module.file, node: module.declarations.get(name), name } };
    }
    const imported = module.imports.get(name);
    if (!imported) return { status: "missing" };
    if (imported.specifier === "fastify" && imported.name !== "*") {
      return { status: "resolved", value: { kind: "fastify-import", file: module.file, name: imported.name } };
    }
    const target = importTarget(absolute, imported.specifier);
    return target ? resolveExportResult(target, imported.name, next) : { status: "unknown" };
  }

  function exportIdentity(value: SymbolInfo) {
    return `${path.resolve(value.file)}:${value.name ?? ""}:${value.node?.pos ?? ""}:${value.kind ?? ""}`;
  }

  function resolveExportResult(file: string, name: string, seen = new Set<string>()): Resolution {
    const key = `${path.resolve(file)}:export:${name}`;
    if (seen.has(key)) return { status: "unknown" };
    const next = new Set(seen).add(key);
    const module = moduleInfo(file);
    if (!module) return { status: "unknown" };
    const exported = module.exports.get(name);
    if (exported?.kind === "local") return resolveLocalResult(file, exported.name, next);
    if (exported?.kind === "expression") return { status: "resolved", value: { file: module.file, node: exported.node, name: "default" } };
    if (exported?.kind === "reexport") {
      const target = importTarget(file, exported.specifier);
      return target ? resolveExportResult(target, exported.name, next) : { status: "unknown" };
    }

    // ECMAScript export-star declarations never forward a module's default export.
    if (name === "default") return { status: "missing" };
    if (!module.starExports.length) return { status: "missing" };
    const matches = new Map<string, SymbolInfo>();
    let uncertain = false;
    for (const star of module.starExports) {
      const target = importTarget(file, star.specifier);
      if (!target) {
        uncertain = true;
        continue;
      }
      const result = resolveExportResult(target, name, next);
      if (result.status === "resolved") matches.set(exportIdentity(result.value), result.value);
      else if (result.status === "unknown") uncertain = true;
    }
    if (matches.size > 1 || uncertain) return { status: "unknown" };
    if (matches.size === 1) return { status: "resolved", value: matches.values().next().value! };
    return { status: "missing" };
  }

  function resolveExport(file: string, name: string, seen = new Set<string>()) {
    const result = resolveExportResult(file, name, seen);
    return result.status === "resolved" ? result.value : null;
  }

  function moduleEnvironment(file: string, parent: Environment | null = null) {
    const module = moduleInfo(file);
    const env = new Environment(parent, relative(file));
    if (!module) return env;
    for (const [name, imported] of module.imports) {
      if (imported.specifier === "fastify") {
        env.set(name, imported.namespace ? { kind: "fastify-namespace" } :
          imported.name === "default" || imported.name === "fastify" ? { kind: "fastify-factory" } : { kind: "fastify-type", name: imported.name });
      } else env.set(name, { kind: "import", file: module.file, name: imported.name, specifier: imported.specifier, typeOnly: imported.typeOnly });
    }
    for (const [name, node] of module.declarations) env.set(name, { kind: "declaration", file: module.file, node });
    return env;
  }

  function localTypeImport(name: string, state: State) {
    const direct = state.env.get(name);
    if (direct?.kind === "fastify-type") return direct.name;
    if (direct?.kind === "import" && direct.specifier === "fastify") return direct.name;
    return null;
  }

  function fastifyType(type: ts.TypeNode | undefined, expected: string[], state: State, seen = new Set<string>()): boolean {
    if (!type) return false;
    if (ts.isParenthesizedTypeNode(type)) return fastifyType(type.type, expected, state, seen);
    if (ts.isIntersectionTypeNode(type) || ts.isUnionTypeNode(type)) return type.types.some((item) => fastifyType(item, expected, state, seen));
    if (!ts.isTypeReferenceNode(type)) return false;
    const name = ts.isIdentifier(type.typeName) ? type.typeName.text
      : ts.isQualifiedName(type.typeName) ? type.typeName.right.text : null;
    if (!name) return false;
    const imported = localTypeImport(name, state);
    if (imported && expected.includes(imported)) return true;
    const local = resolveLocal(state.file, name);
    if (!local?.node || !ts.isTypeAliasDeclaration(local.node)) return false;
    const key = `${local.file}:${name}`;
    if (seen.has(key)) return false;
    return fastifyType(local.node.type, expected, { ...state, file: local.file, env: moduleEnvironment(local.file) }, new Set(seen).add(key));
  }

  function staticValue(node: ts.Node | null | undefined, state: State, seen = new Set<string>()): Value {
    node = unwrap(node);
    if (!node) return { known: false };
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return { known: true, value: node.text };
    if (ts.isTemplateExpression(node)) {
      let value = node.head.text;
      for (const span of node.templateSpans) {
        const part = staticValue(span.expression, state, seen);
        if (!part.known || (typeof part.value === "object" && part.value !== null)) return { known: false };
        value += String(part.value) + span.literal.text;
      }
      return { known: true, value };
    }
    if (ts.isPropertyAccessExpression(node)) {
      if (ts.isIdentifier(node.expression) && node.expression.text === "Number" &&
          state.env.get("Number") === undefined && node.name.text === "MAX_SAFE_INTEGER") {
        return { known: true, value: Number.MAX_SAFE_INTEGER };
      }
      const key = `${state.file}:property:${node.pos}:${node.end}`;
      if (seen.has(key)) return { known: false };
      const next = new Set(seen).add(key);
      const property = propertyExpression(node.expression, node.name.text, state, next);
      if (property.node) return staticValue(property.node, property.state, next);
      const object = staticValue(node.expression, state, next);
      return object.known && object.value && typeof object.value === "object" && Object.hasOwn(object.value, node.name.text)
        ? { known: true, value: Reflect.get(object.value, node.name.text) } : { known: false };
    }
    if (ts.isElementAccessExpression(node)) {
      const object = staticValue(node.expression, state, seen);
      const property = staticValue(node.argumentExpression, state, seen);
      return object.known && object.value && typeof object.value === "object" && property.known &&
        (typeof property.value === "number" || typeof property.value === "string") && Object.hasOwn(object.value, property.value)
        ? { known: true, value: Reflect.get(object.value, property.value) } : { known: false };
    }
    if (ts.isNumericLiteral(node)) return { known: true, value: Number(node.text) };
    if (node.kind === ts.SyntaxKind.TrueKeyword) return { known: true, value: true };
    if (node.kind === ts.SyntaxKind.FalseKeyword) return { known: true, value: false };
    if (node.kind === ts.SyntaxKind.NullKeyword) return { known: true, value: null };
    if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.ExclamationToken) {
      const operand = staticValue(node.operand, state, seen);
      return operand.known ? { known: true, value: !operand.value } : { known: false };
    }
    if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.MinusToken && ts.isNumericLiteral(node.operand)) {
      return { known: true, value: -Number(node.operand.text) };
    }
    if (ts.isArrayLiteralExpression(node)) {
      const value: unknown[] = [];
      for (const item of node.elements) {
        if (ts.isSpreadElement(item)) {
          const expanded = staticValue(item.expression, state, seen);
          if (!expanded.known || !Array.isArray(expanded.value)) return { known: false };
          for (const element of expanded.value) value.push(element);
        } else {
          const itemValue = staticValue(item, state, seen);
          if (!itemValue.known) return { known: false };
          value.push(itemValue.value);
        }
      }
      return { known: true, value };
    }
    if (ts.isObjectLiteralExpression(node)) {
      const value: Record<string, unknown> = {};
      for (const property of node.properties) {
        if (ts.isSpreadAssignment(property)) {
          const spread = staticValue(property.expression, state, seen);
          if (!spread.known || !spread.value || typeof spread.value !== "object" || Array.isArray(spread.value)) return { known: false };
          Object.assign(value, spread.value);
          continue;
        }
        const key = propertyName(property.name);
        if (key === null) return { known: false };
        let item;
        if (ts.isPropertyAssignment(property)) item = staticValue(property.initializer, state, seen);
        else if (ts.isShorthandPropertyAssignment(property)) item = staticValue(property.name, state, seen);
        else return { known: false };
        if (!item.known) return { known: false };
        value[key] = item.value;
      }
      return { known: true, value };
    }
    if (ts.isCallExpression(node)) {
      const key = `${state.file}:static-call:${node.pos}:${node.end}`;
      if (seen.has(key)) return { known: false };
      const next = new Set(seen).add(key);
      const callee = node.expression;
      if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && callee.expression.text === "Object" &&
          state.env.get("Object") === undefined) {
        if (["freeze", "keys"].includes(callee.name.text) && node.arguments.length === 1) {
          const operand = staticValue(node.arguments[0], state, next);
          if (callee.name.text === "freeze") return operand;
          return operand.known && operand.value !== null && typeof operand.value === "object"
            ? { known: true, value: Object.keys(operand.value) } : { known: false };
        }
        if (callee.name.text === "hasOwn" && node.arguments.length === 2) {
          const object = staticValue(node.arguments[0], state, next);
          const property = staticValue(node.arguments[1], state, next);
          return object.known && object.value !== null && typeof object.value === "object" && property.known &&
            (typeof property.value === "number" || typeof property.value === "string")
            ? { known: true, value: Object.hasOwn(object.value, property.value) } : { known: false };
        }
      }
      if (ts.isPropertyAccessExpression(callee) && ["map", "filter"].includes(callee.name.text) && node.arguments.length === 1) {
        const elements = staticValue(callee.expression, state, next);
        const callback = unwrap(node.arguments[0]);
        if (!elements.known || !Array.isArray(elements.value) || !callback ||
            (!ts.isArrowFunction(callback) && !ts.isFunctionExpression(callback)) || callback.asteriskToken ||
            callback.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword) || callback.parameters.length !== 1 ||
            !ts.isIdentifier(callback.parameters[0].name) || callback.parameters[0].initializer ||
            callback.parameters[0].dotDotDotToken) return { known: false };
        const projection = ts.isBlock(callback.body)
          ? callback.body.statements.length === 1 && ts.isReturnStatement(callback.body.statements[0])
            ? callback.body.statements[0].expression : null
          : callback.body;
        if (!projection) return { known: false };
        const values = [];
        for (const element of elements.value) {
          const env = new Environment(state.env, state.scope);
          env.set(callback.parameters[0].name.text, { kind: "static-value", value: element });
          const item = staticValue(projection, { ...state, env }, next);
          if (!item.known) return { known: false };
          if (callee.name.text === "map") values.push(item.value);
          else if (item.value) values.push(element);
        }
        return { known: true, value: values };
      }
      if (node.arguments.some((argument) => ts.isSpreadElement(argument))) return { known: false };
      const fn = functionFromExpression(node.expression, state);
      if (!fn?.node?.body || fn.node.parameters.some((parameter) => !ts.isIdentifier(parameter.name) || parameter.initializer) ||
          fn.node.parameters.length !== node.arguments.length) return { known: false };
      const expression = ts.isBlock(fn.node.body)
        ? fn.node.body.statements.length === 1 && ts.isReturnStatement(fn.node.body.statements[0])
          ? fn.node.body.statements[0].expression : null
        : fn.node.body;
      if (!expression) return { known: false };
      const env = moduleEnvironment(fn.file);
      for (let index = 0; index < fn.node.parameters.length; index += 1) {
        env.set((fn.node.parameters[index].name as ts.Identifier).text, { kind: "value", file: state.file,
          node: node.arguments[index], env: state.env });
      }
      return staticValue(expression, { ...state, file: fn.file, env }, next);
    }
    if (ts.isIdentifier(node)) {
      const binding = state.env.get(node.text);
      if (binding?.kind === "static-value") return { known: true, value: binding.value };
      if (binding?.kind === "value") {
        const key = `${binding.file}:${node.text}:${binding.node.pos}`;
        if (seen.has(key)) return { known: false };
        return staticValue(binding.node, { ...state, file: binding.file, env: binding.env }, new Set(seen).add(key));
      }
      if (binding?.kind === "declaration") {
        const expression = declarationExpression(binding.node);
        if (!expression) return { known: false };
        const key = `${binding.file}:${node.text}:${binding.node.pos}`;
        if (seen.has(key)) return { known: false };
        return staticValue(expression, { ...state, file: binding.file }, new Set(seen).add(key));
      }
      if (binding?.kind === "import") {
        if (binding.name === "default" && !binding.typeOnly && binding.specifier.endsWith(".json")) {
          const file = importTarget(binding.file, binding.specifier);
          if (file && path.extname(file) === ".json") return readJsonImport(file);
        }
        const resolved = importedSymbol(binding);
        if (!resolved) return { known: false };
        const key = `${resolved.file}:${binding.name}:${resolved.node.pos}`;
        if (seen.has(key)) return { known: false };
        return staticValue(resolved.node, { ...state, file: resolved.file, env: moduleEnvironment(resolved.file) }, new Set(seen).add(key));
      }
      if (binding?.kind === "unknown") return { known: false };
      const resolved = resolveLocal(state.file, node.text);
      if (resolved?.node) {
        const expression = declarationExpression(resolved.node);
        if (expression) return staticValue(expression, { ...state, file: resolved.file, env: moduleEnvironment(resolved.file) }, seen);
      }
      return { known: false };
    }
    return { known: false };
  }

  function staticOptionValue(node: ts.Node | null | undefined, state: State): Value {
    node = unwrap(node);
    if (!node) return { known: false };
    if (ts.isConditionalExpression(node)) {
      const condition = staticValue(node.condition, state);
      return condition.known
        ? staticOptionValue(condition.value ? node.whenTrue : node.whenFalse, state)
        : { known: false };
    }
    if (ts.isIdentifier(node)) {
      const binding = state.env.get(node.text);
      if (binding?.kind === "value") return staticOptionValue(binding.node, { ...state, file: binding.file, env: binding.env });
      if (binding?.kind === "declaration") {
        const expression = declarationExpression(binding.node);
        return expression ? staticOptionValue(expression, { ...state, file: binding.file }) : { known: false };
      }
    }
    if (ts.isPropertyAccessExpression(node) && isEnvironmentObject(node.expression, state)) {
      return { known: true, value: { $env: node.name.text } };
    }
    if (ts.isElementAccessExpression(node) && isEnvironmentObject(node.expression, state)) {
      const key = staticValue(node.argumentExpression, state);
      return key.known && typeof key.value === "string" ? { known: true, value: { $env: key.value } } : { known: false };
    }
    if (ts.isObjectLiteralExpression(node)) {
      const value: Record<string, unknown> = {};
      const unknownFields = [];
      let unknownSpread = false;
      const overriddenAfterUnknownSpread = new Set<string>();
      for (const property of node.properties) {
        if (ts.isSpreadAssignment(property)) {
          const spread = staticOptionValue(property.expression, state);
          if (!spread.known || !spread.value || typeof spread.value !== "object" || Array.isArray(spread.value)) {
            unknownSpread = true;
            overriddenAfterUnknownSpread.clear();
            continue;
          }
          Object.assign(value, spread.value);
          unknownFields.push(...(spread.unknownFields ?? []));
          continue;
        }
        const key = propertyName(property.name);
        if (key === null) return { known: false };
        const expression = ts.isPropertyAssignment(property) ? property.initializer
          : ts.isShorthandPropertyAssignment(property) ? property.name : null;
        if (!expression) return { known: false };
        const item = staticOptionValue(expression, state);
        if (!item.known) {
          unknownFields.push(key);
          overriddenAfterUnknownSpread.delete(key);
          continue;
        }
        value[key] = item.value;
        if (unknownSpread) overriddenAfterUnknownSpread.add(key);
        unknownFields.push(...(item.unknownFields ?? []).map((field) => `${key}.${field}`));
      }
      return { known: true, value, unknownFields: [
        ...(unknownSpread ? ["*"] : []),
        ...[...overriddenAfterUnknownSpread].map((key) => `!${key}`),
        ...unknownFields,
      ] };
    }
    return staticValue(node, state);
  }

  function isProcessEnvironment(node: ts.Node, state: State) {
    node = unwrap(node);
    return ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) &&
      node.expression.text === "process" && state.env.get("process") === undefined && node.name.text === "env";
  }

  function isEnvironmentObject(node: ts.Node, state: State, seen = new Set<string>()): boolean {
    node = unwrap(node);
    if (isProcessEnvironment(node, state)) return true;
    if (ts.isIdentifier(node)) {
      const binding = state.env.get(node.text);
      if (!binding || (binding.kind !== "declaration" && binding.kind !== "value")) return false;
      const key = `${binding.file}:${node.text}:${binding.node.pos}`;
      if (seen.has(key)) return false;
      const next = new Set(seen).add(key);
      const initializer = binding.kind === "declaration" ? declarationExpression(binding.node) : binding.node;
      return initializer ? isEnvironmentObject(initializer, { ...state, file: binding.file,
        env: binding.env ?? state.env }, next) : false;
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) {
      // An injected environment object and process.env expose the same named keys.
      // Preserve the key's source name without trying to evaluate either runtime value.
      return isProcessEnvironment(node.right, state);
    }
    return false;
  }

  function declarationExpression(node: ts.Node) {
    if (ts.isVariableDeclaration(node)) return node.initializer ? unwrap(node.initializer) : null;
    if (ts.isExportAssignment(node)) return unwrap(node.expression);
    return null;
  }

  function resolveSymbolNode(file: string, name: string, seen = new Set<string>()) {
    const resolved = resolveExport(file, name, seen);
    if (!resolved?.node) return null;
    let node = resolved.node;
    const key = `${resolved.file}:${name}:${node.pos}`;
    if (seen.has(key)) return null;
    const next = new Set(seen).add(key);
    const unwrapped = unwrap(node);
    if (ts.isIdentifier(unwrapped)) {
      const local = resolveLocal(resolved.file, unwrapped.text, next);
      return local?.node ? { ...local, node: local.node } : null;
    }
    if (ts.isVariableDeclaration(node) && node.initializer) node = unwrap(node.initializer);
    return { file: resolved.file, node, name };
  }

  function importedSymbol(binding: Extract<Binding, { kind: "import" }>) {
    const target = importTarget(binding.file, binding.specifier);
    return target ? resolveSymbolNode(target, binding.name) : null;
  }

  function expressionBinding(node: ts.Node | null | undefined, state: State, seen = new Set<string>()): Binding | null {
    node = unwrap(node);
    if (!node) return null;
    if (ts.isAwaitExpression(node)) return expressionBinding(node.expression, state, seen);
    if (ts.isIdentifier(node)) {
      const binding = state.env.get(node.text);
      if (binding?.kind === "fastify-factory" || binding?.kind === "fastify-namespace" || binding?.kind === "fastify-dynamic-namespace" ||
        binding?.kind === "fastify-dynamic-factory" || binding?.kind === "instance" ||
        binding?.kind === "unresolved-instance" ||
        binding?.kind === "plugin" || binding?.kind === "method" || binding?.kind === "unknown") return binding;
      if (binding?.kind === "value") {
        const key = `${binding.file}:${node.text}:${binding.node.pos}`;
        if (seen.has(key)) return null;
        return expressionBinding(binding.node, { ...state, file: binding.file, env: binding.env }, new Set(seen).add(key));
      }
      if (binding?.kind === "declaration") {
        if (ts.isFunctionDeclaration(binding.node)) return { kind: "plugin", file: binding.file, node: binding.node, name: node.text };
        const expression = declarationExpression(binding.node);
        return expression ? expressionBinding(expression, { ...state, file: binding.file }, seen) : null;
      }
      if (binding?.kind === "import") {
        if (binding.specifier === "fastify") return binding.name === "default" || binding.name === "fastify" ? { kind: "fastify-factory" } : null;
        const target = importedSymbol(binding);
        return target ? expressionBinding(target.node, { ...state, file: target.file, env: moduleEnvironment(target.file) }, seen) :
          { kind: "import-function", file: importTarget(binding.file, binding.specifier), name: binding.name, specifier: binding.specifier };
      }
      const resolved = resolveLocal(state.file, node.text);
      if (resolved?.node) return expressionBinding(resolved.node, { ...state, file: resolved.file, env: moduleEnvironment(resolved.file) }, seen);
      return null;
    }
    if (ts.isPropertyAccessExpression(node)) {
      const object = expressionBinding(node.expression, state, seen);
      if (object?.kind === "fastify-namespace" && ["default", "fastify"].includes(node.name.text)) return { kind: "fastify-factory" };
      if (object?.kind === "fastify-dynamic-namespace" && ["default", "fastify"].includes(node.name.text)) return { kind: "fastify-dynamic-factory" };
      if (object?.kind === "instance" || object?.kind === "unresolved-instance") return { kind: "method", method: node.name.text.toLowerCase(), instance: object };
      return null;
    }
    if (ts.isCallExpression(node)) {
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword && ts.isStringLiteral(node.arguments[0]) && node.arguments[0].text === "fastify") {
        return { kind: "fastify-dynamic-namespace", file: state.file };
      }
      if (ts.isIdentifier(node.expression) && node.expression.text === "require" && state.env.get("require") === undefined &&
          ts.isStringLiteral(node.arguments[0]) && node.arguments[0].text === "fastify") return { kind: "fastify-factory" };
      const callee = expressionBinding(node.expression, state, seen);
      if (callee?.kind === "fastify-factory") {
        const exposure = node.arguments.length === 0
          ? { known: true, found: false } as const
          : propertyExpression(node.arguments[0], "exposeHeadRoutes", state);
        let exposeHeadRoutes = exposure.known && !exposure.found ? true : null;
        if (exposure.found && exposure.known) {
          const value = staticValue(exposure.node, exposure.state);
          if (value.known && typeof value.value === "boolean") exposeHeadRoutes = value.value;
        }
        return { kind: "instance", scope: state.scope, schemas: state.context.schemas,
          fastifyRootId: `${path.resolve(state.file)}:${node.pos}`, exposeHeadRoutes };
      }
      if (callee?.kind === "fastify-dynamic-factory") return { kind: "unresolved-instance", file: state.file, reason: "dynamic-fastify-import" };
      if (callee?.kind === "method" && callee.method === "withtypeprovider" && callee.instance?.kind === "instance") return callee.instance;
      if (callee?.kind === "method" && callee.method === "withtypeprovider" && callee.instance?.kind === "unresolved-instance") return callee.instance;
      const fn = functionFromExpression(node.expression, state);
      const returnKey = fn ? `${path.resolve(fn.file)}:${fn.node?.pos ?? fn.name}:factory-return` : null;
      if (fn && !fn.unresolvedExport && !state.factoryReturnSeen?.has(returnKey!) &&
          functionReturnsFastifyInstance(fn, state, node.arguments, state.factoryReturnSeen ?? new Set<string>())) {
        return { kind: "unresolved-instance", file: fn.file, name: fn.name };
      }
      return null;
    }
    if (ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isFunctionDeclaration(node)) {
      return { kind: "plugin", file: state.file, node, name: node.name?.text ?? "anonymous", state };
    }
    return null;
  }

  function propertyExpression(node: ts.Node | null | undefined, key: string, state: State, seen = new Set<string>()): Property {
    node = unwrap(node);
    if (!node) return { found: false, known: false };
    if (ts.isIdentifier(node)) {
      const binding = state.env.get(node.text);
      const id = `${state.file}:object:${node.text}`;
      if (seen.has(id)) return { found: false, known: false };
      const next = new Set(seen).add(id);
      if (binding?.kind === "value") {
        return propertyExpression(binding.node, key, { ...state, file: binding.file, env: binding.env }, next);
      }
      if (binding?.kind === "declaration") return propertyExpression(binding.node, key, { ...state, file: binding.file }, next);
      if (binding?.kind === "import") {
        const resolved = importedSymbol(binding);
        if (resolved) return propertyExpression(resolved.node, key, { ...state, file: resolved.file, env: moduleEnvironment(resolved.file) }, next);
        return { found: false, known: false };
      }
      if (binding?.kind === "unknown") return { found: false, known: false };
      const resolved = resolveLocal(state.file, node.text);
      return resolved?.node ? propertyExpression(resolved.node, key, { ...state, file: resolved.file, env: moduleEnvironment(resolved.file) }, next) : { found: false, known: false };
    }
    if (ts.isVariableDeclaration(node)) return node.initializer ? propertyExpression(node.initializer, key, state, seen) : { found: false, known: false };
    if (ts.isConditionalExpression(node)) {
      const condition = staticValue(node.condition, state, seen);
      if (condition.known) return propertyExpression(condition.value ? node.whenTrue : node.whenFalse, key, state, seen);
      const first = propertyExpression(node.whenTrue, key, state, seen);
      const second = propertyExpression(node.whenFalse, key, state, seen);
      return { found: false, known: first.known && second.known && !first.found && !second.found };
    }
    if (ts.isObjectLiteralExpression(node)) {
      for (const property of [...node.properties].reverse()) {
        if (ts.isSpreadAssignment(property)) {
          const spread = propertyExpression(property.expression, key, state, seen);
          if (spread.found || !spread.known) return spread;
          continue;
        }
        const name = propertyName(property.name);
        if (name === null) return { found: false, known: false };
        if (name !== key) continue;
        if (ts.isPropertyAssignment(property)) return { found: true, known: true, node: property.initializer, state };
        if (ts.isShorthandPropertyAssignment(property)) return { found: true, known: true, node: property.name, state };
        return { found: true, known: false };
      }
      return { found: false, known: true };
    }
    return { found: false, known: false };
  }

  function findFunction(node: ts.Node | null | undefined, file: string, seen = new Set<string>()): Plugin | null {
    node = unwrap(node);
    if (!node) return null;
    if (ts.isArrowFunction(node) || ts.isFunctionExpression(node) || (ts.isFunctionDeclaration(node) && node.body)) {
      return { file, node, name: node.name?.text ?? "anonymous" };
    }
    if (ts.isVariableDeclaration(node) && node.initializer) return findFunction(node.initializer, file, seen);
    if (ts.isExportAssignment(node)) return findFunction(node.expression, file, seen);
    if (ts.isIdentifier(node)) {
      const key = `${file}:${node.text}`;
      if (seen.has(key)) return null;
      const resolved = resolveLocal(file, node.text, seen);
      return resolved?.node ? findFunction(resolved.node, resolved.file, new Set(seen).add(key)) : null;
    }
    return null;
  }

  function functionFromExpression(node: ts.Node, state: State): FunctionTarget | null {
    node = unwrap(node);
    if (ts.isIdentifier(node)) {
      const binding = state.env.get(node.text);
      if (binding?.kind === "plugin") return binding;
      if (binding?.kind === "import") {
        const resolved = importedSymbol(binding);
        if (resolved) {
          const fn = findFunction(resolved.node, resolved.file);
          const registrationTarget = importTarget(binding.file, binding.specifier);
          return fn ? { ...fn, name: binding.name === "default" ? fn.name : binding.name, registrationTarget } : null;
        }
        const target = importTarget(binding.file, binding.specifier);
        return target ? { file: target, name: binding.name, unresolvedExport: true } : null;
      }
      if (binding?.kind === "value") return functionFromExpression(binding.node, { ...state, file: binding.file, env: binding.env });
      const local = resolveLocal(state.file, node.text);
      return local ? findFunction(local.node, local.file) : null;
    }
    return findFunction(node, state.file);
  }

  function functionReturnsFastifyInstance(fn: Plugin, parentState: State, args: readonly ts.Expression[] = [], seen = new Set<string>()): boolean {
    if (!fn?.node?.body || !fn.file) return false;
    const key = `${path.resolve(fn.file)}:${fn.node.pos}:factory-return`;
    if (seen.has(key)) return false;
    const nextSeen = new Set(seen).add(key);
    const context = { ...parentState.context, isEntry: false };
    const state = stateForFunction(fn, parentState, context, null, args);
    if (!state) return false;
    state.factoryReturnSeen = nextSeen;

    const isFastifyValue = (expression: ts.Node, currentState: State) => {
      const binding = expressionBinding(expression, currentState);
      return binding?.kind === "instance" || binding?.kind === "unresolved-instance";
    };
    const scanStatement = (statement: ts.Node | undefined, currentState: State): boolean => {
      if (!statement) return false;
      if (ts.isReturnStatement(statement)) return Boolean(statement.expression && isFastifyValue(statement.expression, currentState));
      if (ts.isVariableStatement(statement)) {
        for (const declaration of statement.declarationList.declarations) {
          const name = identifier(declaration.name);
          if (!name || !declaration.initializer) continue;
          const binding = expressionBinding(declaration.initializer, currentState);
          if (binding) currentState.env.set(name, binding);
        }
        return false;
      }
      if (ts.isBlock(statement)) {
        const blockState = { ...currentState, env: new Environment(currentState.env, currentState.context.scope) };
        predeclare(statement, blockState.env);
        return statement.statements.some((child) => scanStatement(child, blockState));
      }
      if (ts.isIfStatement(statement)) {
        const condition = staticValue(statement.expression, currentState);
        if (condition.known && typeof condition.value === "boolean") {
          return scanStatement(condition.value ? statement.thenStatement : statement.elseStatement, currentState);
        }
        const thenState = { ...currentState, env: new Environment(currentState.env, currentState.context.scope) };
        const elseState = { ...currentState, env: new Environment(currentState.env, currentState.context.scope) };
        return scanStatement(statement.thenStatement, thenState) || Boolean(statement.elseStatement && scanStatement(statement.elseStatement, elseState));
      }
      if (ts.isFunctionLike(statement)) return false;
      let found = false;
      ts.forEachChild(statement, (child) => { if (!found && scanStatement(child, currentState)) found = true; });
      return found;
    };

    if (ts.isBlock(fn.node.body)) return fn.node.body.statements.some((statement) => scanStatement(statement, state));
    return isFastifyValue(fn.node.body, state);
  }

  function dereference(value: unknown, schemas: Map<string, unknown>, seen = new Set<string>()): unknown {
    if (Array.isArray(value)) return value.map((item) => dereference(item, schemas, seen));
    if (!value || typeof value !== "object") return value;
    if ("$ref" in value && typeof value.$ref === "string") {
      const ref = value.$ref;
      const hash = ref.indexOf("#");
      const id = hash < 0 ? ref : ref.slice(0, hash);
      const fragment = hash < 0 ? "" : ref.slice(hash + 1);
      const target = schemas.get(id);
      if (!target || seen.has(ref)) return null;
      let resolved: unknown = target;
      if (fragment.startsWith("/")) {
        for (const part of fragment.slice(1).split("/")) {
          const key = part.replaceAll("~1", "/").replaceAll("~0", "~");
          if (!resolved || typeof resolved !== "object" || !Object.hasOwn(resolved, key)) return null;
          resolved = Reflect.get(resolved, key);
        }
      }
      const expanded = dereference(resolved, schemas, new Set(seen).add(ref));
      if (!expanded || typeof expanded !== "object" || Array.isArray(expanded)) return null;
      const siblings = Object.fromEntries(Object.entries(value).filter(([key]) => key !== "$ref"));
      return { ...expanded, ...dereference(siblings, schemas, new Set(seen).add(ref)) as object };
    }
    const output: Record<string, unknown> = {};
    for (const [key, item] of Object.entries<unknown>(value as Record<string, unknown>)) {
      const resolved = dereference(item, schemas, seen);
      if (resolved === null && item && typeof item === "object" && Object.hasOwn(item, "$ref")) return null;
      output[key] = resolved;
    }
    return output;
  }

  function routeSchema(routeOptions: ts.Node | null | undefined, state: State, node: ts.Node) {
    const result: Record<string, unknown> = {};
    if (!routeOptions) {
      for (const field of Object.keys(ROUTE_SCHEMA_RULES)) result[field] = null;
      return result;
    }
    const schemasNode = propertyExpression(routeOptions, "schema", state);
    if (!schemasNode.found && schemasNode.known) {
      for (const field of Object.keys(ROUTE_SCHEMA_RULES)) result[field] = null;
      return result;
    }
    if (!schemasNode.found || !schemasNode.known) {
      for (const field of Object.keys(ROUTE_SCHEMA_RULES)) result[field] = { unknown: true };
      emitUnknown(state.file, node, "The route schema binding or spread is dynamic.", ALL_SCHEMA_RULES, state.context.reachable);
      return result;
    }
    for (const field of Object.keys(ROUTE_SCHEMA_RULES)) {
      let valueNode = propertyExpression(schemasNode.node, field, schemasNode.state);
      if (field === "querystring" && valueNode.known && !valueNode.found) {
        valueNode = propertyExpression(schemasNode.node, "query", schemasNode.state);
      }
      if (!valueNode.found && valueNode.known) { result[field] = null; continue; }
      if (!valueNode.found || !valueNode.known) {
        result[field] = { unknown: true };
        emitUnknown(state.file, node, `The route ${field} schema is dynamic or unresolved.`, ROUTE_SCHEMA_RULES[field], state.context.reachable);
        continue;
      }
      const value = staticValue(valueNode.node, valueNode.state);
      if (value.known && value.value === null) { result[field] = null; continue; }
      const dereferenced = value.known ? dereference(value.value, state.context.schemas) : null;
      if (!value.known || dereferenced === null || !dereferenced || typeof dereferenced !== "object") {
        result[field] = { unknown: true };
        emitUnknown(state.file, node, `The route ${field} schema could not be resolved statically.`, ROUTE_SCHEMA_RULES[field], state.context.reachable);
      } else result[field] = dereferenced;
    }
    return result;
  }

  function sourceLocation(file: string, node: ts.Node) {
    const source = sourceCache.get(file)?.source ?? node.getSourceFile();
    const { line, character } = source.getLineAndCharacterOfPosition(node.getStart(source));
    return { path: relative(file), line: line + 1, column: character + 1 };
  }

  function addRoute(file: string, node: ts.CallExpression, method: string, url: string, options: ts.Node | null | undefined, state: State, synthetic = false) {
    const location = sourceLocation(file, node);
    const reachable = state.context.reachable;
    const serverLocation = Array.isArray(application.units) && application.roles && application.architecture
      ? resolveServerLocation<Unit>(application as Application & Parameters<typeof resolveServerLocation<Unit>>[0], location.path)
      : null;
    const handler = node.arguments[2] && ts.isFunctionLike(unwrap(node.arguments[2])) ? unwrap(node.arguments[2])
      : options ? propertyExpression(options, "handler", state).node : null;
    const handlerReturnsSwagger = handler
      ? handler.getText().includes(".swagger(") ? true : false
      : null;
    const row: Route = { ...location, method, url, reachable, ...(synthetic ? { synthetic: true } : {}),
      ...(handlerReturnsSwagger === null ? {} : { handlerReturnsSwagger }),
      schema: routeSchema(options, state, node),
      owner: structuredClone(serverLocation?.unit?.owner ?? application.owner ??
        { kind: "application", applicationId: application.id, workspaceId: application.workspaceId! } as const) };
    const registrationId = reachable ? state.context.registrationId ?? state.context.scope : "detached-source";
    const iteration = state.context.staticIteration ?? "";
    const key = `${row.path}:${row.line}:${row.column}:${method}:${url}:${reachable}:${registrationId}:${iteration}`;
    if (!routeKeys.has(key)) { routeKeys.add(key); routes.push(row); }
  }

  function staticPrefix(options: ts.Node | null | undefined, state: State): Prefix {
    if (!options) return { known: true, value: "" };
    const prefix = propertyExpression(options, "prefix", state);
    if (!prefix.found && prefix.known) return { known: true, value: "" };
    if (!prefix.found || !prefix.known) return { known: false };
    const value = staticValue(prefix.node, prefix.state);
    return value.known && typeof value.value === "string" ? { known: true, value: value.value } : { known: false };
  }

  function importedAs(node: ts.Node, state: State, specifier: string, name: string) {
    node = unwrap(node);
    if (!node || !ts.isIdentifier(node)) return false;
    const binding = state.env.get(node.text);
    return binding?.kind === "import" && binding.specifier === specifier && binding.name === name;
  }

  function importedNodePathCall(node: ts.Node, state: State, name: string, arity: number) {
    node = unwrap(node);
    if (!node || !ts.isCallExpression(node) || node.arguments.length !== arity) return false;
    const callee = unwrap(node.expression);
    if (!ts.isPropertyAccessExpression(callee) || callee.name.text !== name) return false;
    return importedAs(callee.expression, state, "node:path", "default");
  }

  function isImportMetaUrl(node: ts.Node) {
    node = unwrap(node);
    if (!ts.isPropertyAccessExpression(node) || node.name.text !== "url") return false;
    const meta = unwrap(node.expression);
    return ts.isMetaProperty(meta) && meta.keywordToken === ts.SyntaxKind.ImportKeyword && meta.name.text === "meta";
  }

  function isGeneratedAssemblyDirectory(node: ts.Node, state: State) {
    node = unwrap(node);
    if (!ts.isIdentifier(node)) return false;
    const local = resolveLocal(state.file, node.text);
    if (!local?.node || !ts.isVariableDeclaration(local.node) || !local.node.initializer) return false;
    const localState = { ...state, file: local.file, env: moduleEnvironment(local.file) };
    const initializer = unwrap(local.node.initializer);
    if (!ts.isCallExpression(initializer) || !importedNodePathCall(initializer, localState, "dirname", 1)) return false;
    const urlCall = unwrap(initializer.arguments[0]);
    if (!ts.isCallExpression(urlCall) || urlCall.arguments.length !== 1 ||
        !importedAs(unwrap(urlCall.expression), localState, "node:url", "fileURLToPath") ||
        !isImportMetaUrl(urlCall.arguments[0])) return false;
    return true;
  }

  function regexText(node: ts.Node) {
    node = unwrap(node);
    return node && ts.isRegularExpressionLiteral(node) ? node.text : null;
  }

  function generatedFilterPattern(node: ts.Node) {
    node = unwrap(node);
    if (!node || (!ts.isArrowFunction(node) && !ts.isFunctionExpression(node)) || node.parameters.length !== 1 ||
        !ts.isIdentifier(node.parameters[0].name)) return null;
    const parameter = node.parameters[0].name.text;
    let body = unwrap(node.body);
    if (ts.isBlock(body)) {
      if (body.statements.length !== 1 || !ts.isReturnStatement(body.statements[0]) || !body.statements[0].expression) return null;
      body = unwrap(body.statements[0].expression);
    }
    if (!ts.isCallExpression(body) || body.arguments.length !== 1) return null;
    const callee = unwrap(body.expression);
    if (!ts.isPropertyAccessExpression(callee) || callee.name.text !== "test") return null;
    const argument = unwrap(body.arguments[0]);
    return ts.isIdentifier(argument) && argument.text === parameter ? regexText(callee.expression) : null;
  }

  function generatedModuleSelection(pattern: string | null) {
    if (pattern === String.raw`/^\/[^/]+\/register-http\.(?:[cm]?[jt]s)$/`) return { units: null };
    const start = String.raw`/^\/(?:`;
    const end = String.raw`)\/register-http\.(?:[cm]?[jt]s)$/`;
    if (!pattern?.startsWith(start) || !pattern.endsWith(end)) return null;
    const units = pattern.slice(start.length, -end.length).split("|");
    return units.every((unit) => /^[A-Za-z][A-Za-z0-9_-]*$/.test(unit)) ? { units } : null;
  }

  function generatedAutoloadOptions(call: ts.CallExpression, state: State) {
    const options = unwrap(call.arguments[1]);
    if (!options || !ts.isObjectLiteralExpression(options) || options.properties.some((property) =>
      !ts.isPropertyAssignment(property) || propertyName(property.name) === null)) return null;
    const properties = new Set(options.properties.map((property) => propertyName(property.name)));
    const moduleKeys = ["dir", "dirNameRoutePrefix", "scriptPattern", "indexPattern", "maxDepth", "matchFilter"];
    const healthKeys = ["dir", "dirNameRoutePrefix", "scriptPattern", "indexPattern", "maxDepth", "matchFilter"];
    const keysMatch = (keys: string[]) => keys.length === properties.size && keys.every((key) => properties.has(key));
    const field = (key: string) => propertyExpression(options, key, state);
    const getValue = (key: string): Value => {
      const property = field(key);
      return property.found && property.known ? staticValue(property.node, property.state) : { known: false };
    };
    const directory = field("dir");
    if (!directory.found || !directory.known) return null;
    const dir = unwrap(directory.node);
    if (!dir || !ts.isCallExpression(dir) || dir.arguments.length !== 2 ||
        !importedNodePathCall(dir, directory.state, "resolve", 2) ||
        !isGeneratedAssemblyDirectory(dir.arguments[0], directory.state)) return null;
    const relativeDirectory = staticValue(dir.arguments[1], directory.state);
    if (!relativeDirectory.known || typeof relativeDirectory.value !== "string") return null;
    const assemblyDirectory = path.dirname(path.resolve(repositoryRoot, state.file));
    const resolvedDirectory = path.resolve(assemblyDirectory, relativeDirectory.value);
    const moduleDirectory = path.resolve(repositoryRoot, application.root ?? "", application.architecture?.directories?.units ?? "src/modules");
    const pluginsDirectory = path.resolve(repositoryRoot, application.root ?? "", application.architecture?.directories?.plugins ?? "src/app/plugins");
    const shared = getValue("dirNameRoutePrefix");
    const script = field("scriptPattern");
    const scriptPattern = script.found && script.known ? regexText(script.node) : null;
    const baseMatches = shared.known && shared.value === false && scriptPattern === String.raw`/\.(?:[cm]?[jt]s)$/`;
    if (!baseMatches) return null;
    if (resolvedDirectory === moduleDirectory && keysMatch(moduleKeys)) {
      const index = field("indexPattern");
      const depth = getValue("maxDepth");
      const filter = field("matchFilter");
      const selection = filter.found && filter.known ? generatedModuleSelection(generatedFilterPattern(filter.node)) : null;
      if (index.found && index.known && regexText(index.node) === String.raw`/^register-http\.(?:[cm]?[jt]s)$/` &&
          depth.known && depth.value === 1 && selection) {
        return { kind: "module-registrations", units: selection.units };
      }
      return { kind: "unresolved-module-directory", directory: moduleDirectory };
    }
    if (resolvedDirectory === pluginsDirectory && keysMatch(healthKeys)) {
      const filter = field("matchFilter");
      const index = field("indexPattern");
      const depth = getValue("maxDepth");
      if (index.found && index.known && regexText(index.node) === String.raw`/^health\.(?:[cm]?[jt]s)$/` &&
          depth.known && depth.value === 0 && filter.found && filter.known &&
          generatedFilterPattern(filter.node) === String.raw`/^\/health\.(?:[cm]?[jt]s)$/`) {
        return { kind: "health-plugin", directory: pluginsDirectory };
      }
      return { kind: "unresolved-plugin-directory", directory: pluginsDirectory };
    }
    return null;
  }

  function registerAutoloadFile(targetFile: string, call: ts.CallExpression, state: State, receiver: Instance) {
    const target = path.resolve(targetFile);
    const resolved = resolveExport(target, "default");
    const plugin = resolved ? findFunction(resolved.node, resolved.file) : null;
    if (!plugin) {
      emitUnknown(state.file, call, `Autoload selected ${relative(target)}, but its default Fastify plugin could not be resolved.`,
        ["HTTP-007", "HTTP-008"], state.context.reachable);
      return;
    }
    registerResolvedPlugin(call, state, receiver, { ...plugin, registrationTarget: target }, { known: true, value: "" }, relative(target));
  }

  function processGeneratedAutoload(call: ts.CallExpression, state: State, receiver: Instance) {
    const loader = expressionBinding(call.arguments[0], state);
    if (loader?.kind !== "import-function" || loader.specifier !== "@fastify/autoload" || loader.name !== "default") return false;
    const options = generatedAutoloadOptions(call, state);
    if (!options || options.kind.startsWith("unresolved-")) {
      emitUnknown(state.file, call, "Fastify autoload uses unsupported discovery options.", ["HTTP-007", "HTTP-008", "HTTP-011"], state.context.reachable);
      return true;
    }
    if (options.kind === "module-registrations") {
      for (const unit of application.units ?? []) {
        if (options.units && !options.units.includes(unit.id)) continue;
        const entry = path.resolve(repositoryRoot, unit.path, "register-http.ts");
        if (knownFiles.has(entry)) registerAutoloadFile(entry, call, state, receiver);
      }
      return true;
    }
    if (options.kind === "health-plugin") {
      const entry = path.resolve(options.directory!, "health.ts");
      if (knownFiles.has(entry)) registerAutoloadFile(entry, call, state, receiver);
      return true;
    }
    return false;
  }

  function emitRegistrationUnknown(call: ts.CallExpression, state: State, reason: string, possiblePlugin = true) {
    const { reachable, conditional, scope } = state.context;
    emitUnknown(state.file, call, reason, ["HTTP-007", "HTTP-008"], reachable,
      possiblePlugin && (reachable || conditional) ? scope : undefined);
  }

  function registerCall(call: ts.CallExpression, state: State, receiver: Instance) {
    const args = call.arguments;
    const pluginExpr = args[0];
    const options = args[1];
    if (processGeneratedAutoload(call, state, receiver)) return;
    const binding = expressionBinding(pluginExpr, state);
    const optionRuleIds: Record<string, string[]> = {
      "@fastify/rate-limit": ["HTTP-013", "HTTP-014", "HTTP-015"],
      "@fastify/cors": ["HTTP-016", "HTTP-017", "HTTP-018"],
      "@fastify/helmet": ["HTTP-020"],
      "@fastify/multipart": ["HTTP-021", "HTTP-022", "HTTP-023", "HTTP-024", "HTTP-025", "HTTP-026", "HTTP-027", "HTTP-028"],
      "@fastify/jwt": ["HTTP-030", "HTTP-031"],
      "@fastify/swagger": ["HTTP-032"],
    };
    const optionRuleSet = binding && "specifier" in binding ? optionRuleIds[binding.specifier] : undefined;
    if (binding && "specifier" in binding && optionRuleSet && binding.name !== "default") {
      emitUnknown(state.file, call, `The ${binding.specifier} export is outside the recognized default export form.`, optionRuleSet, state.context.reachable);
      return;
    }
    if (binding && "specifier" in binding && optionRuleSet && binding.name === "default") {
      const location = sourceLocation(state.file, call);
      const config = options ? staticOptionValue(options, state) : { known: true, value: {} };
      const row = { ...location, plugin: binding.specifier, reachable: state.context.reachable,
        ...(state.context.conditional ? { conditionallyReachable: true } : {}),
        scope: state.context.scope, options: config.known ? config.value : null, optionsKnown: config.known,
        optionsUnknownFields: config.unknownFields ?? [] };
      const key = JSON.stringify(row);
      if (!optionKeys.has(key)) { optionKeys.add(key); optionRegistrations.push(row); }
      const optionParameters = optionRuleSet.slice(1);
      if (optionParameters.length && (!config.known || !config.value || typeof config.value !== "object")) {
        emitUnknown(state.file, call, `${binding.specifier} options are dynamic or cannot be resolved.`, optionParameters, state.context.reachable);
      }
      return;
    }
    const prefix = staticPrefix(options, state);
    const plugin = functionFromExpression(pluginExpr, state);
    if (!plugin || plugin.unresolvedExport) {
      const specifier = binding?.kind === "import-function" && binding.specifier;
      const otherPackage = specifier && !binding.file && !specifier.startsWith(".") && !specifier.startsWith("#") &&
        !path.isAbsolute(specifier) && !isConfiguredAliasSpecifier(specifier, settings.alias);
      emitRegistrationUnknown(call, state, "A Fastify register target is dynamic or cannot be resolved.", !otherPackage);
      return;
    }
    registerResolvedPlugin(call, state, receiver, plugin, prefix);
  }

  function registerResolvedPlugin(call: ts.CallExpression, state: State, receiver: Instance, plugin: Plugin, prefix: Prefix, discoveredPath = "") {
    const targetFile = path.resolve(plugin.registrationTarget ?? plugin.file);
    const implementationFile = path.resolve(plugin.file);
    if (!targetFile.startsWith(`${repositoryRoot}${path.sep}`) || !implementationFile.startsWith(`${repositoryRoot}${path.sep}`)) {
      emitUnknown(state.file, call, "A Fastify plugin target is outside the statically indexed application source.", ["HTTP-007", "HTTP-008"], state.context.reachable);
      return;
    }
    const location = sourceLocation(state.file, call);
    const childScope = `${relative(implementationFile)}#${plugin.name ?? "plugin"}`;
    const row = { ...location, target: relative(targetFile), ...(implementationFile !== targetFile ? { implementationTarget: relative(implementationFile) } : {}),
      prefix: prefix.known ? prefix.value : null, prefixKnown: prefix.known, scope: state.context.scope, reachable: state.context.reachable };
    const key = `${row.path}:${row.line}:${row.column}:${row.target}:${row.implementationTarget ?? ""}:${row.prefix}:${row.scope}:${state.context.staticIteration ?? ""}`;
    if (!registrationKeys.has(key)) { registrationKeys.add(key); registrations.push(row); }
    if (!prefix.known) emitUnknown(state.file, call, "A statically resolved Fastify plugin has a dynamic registration prefix, so full route URLs and duplicate coverage are unresolved.", ["HTTP-007"], state.context.reachable);
    const registrationId = `${state.context.registrationId ?? "application"}>${location.path}:${location.line}:${location.column}:${state.context.staticIteration ?? ""}${discoveredPath ? `:${discoveredPath}` : ""}`;
    const childPrefix = prefix.known ? joinUrl(state.context.prefix, prefix.value) : state.context.prefix;
    const expansionKey = `${implementationFile}:${plugin.node?.pos ?? plugin.name}:${prefix.known ? childPrefix : "<dynamic-prefix>"}:${state.context.reachable}:${location.path}:${location.line}:${location.column}:${state.context.staticIteration ?? ""}:${discoveredPath}`;
    if (activePlugins.has(expansionKey)) {
      emitUnknown(state.file, call, "A Fastify plugin registration cycle prevents complete route expansion.", ["HTTP-007", "HTTP-008"], state.context.reachable);
      return;
    }
    if (visitedPlugins.has(expansionKey)) return;
    activePlugins.add(expansionKey);
    visitedPlugins.add(expansionKey);
    const schemas = new Map(state.context.schemas);
    const childContext = { ...state.context, prefix: childPrefix, prefixKnown: state.context.prefixKnown && prefix.known, scope: childScope, registrationId, schemas };
    const childState = stateForFunction(plugin, state, childContext, receiver);
    if (childState) walkFunction(plugin.node, childState);
    activePlugins.delete(expansionKey);
  }

  function isProcessGlobal(node: ts.Node, state: State) {
    return ts.isIdentifier(node) && node.text === "process" && state.env.get("process") === undefined;
  }

  function signalCall(call: ts.CallExpression, state: State) {
    const expression = unwrap(call.expression);
    if (!ts.isPropertyAccessExpression(expression) || !isProcessGlobal(expression.expression, state) || !["on", "once", "addListener"].includes(expression.name.text)) return false;
    const signal = staticValue(call.arguments[0], state);
    if (!signal.known || typeof signal.value !== "string" || !["SIGINT", "SIGTERM"].includes(signal.value)) {
      if (!signal.known) emitUnknown(state.file, call, "A process signal name is dynamic.", ["SERVER-002"], state.context.reachable);
      return true;
    }
    const handler = call.arguments[1];
    if (handler) {
      const location = sourceLocation(state.file, call);
      const reachable = state.context.reachable;
      const key = `${location.path}:${location.line}:${location.column}:signal:${signal.value}:${reachable}`;
      if (!lifecycleKeys.has(key)) { lifecycleKeys.add(key); lifecycle.push({ ...location, kind: "signal", signal: signal.value, reachable }); }
    }
    return true;
  }

  function corsGuardCall(call: ts.CallExpression, state: State) {
    const hook = staticValue(call.arguments[0], state);
    if (!hook.known || hook.value !== "onRequest") return;
    const handler = unwrap(call.arguments[1]);
    if (!handler || !ts.isFunctionLike(handler)) return;
    const source = handler.getText();
    if (!source.includes("request.headers.origin") || !source.includes("!==")) return;
    const declaration: Value[] = [];
    const allowedOriginReferences: ts.Identifier[] = [];
    const visit = (node: ts.Node) => {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === "allowedOrigin" && node.initializer) {
        declaration.push(staticOptionValue(node.initializer, state));
      }
      if (ts.isIdentifier(node) && node.text === "allowedOrigin") allowedOriginReferences.push(node);
      ts.forEachChild(node, visit);
    };
    visit(handler);
    const origin = declaration.length === 1 ? declaration[0]
      : declaration.length === 0 && allowedOriginReferences.length ? staticOptionValue(allowedOriginReferences.at(-1), state)
        : { known: false };
    const statusCode = Number(source.match(/reply\.code\((\d+)\)/)?.[1]);
    const row = { ...sourceLocation(state.file, call), reachable: state.context.reachable, scope: state.context.scope,
      origin: origin.known ? origin.value : null, originKnown: origin.known, statusCode };
    corsGuards.push(row);
    if (!origin.known || !Number.isInteger(statusCode)) {
      emitUnknown(state.file, call, "The CORS origin guard value or rejection status could not be statically resolved.", ["HTTP-019"], state.context.reachable);
    }
  }

  function routeCall(call: ts.CallExpression, state: State, receiver: Instance, property: string) {
    let method;
    let config;
    let routePath;
    if (property === "route") {
      config = call.arguments[0];
      const urlNode = propertyExpression(config, "url", state);
      const pathNode = urlNode.found ? urlNode : propertyExpression(config, "path", state);
      const url = pathNode.found && pathNode.known ? staticValue(pathNode.node, pathNode.state) : { known: false };
      if (!url.known || typeof url.value !== "string") {
        emitUnknown(state.file, call, "A Fastify route URL is dynamic or cannot be resolved.", ["HTTP-001", "HTTP-012"], state.context.reachable);
        return;
      }
      routePath = url.value;
      const methodNode = propertyExpression(config, "method", state);
      const methodValue = methodNode.found && methodNode.known ? staticValue(methodNode.node, methodNode.state) : { known: false };
      if (!methodValue.known) {
        emitUnknown(state.file, call, "A Fastify route method is dynamic or cannot be resolved.", ["HTTP-001", "HTTP-012"], state.context.reachable);
        return;
      }
      const methods: unknown[] = Array.isArray(methodValue.value) ? methodValue.value : [methodValue.value];
      if (!methods.length || !methods.every((value): value is string => typeof value === "string")) {
        emitUnknown(state.file, call, "A Fastify route method is not a static string or string array.", ["HTTP-001", "HTTP-012"], state.context.reachable);
        return;
      }
      method = methods.map((value) => value.toUpperCase());
      if (method.includes("ALL")) {
        emitUnknown(state.file, call, "The ALL route policy describes Fastify all() and cannot represent a literal method named ALL.",
          ["HTTP-001", "HTTP-012"], state.context.reachable);
        return;
      }
    } else {
      method = [property.toUpperCase()];
      const url = staticValue(call.arguments[0], state);
      if (!url.known || typeof url.value !== "string") {
        emitUnknown(state.file, call, "A Fastify route URL is dynamic or cannot be resolved.", ["HTTP-001", "HTTP-012"], state.context.reachable);
        return;
      }
      routePath = url.value;
      config = call.arguments[1];
      if (config && (ts.isArrowFunction(unwrap(config)) || ts.isFunctionExpression(unwrap(config)))) config = null;
      else if (config && ts.isIdentifier(unwrap(config)) && functionFromExpression(config, state)) config = null;
    }
    if (!state.context.prefixKnown) {
      emitUnknown(state.file, call, "The enclosing Fastify registration prefix is dynamic, so this route's full URL is unresolved.", ["HTTP-001", "HTTP-007", "HTTP-012"], state.context.reachable);
      return;
    }
    const url = joinUrl(state.context.prefix, routePath);
    const hasExplicitHead = method.includes("HEAD");
    const headKey = receiver?.fastifyRootId ? `${receiver.fastifyRootId}:${url}` : null;
    if (hasExplicitHead && headKey && state.context.reachable) manualHeadRoutes.add(headKey);
    for (const value of method) addRoute(state.file, call, value, url, config, state);

    if (method.includes("GET") && !hasExplicitHead && receiver?.fastifyRootId) {
      const exposure: Property = property === "route" || config
        ? propertyExpression(config, "exposeHeadRoute", state)
        : { found: false, known: true };
      let exposeHeadRoute = receiver.exposeHeadRoutes;
      if (exposure.found && exposure.known) {
        const value = staticValue(exposure.node, exposure.state);
        exposeHeadRoute = value.known && typeof value.value === "boolean" ? value.value : null;
      } else if (!exposure.found && !exposure.known) exposeHeadRoute = null;

      if (exposeHeadRoute === true && !manualHeadRoutes.has(headKey!)) {
        addRoute(state.file, call, "HEAD", url, config, state, true);
      } else if (exposeHeadRoute === null && state.context.reachable) {
        emitUnknown(state.file, call, "Fastify automatic HEAD exposure cannot be resolved for this route.", ["HTTP-001"], true);
      }
    }
  }

  function processCall(call: ts.CallExpression, state: State) {
    if (signalCall(call, state)) return;
    const expression = unwrap(call.expression);
    if (ts.isPropertyAccessExpression(expression)) {
      const receiver = expressionBinding(expression.expression, state);
      const property = expression.name.text.toLowerCase();
      if (receiver?.kind === "instance") {
        if (property === "register") { registerCall(call, state, receiver); return; }
        if (routeMethods.has(property) || property === "route") { routeCall(call, state, receiver, property); return; }
        if (property === "listen") {
          const location = sourceLocation(state.file, call);
          const reachable = state.context.reachable;
          const key = `${location.path}:${location.line}:${location.column}:listen:${reachable}`;
          if (!lifecycleKeys.has(key)) { lifecycleKeys.add(key); lifecycle.push({ ...location, kind: "listen", reachable }); }
          return;
        }
        if (property === "addschema") {
          const value = staticValue(call.arguments[0], state);
          const id: unknown = value.known && value.value && typeof value.value === "object" ? Reflect.get(value.value, "$id") : null;
          if (typeof id === "string" && value.known) state.context.schemas.set(id, value.value);
          else if (!value.known || !id) emitUnknown(state.file, call, "A Fastify shared schema or its $id is dynamic.", ALL_SCHEMA_RULES, state.context.reachable);
          return;
        }
        if (property === "addhook") { corsGuardCall(call, state); return; }
        // Decorations are intentionally consumed only as scope boundaries here.
        if (["addhook", "decorate", "decoraterequest", "decoratereply"].includes(property)) return;
      }
      if (receiver?.kind === "method" && receiver.method === "register") {
        if (receiver.instance?.kind === "unresolved-instance") {
          emitRegistrationUnknown(call, state, "A Fastify-derived receiver comes from an unsupported factory, so its registration graph cannot be resolved.");
          return;
        }
        const fake: Instance = { ...receiver.instance, kind: "instance" };
        registerCall(call, state, fake);
        return;
      }
      if (receiver?.kind === "method" && (routeMethods.has(receiver.method) || receiver.method === "route")) {
        if (receiver.instance?.kind === "unresolved-instance") {
          emitUnknown(state.file, call, "A Fastify-derived receiver comes from an unsupported factory, so route placement and schema bindings cannot be resolved.",
            ["HTTP-001", ...ALL_SCHEMA_RULES, "HTTP-007", "HTTP-012"], state.context.reachable);
          return;
        }
        routeCall(call, state, receiver.instance, receiver.method);
        return;
      }
      if (receiver?.kind === "unresolved-instance") {
        if (property === "register") {
          emitRegistrationUnknown(call, state, "A Fastify-derived receiver comes from an unsupported factory, so its registration graph cannot be resolved.");
          return;
        }
        if (routeMethods.has(property) || property === "route") {
          emitUnknown(state.file, call, "A Fastify-derived receiver comes from an unsupported factory, so route placement and schema bindings cannot be resolved.",
            ["HTTP-001", ...ALL_SCHEMA_RULES, "HTTP-007", "HTTP-012"], state.context.reachable);
          return;
        }
        if (property === "listen") {
          const location = sourceLocation(state.file, call);
          const key = `${location.path}:${location.line}:${location.column}:listen:${state.context.reachable}`;
          if (!lifecycleKeys.has(key)) lifecycle.push({ ...location, kind: "listen", reachable: state.context.reachable });
          return;
        }
      }
    }
    const callee = expressionBinding(expression, state);
    if (callee?.kind === "method" && callee.instance?.kind === "instance") {
      if (callee.method === "register") { registerCall(call, state, callee.instance); return; }
      if (routeMethods.has(callee.method) || callee.method === "route") { routeCall(call, state, callee.instance, callee.method); return; }
    }
    if (callee?.kind === "method" && callee.instance?.kind === "unresolved-instance") {
      if (callee.method === "register") emitRegistrationUnknown(call, state,
        "A Fastify-derived receiver comes from an unsupported factory, so its registration graph cannot be resolved.");
      else if (routeMethods.has(callee.method) || callee.method === "route") emitUnknown(state.file, call,
        "A Fastify-derived receiver comes from an unsupported factory, so route placement and schema bindings cannot be resolved.",
        ["HTTP-001", ...ALL_SCHEMA_RULES, "HTTP-007", "HTTP-012"], state.context.reachable);
      return;
    }
    if (callee?.kind === "fastify-factory") return;
    const fn = functionFromExpression(expression, state);
    const bootstrapFactory = state.context.bootstrapFactory;
    if (bootstrapFactory && fn?.node !== bootstrapFactory) return;
    if (fn && !fn.unresolvedExport && (state.context.isEntry || call.arguments.some((argument) => expressionBinding(argument, state)?.kind === "instance"))) {
      if (bootstrapFactory && state.context.reachable === true) bootstrapObserved = true;
      const helper = `${fn.file}:${fn.node.pos}`;
      const { registrationId, prefix, reachable, staticIteration } = state.context;
      const expansionKey = `${helper}:${registrationId}:${prefix}:${reachable}:${state.file}:${call.pos}:${staticIteration ?? ""}:call`;
      const context = bootstrapFactory ? { ...state.context, bootstrapFactory: null } : state.context;
      if (activeHelpers.has(helper)) {
        const childState = stateForFunction(fn, state, context, null, call.arguments);
        if (childState && hasGraphOperation(fn.node.body, childState)) {
          emitUnknown(state.file, call, "A recursive Fastify helper prevents complete route observation.", ["HTTP-007", "HTTP-008"], reachable);
        }
        return;
      }
      if (visitedPlugins.has(expansionKey)) return;
      visitedPlugins.add(expansionKey);
      activeHelpers.add(helper);
      const childState = stateForFunction(fn, state, context, null, call.arguments);
      if (childState) walkFunction(fn.node, childState);
      activeHelpers.delete(helper);
    }
  }

  function predeclare(node: ts.Block | ts.SourceFile, env: Environment) {
    const add = (declaration: ts.Node) => {
      const name = declarationName(declaration);
      if (!name || env.values.has(name)) return;
      env.set(name, ts.isFunctionDeclaration(declaration)
        ? { kind: "plugin", file: declaration.getSourceFile().fileName, node: declaration, name }
        : { kind: "unknown" });
    };
    for (const statement of node.statements ?? []) {
      if (ts.isVariableStatement(statement)) for (const declaration of statement.declarationList.declarations) add(declaration);
      else if (ts.isFunctionDeclaration(statement) && statement.body) add(statement);
    }
  }

  function functionName(node: FunctionNode) { return node.name?.text ?? "anonymous"; }

  function stateForFunction(fn: Plugin, parentState: State, context: Context, receiver: Instance | null, args: readonly ts.Expression[] = []): State | null {
    if (!fn?.node?.body || !fn.file) return null;
    const file = path.resolve(fn.file);
    const env = moduleEnvironment(file, parentState.env);
    const state = { ...parentState, file, env, context, scope: fn.name ?? functionName(fn.node), functionNode: fn.node };
    for (const parameter of fn.node.parameters ?? []) {
      const name = identifier(parameter.name);
      if (!name) continue;
      const index = fn.node.parameters.indexOf(parameter);
      let value: Binding = { kind: "unknown" };
      if (index === 0 && (receiver || fastifyType(parameter.type, ["FastifyInstance"], state))) {
        const passedInstance = args[index] && expressionBinding(args[index], parentState);
        value = receiver?.kind === "instance" ? receiver : passedInstance?.kind === "instance" ? passedInstance
          : { kind: "instance", scope: context.scope, schemas: context.schemas };
      } else if (args[index] && expressionBinding(args[index], parentState)?.kind === "instance") value = expressionBinding(args[index], parentState)!;
      else if (args[index] && staticValue(args[index], parentState).known) {
        value = { kind: "value", file: parentState.file, node: args[index], env: parentState.env };
      }
      env.set(name, value);
    }
    if (ts.isBlock(fn.node.body)) predeclare(fn.node.body, env);
    return state;
  }

  function processVariable(statement: ts.VariableStatement, state: State) {
    for (const declaration of statement.declarationList.declarations) {
      const name = identifier(declaration.name);
      if (!name) continue;
      const typeSaysPlugin = fastifyType(declaration.type, ["FastifyPluginAsync", "FastifyPluginCallback", "FastifyPlugin"], state);
      const valueNode = unwrap(declaration.initializer);
      let binding: Binding | null = valueNode ? expressionBinding(valueNode, state) : { kind: "unknown" };
      if (typeSaysPlugin && valueNode && (ts.isArrowFunction(valueNode) || ts.isFunctionExpression(valueNode))) {
        binding = { kind: "plugin", file: state.file, node: valueNode, name };
      }
      if (binding?.kind === "instance") {
        binding = { ...binding, scope: state.scope, schemas: state.context.schemas };
        if (state.context.isEntry) state.context.roots.add(binding);
        const constructor = findFastifyConstructor(valueNode, state);
        if (constructor && (!bootstrap || state.functionNode === entryFunction?.node)) {
          const configuration = constructor.arguments[0]
            ? staticOptionValue(constructor.arguments[0], state) : { known: true, value: {} };
          const logger = (configuration.value as { logger?: unknown } | null)?.logger;
          const row = { ...sourceLocation(state.file, constructor),
            scope: state.context.scope, reachable: state.context.reachable,
            loggerKnown: configuration.known && !configuration.unknownFields?.includes("logger"),
            logger: logger ?? false,
            loggerUnknownFields: configuration.unknownFields?.filter((field) =>
              field === "*" || field === "!logger" || field === "logger" || field.startsWith("logger.")) ?? [],
          };
          const key = JSON.stringify(row);
          if (!loggingKeys.has(key)) {
            loggingKeys.add(key);
            loggingConfigurations.push(row);
          }
        }
      }
      if (binding?.kind === "fastify-factory" && valueNode) binding = { kind: "value", file: state.file, node: valueNode, env: state.env };
      if (!binding && valueNode && (ts.isArrowFunction(valueNode) || ts.isFunctionExpression(valueNode))) binding = { kind: "plugin", file: state.file, node: valueNode, name };
      if (binding?.kind === "unknown" && typeSaysPlugin && valueNode && (ts.isFunctionExpression(valueNode) || ts.isArrowFunction(valueNode))) binding = { kind: "plugin", file: state.file, node: valueNode, name };
      if (valueNode && !["instance", "unresolved-instance", "fastify-factory", "fastify-namespace", "fastify-dynamic-namespace",
        "fastify-dynamic-factory", "plugin", "method", "import-function"].includes(binding?.kind ?? "")) {
        binding = { kind: "value", file: state.file, node: valueNode, env: state.env };
      }
      state.env.set(name, binding ?? { kind: "unknown" });
      if (declaration.initializer) walkExpression(declaration.initializer, state);
      if (valueNode && (ts.isArrowFunction(valueNode) || ts.isFunctionExpression(valueNode))) {
        const fn = { file: state.file, node: valueNode, name };
        const child = stateForFunction(fn, state, { ...state.context, reachable: false, conditional: false, isEntry: false }, null);
        if (child) walkFunction(valueNode, child);
      }
    }
  }

  function findFastifyConstructor(node: ts.Node | null | undefined, state: State): ts.CallExpression | null {
    let result: ts.CallExpression | null = null;
    const visit = (candidate: ts.Node) => {
      if (result) return;
      if (ts.isCallExpression(candidate) && expressionBinding(candidate.expression, state)?.kind === "fastify-factory") {
        result = candidate;
        return;
      }
      ts.forEachChild(candidate, visit);
    };
    if (node) visit(node);
    return result;
  }

  function walkBlock(block: ts.Block, state: State): Completion {
    const blockEnv = new Environment(state.env, state.context.scope);
    let blockState = { ...state, env: blockEnv };
    predeclare(block, blockEnv);
    let conditionalExit = false;
    for (const [index, statement] of block.statements.entries()) {
      const completion = walkStatement(statement, blockState);
      if (completion === "exit") return completion;
      if (completion === "conditional-exit" && !conditionalExit) {
        conditionalExit = true;
        blockState = unresolvedBranch(statement, blockState, block.statements.slice(index + 1),
          "A dynamic early exit may bypass subsequent Fastify route or registration calls.");
      }
    }
    return conditionalExit ? "conditional-exit" : undefined;
  }

  function walkFunction(node: FunctionNode, state: State) {
    if (!node.body) return;
    if (ts.isBlock(node.body)) walkBlock(node.body, state);
    else walkExpression(node.body, state);
  }

  function hasGraphOperation(node: ts.Node | null | undefined, state: State, seenFunctions = new Set<string>()): boolean {
    if (!node || ts.isFunctionLike(node)) return false;
    const matches = (method: string) => method === "register" || method === "route" || routeMethods.has(method);
    if (ts.isCallExpression(node)) {
      const expression = unwrap(node.expression);
      if (ts.isPropertyAccessExpression(expression)) {
        const receiver = expressionBinding(expression.expression, state);
        const method = expression.name.text.toLowerCase();
        if ((receiver?.kind === "instance" || receiver?.kind === "unresolved-instance") && matches(method)) return true;
      }
      const callee = expressionBinding(expression, state);
      if (callee?.kind === "method" && (callee.instance?.kind === "instance" || callee.instance?.kind === "unresolved-instance") &&
          matches(callee.method)) return true;

      const fn = functionFromExpression(expression, state);
      const functionKey = fn?.node ? `${path.resolve(fn.file)}:${fn.node.pos}` : null;
      if (fn?.node && !seenFunctions.has(functionKey!)) {
        const child = stateForFunction(fn, state, state.context, null, node.arguments);
        if (child && hasGraphOperation(fn.node.body, child, new Set(seenFunctions).add(functionKey!))) return true;
      }
      for (const argument of node.arguments) if (hasGraphOperation(argument, state, seenFunctions)) return true;
      return false;
    }
    if (ts.isBlock(node)) {
      const blockState = { ...state, env: new Environment(state.env, state.context.scope) };
      predeclare(node, blockState.env);
      return node.statements.some((statement) => hasGraphOperation(statement, blockState, seenFunctions));
    }
    if (ts.isVariableStatement(node)) {
      for (const declaration of node.declarationList.declarations) {
        const name = identifier(declaration.name);
        if (!name) continue;
        if (declaration.initializer && hasGraphOperation(declaration.initializer, state, seenFunctions)) return true;
        const binding = declaration.initializer ? expressionBinding(declaration.initializer, state) : null;
        if (binding) state.env.set(name, binding);
      }
      return false;
    }
    let found = false;
    ts.forEachChild(node, (child) => { if (!found && hasGraphOperation(child, state, seenFunctions)) found = true; });
    return found;
  }

  function unresolvedBranch(node: ts.Node, state: State, branches: (ts.Node | undefined)[], reason: string) {
    if (state.context.reachable && branches.some((branch) => hasGraphOperation(branch, state))) {
      emitUnknown(state.file, node, reason, ["HTTP-007", "HTTP-008"], true);
    }
    return { ...state, env: new Environment(state.env, state.context.scope), context: { ...state.context, reachable: false,
      conditional: state.context.reachable || state.context.conditional, schemas: new Map(state.context.schemas) } };
  }

  function walkStatement(statement: ts.Statement | undefined, state: State): Completion {
    if (!statement) return;
    if (ts.isReturnStatement(statement)) {
      walkExpression(statement.expression, state);
      return "exit";
    }
    if (ts.isVariableStatement(statement)) { processVariable(statement, state); return; }
    if (ts.isFunctionDeclaration(statement)) {
      if (!statement.body) return;
      const name = statement.name?.text;
      if (name) {
        const typeSaysPlugin = statement.type && fastifyType(statement.type, ["FastifyPluginAsync", "FastifyPluginCallback", "FastifyPlugin"], state);
        const isTyped = statement.parameters[0] && fastifyType(statement.parameters[0].type, ["FastifyInstance"], state);
        state.env.set(name, { kind: "plugin", file: state.file, node: statement, name, isFastifyPlugin: Boolean(typeSaysPlugin || isTyped) });
      }
      const fn = { file: state.file, node: statement, name: statement.name?.text ?? "anonymous" };
      const child = stateForFunction(fn, state, { ...state.context, reachable: false, conditional: false, isEntry: false }, null);
      if (child) walkFunction(statement, child);
      return;
    }
    if (ts.isBlock(statement)) return walkBlock(statement, state);
    if (ts.isIfStatement(statement)) {
      const condition = staticValue(statement.expression, state);
      if (condition.known) {
        return walkStatement(condition.value ? statement.thenStatement : statement.elseStatement, state);
      }
      const branchState = unresolvedBranch(statement, state, [statement.thenStatement, statement.elseStatement],
        "A dynamic conditional may select different Fastify route or registration branches.");
      const thenCompletion = walkStatement(statement.thenStatement, branchState);
      const elseCompletion = walkStatement(statement.elseStatement, { ...branchState, env: new Environment(state.env, state.context.scope) });
      if (thenCompletion === "exit" && elseCompletion === "exit") return "exit";
      return thenCompletion || elseCompletion ? "conditional-exit" : undefined;
    }
    if (ts.isForStatement(statement) || ts.isForInStatement(statement) || ts.isForOfStatement(statement) ||
        ts.isWhileStatement(statement) || ts.isDoStatement(statement)) {
      if (ts.isForOfStatement(statement)) {
        const elements = staticArrayElements(statement.expression, state);
        if (elements) {
          let supported = true;
          const hasLoopControl = (node: ts.Node) => {
            if (!node || ts.isFunctionLike(node)) return false;
            if (ts.isBreakStatement(node) || ts.isContinueStatement(node) || ts.isReturnStatement(node)) return true;
            let found = false;
            ts.forEachChild(node, (child) => { if (!found && hasLoopControl(child)) found = true; });
            return found;
          };
          if (!hasLoopControl(statement.statement)) {
            const declaration = ts.isVariableDeclarationList(statement.initializer)
              ? statement.initializer.declarations[0] : null;
            if (!declaration || elements.some((element) => !canBindLoopValue(declaration.name, element))) supported = false;
            for (let index = 0; supported && index < elements.length; index += 1) {
              const env = new Environment(state.env, state.context.scope);
              if (!declaration || !bindLoopValue(declaration.name, elements[index], state, env)) { supported = false; break; }
              const iterationState = { ...state, env,
                context: { ...state.context, staticIteration: `${state.context.staticIteration ?? ""}/${statement.pos}:${index}` } };
              walkStatement(statement.statement, iterationState);
            }
            if (supported) return;
          }
        }
      }
      const bodyState = unresolvedBranch(statement, state, [statement.statement],
        "A loop may repeat or skip Fastify routes and registrations, so graph completeness is unresolved.");
      walkStatement(statement.statement, bodyState);
      return;
    }
    walkExpression(statement, state);
  }

  function staticArrayElements(node: ts.Node, state: State, seen = new Set<string>()): ts.Expression[] | null {
    node = unwrap(node);
    if (ts.isIdentifier(node)) {
      const binding = state.env.get(node.text);
      const key = binding && "node" in binding && binding.node ? `${binding.file}:${binding.node.pos}:array` : `${state.file}:${node.text}:array`;
      if (seen.has(key)) return null;
      const next = new Set(seen).add(key);
      if (binding?.kind === "value") return staticArrayElements(binding.node, { ...state, file: binding.file, env: binding.env }, next);
      if (binding?.kind === "declaration") return staticArrayElements(binding.node, { ...state, file: binding.file }, next);
      if (binding?.kind === "import") {
        const resolved = importedSymbol(binding);
        return resolved ? staticArrayElements(resolved.node, { ...state, file: resolved.file, env: moduleEnvironment(resolved.file) }, next) : null;
      }
      const resolved = resolveLocal(state.file, node.text);
      return resolved?.node ? staticArrayElements(resolved.node, { ...state, file: resolved.file, env: moduleEnvironment(resolved.file) }, next) : null;
    }
    if (ts.isVariableDeclaration(node)) return node.initializer ? staticArrayElements(node.initializer, state, seen) : null;
    if (!ts.isArrayLiteralExpression(node)) return null;
    const elements = [];
    for (const element of node.elements) {
      if (ts.isOmittedExpression(element)) return null;
      if (ts.isSpreadElement(element)) {
        const spread = staticArrayElements(element.expression, state, seen);
        if (!spread) return null;
        elements.push(...spread);
      } else elements.push(element);
    }
    return elements;
  }

  function bindLoopValue(name: ts.BindingName, expression: ts.Expression, state: State, env: Environment): boolean {
    if (ts.isIdentifier(name)) {
      env.set(name.text, { kind: "value", file: state.file, node: expression, env: state.env });
      return true;
    }
    if (ts.isArrayBindingPattern(name)) {
      const unwrapped = unwrap(expression);
      const values = ts.isArrayLiteralExpression(unwrapped) ? unwrapped.elements : null;
      if (!values || name.elements.some((element) => ts.isOmittedExpression(element) ||
          ts.isBindingElement(element) && Boolean(element.dotDotDotToken))) return false;
      if (name.elements.length !== values.length) return false;
      return name.elements.every((element, index) => ts.isBindingElement(element) &&
        bindLoopValue(element.name, values[index], state, env));
    }
    return false;
  }

  function canBindLoopValue(name: ts.BindingName, expression: ts.Expression): boolean {
    if (ts.isIdentifier(name)) return true;
    if (!ts.isArrayBindingPattern(name)) return false;
    const unwrapped = unwrap(expression);
    const values = ts.isArrayLiteralExpression(unwrapped) ? unwrapped.elements : null;
    return Boolean(values && name.elements.length === values.length &&
      name.elements.every((element, index) => ts.isBindingElement(element) && canBindLoopValue(element.name, values[index])));
  }

  function walkExpression(node: ts.Node | null | undefined, state: State) {
    if (!node) return;
    node = unwrap(node);
    if (ts.isConditionalExpression(node)) {
      const condition = staticValue(node.condition, state);
      if (condition.known) {
        walkExpression(condition.value ? node.whenTrue : node.whenFalse, state);
        return;
      }
      const branchState = unresolvedBranch(node, state, [node.whenTrue, node.whenFalse],
        "A dynamic conditional may select different Fastify route or registration branches.");
      walkExpression(node.whenTrue, branchState);
      walkExpression(node.whenFalse, { ...branchState, env: new Environment(state.env, state.context.scope) });
      return;
    }
    if (ts.isCallExpression(node)) processCall(node, state);
    if (ts.isFunctionLike(node)) return;
    ts.forEachChild(node, (child) => walkExpression(child, state));
  }

  for (const file of files) {
    if (typeof file !== "string" || !file.trim()) { errors.push({ path: "", message: "A non-empty repository-relative file path is required." }); continue; }
    const absolute = path.resolve(repositoryRoot, file);
    if (!absolute.startsWith(`${repositoryRoot}${path.sep}`)) { errors.push({ path: file, message: "Fastify source path escapes the repository root." }); continue; }
    if (!SOURCE_EXTENSIONS.has(path.extname(absolute).toLowerCase())) continue;
    knownFiles.add(absolute);
    if (!entryOnly) moduleInfo(absolute);
  }

  // Traverse only the configured app factory export. Directories and filenames do not prove reachability.
  const appEntry = entry;
  const entryFile = typeof appEntry?.file === "string"
    ? path.resolve(repositoryRoot, application.root ?? "", appEntry.file)
    : null;
  let entryFunction: Plugin | null = null;
  if (!appEntry) {
    // With HTTP inactive, still collect concrete local route and registration facts below.
    // A missing entry is not itself an uncertainty unless a Fastify contract was declared.
  } else if (!entryFile || !entryFile.startsWith(`${repositoryRoot}${path.sep}`) || typeof appEntry?.export !== "string" || !appEntry.export) {
    emitEntryUnknown("The Fastify application entry file/export is missing or invalid; registration and duplicate-route coverage is incomplete.");
  } else if (!knownFiles.has(entryFile)) {
    // HTTP-010 owns missing-file presence. Keep startup and route reachability unresolved
    // without producing a duplicate source-read error for the absent declaration.
  } else {
    loadSource(entryFile);
    const resolved = resolveExport(entryFile, appEntry.export);
    entryFunction = resolved ? findFunction(resolved.node, resolved.file) : null;
    if (!entryFunction || parseFailed.has(entryFile)) {
      emitUnknown(entryFile, null, `The configured Fastify entry export ${appEntry.export} could not be resolved as a static factory function.`, ["HTTP-007", "HTTP-008"]);
      entryFunction = null;
    }
  }
  const emptyContext: Context = { prefix: "", prefixKnown: true, scope: "application", registrationId: "application", schemas: new Map(), reachable: true, roots: new Set<Instance>(), isEntry: true };
  if (entryFunction && bootstrap) {
    const file = path.resolve(repositoryRoot, application.root ?? "", bootstrap);
    const source = knownFiles.has(file) ? moduleInfo(file)?.record.source : null;
    if (source && !parseFailed.has(file)) {
      const env = moduleEnvironment(file);
      const state: State = { file, env, context: { ...emptyContext, bootstrapFactory: entryFunction.node }, scope: "application" };
      predeclare(source, env);
      for (const statement of source.statements) walkStatement(statement, state);
    }
  } else if (entryFunction) {
    const module = moduleInfo(entryFunction.file);
    if (module) {
      const env = moduleEnvironment(entryFunction.file);
      const state: State = { file: entryFunction.file, env,
        context: { ...emptyContext, schemas: new Map(), roots: new Set<Instance>() }, scope: "application" };
      predeclare(module.record.source, env);
      const child = stateForFunction(entryFunction, state, state.context, null);
      if (child) walkFunction(entryFunction.node, child);
    }
  }

  // Other source syntax is useful as a local fact, but it cannot establish app reachability.
  for (const file of entryOnly ? [] : knownFiles) {
    const module = moduleInfo(file);
    if (!module) continue;
    const env = moduleEnvironment(file);
    const state: State = { file, env, context: { prefix: "", prefixKnown: true, scope: relative(file), registrationId: relative(file), schemas: new Map(), reachable: false, roots: new Set<Instance>(), isEntry: false }, scope: relative(file) };
    predeclare(module.record.source, env);
    for (const statement of module.record.source.statements) walkStatement(statement, state);
    for (const statement of module.record.source.statements) {
      if (ts.isFunctionDeclaration(statement)) {
        const fn = { file, node: statement, name: statement.name?.text ?? "anonymous" };
        const child = stateForFunction(fn, state, state.context, null);
        if (child) walkFunction(statement, child);
      } else if (ts.isVariableStatement(statement)) {
        for (const declaration of statement.declarationList.declarations) {
          const value = unwrap(declaration.initializer);
          if (value && (ts.isArrowFunction(value) || ts.isFunctionExpression(value))) {
            const fn = { file, node: value, name: identifier(declaration.name) ?? "anonymous" };
            const typeSaysPlugin = fastifyType(declaration.type, ["FastifyPluginAsync", "FastifyPluginCallback", "FastifyPlugin"], state);
            const receiver: Instance | null = typeSaysPlugin ? { kind: "instance", scope: state.context.scope, schemas: state.context.schemas } : null;
            const child = stateForFunction(fn, state, state.context, receiver);
            if (child) walkFunction(value, child);
          }
        }
      }
    }
  }

  // Registered plugin declarations may also have appeared in the detached source scan.
  const reachableSites = new Set(routes.filter((route) => route.reachable).map((route) => `${route.path}:${route.line}:${route.column}:${route.method}`));
  for (let index = routes.length - 1; index >= 0; index -= 1) {
    const route = routes[index];
    if (!route.reachable && reachableSites.has(`${route.path}:${route.line}:${route.column}:${route.method}`)) routes.splice(index, 1);
  }
  const reachableRegistrations = new Set(registrations.filter((registration) => registration.reachable)
    .map((registration) => `${registration.path}:${registration.line}:${registration.column}:${registration.target}:${registration.prefix}`));
  for (let index = registrations.length - 1; index >= 0; index -= 1) {
    const registration = registrations[index];
    if (!registration.reachable && reachableRegistrations.has(`${registration.path}:${registration.line}:${registration.column}:${registration.target}:${registration.prefix}`)) registrations.splice(index, 1);
  }
  const reachableRouteSites = new Set(routes.filter((route) => route.reachable).map((route) => `${route.path}:${route.line}:${route.column}`));
  const reachableUnknownSites = new Set(unknown.filter((entry) => entry.reachable === true)
    .map((entry) => `${entry.path}:${entry.line}:${entry.column}:${entry.ruleIds.join(",")}:${entry.reason}`));
  for (let index = unknown.length - 1; index >= 0; index -= 1) {
    const entry = unknown[index];
    const key = `${entry.path}:${entry.line}:${entry.column}:${entry.ruleIds.join(",")}:${entry.reason}`;
    if (entry.reachable === false && (reachableRouteSites.has(`${entry.path}:${entry.line}:${entry.column}`) || reachableUnknownSites.has(key))) unknown.splice(index, 1);
  }
  const reachableLifecycleSites = new Set(lifecycle.filter((fact) => fact.reachable)
    .map((fact) => `${fact.path}:${fact.line}:${fact.column}:${fact.kind}:${fact.signal ?? ""}`));
  for (let index = lifecycle.length - 1; index >= 0; index -= 1) {
    const fact = lifecycle[index];
    if (!fact.reachable && reachableLifecycleSites.has(`${fact.path}:${fact.line}:${fact.column}:${fact.kind}:${fact.signal ?? ""}`)) lifecycle.splice(index, 1);
  }
  const inputs = includeInputs ? [...sourceCache, ...jsonCache].map(([file, record]) => ({
    path: relative(file), fingerprint: record?.fingerprint ?? null,
  })).sort((a, b) => a.path.localeCompare(b.path)) : undefined;
  return { routes, registrations, lifecycle, options: optionRegistrations, corsGuards, logging: loggingConfigurations,
    unknown, errors, entryObserved: bootstrap ? bootstrapObserved : entryFunction !== null,
    ...(inputs ? { inputs } : {}) };
}
