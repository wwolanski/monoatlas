import { AST_NODE_TYPES, TSESLint } from "@typescript-eslint/utils";

import { isCallable, stateContext, unwrap, variableFor } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-context.js";
import type { Input } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-context.types.js";
import { stateImports } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-imports.js";
import { stateWrappers } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-wrappers.js";
import type { Node, Rule } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.types.js";

import type { TSESTree } from "@typescript-eslint/utils";

/** Recognize only an unconditional, exact copy of a proven subscription. */
export const stateMirrorRule: Rule = {
  meta: {
    type: "suggestion", schema: [],
    docs: { description: "Avoid an unchanged local mirror of a recognized state subscription." },
    messages: { mirror: 'Local state "{{local}}" only copies the {{module}} subscription "{{source}}". Read "{{source}}" directly in the view after checking that no independent edits are needed.' },
  },
  create(context) {
    const state = stateContext(context);
    if (!state?.reference || state.node?.role !== "ui") return {};
    const imports = stateImports(context, state, { contextStores: true });
    const wrappers = stateWrappers(context, state, imports);
    function api(input: Input, source: string, name: string) {
      return imports.origins(input).some((origin) => origin.package === source &&
        (origin.name === name && !origin.trail?.length || ["*", "default"].includes(origin.name) && origin.trail?.length === 1 && origin.trail[0] === name));
    }
    function variable(node: Input) {
      return node?.type === AST_NODE_TYPES.Identifier ? variableFor(node, context) : null;
    }
    function owner(node: Node) {
      for (let parent = node.parent; parent; parent = parent.parent) if (isCallable(parent)) return parent;
      return null;
    }
    function inJsx(node: Node) {
      for (let parent = node.parent; parent; parent = parent.parent) {
        if (parent.type === AST_NODE_TYPES.JSXExpressionContainer) return true;
        if (parent.type === AST_NODE_TYPES.FunctionDeclaration || parent.type === AST_NODE_TYPES.ArrowFunctionExpression || parent.type === AST_NODE_TYPES.FunctionExpression) return false;
      }
      return false;
    }
    function copiedEffect(effect: TSESTree.CallExpression) {
      if (!api(effect.callee, "react", "useEffect") || effect.arguments.length !== 2) return null;
      const callback = unwrap(effect.arguments[0]);
      const deps = effect.arguments[1];
      if (!callback || (callback.type !== AST_NODE_TYPES.ArrowFunctionExpression && callback.type !== AST_NODE_TYPES.FunctionExpression) ||
          callback.async || callback.params.length || deps.type !== AST_NODE_TYPES.ArrayExpression || deps.elements.length !== 1) return null;
      const body = callback.body.type === AST_NODE_TYPES.BlockStatement && callback.body.body.length === 1 && callback.body.body[0].type === AST_NODE_TYPES.ExpressionStatement
        ? callback.body.body[0].expression : callback.body;
      const copy = unwrap(body);
      if (copy?.type !== AST_NODE_TYPES.CallExpression || copy.arguments.length !== 1 || copy.callee.type !== AST_NODE_TYPES.Identifier || copy.arguments[0].type !== AST_NODE_TYPES.Identifier) return null;
      return { copy, setterId: copy.callee, source: copy.arguments[0], dependency: deps.elements[0] };
    }
    return {
      CallExpression(effect) {
        const copied = copiedEffect(effect);
        if (!copied) return;
        const { copy, setterId: copiedSetter, source, dependency } = copied;
        const sourceVar = variable(source);
        if (!sourceVar || variable(dependency) !== sourceVar || sourceVar.references.some((ref) => ref.isWrite() && !ref.init)) return;
        const sourceDef = sourceVar.defs[0];
        if (sourceDef?.type !== TSESLint.Scope.DefinitionType.Variable || sourceDef.node.id.type !== AST_NODE_TYPES.Identifier) return;
        const read = unwrap(sourceDef.node.init);
        if (read?.type !== AST_NODE_TYPES.CallExpression) return;
        const direct = ["zustand", "zustand/react"].some((pkg) => api(read.callee, pkg, "useStore"));
        const target = direct ? imports.uniqueStateTarget(read.arguments[0]) : wrappers.wrapper(read.callee)?.target;
        if (!target?.statePolicy || target.statePolicy.engine !== "zustand" || !["store", "runtime"].includes(target.statePolicy.responsibility) ||
            !owner(effect) || owner(sourceDef.node) !== owner(effect)) return;
        const setter = variable(copiedSetter);
        if (!setter || setter.references.some((ref) => !ref.init && ref.identifier !== copiedSetter)) return;
        const setterDef = setter.defs[0];
        if (setterDef?.type !== TSESLint.Scope.DefinitionType.Variable || setterDef.node.id.type !== AST_NODE_TYPES.ArrayPattern || owner(setterDef.node) !== owner(effect)) return;
        const [local, setterId, ...rest] = setterDef.node.id.elements;
        const init = unwrap(setterDef.node.init);
        if (local?.type !== AST_NODE_TYPES.Identifier || setterId?.type !== AST_NODE_TYPES.Identifier || rest.some(Boolean) ||
            init?.type !== AST_NODE_TYPES.CallExpression || !api(init.callee, "react", "useState")) return;
        const initial = init.arguments[0];
        if (init.arguments.length > 1 || initial && !(initial.type === AST_NODE_TYPES.Literal && initial.value === null ||
            initial.type === AST_NODE_TYPES.ArrayExpression && initial.elements.length === 0 ||
            initial.type === AST_NODE_TYPES.Identifier && variable(initial) === sourceVar)) return;
        const localVar = variable(local);
        if (!localVar || localVar.references.some((ref) => ref.isWrite() && !ref.init) ||
            !localVar.references.some((ref) => ref.isRead() && owner(ref.identifier) === owner(effect) && inJsx(ref.identifier))) return;
        context.report({ node: copy, messageId: "mirror", data: { local: local.name, source: source.name, module: target.statePolicy.module } });
      },
    };
  },
};
