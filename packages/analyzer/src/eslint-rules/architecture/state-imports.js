import { createImportOrigins } from "#src/repository/import-origins.js";
import { moduleDependencyVisitors } from "#src/repository/module-dependency-visitors.js";
import { staticModuleSpecifier } from "#src/repository/module-specifier-resolver.js";
import { propertyName, unwrap, variableFor } from "#src/eslint-rules/architecture/state-context.js";

function bindingPath(pattern, name, path = []) {
  if (pattern.type === "Identifier") return pattern.name === name ? path : null;
  if (pattern.type === "AssignmentPattern") return bindingPath(pattern.left, name, path);
  if (pattern.type !== "ObjectPattern") return null;
  for (const property of pattern.properties) {
    if (property.type !== "Property") continue;
    const key = property.computed ? property.key.value : property.key.name ?? property.key.value;
    if (typeof key !== "string") continue;
    const found = bindingPath(property.value, name, [...path, key]);
    if (found) return found;
  }
  return null;
}

export function stateImports(context, state) {
  const resolve = createImportOrigins(state.settings, state.cwd);
  function origins(node, seen = new Set()) {
    node = unwrap(node);
    if (!node || seen.has(node)) return [];
    const next = new Set([...seen, node]);
    if (node.type === "Identifier") {
      const variable = variableFor(node, context);
      const definition = variable?.defs[0];
      if (definition?.type === "ImportBinding") {
        if (definition.parent.importKind === "type" || definition.node.importKind === "type") return [];
        const name = definition.node.type === "ImportSpecifier" ? definition.node.imported.name ?? definition.node.imported.value
          : definition.node.type === "ImportDefaultSpecifier" ? "default" : "*";
        return resolve(state.filename, definition.parent.source.value, name);
      }
      if (definition?.type === "Variable") {
        if (variable.references.some((reference) => reference.isWrite() && !reference.init)) return [];
        const trail = bindingPath(definition.node.id, node.name);
        if (trail) return origins(definition.node.init, next).map((origin) => ({ ...origin, trail: [...(origin.trail ?? []), ...trail] }));
      }
      return [];
    }
    if (node.type === "MemberExpression") return origins(node.object, next).map((origin) => ({ ...origin, trail: [...(origin.trail ?? []), propertyName(node)] }));
    if (node.type === "CallExpression") return origins(node.callee, next).map((origin) => ({ ...origin, trail: [...(origin.trail ?? []), "()"] }));
    return [];
  }
  function visitors(check) {
    return moduleDependencyVisitors((source) => {
      const specifier = staticModuleSpecifier(source);
      const parent = source.parent;
      if (specifier === null || ["TSImportType"].includes(parent.type) || parent.importKind === "type" || parent.exportKind === "type") return;
      const specifiers = parent.specifiers;
      if (specifiers?.length) {
        for (const item of specifiers) {
          if (item.importKind === "type" || item.exportKind === "type") continue;
          const name = item.imported?.name ?? item.imported?.value ?? item.local?.name;
          const importedName = item.type === "ImportDefaultSpecifier" ? "default"
            : item.type === "ImportNamespaceSpecifier" ? "*" : name ?? "*";
          check(resolve(state.filename, specifier, importedName), item);
        }
      } else check(resolve(state.filename, specifier, "*"), source);
    }, context);
  }
  return { origins, visitors };
}
