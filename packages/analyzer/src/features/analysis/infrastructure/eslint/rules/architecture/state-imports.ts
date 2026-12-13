import { AST_NODE_TYPES, TSESLint } from "@typescript-eslint/utils";

import { moduleDependencyVisitors } from "#src/features/analysis/infrastructure/eslint/module-dependency-visitors.js";
import { type Input, type State, bindingName, propertyName, unwrap, variableFor } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-context.js";
import type { Context, Listeners, Node } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.js";
import { createImportOrigins, staticModuleSpecifier } from "#src/features/repository/typescript.js";

export interface Origin {
  name: string;
  file?: string | null;
  package?: string | null;
  transparentReexport?: boolean;
  trail?: (string | null)[];
  contextStore?: boolean;
}
export interface Imports {
  origins(node: Input, seen?: Set<Node>): Origin[];
  visitors(check: ImportCheck): Listeners;
  uniqueStateTarget(input: Input): State["node"];
}
export type ImportCheck = (origins: Origin[], node: Node) => void;

function bindingPath(pattern: Node, name: string, path: string[] = []): string[] | null {
  if (pattern.type === AST_NODE_TYPES.Identifier) return pattern.name === name ? path : null;
  if (pattern.type === AST_NODE_TYPES.AssignmentPattern) return bindingPath(pattern.left, name, path);
  if (pattern.type !== AST_NODE_TYPES.ObjectPattern) return null;
  for (const property of pattern.properties) {
    if (property.type !== AST_NODE_TYPES.Property) continue;
    const key = bindingName(property);
    if (typeof key !== "string") continue;
    const found = bindingPath(property.value, name, [...path, key]);
    if (found) return found;
  }
  return null;
}

export function stateImports(context: Context, state: State, { contextStores = false } = {}): Imports {
  const resolve = createImportOrigins(state.settings, state.cwd);
  function origins(node: Input, seen = new Set<Node>()): Origin[] {
    node = unwrap(node);
    if (!node || seen.has(node)) return [];
    const next = new Set([...seen, node]);
    if (node.type === AST_NODE_TYPES.Identifier) {
      const variable = variableFor(node, context);
      const definition = variable?.defs[0];
      if (definition?.type === TSESLint.Scope.DefinitionType.ImportBinding && definition.parent.type === AST_NODE_TYPES.ImportDeclaration) {
        if (definition.parent.importKind === "type" || ("importKind" in definition.node && definition.node.importKind === "type")) return [];
        const name = definition.node.type === AST_NODE_TYPES.ImportSpecifier ? definition.node.imported.type === AST_NODE_TYPES.Identifier ? definition.node.imported.name : definition.node.imported.value
          : definition.node.type === AST_NODE_TYPES.ImportDefaultSpecifier ? "default" : "*";
        return resolve(state.filename, definition.parent.source.value, name);
      }
      if (definition?.type === TSESLint.Scope.DefinitionType.Variable) {
        if (variable?.references.some((reference) => reference.isWrite() && !reference.init)) return [];
        const trail = bindingPath(definition.node.id, node.name);
        if (trail) return origins(definition.node.init, next).map((origin) => ({ ...origin, trail: [...(origin.trail ?? []), ...trail] }));
      }
      return [];
    }
    if (node.type === AST_NODE_TYPES.MemberExpression) return origins(node.object, next).map((origin) => ({ ...origin, trail: [...(origin.trail ?? []), propertyName(node)] }));
    if (node.type === AST_NODE_TYPES.CallExpression) {
      const callees = origins(node.callee, next);
      const readsContext = contextStores && callees.some((origin) => origin.package === "react" &&
        (origin.name === "useContext" && !origin.trail?.length || ["*", "default"].includes(origin.name) && origin.trail?.length === 1 && origin.trail[0] === "useContext"));
      if (readsContext) {
        return origins(node.arguments[0], next).filter((origin) => {
          const policy = origin.file ? state.nodeFor(origin.file)?.statePolicy : null;
          return policy?.engine === "zustand" && policy.responsibility === "runtime";
        }).map((origin) => ({ ...origin, contextStore: true, name: "context-store", trail: [] }));
      }
      return callees.map((origin) => ({ ...origin, trail: [...(origin.trail ?? []), "()"] }));
    }
    return [];
  }
  function uniqueStateTarget(input: Input) {
    const contracts = new Map<string, NonNullable<State["node"]>>();
    for (const origin of origins(input)) {
      if (!origin.file) continue;
      const target = state.nodeFor(origin.file);
      if (!target?.statePolicy) continue;
      contracts.set(JSON.stringify([target.owner, target.statePolicy.module]), target);
    }
    return contracts.size === 1 ? contracts.values().next().value ?? null : null;
  }

  function visitors(check: ImportCheck) {
    return moduleDependencyVisitors((source: Node) => {
      const specifier = staticModuleSpecifier(source);
      const parent = source.parent;
      if (specifier === null || !parent || parent.type === AST_NODE_TYPES.TSImportType || "importKind" in parent && parent.importKind === "type" || "exportKind" in parent && parent.exportKind === "type") return;
      const specifiers = "specifiers" in parent ? parent.specifiers : [];
      if (specifiers?.length) {
        for (const item of specifiers) {
          if ("importKind" in item && item.importKind === "type" || "exportKind" in item && item.exportKind === "type") continue;
          const name = "imported" in item ? item.imported.type === AST_NODE_TYPES.Identifier ? item.imported.name : item.imported.value
            : item.local.type === AST_NODE_TYPES.Identifier ? item.local.name : undefined;
          const importedName = item.type === AST_NODE_TYPES.ImportDefaultSpecifier ? "default"
            : item.type === AST_NODE_TYPES.ImportNamespaceSpecifier ? "*" : name ?? "*";
          check(resolve(state.filename, specifier, importedName), item);
        }
      } else check(resolve(state.filename, specifier, "*"), source);
    }, context);
  }
  return { origins, visitors, uniqueStateTarget };
}
