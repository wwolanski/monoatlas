import { AST_NODE_TYPES, TSESLint } from "@typescript-eslint/utils";

import type { BrowserOrigin } from "#src/features/analysis/infrastructure/eslint/rules/architecture/browser-effect-origin.types.js";
import { propertyName, unwrap, variableFor } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-context.js";
import type { Input } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-context.types.js";
import type { Context, Node } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.types.js";

interface BrowserEffectResolver {
  reassigned(this: void, variable: ReturnType<typeof variableFor>): boolean;
  bindingPath(this: void, pattern: Input, name: string, trail?: string[]): string[] | null;
  effectOrigin(this: void, node: Input, seen?: Set<Node>): BrowserOrigin | null;
}

const browserEffects = new Set(["fetch", "XMLHttpRequest", "WebSocket", "setTimeout", "setInterval", "localStorage", "sessionStorage", "indexedDB"]);

/**
 * Resolve statically known browser-effect origins from globals, immutable or
 * unmodified local aliases, and static member/destructuring paths.
 */
export function createBrowserEffectOrigin(context: Context): BrowserEffectResolver {
  function reassigned(variable: ReturnType<typeof variableFor>) {
    return variable?.references.some((reference) => reference.isWrite() && !reference.init) ?? false;
  }

  function bindingPath(pattern: Input, name: string, trail: string[] = []): string[] | null {
    if (pattern?.type === AST_NODE_TYPES.Identifier) return pattern.name === name ? trail : null;
    // Defaults and rest bindings can produce fresh local values rather than
    // preserving the input reference, so do not infer their provenance.
    if (pattern?.type === AST_NODE_TYPES.AssignmentPattern || pattern?.type === AST_NODE_TYPES.RestElement) return null;
    if (pattern?.type === AST_NODE_TYPES.ObjectPattern) {
      for (const property of pattern.properties) {
        if (property.type !== AST_NODE_TYPES.Property) continue;
        const key = property.key.type === AST_NODE_TYPES.Literal ? property.key.value : !property.computed && property.key.type === AST_NODE_TYPES.Identifier ? property.key.name : null;
        if (key === null || key === undefined) continue;
        const found = bindingPath(property.value, name, [...trail, String(key)]);
        if (found) return found;
      }
    }
    if (pattern?.type === AST_NODE_TYPES.ArrayPattern) {
      for (let index = 0; index < pattern.elements.length; index += 1) {
        const found = bindingPath(pattern.elements[index], name, [...trail, String(index)]);
        if (found) return found;
      }
    }
    return null;
  }

  // Origins are either a direct browser global or a path from globalThis,
  // window, self, or a local alias to one of those values.
  function effectOrigin(node: Input, seen = new Set<Node>()): BrowserOrigin | null {
    node = unwrap(node);
    if (!node || seen.has(node)) return null;
    const next = new Set([...seen, node]);
    if (node.type === AST_NODE_TYPES.Identifier) {
      const variable = variableFor(node, context);
      const definition = variable?.defs[0];
      if (node.name === "Object" && (!variable || variable.defs.length === 0)) return { root: "Object", path: [] };
      if (!definition) {
        if (browserEffects.has(node.name)) return { root: `direct:${node.name}`, path: [] };
        if (["globalThis", "window", "self"].includes(node.name)) return { root: node.name, path: [] };
        return null;
      }
      if (definition.type !== TSESLint.Scope.DefinitionType.Variable || reassigned(variable) || !definition.node.init) return null;
      const origin = effectOrigin(definition.node.init, next);
      if (!origin) return null;
      const path = bindingPath(definition.node.id, node.name);
      if (path === null) return null;
      return path?.length ? { ...origin, path: [...origin.path, ...path] } : origin;
    }
    if (node.type === AST_NODE_TYPES.MemberExpression) {
      const name = propertyName(node);
      if (name === null || name === undefined) return null;
      const origin = effectOrigin(node.object, next);
      return origin ? { ...origin, path: [...origin.path, String(name)] } : null;
    }
    return null;
  }

  return { effectOrigin, bindingPath, reassigned };
}
