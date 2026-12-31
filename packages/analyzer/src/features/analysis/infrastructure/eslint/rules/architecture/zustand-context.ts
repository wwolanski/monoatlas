import { AST_NODE_TYPES } from "@typescript-eslint/utils";

import { childNodes, isCallable, stateContext, variableFor, unwrap } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-context.js";
import type { Callable, Input, State } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-context.types.js";
import { stateImports } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-imports.js";
import { stateWrappers } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-wrappers.js";
import type { Context, Node } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.types.js";
import { evaluateStateSubscription } from "#src/features/architecture/index.js";

import type { TSESTree } from "@typescript-eslint/utils";

type Variable = ReturnType<typeof variableFor>;
type Call = TSESTree.CallExpression;
type Kind = "vanilla" | "bound" | "wrapper" | "managed" | null;

interface ZustandContext {
  state: State;
  sourceCode: Context["sourceCode"];
  importedApi(expression: Input, api: string): boolean;
  apiCallKind(call: Call): Kind;
  selectorArgument(call: Call, kind?: Kind): Call["arguments"][number] | null;
  targetPolicy(call: Call, kind?: Kind): NonNullable<State["policy"]> | null;
  targetNode(call: Call, kind?: Kind): State["node"];
  subscription(call: Call, facts: Parameters<typeof evaluateStateSubscription>[1], kind?: Kind): ReturnType<typeof evaluateStateSubscription>;
  isUseShallow(expression: Input): boolean;
  isIdentity(selector: Input): boolean;
  literalOutput(selector: Input): TSESTree.ObjectExpression | TSESTree.ArrayExpression | null;
}

const ZUSTAND_PACKAGES = new Set(["zustand", "zustand/react"]);
const SUBSCRIPTION_APIS = new Set(["create", "useStore"]);
const SHALLOW_PACKAGES = new Set(["zustand/shallow", "zustand/react/shallow"]);

function memberName(node: Input) {
  return node?.type === AST_NODE_TYPES.MemberExpression && !node.computed ? node.property.name
    : node?.type === AST_NODE_TYPES.MemberExpression && node.computed && node.property.type === AST_NODE_TYPES.Literal ? node.property.value : null;
}

function walk(node: Input, visit: (node: Node) => void) {
  if (!node || typeof node.type !== "string") return;
  visit(node);
  for (const child of childNodes(node)) walk(child, visit);
}

function functionBodyReturns(callable: Callable) {
  if (callable.body.type !== AST_NODE_TYPES.BlockStatement) return callable.body;
  const statements = callable.body.body;
  return statements.length === 1 && statements[0].type === AST_NODE_TYPES.ReturnStatement ? statements[0].argument : null;
}

function sameVariable(left: Input, right: Input, context: Context) {
  return left?.type === AST_NODE_TYPES.Identifier && right?.type === AST_NODE_TYPES.Identifier && variableFor(left, context) === variableFor(right, context);
}

/** Resolve only Zustand APIs whose import and local binding are visible in this file. */
export function zustandContext(context: Context): ZustandContext | null {
  const resolved = stateContext(context);
  if (!resolved) return null;
  const state = resolved;

  const sourceCode = context.sourceCode;
  const imported = new Map<Variable, string>();
  const namespaces = new Map<Variable, string>();
  const shallowBindings = new Set<Variable>();
  const shallowNamespaces = new Set<Variable>();
  for (const statement of sourceCode.ast.body) {
    if (statement.type !== AST_NODE_TYPES.ImportDeclaration || statement.importKind === "type") continue;
    const source = statement.source.value;
    if (ZUSTAND_PACKAGES.has(source)) {
      for (const specifier of statement.specifiers) {
        const variable = variableFor(specifier.local, context);
        if (!variable) continue;
        if (specifier.type === AST_NODE_TYPES.ImportSpecifier && specifier.importKind !== "type") {
          const api = specifier.imported.type === AST_NODE_TYPES.Identifier ? specifier.imported.name : specifier.imported.value;
          if (SUBSCRIPTION_APIS.has(api)) imported.set(variable, api);
        }
        if (specifier.type === AST_NODE_TYPES.ImportNamespaceSpecifier) namespaces.set(variable, source);
      }
    }
    if (SHALLOW_PACKAGES.has(source)) {
      for (const specifier of statement.specifiers) {
        if (specifier.type === AST_NODE_TYPES.ImportSpecifier && specifier.importKind !== "type" && (specifier.imported.type === AST_NODE_TYPES.Identifier ? specifier.imported.name : specifier.imported.value) === "useShallow") {
          const variable = variableFor(specifier.local, context);
          if (variable) shallowBindings.add(variable);
        }
        if (specifier.type === AST_NODE_TYPES.ImportNamespaceSpecifier) {
          const variable = variableFor(specifier.local, context);
          if (variable) shallowNamespaces.add(variable);
        }
      }
    }
  }

  if (!namespaces.size && !imported.size && !sourceCode.ast.body.some((statement) =>
    statement.type === AST_NODE_TYPES.ImportDeclaration && statement.importKind !== "type" && statement.specifiers.length > 0)) return null;

  const imports = stateImports(context, state, { contextStores: true });
  const wrappers = stateWrappers(context, state, imports);
  const importedApi = (expression: Input, api: string) => {
    expression = unwrap(expression);
    if (expression?.type === AST_NODE_TYPES.Identifier) return imported.get(variableFor(expression, context)) === api;
    return expression?.type === AST_NODE_TYPES.MemberExpression && memberName(expression) === api &&
      namespaces.has(variableFor(expression.object, context));
  };
  const createdHooks = new Set<Variable>();
  const selectorWrappers = new Map<Variable, Call>();
  const declarations: TSESTree.VariableDeclarator[] = [];
  const functions: TSESTree.FunctionDeclaration[] = [];
  walk(sourceCode.ast, (node) => {
    if (node.type === AST_NODE_TYPES.VariableDeclarator && node.id.type === AST_NODE_TYPES.Identifier) declarations.push(node);
    if (node.type === AST_NODE_TYPES.FunctionDeclaration && node.id) functions.push(node);
  });
  for (const declaration of declarations) {
    const init = unwrap(declaration.init);
    const directCreate = init?.type === AST_NODE_TYPES.CallExpression && importedApi(init.callee, "create");
    const curriedCreate = init?.type === AST_NODE_TYPES.CallExpression && init.callee.type === AST_NODE_TYPES.CallExpression && importedApi(init.callee.callee, "create");
    if (directCreate || curriedCreate) {
      const variable = variableFor(declaration.id, context);
      if (variable) createdHooks.add(variable);
    }
  }
  const wrapperDefinitions = [
    ...declarations.map((declaration) => ({ id: declaration.id, callable: unwrap(declaration.init) })),
    ...functions.map((node) => ({ id: node.id, callable: node })),
  ];
  for (const declaration of wrapperDefinitions) {
    const callable = declaration.callable;
    if (!isCallable(callable)) continue;
    const returned = functionBodyReturns(callable);
    if (!returned || returned.type !== AST_NODE_TYPES.CallExpression || !importedApi(returned.callee, "useStore")) continue;
    const selectorArg = returned.arguments[1];
    const parameter = callable.params?.[0];
    if (parameter?.type !== AST_NODE_TYPES.Identifier || !sameVariable(selectorArg, parameter, context)) continue;
    const variable = variableFor(declaration.id, context);
    if (variable) selectorWrappers.set(variable, returned);
  }

  function apiCallKind(call: Call): Kind {
    const callee = unwrap(call?.callee);
    if (importedApi(callee, "useStore")) return "vanilla";
    if (callee?.type === AST_NODE_TYPES.Identifier) {
      const variable = variableFor(callee, context);
      if (createdHooks.has(variable)) return "bound";
      if (wrappers.wrapper(callee)) return "wrapper";
      if (selectorWrappers.has(variable)) return "wrapper";
    }
    return null;
  }

  function selectorArgument(call: Call, kind: Kind = apiCallKind(call)) {
    if (kind === "vanilla") return call.arguments[1] ?? null;
    if (kind === "wrapper") return call.arguments[wrappers.wrapper(call.callee)?.parameter ?? 0] ?? null;
    if (kind === "bound" || kind === "managed") return call.arguments[0] ?? null;
    return null;
  }

  function isUseShallow(expression: Input) {
    expression = unwrap(expression);
    if (expression?.type !== AST_NODE_TYPES.CallExpression) return false;
    if (expression.callee.type === AST_NODE_TYPES.Identifier) return shallowBindings.has(variableFor(expression.callee, context));
    return expression.callee.type === AST_NODE_TYPES.MemberExpression && memberName(expression.callee) === "useShallow" &&
      shallowNamespaces.has(variableFor(expression.callee.object, context));
  }

  function targetNode(call: Call, kind: Kind = apiCallKind(call)): State["node"] {
    if (!kind) return null;
    if (kind === "bound") return state.policy?.engine === "zustand" ? state.node : null;
    if (kind === "wrapper") {
      const wrapped = wrappers.wrapper(call.callee);
      if (wrapped) return wrapped.target;
      const returned = selectorWrappers.get(variableFor(unwrap(call.callee), context));
      return returned ? targetNode(returned, "vanilla") : null;
    }
    const target = imports.uniqueStateTarget(call.arguments[0]);
    return target?.statePolicy?.engine === "zustand" ? target : null;
  }

  function targetPolicy(call: Call, kind: Kind = apiCallKind(call)) {
    return targetNode(call, kind)?.statePolicy ?? null;
  }

  function subscription(call: Call, facts: Parameters<typeof evaluateStateSubscription>[1], kind: Kind = apiCallKind(call)) {
    return evaluateStateSubscription(targetNode(call, kind), facts);
  }

  function isIdentity(selector: Input): boolean {
    selector = unwrap(selector);
    if (selector?.type === AST_NODE_TYPES.CallExpression && isUseShallow(selector)) return isIdentity(selector.arguments[0]);
    if (!isCallable(selector) || selector.params.length !== 1 || selector.params[0].type !== AST_NODE_TYPES.Identifier) return false;
    return sameVariable(functionBodyReturns(selector), selector.params[0], context);
  }

  function literalOutput(selector: Input) {
    selector = unwrap(selector);
    if (isUseShallow(selector)) return null;
    if (!isCallable(selector) || selector.params.length !== 1) return null;
    const result = unwrap(functionBodyReturns(selector));
    return result?.type === AST_NODE_TYPES.ObjectExpression || result?.type === AST_NODE_TYPES.ArrayExpression ? result : null;
  }

  return { state, importedApi, apiCallKind, selectorArgument, targetPolicy, targetNode, subscription, isUseShallow, isIdentity, literalOutput, sourceCode };
}

export function isGranularPluginReport(node: Input, context: Context, zustand: ZustandContext): boolean {
  if (node?.type !== AST_NODE_TYPES.VariableDeclarator || node.id?.type !== AST_NODE_TYPES.ObjectPattern) return false;
  const call = unwrap(node.init);
  if (call?.type !== AST_NODE_TYPES.CallExpression) return false;
  const kind = zustand.apiCallKind(call);
  if (!kind) return false;
  const selector = zustand.selectorArgument(call, kind);
  return Boolean(selector) && zustand.subscription(call, { hasSelector: true, destructured: true }, kind).permission === "forbidden";
}
