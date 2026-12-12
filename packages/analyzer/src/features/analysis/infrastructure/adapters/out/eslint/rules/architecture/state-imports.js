import { propertyName, unwrap, variableFor } from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/state-context.js";
import { createImportOrigins } from "#src/features/repository/infrastructure/adapters/out/import-origins.js";
import { moduleDependencyVisitors } from "#src/features/repository/infrastructure/adapters/out/module-dependency-visitors.js";
import { staticModuleSpecifier } from "#src/features/repository/infrastructure/adapters/out/module-specifier-resolver.js";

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

export function stateImports(context, state, { contextStores = false } = {}) {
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
    if (node.type === "CallExpression") {
      const callees = origins(node.callee, next);
      const readsContext = contextStores && callees.some((origin) => origin.package === "react" &&
        (origin.name === "useContext" && !origin.trail?.length || ["*", "default"].includes(origin.name) && origin.trail?.length === 1 && origin.trail[0] === "useContext"));
      if (readsContext) {
        return origins(node.arguments[0], next).filter((origin) => {
          const policy = origin.file && state.nodeFor(origin.file)?.statePolicy;
          return policy?.engine === "zustand" && policy.responsibility === "runtime";
        }).map((origin) => ({ ...origin, contextStore: true, name: "context-store", trail: [] }));
      }
      return callees.map((origin) => ({ ...origin, trail: [...(origin.trail ?? []), "()"] }));
    }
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
