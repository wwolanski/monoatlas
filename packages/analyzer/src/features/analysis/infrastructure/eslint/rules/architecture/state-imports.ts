import path from "node:path";

import { AST_NODE_TYPES, TSESLint } from "@typescript-eslint/utils";

import { moduleDependencyVisitors } from "#src/features/analysis/infrastructure/eslint/module-dependency-visitors.js";
import { bindingName, isCallable, propertyName, unwrap, variableFor } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-context.js";
import type { Input, State } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-context.types.js";
import type { ImportCheck, Imports, Origin } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-imports.types.js";
import type { Context, Node } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.types.js";
import { createImportOrigins, observeContextHook, observeContextProvider, observeReactContext, observeStateContextWiring, observeZustandFactory, staticModuleSpecifier } from "#src/features/repository/typescript.js";

import type { TSESTree } from "@typescript-eslint/utils";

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
  const confirmedContexts = new Map<string, string | null | undefined>();
  function contextField(origin: Origin): string | null | undefined {
    if (!origin.file || origin.transparentReexport) return undefined;
    const key = JSON.stringify([origin.file, origin.name, origin.trail]);
    if (confirmedContexts.has(key)) return confirmedContexts.get(key);
    const result = observeContext(origin);
    confirmedContexts.set(key, result);
    return result;
  }
  function confirmedContext(origin: Origin): boolean { return contextField(origin) !== undefined; }
  function observeContext(origin: Origin): string | null | undefined {
    if (!origin.file) return undefined;
    const policy = state.nodeFor(origin.file)?.statePolicy;
    if (policy?.engine !== "zustand" || policy.responsibility !== "runtime") return undefined;
    const name = origin.name === "*" ? origin.trail?.[0] : origin.name;
    if (typeof name !== "string") return undefined;
    const provider = observeContextProvider(origin.file, name);
    if (provider) {
      const factories = resolve(origin.file, provider.specifier, provider.name).filter((item) => item.file && !item.transparentReexport);
      return factories.length === 1 && !!factories[0].file && state.nodeFor(factories[0].file)?.statePolicy?.responsibility === "store" &&
        observeZustandFactory(factories[0].file, factories[0].name) ? null : undefined;
    }
    if (!observeReactContext(origin.file, name)) return undefined;
    const owner = state.nodeFor(origin.file)?.owner;
    const root = path.resolve(state.cwd, state.settings.root ?? ".");
    const feature = state.reference.nodes.find((node) => node.role === "feature" && node.owner === owner && !node.template);
    if (!feature) return undefined;
    const directories = state.reference.nodes.filter((node) => node.kind === "directory" && node.owner === owner &&
      (node.role === "composition" || node.statePolicy?.responsibility === "runtime" && node.statePolicy.module === policy.module))
      .map((node) => path.resolve(root, node.path));
    const wired = observeStateContextWiring({ settings: state.settings, cwd: state.cwd, scopeRoot: path.resolve(root, feature.path), directories, contextFile: origin.file, contextName: name });
    if (!wired) return undefined;
    const target = state.nodeFor(wired.file);
    return !!target && target.owner === owner && target.statePolicy?.responsibility === "store" && target.statePolicy.module === policy.module &&
      observeZustandFactory(wired.file, wired.name) ? wired.field ?? null : undefined;
  }
  function returnedValues(statements: readonly TSESTree.Statement[]): { values: Input[]; fallsThrough: boolean } | null {
    const values: Input[] = [];
    let fallsThrough = true;
    for (const statement of statements) {
      if (!fallsThrough) break;
      if (statement.type === AST_NODE_TYPES.VariableDeclaration) continue;
      if (statement.type === AST_NODE_TYPES.ThrowStatement) { fallsThrough = false; continue; }
      if (statement.type === AST_NODE_TYPES.ReturnStatement) { values.push(statement.argument); fallsThrough = false; continue; }
      if (statement.type !== AST_NODE_TYPES.IfStatement) return null;
      const branch = (node: TSESTree.Statement) => returnedValues(node.type === AST_NODE_TYPES.BlockStatement ? node.body : [node]);
      const yes = branch(statement.consequent);
      const no = statement.alternate ? branch(statement.alternate) : { values: [], fallsThrough: true };
      if (!yes || !no) return null;
      values.push(...yes.values, ...no.values);
      fallsThrough = yes.fallsThrough || no.fallsThrough;
    }
    return { values, fallsThrough };
  }
  function project(input: Input, trail: string[]): Input {
    let node = unwrap(input);
    for (const key of trail) {
      if (node?.type !== AST_NODE_TYPES.ObjectExpression || node.properties.some((property) => property.type !== AST_NODE_TYPES.Property || property.computed)) return null;
      const property = node.properties.find((item) => item.type === AST_NODE_TYPES.Property && bindingName(item) === key);
      if (!property || property.type !== AST_NODE_TYPES.Property || property.kind !== "init") return null;
      node = unwrap(property.value);
    }
    return node;
  }
  function appendTrail(origin: Origin, trail: (string | null)[]): Origin {
    if (origin.contextField && !origin.trail?.length && trail[0] === origin.contextField) return { ...origin, contextField: undefined, contextStore: true, trail: [...(origin.trail ?? []), ...trail.slice(1)] };
    return { ...origin, trail: [...(origin.trail ?? []), ...trail] };
  }
  function origins(node: Input, seen = new Set<Node>()): Origin[] {
    node = unwrap(node);
    if (!node || seen.has(node) || seen.size >= 64) return [];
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
        if (trail) {
          const projected = trail.length ? project(definition.node.init, trail) : null;
          if (projected) return origins(projected, next);
          return origins(definition.node.init, next).map((origin) => appendTrail(origin, trail));
        }
      }
      return [];
    }
    if (node.type === AST_NODE_TYPES.MemberExpression) return origins(node.object, next).map((origin) => appendTrail(origin, [propertyName(node)]));
    if (node.type === AST_NODE_TYPES.CallExpression) {
      if (node.callee.type === AST_NODE_TYPES.Identifier) {
        const variable = variableFor(node.callee, context);
        const definition = variable?.defs[0];
        const reassigned = variable?.references.some((reference) => reference.isWrite() && !reference.init);
        const callable = definition?.type === TSESLint.Scope.DefinitionType.FunctionName && !reassigned ? definition.node
          : definition?.type === TSESLint.Scope.DefinitionType.Variable && !reassigned ? definition.node.init : null;
        if (isCallable(callable) && !callable.params.length) {
          const body = callable.body;
          if (body.type !== AST_NODE_TYPES.BlockStatement) return origins(body, next);
          const returns = returnedValues(body.body);
          if (!returns || returns.fallsThrough || !returns.values.length) return [];
          const candidates = returns.values.map((value) => origins(value, next));
          const key = (items: Origin[]) => JSON.stringify(items.map((item) => JSON.stringify(item)).sort());
          return candidates[0].length && candidates.every((items) => key(items) === key(candidates[0])) ? candidates[0] : [];
        }
      }
      const callees = origins(node.callee, next);
      if (contextStores) {
        const summaries = callees.filter((origin) => origin.file && !origin.transparentReexport && !origin.trail?.length)
          .map((origin) => observeContextHook(origin.file!, origin.name)).filter((summary) => summary !== null);
        if (summaries.length === 1) {
          const summary = summaries[0];
          const field = contextField(summary);
          if (field !== undefined) return [{ ...summary, contextStore: field === null, contextField: field ?? undefined, trail: [] }];
        }
      }
      const readsContext = contextStores && callees.some((origin) => origin.package === "react" &&
        (origin.name === "useContext" && !origin.trail?.length || ["*", "default"].includes(origin.name) && origin.trail?.length === 1 && origin.trail[0] === "useContext"));
      if (readsContext) {
        return origins(node.arguments[0], next).filter(confirmedContext)
          .map((origin) => ({ ...origin, contextStore: contextField(origin) === null, contextField: contextField(origin) ?? undefined, contextIdentity: JSON.stringify([origin.name, origin.trail ?? []]), trail: [] }));
      }
      return callees.map((origin) => ({ ...origin, trail: [...(origin.trail ?? []), "()"] }));
    }
    return [];
  }
  function uniqueStateTarget(input: Input) {
    const contracts = new Map<string, NonNullable<State["node"]>>();
    for (const origin of origins(input)) {
      if (!origin.file || origin.contextField) continue;
      const target = state.nodeFor(origin.file);
      if (!target?.statePolicy) continue;
      // A function's location in a runtime module does not prove that its
      // return value is a store. Only a recognized context hook establishes it.
      if (target.statePolicy.responsibility === "runtime" && !origin.contextStore && origin.trail?.includes("()")) continue;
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
  return { origins, confirmedContext, contextField, visitors, uniqueStateTarget };
}
