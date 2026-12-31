import { AST_NODE_TYPES, TSESLint } from "@typescript-eslint/utils";

import { childNodes, isCallable, unwrap, variableFor } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-context.js";
import type { Input, State } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-context.types.js";
import type { Imports } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-imports.types.js";
import type { Context, Node } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.types.js";
import { createImportOrigins, observeSelectorWrapper } from "#src/features/repository/typescript.js";

interface Wrapper { target: NonNullable<State["node"]>; parameter: number }
interface StateWrappers {
  wrapper(this: void, input: Input): Wrapper | null;
  forwardingCalls: Set<Node>;
}

/** Resolve transparent selector forwarding once for all state rules. */
export function stateWrappers(context: Context, state: State, imports: Imports, collect = false): StateWrappers {
  function packageCall(node: Node, packageName: string, exportName: string) {
    return imports.origins(node).some((origin) => origin.package === packageName &&
      (origin.name === exportName && !origin.trail?.length ||
        ["*", "default"].includes(origin.name) && origin.trail?.length === 1 && origin.trail[0] === exportName));
  }
  const forwardingCalls = new Set<Node>();
  const importedWrappers = new Map<TSESLint.Scope.Variable, Wrapper | null>();
  const resolve = createImportOrigins(state.settings, state.cwd);
  function externalWrapper(file: string, name: string, seen = new Set<string>()): Wrapper | null {
    const key = `${file}:${name}`;
    if (seen.has(key) || seen.size >= 32) return null;
    const summary = observeSelectorWrapper(file, name);
    if (!summary) return null;
    const origins = resolve(file, summary.source.specifier, summary.source.name).filter((origin) => origin.file && !origin.transparentReexport);
    const next = new Set([...seen, key]);
    if (summary.kind === "wrapper") {
      const observed = origins.map((origin) => externalWrapper(origin.file!, origin.name, next));
      if (!observed.length || observed.some((found) => !found || found.parameter !== 0)) return null;
      const candidates = observed.flatMap((found) => found ? [found.target] : []);
      const targets = new Map(candidates.map((target) => [JSON.stringify([target.owner, target.statePolicy?.module]), target]));
      return targets.size === 1 ? { target: [...targets.values()][0], parameter: summary.parameter } : null;
    }
    const observed = origins.map((origin) => {
      const target = state.nodeFor(origin.file!);
      const policy = target?.statePolicy;
      return target && policy?.engine === "zustand" && policy.responsibility === (summary.kind === "store" ? "store" : "runtime") &&
        (summary.kind !== "context" || imports.contextField(origin) !== undefined && imports.contextField(origin) === (summary.field ?? null)) ? target : null;
    });
    if (!observed.length || observed.some((target) => !target)) return null;
    const candidates = observed.flatMap((target) => target ? [target] : []);
    const targets = new Map(candidates.map((target) => [JSON.stringify([target.owner, target.statePolicy?.module]), target]));
    return targets.size === 1 ? { target: [...targets.values()][0], parameter: summary.parameter } : null;
  }
  function wrapper(input: Input, seen = new Set<Node>()): Wrapper | null {
    const callee = unwrap(input);
    if (callee?.type !== AST_NODE_TYPES.Identifier || seen.has(callee) || seen.size >= 32) return null;
    const variable = variableFor(callee, context);
    const definition = variable?.defs[0];
    if (variable?.references.some((reference) => reference.isWrite() && !reference.init)) return null;
    if (definition?.type === TSESLint.Scope.DefinitionType.ImportBinding) {
      if (variable && importedWrappers.has(variable)) return importedWrappers.get(variable) ?? null;
      const observed = imports.origins(callee).flatMap((origin) => origin.file && !origin.transparentReexport ? [externalWrapper(origin.file, origin.name)] : []);
      if (observed.some((item) => item === null)) return null;
      const candidates = observed.filter((item): item is Wrapper => item !== null);
      const unique = new Map(candidates.map((item) => [JSON.stringify([item.target.owner, item.target.statePolicy?.module, item.parameter]), item]));
      const result = unique.size === 1 ? [...unique.values()][0] : null;
      if (variable) importedWrappers.set(variable, result);
      return result;
    }
    const callable = definition?.type === TSESLint.Scope.DefinitionType.FunctionName ? definition.node
      : definition?.type === TSESLint.Scope.DefinitionType.Variable ? definition.node.init : null;
    if (!isCallable(callable) || seen.has(callable)) return null;
    const next = new Set([...seen, callee, callable]);
    const returned = callable.body.type === AST_NODE_TYPES.BlockStatement && callable.body.body.length === 1 && callable.body.body[0].type === AST_NODE_TYPES.ReturnStatement
      ? unwrap(callable.body.body[0].argument) : unwrap(callable.body);
    if (returned?.type !== AST_NODE_TYPES.CallExpression) return null;
    const direct = ["zustand", "zustand/react"].some((source) => packageCall(returned.callee, source, "useStore"));
    const nested = direct ? null : wrapper(returned.callee, next);
    const target = direct ? imports.uniqueStateTarget(returned.arguments[0]) : nested?.target;
    const argument = returned.arguments[direct ? 1 : nested?.parameter ?? -1];
    if (!target || argument?.type !== AST_NODE_TYPES.Identifier) return null;
    const parameter = callable.params.findIndex((item) => item.type === AST_NODE_TYPES.Identifier && variableFor(item, context) === variableFor(argument, context));
    if (parameter < 0) return null;
    forwardingCalls.add(returned);
    return { target, parameter };
  }
  function collectWrappers(node: Node) {
    if (node.type === AST_NODE_TYPES.FunctionDeclaration && node.id) wrapper(node.id);
    if (node.type === AST_NODE_TYPES.VariableDeclarator && node.id.type === AST_NODE_TYPES.Identifier) wrapper(node.id);
    for (const child of childNodes(node)) collectWrappers(child);
  }
  if (collect) collectWrappers(context.sourceCode.ast);
  return { wrapper, forwardingCalls };
}
