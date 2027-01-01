import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import ts from "typescript";

import type { FastifyOptions } from "#src/features/repository/infrastructure/observation/fastify-facts.types.js";
import { Environment, identifier, propertyName, unwrap } from "#src/features/repository/infrastructure/observation/fastify-syntax.js";
import type { Binding, Context, FunctionNode, Imported, Instance, Plugin, Property, State, Value } from "#src/features/repository/infrastructure/observation/fastify-syntax.types.js";
import type { resolveModuleSpecifier } from "#src/features/repository/infrastructure/observation/module-specifier-resolver.js";

interface Source { source: ts.SourceFile; file: string; text: string; fingerprint?: string }
type Exported = { kind: "local"; name: string } | { kind: "expression"; node: ts.Node } |
  { kind: "reexport"; name: string; specifier: string };
interface ModuleInfo {
  file: string; record: Source; imports: Map<string, Imported>; declarations: Map<string, ts.Node>;
  exports: Map<string, Exported>; starExports: { kind: "star"; specifier: string }[];
}
interface SymbolInfo { file: string; name: string; node?: ts.Node; kind?: "fastify-import" }
type Resolution = { status: "resolved"; value: SymbolInfo } | { status: "missing" | "unknown" };
type FunctionTarget = Plugin | { unresolvedExport: true; file: string; name: string; node?: never };

export const SOURCE_EXTENSIONS = new Set([".cjs", ".cts", ".js", ".jsx", ".mjs", ".mts", ".ts", ".tsx"]);
const ROUTE_SCHEMA_RULES: Record<string, string[]> = {
  body: ["HTTP-002"],
  params: ["HTTP-003"],
  querystring: ["HTTP-004"],
  response: ["HTTP-005", "HTTP-006"],
};
export const ALL_SCHEMA_RULES = Object.values(ROUTE_SCHEMA_RULES).flat();
const slash = (value: string) => value.split(path.sep).join("/");

function declarationName(node: ts.Node) {
  if (ts.isVariableDeclaration(node) || ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) return identifier(node.name);
  return null;
}

interface ResolutionOptions {
  repositoryRoot: string;
  settings: NonNullable<FastifyOptions["settings"]>;
  workspaceImports: ReadonlyMap<string, Set<string>>;
  includeInputs?: boolean;
  useResolveModuleSpecifier: typeof resolveModuleSpecifier;
  errors: { path: string; line?: number; column?: number; message: string }[];
  emitUnknown: (file: string, node: ts.Node | null, reason: string, ruleIds: string[], reachable?: boolean, registrationScope?: string) => void;
}

interface FastifyResolution {
  sourceCache: ReadonlyMap<string, Source | null>;
  parseFailed: ReadonlySet<string>;
  relative: (file: string) => string;
  inputs: () => { path: string; fingerprint: string | null }[];
  loadSource: (file: string, requestedBy?: string) => Source | null | undefined;
  moduleInfo: (file: string) => ModuleInfo | null | undefined;
  importTarget: (importer: string, specifier: string) => string | null;
  resolveExport: (file: string, name: string, seen?: Set<string>) => SymbolInfo | null;
  resolveLocal: (file: string, name: string, seen?: Set<string>) => SymbolInfo | null;
  importedSymbol: (binding: Extract<Binding, { kind: "import" }>) => (SymbolInfo & { node: ts.Node }) | null;
  propertyExpression: (node: ts.Node | null | undefined, key: string, state: State, seen?: Set<string>) => Property;
  staticValue: (node: ts.Node | null | undefined, state: State, seen?: Set<string>) => Value;
  staticOptionValue: (node: ts.Node | null | undefined, state: State) => Value;
  moduleEnvironment: (file: string, parent?: Environment | null) => Environment;
  findFunction: (node: ts.Node | null | undefined, file: string, seen?: Set<string>) => Plugin | null;
  expressionBinding: (node: ts.Node | null | undefined, state: State, seen?: Set<string>) => Binding | null;
  functionFromExpression: (node: ts.Node, state: State) => FunctionTarget | null;
  stateForFunction: (fn: Plugin, parentState: State, context: Context, receiver: Instance | null, args?: readonly ts.Expression[]) => State | null;
  fastifyType: (type: ts.TypeNode | undefined, expected: string[], state: State, seen?: Set<string>) => boolean;
  findFastifyConstructor: (node: ts.Node | null | undefined, state: State) => ts.CallExpression | null;
  predeclare: (node: ts.Block | ts.SourceFile, env: Environment) => void;
  routeSchema: (routeOptions: ts.Node | null | undefined, state: State, node: ts.Node) => Record<string, unknown>;
}

/** Resolves sources, lexical bindings and static values for one Fastify collection. */
class FastifyResolutionSession {
  readonly sourceCache = new Map<string, Source | null>();
  readonly jsonCache = new Map<string, { fingerprint: string | null; result: Value }>();
  readonly moduleCache = new Map<string, ModuleInfo>();
  readonly parseFailed = new Set<string>();

  constructor(private readonly options: ResolutionOptions) {}

  relative(file: string) { return slash(path.relative(this.options.repositoryRoot, path.resolve(file))); }

  loadSource(file: string, requestedBy = file) {
    const absolute = path.resolve(file);
    const ext = path.extname(absolute).toLowerCase();
    if (!SOURCE_EXTENSIONS.has(ext)) return null;
    if (this.sourceCache.has(absolute)) return this.sourceCache.get(absolute);
    try {
      const bytes = fs.readFileSync(absolute);
      const text = bytes.toString("utf8");
      const scriptKind = ext === ".tsx" ? ts.ScriptKind.TSX : ext === ".jsx" ? ts.ScriptKind.JSX
        : [".ts", ".mts", ".cts"].includes(ext) ? ts.ScriptKind.TS : ts.ScriptKind.JS;
      const source = ts.createSourceFile(absolute, text, ts.ScriptTarget.Latest, true, scriptKind);
      const record = { file: absolute, source, text,
        ...(this.options.includeInputs ? { fingerprint: `sha256:${createHash("sha256").update(bytes).digest("hex")}` } : {}) };
      this.sourceCache.set(absolute, record);
      for (const diagnostic of (source as ts.SourceFile & { parseDiagnostics?: ts.Diagnostic[] }).parseDiagnostics ?? []) {
        this.parseFailed.add(absolute);
        const pos = diagnostic.start ?? 0;
        const { line, character } = source.getLineAndCharacterOfPosition(pos);
        this.options.errors.push({ path: this.relative(absolute), line: line + 1, column: character + 1,
          message: ts.flattenDiagnosticMessageText(diagnostic.messageText, " ") });
      }
      return record;
    } catch (error) {
      const row = { path: this.relative(absolute), message: `Could not read Fastify source: ${error instanceof Error ? error.message : String(error)}` };
      this.options.errors.push(row);
      if (requestedBy !== absolute) this.options.emitUnknown(requestedBy, null, `Imported source ${this.relative(absolute)} could not be read.`, ["HTTP-008"]);
      this.sourceCache.set(absolute, null);
      return null;
    }
  }

  importTarget(importer: string, specifier: string) {
    const observed = this.options.workspaceImports.get(JSON.stringify([this.relative(importer), specifier]));
    if (observed && observed.size > 1) return null;
    const result = observed ? null
      : this.options.useResolveModuleSpecifier({ importerPath: importer, specifier, settings: { ...this.options.settings, root: this.options.repositoryRoot } as NonNullable<Parameters<typeof resolveModuleSpecifier>[0]>["settings"], cwd: this.options.repositoryRoot });
    const source = observed?.values().next().value ?? (result?.kind !== "package" ? result?.target : null);
    if (!source) return null;
    const target = path.resolve(this.options.repositoryRoot, source);
    return target.startsWith(`${this.options.repositoryRoot}${path.sep}`) ? target : null;
  }

  readJsonImport(file: string) {
    if (!this.jsonCache.has(file)) {
      let fingerprint = null;
      let result: Value = { known: false };
      try {
        const bytes = fs.readFileSync(file);
        if (this.options.includeInputs) fingerprint = `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
        result = { known: true, value: JSON.parse(bytes.toString("utf8")) };
      } catch {
        // An unavailable or invalid JSON import cannot establish schema evidence.
      }
      this.jsonCache.set(file, { fingerprint, result });
    }
    return this.jsonCache.get(file)!.result;
  }

  moduleInfo(file: string) {
    const absolute = path.resolve(file);
    if (this.moduleCache.has(absolute)) return this.moduleCache.get(absolute);
    const record = this.loadSource(absolute);
    if (!record || this.parseFailed.has(absolute)) return null;
    const imports = new Map<string, Imported>();
    const declarations = new Map<string, ts.Node>();
    const exports = new Map<string, Exported>();
    const starExports: ModuleInfo["starExports"] = [];
    const module: ModuleInfo = { file: absolute, record, imports, declarations, exports, starExports };
    this.moduleCache.set(absolute, module);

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

  resolveLocal(file: string, name: string, seen = new Set<string>()) {
    const result = this.resolveLocalResult(file, name, seen);
    return result.status === "resolved" ? result.value : null;
  }

  resolveLocalResult(file: string, name: string, seen = new Set<string>()): Resolution {
    const absolute = path.resolve(file);
    const key = `${absolute}:${name}`;
    if (seen.has(key)) return { status: "unknown" };
    const next = new Set(seen).add(key);
    const module = this.moduleInfo(absolute);
    if (!module) return { status: "unknown" };
    if (module.declarations.has(name)) {
      return { status: "resolved", value: { file: module.file, node: module.declarations.get(name), name } };
    }
    const imported = module.imports.get(name);
    if (!imported) return { status: "missing" };
    if (imported.specifier === "fastify" && imported.name !== "*") {
      return { status: "resolved", value: { kind: "fastify-import", file: module.file, name: imported.name } };
    }
    const target = this.importTarget(absolute, imported.specifier);
    return target ? this.resolveExportResult(target, imported.name, next) : { status: "unknown" };
  }

  exportIdentity(value: SymbolInfo) {
    return `${path.resolve(value.file)}:${value.name ?? ""}:${value.node?.pos ?? ""}:${value.kind ?? ""}`;
  }

  resolveExportResult(file: string, name: string, seen = new Set<string>()): Resolution {
    const key = `${path.resolve(file)}:export:${name}`;
    if (seen.has(key)) return { status: "unknown" };
    const next = new Set(seen).add(key);
    const module = this.moduleInfo(file);
    if (!module) return { status: "unknown" };
    const exported = module.exports.get(name);
    if (exported?.kind === "local") return this.resolveLocalResult(file, exported.name, next);
    if (exported?.kind === "expression") return { status: "resolved", value: { file: module.file, node: exported.node, name: "default" } };
    if (exported?.kind === "reexport") {
      const target = this.importTarget(file, exported.specifier);
      return target ? this.resolveExportResult(target, exported.name, next) : { status: "unknown" };
    }

    // ECMAScript export-star declarations never forward a module's default export.
    if (name === "default") return { status: "missing" };
    if (!module.starExports.length) return { status: "missing" };
    const matches = new Map<string, SymbolInfo>();
    let uncertain = false;
    for (const star of module.starExports) {
      const target = this.importTarget(file, star.specifier);
      if (!target) {
        uncertain = true;
        continue;
      }
      const result = this.resolveExportResult(target, name, next);
      if (result.status === "resolved") matches.set(this.exportIdentity(result.value), result.value);
      else if (result.status === "unknown") uncertain = true;
    }
    if (matches.size > 1 || uncertain) return { status: "unknown" };
    if (matches.size === 1) return { status: "resolved", value: matches.values().next().value! };
    return { status: "missing" };
  }

  resolveExport(file: string, name: string, seen = new Set<string>()) {
    const result = this.resolveExportResult(file, name, seen);
    return result.status === "resolved" ? result.value : null;
  }

  moduleEnvironment(file: string, parent: Environment | null = null) {
    const module = this.moduleInfo(file);
    const env = new Environment(parent, this.relative(file));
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

  localTypeImport(name: string, state: State) {
    const direct = state.env.get(name);
    if (direct?.kind === "fastify-type") return direct.name;
    if (direct?.kind === "import" && direct.specifier === "fastify") return direct.name;
    return null;
  }

  fastifyType(type: ts.TypeNode | undefined, expected: string[], state: State, seen = new Set<string>()): boolean {
    if (!type) return false;
    if (ts.isParenthesizedTypeNode(type)) return this.fastifyType(type.type, expected, state, seen);
    if (ts.isIntersectionTypeNode(type) || ts.isUnionTypeNode(type)) return type.types.some((item) => this.fastifyType(item, expected, state, seen));
    if (!ts.isTypeReferenceNode(type)) return false;
    const name = ts.isIdentifier(type.typeName) ? type.typeName.text
      : ts.isQualifiedName(type.typeName) ? type.typeName.right.text : null;
    if (!name) return false;
    const imported = this.localTypeImport(name, state);
    if (imported && expected.includes(imported)) return true;
    const local = this.resolveLocal(state.file, name);
    if (!local?.node || !ts.isTypeAliasDeclaration(local.node)) return false;
    const key = `${local.file}:${name}`;
    if (seen.has(key)) return false;
    return this.fastifyType(local.node.type, expected, { ...state, file: local.file, env: this.moduleEnvironment(local.file) }, new Set(seen).add(key));
  }

  staticArrayValue(node: ts.ArrayLiteralExpression, state: State, seen: Set<string>): Value {
    const value: unknown[] = [];
    for (const item of node.elements) {
      if (ts.isSpreadElement(item)) {
        const expanded = this.staticValue(item.expression, state, seen);
        if (!expanded.known || !Array.isArray(expanded.value)) return { known: false };
        for (const element of expanded.value) value.push(element);
      } else {
        const itemValue = this.staticValue(item, state, seen);
        if (!itemValue.known) return { known: false };
        value.push(itemValue.value);
      }
    }
    return { known: true, value };
  }

  staticObjectValue(node: ts.ObjectLiteralExpression, state: State, seen: Set<string>): Value {
    const value: Record<string, unknown> = {};
    for (const property of node.properties) {
      if (ts.isSpreadAssignment(property)) {
        const spread = this.staticValue(property.expression, state, seen);
        if (!spread.known || !spread.value || typeof spread.value !== "object" || Array.isArray(spread.value)) return { known: false };
        Object.assign(value, spread.value);
        continue;
      }
      const key = propertyName(property.name);
      if (key === null) return { known: false };
      let item;
      if (ts.isPropertyAssignment(property)) item = this.staticValue(property.initializer, state, seen);
      else if (ts.isShorthandPropertyAssignment(property)) item = this.staticValue(property.name, state, seen);
      else return { known: false };
      if (!item.known) return { known: false };
      value[key] = item.value;
    }
    return { known: true, value };
  }

  staticArrayCall(node: ts.CallExpression, callee: ts.PropertyAccessExpression, state: State, next: Set<string>): Value {
    const elements = this.staticValue(callee.expression, state, next);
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
      const item = this.staticValue(projection, { ...state, env }, next);
      if (!item.known) return { known: false };
      if (callee.name.text === "map") values.push(item.value);
      else if (item.value) values.push(element);
    }
    return { known: true, value: values };
  }

  staticCallValue(node: ts.CallExpression, state: State, seen: Set<string>): Value {
    const key = `${state.file}:static-call:${node.pos}:${node.end}`;
    if (seen.has(key)) return { known: false };
    const next = new Set(seen).add(key);
    const callee = node.expression;
    if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && callee.expression.text === "Object" &&
        state.env.get("Object") === undefined) {
      if (["freeze", "keys"].includes(callee.name.text) && node.arguments.length === 1) {
        const operand = this.staticValue(node.arguments[0], state, next);
        if (callee.name.text === "freeze") return operand;
        return operand.known && operand.value !== null && typeof operand.value === "object"
          ? { known: true, value: Object.keys(operand.value) } : { known: false };
      }
      if (callee.name.text === "hasOwn" && node.arguments.length === 2) {
        const object = this.staticValue(node.arguments[0], state, next);
        const property = this.staticValue(node.arguments[1], state, next);
        return object.known && object.value !== null && typeof object.value === "object" && property.known &&
          (typeof property.value === "number" || typeof property.value === "string")
          ? { known: true, value: Object.hasOwn(object.value, property.value) } : { known: false };
      }
    }
    if (ts.isPropertyAccessExpression(callee) && ["map", "filter"].includes(callee.name.text) && node.arguments.length === 1) {
      return this.staticArrayCall(node, callee, state, next);
    }
    if (node.arguments.some((argument) => ts.isSpreadElement(argument))) return { known: false };
    const fn = this.functionFromExpression(node.expression, state);
    if (!fn?.node?.body || fn.node.parameters.some((parameter) => !ts.isIdentifier(parameter.name) || parameter.initializer) ||
        fn.node.parameters.length !== node.arguments.length) return { known: false };
    const expression = ts.isBlock(fn.node.body)
      ? fn.node.body.statements.length === 1 && ts.isReturnStatement(fn.node.body.statements[0])
        ? fn.node.body.statements[0].expression : null
      : fn.node.body;
    if (!expression) return { known: false };
    const env = this.moduleEnvironment(fn.file);
    for (let index = 0; index < fn.node.parameters.length; index += 1) {
      env.set((fn.node.parameters[index].name as ts.Identifier).text, { kind: "value", file: state.file,
        node: node.arguments[index], env: state.env });
    }
    return this.staticValue(expression, { ...state, file: fn.file, env }, next);
  }

  staticIdentifierValue(node: ts.Identifier, state: State, seen: Set<string>): Value {
    const binding = state.env.get(node.text);
    if (binding?.kind === "static-value") return { known: true, value: binding.value };
    if (binding?.kind === "value") {
      const key = `${binding.file}:${node.text}:${binding.node.pos}`;
      if (seen.has(key)) return { known: false };
      return this.staticValue(binding.node, { ...state, file: binding.file, env: binding.env }, new Set(seen).add(key));
    }
    if (binding?.kind === "declaration") {
      const expression = this.declarationExpression(binding.node);
      if (!expression) return { known: false };
      const key = `${binding.file}:${node.text}:${binding.node.pos}`;
      if (seen.has(key)) return { known: false };
      return this.staticValue(expression, { ...state, file: binding.file }, new Set(seen).add(key));
    }
    if (binding?.kind === "import") {
      if (binding.name === "default" && !binding.typeOnly && binding.specifier.endsWith(".json")) {
        const file = this.importTarget(binding.file, binding.specifier);
        if (file && path.extname(file) === ".json") return this.readJsonImport(file);
      }
      const resolved = this.importedSymbol(binding);
      if (!resolved) return { known: false };
      const key = `${resolved.file}:${binding.name}:${resolved.node.pos}`;
      if (seen.has(key)) return { known: false };
      return this.staticValue(resolved.node, { ...state, file: resolved.file, env: this.moduleEnvironment(resolved.file) }, new Set(seen).add(key));
    }
    if (binding?.kind === "unknown") return { known: false };
    const resolved = this.resolveLocal(state.file, node.text);
    if (resolved?.node) {
      const expression = this.declarationExpression(resolved.node);
      if (expression) return this.staticValue(expression, { ...state, file: resolved.file, env: this.moduleEnvironment(resolved.file) }, seen);
    }
    return { known: false };
  }

  staticValue(node: ts.Node | null | undefined, state: State, seen = new Set<string>()): Value {
    node = unwrap(node);
    if (!node) return { known: false };
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return { known: true, value: node.text };
    if (ts.isTemplateExpression(node)) {
      let value = node.head.text;
      for (const span of node.templateSpans) {
        const part = this.staticValue(span.expression, state, seen);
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
      const property = this.propertyExpression(node.expression, node.name.text, state, next);
      if (property.node) return this.staticValue(property.node, property.state, next);
      const object = this.staticValue(node.expression, state, next);
      return object.known && object.value && typeof object.value === "object" && Object.hasOwn(object.value, node.name.text)
        ? { known: true, value: Reflect.get(object.value, node.name.text) } : { known: false };
    }
    if (ts.isElementAccessExpression(node)) {
      const object = this.staticValue(node.expression, state, seen);
      const property = this.staticValue(node.argumentExpression, state, seen);
      return object.known && object.value && typeof object.value === "object" && property.known &&
        (typeof property.value === "number" || typeof property.value === "string") && Object.hasOwn(object.value, property.value)
        ? { known: true, value: Reflect.get(object.value, property.value) } : { known: false };
    }
    if (ts.isNumericLiteral(node)) return { known: true, value: Number(node.text) };
    if (node.kind === ts.SyntaxKind.TrueKeyword) return { known: true, value: true };
    if (node.kind === ts.SyntaxKind.FalseKeyword) return { known: true, value: false };
    if (node.kind === ts.SyntaxKind.NullKeyword) return { known: true, value: null };
    if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.ExclamationToken) {
      const operand = this.staticValue(node.operand, state, seen);
      return operand.known ? { known: true, value: !operand.value } : { known: false };
    }
    if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.MinusToken && ts.isNumericLiteral(node.operand)) {
      return { known: true, value: -Number(node.operand.text) };
    }
    if (ts.isArrayLiteralExpression(node)) return this.staticArrayValue(node, state, seen);
    if (ts.isObjectLiteralExpression(node)) return this.staticObjectValue(node, state, seen);
    if (ts.isCallExpression(node)) return this.staticCallValue(node, state, seen);
    if (ts.isIdentifier(node)) return this.staticIdentifierValue(node, state, seen);
    return { known: false };
  }

  staticOptionValue(node: ts.Node | null | undefined, state: State): Value {
    node = unwrap(node);
    if (!node) return { known: false };
    if (ts.isConditionalExpression(node)) {
      const condition = this.staticValue(node.condition, state);
      return condition.known
        ? this.staticOptionValue(condition.value ? node.whenTrue : node.whenFalse, state)
        : { known: false };
    }
    if (ts.isIdentifier(node)) {
      const binding = state.env.get(node.text);
      if (binding?.kind === "value") return this.staticOptionValue(binding.node, { ...state, file: binding.file, env: binding.env });
      if (binding?.kind === "declaration") {
        const expression = this.declarationExpression(binding.node);
        return expression ? this.staticOptionValue(expression, { ...state, file: binding.file }) : { known: false };
      }
    }
    if (ts.isPropertyAccessExpression(node) && this.isEnvironmentObject(node.expression, state)) {
      return { known: true, value: { $env: node.name.text } };
    }
    if (ts.isElementAccessExpression(node) && this.isEnvironmentObject(node.expression, state)) {
      const key = this.staticValue(node.argumentExpression, state);
      return key.known && typeof key.value === "string" ? { known: true, value: { $env: key.value } } : { known: false };
    }
    if (ts.isObjectLiteralExpression(node)) {
      const value: Record<string, unknown> = {};
      const unknownFields = [];
      let unknownSpread = false;
      const overriddenAfterUnknownSpread = new Set<string>();
      for (const property of node.properties) {
        if (ts.isSpreadAssignment(property)) {
          const spread = this.staticOptionValue(property.expression, state);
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
        const item = this.staticOptionValue(expression, state);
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
    return this.staticValue(node, state);
  }

  isProcessEnvironment(node: ts.Node, state: State) {
    node = unwrap(node);
    return ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) &&
      node.expression.text === "process" && state.env.get("process") === undefined && node.name.text === "env";
  }

  isEnvironmentObject(node: ts.Node, state: State, seen = new Set<string>()): boolean {
    node = unwrap(node);
    if (this.isProcessEnvironment(node, state)) return true;
    if (ts.isIdentifier(node)) {
      const binding = state.env.get(node.text);
      if (!binding || (binding.kind !== "declaration" && binding.kind !== "value")) return false;
      const key = `${binding.file}:${node.text}:${binding.node.pos}`;
      if (seen.has(key)) return false;
      const next = new Set(seen).add(key);
      const initializer = binding.kind === "declaration" ? this.declarationExpression(binding.node) : binding.node;
      return initializer ? this.isEnvironmentObject(initializer, { ...state, file: binding.file,
        env: binding.env ?? state.env }, next) : false;
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) {
      // An injected environment object and process.env expose the same named keys.
      // Preserve the key's source name without trying to evaluate either runtime value.
      return this.isProcessEnvironment(node.right, state);
    }
    return false;
  }

  declarationExpression(node: ts.Node) {
    if (ts.isVariableDeclaration(node)) return node.initializer ? unwrap(node.initializer) : null;
    if (ts.isExportAssignment(node)) return unwrap(node.expression);
    return null;
  }

  resolveSymbolNode(file: string, name: string, seen = new Set<string>()) {
    const resolved = this.resolveExport(file, name, seen);
    if (!resolved?.node) return null;
    let node = resolved.node;
    const key = `${resolved.file}:${name}:${node.pos}`;
    if (seen.has(key)) return null;
    const next = new Set(seen).add(key);
    const unwrapped = unwrap(node);
    if (ts.isIdentifier(unwrapped)) {
      const local = this.resolveLocal(resolved.file, unwrapped.text, next);
      return local?.node ? { ...local, node: local.node } : null;
    }
    if (ts.isVariableDeclaration(node) && node.initializer) node = unwrap(node.initializer);
    return { file: resolved.file, node, name };
  }

  importedSymbol(binding: Extract<Binding, { kind: "import" }>) {
    const target = this.importTarget(binding.file, binding.specifier);
    return target ? this.resolveSymbolNode(target, binding.name) : null;
  }

  identifierBinding(node: ts.Identifier, state: State, seen: Set<string>): Binding | null {
    const binding = state.env.get(node.text);
    if (binding?.kind === "fastify-factory" || binding?.kind === "fastify-namespace" || binding?.kind === "fastify-dynamic-namespace" ||
      binding?.kind === "fastify-dynamic-factory" || binding?.kind === "instance" ||
      binding?.kind === "unresolved-instance" ||
      binding?.kind === "plugin" || binding?.kind === "method" || binding?.kind === "unknown") return binding;
    if (binding?.kind === "value") {
      const key = `${binding.file}:${node.text}:${binding.node.pos}`;
      if (seen.has(key)) return null;
      return this.expressionBinding(binding.node, { ...state, file: binding.file, env: binding.env }, new Set(seen).add(key));
    }
    if (binding?.kind === "declaration") {
      if (ts.isFunctionDeclaration(binding.node)) return { kind: "plugin", file: binding.file, node: binding.node, name: node.text };
      const expression = this.declarationExpression(binding.node);
      return expression ? this.expressionBinding(expression, { ...state, file: binding.file }, seen) : null;
    }
    if (binding?.kind === "import") {
      if (binding.specifier === "fastify") return binding.name === "default" || binding.name === "fastify" ? { kind: "fastify-factory" } : null;
      const target = this.importedSymbol(binding);
      return target ? this.expressionBinding(target.node, { ...state, file: target.file, env: this.moduleEnvironment(target.file) }, seen) :
        { kind: "import-function", file: this.importTarget(binding.file, binding.specifier), name: binding.name, specifier: binding.specifier };
    }
    const resolved = this.resolveLocal(state.file, node.text);
    if (resolved?.node) return this.expressionBinding(resolved.node, { ...state, file: resolved.file, env: this.moduleEnvironment(resolved.file) }, seen);
    return null;
  }

  callBinding(node: ts.CallExpression, state: State, seen: Set<string>): Binding | null {
    if (node.expression.kind === ts.SyntaxKind.ImportKeyword && ts.isStringLiteral(node.arguments[0]) && node.arguments[0].text === "fastify") {
      return { kind: "fastify-dynamic-namespace", file: state.file };
    }
    if (ts.isIdentifier(node.expression) && node.expression.text === "require" && state.env.get("require") === undefined &&
        ts.isStringLiteral(node.arguments[0]) && node.arguments[0].text === "fastify") return { kind: "fastify-factory" };
    const callee = this.expressionBinding(node.expression, state, seen);
    if (callee?.kind === "fastify-factory") {
      const exposure = node.arguments.length === 0
        ? { known: true, found: false } as const
        : this.propertyExpression(node.arguments[0], "exposeHeadRoutes", state);
      let exposeHeadRoutes = exposure.known && !exposure.found ? true : null;
      if (exposure.found && exposure.known) {
        const value = this.staticValue(exposure.node, exposure.state);
        if (value.known && typeof value.value === "boolean") exposeHeadRoutes = value.value;
      }
      return { kind: "instance", scope: state.scope, schemas: state.context.schemas,
        fastifyRootId: `${path.resolve(state.file)}:${node.pos}`, exposeHeadRoutes };
    }
    if (callee?.kind === "fastify-dynamic-factory") return { kind: "unresolved-instance", file: state.file, reason: "dynamic-fastify-import" };
    if (callee?.kind === "method" && callee.method === "withtypeprovider" && callee.instance?.kind === "instance") return callee.instance;
    if (callee?.kind === "method" && callee.method === "withtypeprovider" && callee.instance?.kind === "unresolved-instance") return callee.instance;
    const fn = this.functionFromExpression(node.expression, state);
    const returnKey = fn ? `${path.resolve(fn.file)}:${fn.node?.pos ?? fn.name}:factory-return` : null;
    if (fn && !fn.unresolvedExport && !state.factoryReturnSeen?.has(returnKey!) &&
        this.functionReturnsFastifyInstance(fn, state, node.arguments, state.factoryReturnSeen ?? new Set<string>())) {
      return { kind: "unresolved-instance", file: fn.file, name: fn.name };
    }
    return null;
  }

  expressionBinding(node: ts.Node | null | undefined, state: State, seen = new Set<string>()): Binding | null {
    node = unwrap(node);
    if (!node) return null;
    if (ts.isAwaitExpression(node)) return this.expressionBinding(node.expression, state, seen);
    if (ts.isIdentifier(node)) return this.identifierBinding(node, state, seen);
    if (ts.isPropertyAccessExpression(node)) {
      const object = this.expressionBinding(node.expression, state, seen);
      if (object?.kind === "fastify-namespace" && ["default", "fastify"].includes(node.name.text)) return { kind: "fastify-factory" };
      if (object?.kind === "fastify-dynamic-namespace" && ["default", "fastify"].includes(node.name.text)) return { kind: "fastify-dynamic-factory" };
      if (object?.kind === "instance" || object?.kind === "unresolved-instance") return { kind: "method", method: node.name.text.toLowerCase(), instance: object };
      return null;
    }
    if (ts.isCallExpression(node)) return this.callBinding(node, state, seen);
    if (ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isFunctionDeclaration(node)) {
      return { kind: "plugin", file: state.file, node, name: node.name?.text ?? "anonymous", state };
    }
    return null;
  }

  propertyExpression(node: ts.Node | null | undefined, key: string, state: State, seen = new Set<string>()): Property {
    node = unwrap(node);
    if (!node) return { found: false, known: false };
    if (ts.isIdentifier(node)) {
      const binding = state.env.get(node.text);
      const id = `${state.file}:object:${node.text}`;
      if (seen.has(id)) return { found: false, known: false };
      const next = new Set(seen).add(id);
      if (binding?.kind === "value") {
        return this.propertyExpression(binding.node, key, { ...state, file: binding.file, env: binding.env }, next);
      }
      if (binding?.kind === "declaration") return this.propertyExpression(binding.node, key, { ...state, file: binding.file }, next);
      if (binding?.kind === "import") {
        const resolved = this.importedSymbol(binding);
        if (resolved) return this.propertyExpression(resolved.node, key, { ...state, file: resolved.file, env: this.moduleEnvironment(resolved.file) }, next);
        return { found: false, known: false };
      }
      if (binding?.kind === "unknown") return { found: false, known: false };
      const resolved = this.resolveLocal(state.file, node.text);
      return resolved?.node ? this.propertyExpression(resolved.node, key, { ...state, file: resolved.file, env: this.moduleEnvironment(resolved.file) }, next) : { found: false, known: false };
    }
    if (ts.isVariableDeclaration(node)) return node.initializer ? this.propertyExpression(node.initializer, key, state, seen) : { found: false, known: false };
    if (ts.isConditionalExpression(node)) {
      const condition = this.staticValue(node.condition, state, seen);
      if (condition.known) return this.propertyExpression(condition.value ? node.whenTrue : node.whenFalse, key, state, seen);
      const first = this.propertyExpression(node.whenTrue, key, state, seen);
      const second = this.propertyExpression(node.whenFalse, key, state, seen);
      return { found: false, known: first.known && second.known && !first.found && !second.found };
    }
    if (ts.isObjectLiteralExpression(node)) {
      for (const property of [...node.properties].reverse()) {
        if (ts.isSpreadAssignment(property)) {
          const spread = this.propertyExpression(property.expression, key, state, seen);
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

  findFunction(node: ts.Node | null | undefined, file: string, seen = new Set<string>()): Plugin | null {
    node = unwrap(node);
    if (!node) return null;
    if (ts.isArrowFunction(node) || ts.isFunctionExpression(node) || (ts.isFunctionDeclaration(node) && node.body)) {
      return { file, node, name: node.name?.text ?? "anonymous" };
    }
    if (ts.isVariableDeclaration(node) && node.initializer) return this.findFunction(node.initializer, file, seen);
    if (ts.isExportAssignment(node)) return this.findFunction(node.expression, file, seen);
    if (ts.isIdentifier(node)) {
      const key = `${file}:${node.text}`;
      if (seen.has(key)) return null;
      const resolved = this.resolveLocal(file, node.text, seen);
      return resolved?.node ? this.findFunction(resolved.node, resolved.file, new Set(seen).add(key)) : null;
    }
    return null;
  }

  functionFromExpression(node: ts.Node, state: State): FunctionTarget | null {
    node = unwrap(node);
    if (ts.isIdentifier(node)) {
      const binding = state.env.get(node.text);
      if (binding?.kind === "plugin") return binding;
      if (binding?.kind === "import") {
        const resolved = this.importedSymbol(binding);
        if (resolved) {
          const fn = this.findFunction(resolved.node, resolved.file);
          const registrationTarget = this.importTarget(binding.file, binding.specifier);
          return fn ? { ...fn, name: binding.name === "default" ? fn.name : binding.name, registrationTarget } : null;
        }
        const target = this.importTarget(binding.file, binding.specifier);
        return target ? { file: target, name: binding.name, unresolvedExport: true } : null;
      }
      if (binding?.kind === "value") return this.functionFromExpression(binding.node, { ...state, file: binding.file, env: binding.env });
      const local = this.resolveLocal(state.file, node.text);
      return local ? this.findFunction(local.node, local.file) : null;
    }
    return this.findFunction(node, state.file);
  }

  functionReturnsFastifyInstance(fn: Plugin, parentState: State, args: readonly ts.Expression[] = [], seen = new Set<string>()): boolean {
    if (!fn?.node?.body || !fn.file) return false;
    const key = `${path.resolve(fn.file)}:${fn.node.pos}:factory-return`;
    if (seen.has(key)) return false;
    const nextSeen = new Set(seen).add(key);
    const context = { ...parentState.context, isEntry: false };
    const state = this.stateForFunction(fn, parentState, context, null, args);
    if (!state) return false;
    state.factoryReturnSeen = nextSeen;

    const isFastifyValue = (expression: ts.Node, currentState: State) => {
      const binding = this.expressionBinding(expression, currentState);
      return binding?.kind === "instance" || binding?.kind === "unresolved-instance";
    };
    const scanStatement = (statement: ts.Node | undefined, currentState: State): boolean => {
      if (!statement) return false;
      if (ts.isReturnStatement(statement)) return Boolean(statement.expression && isFastifyValue(statement.expression, currentState));
      if (ts.isVariableStatement(statement)) {
        for (const declaration of statement.declarationList.declarations) {
          const name = identifier(declaration.name);
          if (!name || !declaration.initializer) continue;
          const binding = this.expressionBinding(declaration.initializer, currentState);
          if (binding) currentState.env.set(name, binding);
        }
        return false;
      }
      if (ts.isBlock(statement)) {
        const blockState = { ...currentState, env: new Environment(currentState.env, currentState.context.scope) };
        this.predeclare(statement, blockState.env);
        return statement.statements.some((child) => scanStatement(child, blockState));
      }
      if (ts.isIfStatement(statement)) {
        const condition = this.staticValue(statement.expression, currentState);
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

  dereference(value: unknown, schemas: Map<string, unknown>, seen = new Set<string>()): unknown {
    if (Array.isArray(value)) return value.map((item) => this.dereference(item, schemas, seen));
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
      const expanded = this.dereference(resolved, schemas, new Set(seen).add(ref));
      if (!expanded || typeof expanded !== "object" || Array.isArray(expanded)) return null;
      const siblings = Object.fromEntries(Object.entries(value).filter(([key]) => key !== "$ref"));
      return { ...expanded, ...this.dereference(siblings, schemas, new Set(seen).add(ref)) as object };
    }
    const output: Record<string, unknown> = {};
    for (const [key, item] of Object.entries<unknown>(value as Record<string, unknown>)) {
      const resolved = this.dereference(item, schemas, seen);
      if (resolved === null && item && typeof item === "object" && Object.hasOwn(item, "$ref")) return null;
      output[key] = resolved;
    }
    return output;
  }

  routeSchema(routeOptions: ts.Node | null | undefined, state: State, node: ts.Node) {
    const result: Record<string, unknown> = {};
    if (!routeOptions) {
      for (const field of Object.keys(ROUTE_SCHEMA_RULES)) result[field] = null;
      return result;
    }
    const schemasNode = this.propertyExpression(routeOptions, "schema", state);
    if (!schemasNode.found && schemasNode.known) {
      for (const field of Object.keys(ROUTE_SCHEMA_RULES)) result[field] = null;
      return result;
    }
    if (!schemasNode.found || !schemasNode.known) {
      for (const field of Object.keys(ROUTE_SCHEMA_RULES)) result[field] = { unknown: true };
      this.options.emitUnknown(state.file, node, "The route schema binding or spread is dynamic.", ALL_SCHEMA_RULES, state.context.reachable);
      return result;
    }
    for (const field of Object.keys(ROUTE_SCHEMA_RULES)) {
      let valueNode = this.propertyExpression(schemasNode.node, field, schemasNode.state);
      if (field === "querystring" && valueNode.known && !valueNode.found) {
        valueNode = this.propertyExpression(schemasNode.node, "query", schemasNode.state);
      }
      if (!valueNode.found && valueNode.known) { result[field] = null; continue; }
      if (!valueNode.found || !valueNode.known) {
        result[field] = { unknown: true };
        this.options.emitUnknown(state.file, node, `The route ${field} schema is dynamic or unresolved.`, ROUTE_SCHEMA_RULES[field], state.context.reachable);
        continue;
      }
      const value = this.staticValue(valueNode.node, valueNode.state);
      if (value.known && value.value === null) { result[field] = null; continue; }
      const dereferenced = value.known ? this.dereference(value.value, state.context.schemas) : null;
      if (!value.known || dereferenced === null || !dereferenced || typeof dereferenced !== "object") {
        result[field] = { unknown: true };
        this.options.emitUnknown(state.file, node, `The route ${field} schema could not be resolved statically.`, ROUTE_SCHEMA_RULES[field], state.context.reachable);
      } else result[field] = dereferenced;
    }
    return result;
  }

  predeclare(node: ts.Block | ts.SourceFile, env: Environment) {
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

  functionName(node: FunctionNode) { return node.name?.text ?? "anonymous"; }

  stateForFunction(fn: Plugin, parentState: State, context: Context, receiver: Instance | null, args: readonly ts.Expression[] = []): State | null {
    if (!fn?.node?.body || !fn.file) return null;
    const file = path.resolve(fn.file);
    const env = this.moduleEnvironment(file, parentState.env);
    const state = { ...parentState, file, env, context, scope: fn.name ?? this.functionName(fn.node), functionNode: fn.node };
    for (const parameter of fn.node.parameters ?? []) {
      const name = identifier(parameter.name);
      if (!name) continue;
      const index = fn.node.parameters.indexOf(parameter);
      let value: Binding = { kind: "unknown" };
      if (index === 0 && (receiver || this.fastifyType(parameter.type, ["FastifyInstance"], state))) {
        const passedInstance = args[index] && this.expressionBinding(args[index], parentState);
        value = receiver?.kind === "instance" ? receiver : passedInstance?.kind === "instance" ? passedInstance
          : { kind: "instance", scope: context.scope, schemas: context.schemas };
      } else if (args[index] && this.expressionBinding(args[index], parentState)?.kind === "instance") value = this.expressionBinding(args[index], parentState)!;
      else if (args[index] && this.staticValue(args[index], parentState).known) {
        value = { kind: "value", file: parentState.file, node: args[index], env: parentState.env };
      }
      env.set(name, value);
    }
    if (ts.isBlock(fn.node.body)) this.predeclare(fn.node.body, env);
    return state;
  }

  findFastifyConstructor(node: ts.Node | null | undefined, state: State): ts.CallExpression | null {
    let result: ts.CallExpression | null = null;
    const visit = (candidate: ts.Node) => {
      if (result) return;
      if (ts.isCallExpression(candidate) && this.expressionBinding(candidate.expression, state)?.kind === "fastify-factory") {
        result = candidate;
        return;
      }
      ts.forEachChild(candidate, visit);
    };
    if (node) visit(node);
    return result;
  }

  inputs() {
    return [...this.sourceCache, ...this.jsonCache].map(([file, record]) => ({
      path: this.relative(file), fingerprint: record?.fingerprint ?? null,
    })).sort((a, b) => a.path.localeCompare(b.path));
  }

}

/** One source cache and lexical environment per Fastify collection. */
export function createFastifyResolution(options: ResolutionOptions): FastifyResolution {
  const session = new FastifyResolutionSession(options);
  return {
    sourceCache: session.sourceCache, parseFailed: session.parseFailed,
    relative: session.relative.bind(session),
    inputs: session.inputs.bind(session),
    loadSource: session.loadSource.bind(session),
    moduleInfo: session.moduleInfo.bind(session),
    importTarget: session.importTarget.bind(session),
    resolveExport: session.resolveExport.bind(session),
    resolveLocal: session.resolveLocal.bind(session),
    importedSymbol: session.importedSymbol.bind(session),
    propertyExpression: session.propertyExpression.bind(session),
    staticValue: session.staticValue.bind(session),
    staticOptionValue: session.staticOptionValue.bind(session),
    moduleEnvironment: session.moduleEnvironment.bind(session),
    findFunction: session.findFunction.bind(session),
    expressionBinding: session.expressionBinding.bind(session),
    functionFromExpression: session.functionFromExpression.bind(session),
    stateForFunction: session.stateForFunction.bind(session),
    fastifyType: session.fastifyType.bind(session),
    findFastifyConstructor: session.findFastifyConstructor.bind(session),
    predeclare: session.predeclare.bind(session),
    routeSchema: session.routeSchema.bind(session),
  };
}
