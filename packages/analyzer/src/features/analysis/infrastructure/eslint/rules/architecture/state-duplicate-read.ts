import { AST_NODE_TYPES, TSESLint } from "@typescript-eslint/utils";

import { isCallable, propertyName, stateContext, unwrap, variableFor } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-context.js";
import type { Input } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-context.types.js";
import { stateImports } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-imports.js";
import type { Node, Rule } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.types.js";

import type { TSESTree } from "@typescript-eslint/utils";

/** A bounded same-client, same-key repeating read beside a rendered external-store snapshot. */
export const stateDuplicateReadRule: Rule = {
  meta: {
    type: "suggestion", schema: [],
    docs: { description: "Avoid a repeating duplicate read beside a current external-store snapshot." },
    messages: { duplicate: 'The repeating read of {{client}}.{{method}} for {{key}} duplicates the rendered external-store snapshot. Check the client, key and revision, then share the existing subscription and refresh mechanism.' },
  },
  create(context) {
    const state = stateContext(context);
    if (!state?.reference || state.node?.role !== "ui") return {};
    const imports = stateImports(context, state);
    const owners: TSESTree.CallExpression[] = [];
    const effects: TSESTree.CallExpression[] = [];
    function api(input: Input, name: string) {
      return imports.origins(input).some((origin) => origin.package === "react" &&
        (origin.name === name && !origin.trail?.length || ["*", "default"].includes(origin.name) && origin.trail?.length === 1 && origin.trail[0] === name));
    }
    function variable(input: Input) { return input?.type === AST_NODE_TYPES.Identifier ? variableFor(input, context) : null; }
    function owner(node: Node) {
      for (let parent = node.parent; parent; parent = parent.parent) if (isCallable(parent)) return parent;
      return null;
    }
    function rendered(identifier: TSESTree.Identifier, fn: Node | null) {
      const binding = variable(identifier);
      return binding?.references.some((ref) => {
        if (!ref.isRead() || owner(ref.identifier) !== fn) return false;
        for (let parent: Node | undefined = ref.identifier.parent; parent; parent = parent.parent) {
          if (parent.type === AST_NODE_TYPES.JSXExpressionContainer) return true;
          if (isCallable(parent)) break;
        }
        return false;
      }) ?? false;
    }
    function read(input: Input) {
      const node = unwrap(input);
      if (node?.type !== AST_NODE_TYPES.CallExpression || node.optional || node.callee.type !== AST_NODE_TYPES.MemberExpression ||
          node.callee.optional || node.callee.object.type !== AST_NODE_TYPES.Identifier || node.arguments.length < 2) return null;
      const method = propertyName(node.callee);
      const client = variable(node.callee.object);
      const definition = client?.defs[0];
      if (!method || !client || client.defs.length !== 1 || definition?.type !== TSESLint.Scope.DefinitionType.Variable ||
          definition.parent.kind !== "const" || client.references.some((ref) => ref.isWrite() && !ref.init)) return null;
      const args = node.arguments;
      if (!args.every((arg) => arg.type === AST_NODE_TYPES.Literal && (typeof arg.value === "string" || typeof arg.value === "number" || typeof arg.value === "boolean"))) return null;
      const key = args[0];
      if (key.type !== AST_NODE_TYPES.Literal || typeof key.value !== "string" || !key.value) return null;
      return { node, client, receiver: node.callee.object, clientName: node.callee.object.name, method, args: args.map((arg) => (arg as TSESTree.Literal).value), key: key.value };
    }
    function snapshot(call: TSESTree.CallExpression) {
      const declaration = call.parent;
      if (declaration?.type !== AST_NODE_TYPES.VariableDeclarator || declaration.id.type !== AST_NODE_TYPES.Identifier || !rendered(declaration.id, owner(call))) return null;
      const get = unwrap(call.arguments[1]);
      if (!get || get.type !== AST_NODE_TYPES.ArrowFunctionExpression || get.async || get.params.length || get.body.type === AST_NODE_TYPES.BlockStatement) return null;
      const current = read(get.body);
      const subscribe = unwrap(call.arguments[0]);
      if (!current || subscribe?.type !== AST_NODE_TYPES.MemberExpression || subscribe.optional ||
          subscribe.object.type !== AST_NODE_TYPES.Identifier || variable(subscribe.object) !== current.client || !propertyName(subscribe)) return null;
      return { ...current, subscriptionReceiver: subscribe.object };
    }
    function repeated(effect: TSESTree.CallExpression) {
      const callback = unwrap(effect.arguments[0]);
      if (!callback || callback.type !== AST_NODE_TYPES.ArrowFunctionExpression || callback.async || callback.params.length || callback.body.type !== AST_NODE_TYPES.BlockStatement || callback.body.body.length !== 1) return null;
      const statement = callback.body.body[0];
      if (statement.type !== AST_NODE_TYPES.ExpressionStatement || statement.expression.type !== AST_NODE_TYPES.CallExpression) return null;
      const interval = statement.expression;
      if (interval.callee.type !== AST_NODE_TYPES.Identifier || interval.callee.name !== "setInterval" || variable(interval.callee)?.defs.length || interval.arguments.length !== 2) return null;
      const delay = interval.arguments[1];
      if (delay.type !== AST_NODE_TYPES.Literal || typeof delay.value !== "number" || delay.value <= 0) return null;
      const repeat = unwrap(interval.arguments[0]);
      if (!repeat || repeat.type !== AST_NODE_TYPES.ArrowFunctionExpression || repeat.async || repeat.params.length || repeat.body.type !== AST_NODE_TYPES.CallExpression) return null;
      const setterCall = repeat.body;
      if (setterCall.callee.type !== AST_NODE_TYPES.Identifier || setterCall.arguments.length !== 1) return null;
      const setter = variable(setterCall.callee);
      if (!setter || setter.references.some((ref) => !ref.init && ref.identifier !== setterCall.callee)) return null;
      const definition = setter.defs[0];
      if (definition?.type !== TSESLint.Scope.DefinitionType.Variable || definition.node.id.type !== AST_NODE_TYPES.ArrayPattern || owner(definition.node) !== owner(effect)) return null;
      const [local, setterId, ...rest] = definition.node.id.elements;
      const init = unwrap(definition.node.init);
      if (local?.type !== AST_NODE_TYPES.Identifier || setterId?.type !== AST_NODE_TYPES.Identifier || rest.some(Boolean) ||
          init?.type !== AST_NODE_TYPES.CallExpression || !api(init.callee, "useState") || !rendered(local, owner(effect))) return null;
      const localVar = variable(local);
      if (!localVar || localVar.references.some((ref) => ref.isWrite() && !ref.init)) return null;
      return read(setterCall.arguments[0]);
    }
    return {
      CallExpression(node) {
        if (api(node.callee, "useSyncExternalStore")) owners.push(node);
        if (api(node.callee, "useEffect")) effects.push(node);
      },
      "Program:exit"() {
        for (const effect of effects) {
          const duplicate = repeated(effect);
          if (!duplicate) continue;
          const match = owners.some((call) => {
            if (!owner(effect) || owner(call) !== owner(effect)) return false;
            const current = snapshot(call);
            return current && current.client === duplicate.client && current.method === duplicate.method &&
              current.args.length === duplicate.args.length && current.args.every((value, index) => value === duplicate.args[index]) &&
              current.client.references.every((ref) => ref.init || (ref.identifier === current.receiver || ref.identifier === current.subscriptionReceiver || ref.identifier === duplicate.receiver));
          });
          if (match) context.report({ node: duplicate.node, messageId: "duplicate", data: { client: duplicate.clientName, method: duplicate.method, key: JSON.stringify(duplicate.key) } });
        }
      },
    };
  },
};
