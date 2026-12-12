import { propertyName, unwrap, variableFor } from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/state-context.js";

const browserEffects = new Set(["fetch", "XMLHttpRequest", "WebSocket", "setTimeout", "setInterval", "localStorage", "sessionStorage", "indexedDB"]);

/**
 * Resolve statically known browser-effect origins from globals, immutable or
 * unmodified local aliases, and static member/destructuring paths.
 */
export function createBrowserEffectOrigin(context) {
  function reassigned(variable) {
    return variable?.references.some((reference) => reference.isWrite() && !reference.init) ?? false;
  }

  function bindingPath(pattern, name, trail = []) {
    if (pattern?.type === "Identifier") return pattern.name === name ? trail : null;
    // Defaults and rest bindings can produce fresh local values rather than
    // preserving the input reference, so do not infer their provenance.
    if (pattern?.type === "AssignmentPattern" || pattern?.type === "RestElement") return null;
    if (pattern?.type === "ObjectPattern") {
      for (const property of pattern.properties) {
        if (property.type !== "Property") continue;
        const key = property.computed ? property.key.type === "Literal" ? property.key.value : null : property.key.name ?? property.key.value;
        if (key === null || key === undefined) continue;
        const found = bindingPath(property.value, name, [...trail, String(key)]);
        if (found) return found;
      }
    }
    if (pattern?.type === "ArrayPattern") {
      for (let index = 0; index < pattern.elements.length; index += 1) {
        const found = bindingPath(pattern.elements[index], name, [...trail, String(index)]);
        if (found) return found;
      }
    }
    return null;
  }

  // Origins are either a direct browser global or a path from globalThis,
  // window, self, or a local alias to one of those values.
  function effectOrigin(node, seen = new Set()) {
    node = unwrap(node);
    if (!node || seen.has(node)) return null;
    const next = new Set([...seen, node]);
    if (node.type === "Identifier") {
      const variable = variableFor(node, context);
      const definition = variable?.defs[0];
      if (node.name === "Object" && (!variable || variable.defs.length === 0)) return { root: "Object", path: [] };
      if (!definition) {
        if (browserEffects.has(node.name)) return { root: `direct:${node.name}`, path: [] };
        if (["globalThis", "window", "self"].includes(node.name)) return { root: node.name, path: [] };
        return null;
      }
      if (definition.type !== "Variable" || reassigned(variable) || !definition.node.init) return null;
      const origin = effectOrigin(definition.node.init, next);
      if (!origin) return null;
      const path = bindingPath(definition.node.id, node.name);
      if (path === null) return null;
      return path?.length ? { ...origin, path: [...origin.path, ...path] } : origin;
    }
    if (node.type === "MemberExpression") {
      const name = propertyName(node);
      if (name === null || name === undefined) return null;
      const origin = effectOrigin(node.object, next);
      return origin ? { ...origin, path: [...origin.path, String(name)] } : null;
    }
    return null;
  }

  return { effectOrigin, bindingPath, reassigned };
}
