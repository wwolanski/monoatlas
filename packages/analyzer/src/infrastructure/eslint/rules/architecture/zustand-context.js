import { stateContext, variableFor, unwrap } from "#src/infrastructure/eslint/rules/architecture/state-context.js";
import { stateImports } from "#src/infrastructure/eslint/rules/architecture/state-imports.js";

const ZUSTAND_PACKAGES = new Set(["zustand", "zustand/react"]);
const SHALLOW_PACKAGES = new Set(["zustand/shallow", "zustand/react/shallow"]);

function memberName(node) {
  return node?.type === "MemberExpression" && !node.computed ? node.property.name
    : node?.type === "MemberExpression" && node.computed && node.property.type === "Literal" ? node.property.value : null;
}

function walk(node, visit) {
  if (!node || typeof node.type !== "string") return;
  visit(node);
  for (const [key, value] of Object.entries(node)) {
    if (key === "parent") continue;
    if (Array.isArray(value)) value.forEach((child) => walk(child, visit));
    else if (value && typeof value.type === "string") walk(value, visit);
  }
}

function functionBodyReturns(callable) {
  if (!callable || !["ArrowFunctionExpression", "FunctionExpression", "FunctionDeclaration"].includes(callable.type)) return null;
  if (callable.body.type !== "BlockStatement") return callable.body;
  const statements = callable.body.body;
  return statements.length === 1 && statements[0].type === "ReturnStatement" ? statements[0].argument : null;
}

function sameVariable(left, right, context) {
  return left?.type === "Identifier" && right?.type === "Identifier" && variableFor(left, context) === variableFor(right, context);
}

/** Resolve only Zustand APIs whose import and local binding are visible in this file. */
export function zustandContext(context) {
  const state = stateContext(context);
  if (!state) return null;
  const imports = stateImports(context, state);

  const sourceCode = context.sourceCode;
  const imported = new Map();
  const namespaces = new Map();
  const shallowBindings = new Set();
  const shallowNamespaces = new Set();
  for (const statement of sourceCode.ast.body) {
    if (statement.type !== "ImportDeclaration" || statement.importKind === "type") continue;
    const source = statement.source.value;
    if (ZUSTAND_PACKAGES.has(source)) {
      for (const specifier of statement.specifiers) {
        const variable = variableFor(specifier.local, context);
        if (!variable) continue;
        if (specifier.type === "ImportSpecifier" && specifier.importKind !== "type") imported.set(variable, specifier.imported.name ?? specifier.imported.value);
        if (specifier.type === "ImportNamespaceSpecifier") namespaces.set(variable, source);
      }
    }
    if (SHALLOW_PACKAGES.has(source)) {
      for (const specifier of statement.specifiers) {
        if (specifier.type === "ImportSpecifier" && specifier.importKind !== "type" && (specifier.imported.name ?? specifier.imported.value) === "useShallow") {
          const variable = variableFor(specifier.local, context);
          if (variable) shallowBindings.add(variable);
        }
        if (specifier.type === "ImportNamespaceSpecifier") {
          const variable = variableFor(specifier.local, context);
          if (variable) shallowNamespaces.add(variable);
        }
      }
    }
  }

  const importedApi = (expression, api) => {
    expression = unwrap(expression);
    if (expression?.type === "Identifier") return imported.get(variableFor(expression, context)) === api;
    return expression?.type === "MemberExpression" && memberName(expression) === api &&
      namespaces.has(variableFor(expression.object, context));
  };
  const createdHooks = new Set();
  const selectorWrappers = new Set();
  const declarations = [];
  walk(sourceCode.ast, (node) => {
    if (node.type === "VariableDeclarator" && node.id.type === "Identifier") declarations.push(node);
  });
  for (const declaration of declarations) {
    const init = unwrap(declaration.init);
    const directCreate = init?.type === "CallExpression" && importedApi(init.callee, "create");
    const curriedCreate = init?.type === "CallExpression" && init.callee.type === "CallExpression" && importedApi(init.callee.callee, "create");
    if (directCreate || curriedCreate) {
      const variable = variableFor(declaration.id, context);
      if (variable) createdHooks.add(variable);
    }
  }
  const wrapperDefinitions = [
    ...declarations.map((declaration) => ({ id: declaration.id, callable: unwrap(declaration.init) })),
  ];
  walk(sourceCode.ast, (node) => {
    if (node.type === "FunctionDeclaration" && node.id) wrapperDefinitions.push({ id: node.id, callable: node });
  });
  for (const declaration of wrapperDefinitions) {
    const callable = declaration.callable;
    const returned = functionBodyReturns(callable);
    if (!returned || returned.type !== "CallExpression" || !importedApi(returned.callee, "useStore")) continue;
    const selectorArg = returned.arguments[1];
    const parameter = callable.params?.[0];
    if (parameter?.type !== "Identifier" || !sameVariable(selectorArg, parameter, context)) continue;
    const variable = variableFor(declaration.id, context);
    if (variable) selectorWrappers.add(variable);
  }

  function apiCallKind(call) {
    const callee = unwrap(call?.callee);
    if (importedApi(callee, "useStore")) return "vanilla";
    if (callee?.type === "Identifier") {
      const variable = variableFor(callee, context);
      if (createdHooks.has(variable)) return "bound";
      if (selectorWrappers.has(variable)) return "wrapper";
    }
    return null;
  }

  function selectorArgument(call, kind = apiCallKind(call)) {
    if (kind === "vanilla") return call.arguments[1] ?? null;
    if (kind === "bound" || kind === "wrapper" || kind === "managed") return call.arguments[0] ?? null;
    return null;
  }

  function isUseShallow(expression) {
    expression = unwrap(expression);
    if (expression?.type !== "CallExpression") return false;
    if (expression.callee.type === "Identifier") return shallowBindings.has(variableFor(expression.callee, context));
    return expression.callee.type === "MemberExpression" && memberName(expression.callee) === "useShallow" &&
      shallowNamespaces.has(variableFor(expression.callee.object, context));
  }

  function targetPolicy(call, kind = apiCallKind(call)) {
    if (!kind) return null;
    const sources = kind === "vanilla" ? [call.arguments[0]] : [call.callee];
    for (const source of sources) {
      for (const origin of imports.origins(source)) {
        if (!origin.file) continue;
        const policy = state.nodeFor(origin.file)?.statePolicy;
        if (policy?.engine === "zustand") return policy;
      }
    }
    if (state.policy?.engine === "zustand") return state.policy;
    const byModule = new Map();
    for (const policy of state.reference?.nodes.map((node) => node.statePolicy) ?? []) {
      if (policy?.engine === "zustand") byModule.set(policy.module, policy);
    }
    const policies = [...byModule.values()];
    if (policies.length === 0) return null;
    return {
      ...policies[0],
      subscriptions: policies.every((policy) => policy.subscriptions === "atomic") ? "atomic" : "selected",
    };
  }

  function isIdentity(selector) {
    selector = unwrap(selector);
    if (isUseShallow(selector)) return isIdentity(selector.arguments[0]);
    if (!["ArrowFunctionExpression", "FunctionExpression", "FunctionDeclaration"].includes(selector?.type) || selector.params.length !== 1 || selector.params[0].type !== "Identifier") return false;
    return sameVariable(functionBodyReturns(selector), selector.params[0], context);
  }

  function literalOutput(selector) {
    selector = unwrap(selector);
    if (isUseShallow(selector)) return null;
    if (!["ArrowFunctionExpression", "FunctionExpression", "FunctionDeclaration"].includes(selector?.type) || selector.params.length !== 1) return null;
    const result = unwrap(functionBodyReturns(selector));
    return result?.type === "ObjectExpression" || result?.type === "ArrayExpression" ? result : null;
  }

  return { state, importedApi, apiCallKind, selectorArgument, targetPolicy, isUseShallow, isIdentity, literalOutput, sourceCode };
}

export function isGranularPluginReport(node, context, zustand) {
  if (node?.type !== "VariableDeclarator" || node.id?.type !== "ObjectPattern") return false;
  const call = unwrap(node.init);
  if (call?.type !== "CallExpression") return false;
  const kind = zustand.apiCallKind(call);
  if (!kind) return false;
  const policy = zustand.targetPolicy(call, kind);
  if (policy?.engine !== "zustand" || policy.subscriptions !== "atomic") return false;
  const selector = zustand.selectorArgument(call, kind);
  if (!selector) return false;
  return true;
}
