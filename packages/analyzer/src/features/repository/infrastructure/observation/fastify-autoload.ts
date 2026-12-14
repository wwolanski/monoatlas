import path from "node:path";

import ts from "typescript";

import type { Application } from "#src/features/repository/infrastructure/observation/fastify-facts.types.js";
import type { createFastifyResolution } from "#src/features/repository/infrastructure/observation/fastify-resolution.js";
import { propertyName, unwrap } from "#src/features/repository/infrastructure/observation/fastify-syntax.js";
import type { State, Value } from "#src/features/repository/infrastructure/observation/fastify-syntax.types.js";

type Resolution = Pick<ReturnType<typeof createFastifyResolution>,
  "resolveLocal" | "moduleEnvironment" | "propertyExpression" | "staticValue">;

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

function isGeneratedAssemblyDirectory(node: ts.Node, state: State, { resolveLocal, moduleEnvironment }: Resolution) {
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

type AutoloadOptions =
  | { kind: "module-registrations"; units: string[] | null }
  | { kind: "unresolved-module-directory" | "health-plugin" | "unresolved-plugin-directory"; directory: string };

export function generatedAutoloadOptions(
  call: ts.CallExpression, state: State, resolution: Resolution, repositoryRoot: string, application: Application,
): AutoloadOptions | null {
  const { propertyExpression, staticValue } = resolution;
  const options = unwrap(call.arguments[1]);
  if (!options || !ts.isObjectLiteralExpression(options) || options.properties.some((property) =>
    !ts.isPropertyAssignment(property) || propertyName(property.name) === null)) return null;
  const properties = new Set(options.properties.map((property) => propertyName(property.name)));
  const expectedKeys = ["dir", "dirNameRoutePrefix", "scriptPattern", "indexPattern", "maxDepth", "matchFilter"];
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
      !isGeneratedAssemblyDirectory(dir.arguments[0], directory.state, resolution)) return null;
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
  if (resolvedDirectory === moduleDirectory && keysMatch(expectedKeys)) {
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
  if (resolvedDirectory === pluginsDirectory && keysMatch(expectedKeys)) {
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
