import { AST_NODE_TYPES, TSESLint } from "@typescript-eslint/utils";

import type { IoFact, IoReport, Uncertain } from "#src/features/analysis/infrastructure/eslint/rules/architecture/node-effect-visitors.types.js";
import { propertyName, unwrap, variableFor } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-context.js";
import type { Input } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-context.types.js";
import type { Context, Listeners, Node } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.types.js";

import type { TSESTree } from "@typescript-eslint/utils";

interface ModuleOrigin { module: string; path: string[] }
type CallListeners = Required<Pick<Listeners, "CallExpression" | "NewExpression">>;

const fsModules = new Set(["fs", "node:fs", "fs/promises", "node:fs/promises"]);
const networkModules = new Set(["http", "node:http", "https", "node:https", "net", "node:net", "tls", "node:tls", "dgram", "node:dgram", "dns", "node:dns"]);
const storageModules = new Set(["node:sqlite"]);
const fsApis = new Set([
  "access", "accessSync", "appendFile", "appendFileSync", "chmod", "chmodSync", "chown", "chownSync",
  "copyFile", "copyFileSync", "createReadStream", "createWriteStream", "existsSync", "lstat", "lstatSync",
  "mkdir", "mkdirSync", "open", "openSync", "readFile", "readFileSync", "readdir", "readdirSync",
  "readlink", "readlinkSync", "realpath", "realpathSync", "rename", "renameSync", "rm", "rmSync",
  "rmdir", "rmdirSync", "stat", "statSync", "symlink", "symlinkSync", "unlink", "unlinkSync",
  "utimes", "utimesSync", "writeFile", "writeFileSync", "writev", "writevSync",
]);
const networkApis = new Set([
  "connect", "createConnection", "createServer", "get", "request", "lookup", "resolve", "resolve4",
  "resolve6", "resolveMx", "resolveTxt", "resolveSrv", "resolveNaptr", "resolveCname", "resolveNs",
  "resolvePtr", "resolveSoa", "reverse", "send", "Socket", "Server",
]);
const sqliteApis = new Set(["DatabaseSync", "StatementSync"]);

function moduleForImport(variable: ReturnType<typeof variableFor>): ModuleOrigin | null {
  const definition = variable?.defs[0];
  if (definition?.type !== TSESLint.Scope.DefinitionType.ImportBinding) return null;
  const declaration = definition.parent;
  if (declaration.type !== AST_NODE_TYPES.ImportDeclaration || declaration.importKind === "type" || ("importKind" in definition.node && definition.node.importKind === "type")) return null;
  const source = declaration?.source?.value;
  if (typeof source !== "string") return null;
  const specifier = definition.node.type === AST_NODE_TYPES.ImportSpecifier ? (definition.node.imported.type === AST_NODE_TYPES.Identifier ? definition.node.imported.name : definition.node.imported.value) : "default";
  if (definition.node.type === AST_NODE_TYPES.ImportNamespaceSpecifier || definition.node.type === AST_NODE_TYPES.ImportDefaultSpecifier) {
    return { module: source, path: [] };
  }
  return { module: source, path: [specifier] };
}

/** Resolve only const/unmodified Node builtin module imports and static require aliases. */
function originOf(node: Input, context: Context, seen = new Set<Node>()): ModuleOrigin | null {
  node = unwrap(node);
  if (!node || seen.has(node)) return null;
  const next = new Set([...seen, node]);
  if (node.type === AST_NODE_TYPES.Identifier) {
    const variable = variableFor(node, context);
    const imported = moduleForImport(variable);
    if (imported) return imported;
    const definition = variable?.defs[0];
    if (!definition) return null;
    if (definition.type !== TSESLint.Scope.DefinitionType.Variable || !definition.node.init || definition.parent.kind !== "const" ||
        variable?.references.some((reference) => reference.isWrite() && !reference.init)) return null;
    const init = unwrap(definition.node.init);
    const base = originOf(init, context, next);
    if (!base) return null;
    const path = bindingPath(definition.node.id, node.name);
    return path ? { module: base.module, path: [...base.path, ...path] } : null;
  }
  if (node.type === AST_NODE_TYPES.MemberExpression) {
    const name = propertyName(node);
    if (name === null || name === undefined) return null;
    const base = originOf(node.object, context, next);
    return base ? { module: base.module, path: [...base.path, String(name)] } : null;
  }
  if (node.type === AST_NODE_TYPES.CallExpression && node.callee?.type === AST_NODE_TYPES.Identifier && node.callee.name === "require" &&
      !variableFor(node.callee, context)?.defs?.length && node.arguments.length === 1 &&
      node.arguments[0].type === AST_NODE_TYPES.Literal && typeof node.arguments[0].value === "string") {
    return { module: node.arguments[0].value, path: [] };
  }
  return null;
}

function bindingPath(pattern: Input, name: string, trail: string[] = []): string[] | null {
  if (pattern?.type === AST_NODE_TYPES.Identifier) return pattern.name === name ? trail : null;
  if (pattern?.type === AST_NODE_TYPES.ObjectPattern) {
    for (const property of pattern.properties) {
      if (property.type !== AST_NODE_TYPES.Property) continue;
      const key = property.key.type === AST_NODE_TYPES.Literal ? property.key.value : !property.computed && property.key.type === AST_NODE_TYPES.Identifier ? property.key.name : null;
      if (key === null || key === undefined) continue;
      const path = bindingPath(property.value, name, [...trail, String(key)]);
      if (path) return path;
    }
  }
  return null;
}

function apiFor(origin: ModuleOrigin | null): (IoFact & { tail: string[] }) | null {
  if (!origin) return null;
  let [api, ...tail] = origin.path;
  if (fsModules.has(origin.module) && api === "promises") [api, ...tail] = tail;
  if (!api) return null;
  if (fsModules.has(origin.module) && fsApis.has(api)) return { api, kind: "storage", tail };
  if (networkModules.has(origin.module) && networkApis.has(api)) return { api, kind: "network", tail };
  if (storageModules.has(origin.module) && sqliteApis.has(api)) return { api, kind: "storage", tail };
  return null;
}

/** Recognize bounded direct Node filesystem/network/storage operations through static aliases. */
export function nodeIoVisitors(context: Context, report: IoReport, uncertain: Uncertain = () => {}): CallListeners {
  const emitted = new WeakSet();
  const emit = (node: Node, api: IoFact) => {
    if (emitted.has(node)) return;
    emitted.add(node);
    report(node, { api: api.api, kind: api.kind, source: "node" });
  };
  const visitCall = (node: TSESTree.CallExpression | TSESTree.NewExpression, construct = false) => {
    const api = apiFor(originOf(node.callee, context));
    if (!api) return;
    if (api.tail.length) { uncertain(node, "A Node I/O API is called through an unsupported method alias."); return; }
    if (construct && api.api !== "DatabaseSync" && api.api !== "Socket" && api.api !== "Server") return;
    emit(node, api);
  };
  return {
    CallExpression: (node: TSESTree.CallExpression) => visitCall(node),
    NewExpression: (node: TSESTree.NewExpression) => visitCall(node, true),
  };
}

/** Recognize process.env and node:process env reads independently from I/O facts. */
export function processEnvironmentVisitors(context: Context, report: IoReport): { MemberExpression(node: TSESTree.MemberExpression): void; } {
  const emitted = new WeakSet();
  return {
    MemberExpression(node: TSESTree.MemberExpression) {
      const origin = originOf(node, context);
      const object = unwrap(node.object);
      const root = object.type === AST_NODE_TYPES.MemberExpression ? unwrap(object.object) : null;
      const processEnv = object?.type === AST_NODE_TYPES.MemberExpression && propertyName(object) === "env" &&
        root?.type === AST_NODE_TYPES.Identifier && root.name === "process" &&
        !variableFor(root, context)?.defs?.length;
      const importedOrigin = originOf(node.object, context);
      const importedEnv = (importedOrigin?.module === "node:process" || importedOrigin?.module === "process") && importedOrigin.path[0] === "env";
      const directEnv = !origin && object?.type === AST_NODE_TYPES.Identifier && object.name === "process" &&
        !variableFor(object, context)?.defs?.length && propertyName(node) === "env";
      if (directEnv && node.parent?.type === AST_NODE_TYPES.MemberExpression && node.parent.object === node) return;
      if (!processEnv && !importedEnv && !directEnv) return;
      const parent = node.parent;
      const isAssignmentTarget = parent?.type === AST_NODE_TYPES.AssignmentExpression && unwrap(parent.left) === node;
      const isPlainWrite = isAssignmentTarget && parent.operator === "=";
      const isDelete = parent?.type === AST_NODE_TYPES.UnaryExpression && parent.operator === "delete" && unwrap(parent.argument) === node;
      if (isPlainWrite || isDelete) return;
      if (emitted.has(node)) return;
      emitted.add(node);
      report(node, { api: "process.env", kind: "environment", source: "node" });
    },
  };
}
