import { AST_NODE_TYPES, TSESLint } from "@typescript-eslint/utils";

import { createBrowserEffectOrigin } from "#src/features/analysis/infrastructure/eslint/rules/architecture/browser-effect-origin.js";
import type { BrowserOrigin } from "#src/features/analysis/infrastructure/eslint/rules/architecture/browser-effect-origin.types.js";
import { nodeIoVisitors, processEnvironmentVisitors } from "#src/features/analysis/infrastructure/eslint/rules/architecture/node-effect-visitors.js";
import type { IoFact, IoReport, Uncertain } from "#src/features/analysis/infrastructure/eslint/rules/architecture/node-effect-visitors.types.js";
import { propertyName, unwrap, variableFor } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-context.js";
import type { Input } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-context.types.js";
import type { Context, Listeners, Node } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.types.js";

import type { TSESTree } from "@typescript-eslint/utils";

interface Candidate {
  origin: BrowserOrigin;
  mutable: boolean;
  dynamic: boolean;
  dynamicNode?: Node;
  dynamicPaths?: number[];
}
interface BindingEntries {
  values: { name: string; path: string[] }[];
  dynamic: boolean;
  rest: boolean;
}

const globalRoots = new Set(["globalThis", "window", "self"]);
const networkApis = new Set(["fetch", "XMLHttpRequest", "WebSocket"]);
const storageApis = new Set(["localStorage", "sessionStorage", "indexedDB"]);
const wrapperMethods = new Set(["bind", "call", "apply"]);

/** Recognize statically attributable browser IO operations without applying policy. */
function createBrowserOriginResolver(context: Context) {
  const { effectOrigin, bindingPath, reassigned } = createBrowserEffectOrigin(context);

  function candidateOrigin(node: Input, seen = new Set<Node>()): Candidate | null {
    node = unwrap(node);
    if (!node || seen.has(node)) return null;
    const next = new Set([...seen, node]);

    const known = effectOrigin(node);
    if (known) return { origin: known, mutable: aliasIsMutable(node), dynamic: false };

    if (node.type === AST_NODE_TYPES.Identifier) {
      const variable = variableFor(node, context);
      const definition = variable?.defs[0];
      if (!definition) {
        if (globalRoots.has(node.name)) return { origin: { root: node.name, path: [] }, mutable: false, dynamic: false };
        if ([...networkApis, ...storageApis].includes(node.name)) return { origin: { root: `direct:${node.name}`, path: [] }, mutable: false, dynamic: false };
        return null;
      }
      if (definition.type !== TSESLint.Scope.DefinitionType.Variable || !definition.node.init) return null;
      const base = candidateOrigin(definition.node.init, next);
      const path = bindingPath(definition.node.id, node.name);
      if (!base || path === null) return null;
      return {
        ...base,
        origin: { ...base.origin, path: [...base.origin.path, ...path] },
        mutable: base.mutable || definition.parent.kind !== "const" || reassigned(variable),
      };
    }

    if (node.type === AST_NODE_TYPES.MemberExpression) {
      const base = candidateOrigin(node.object, next);
      if (!base) return null;
      const name = propertyName(node);
      if (name === null || name === undefined) {
        return { ...base, dynamic: true, dynamicNode: node, dynamicPaths: [...(base.dynamicPaths ?? []), base.origin.path.length] };
      }
      return { ...base, origin: { ...base.origin, path: [...base.origin.path, String(name)] } };
    }
    return null;
  }

  function aliasIsMutable(node: Input, seen = new Set<Node>()): boolean {
    node = unwrap(node);
    if (!node || seen.has(node)) return false;
    const next = new Set([...seen, node]);
    if (node.type === AST_NODE_TYPES.MemberExpression) return aliasIsMutable(node.object, next);
    if (node.type !== AST_NODE_TYPES.Identifier) return false;
    const variable = variableFor(node, context);
    const definition = variable?.defs[0];
    if (definition?.type !== TSESLint.Scope.DefinitionType.Variable || !definition.node.init) return false;
    return definition.parent.kind !== "const" || reassigned(variable) || aliasIsMutable(definition.node.init, next);
  }

  function apiFor(candidate: Candidate | null) {
    if (!candidate) return null;
    const { root, path } = candidate.origin;
    let api;
    let tail;
    let apiIndex: number;
    if (root.startsWith("direct:")) {
      api = root.slice(7);
      tail = path;
      apiIndex = -1;
    } else if (globalRoots.has(root) && path.length) {
      [api, ...tail] = path;
      apiIndex = 0;
    } else return null;
    const dynamicBeforeApi = candidate.dynamicPaths?.some((pathLength) => pathLength <= apiIndex) ?? false;
    if (storageApis.has(api)) return { api, kind: "storage", tail: tail ?? [], dynamicBeforeApi };
    if (networkApis.has(api)) return { api, kind: "network", tail: tail ?? [], dynamicBeforeApi };
    return null;
  }

  function isGlobalRoot(candidate: Candidate | null) {
    return Boolean(candidate && globalRoots.has(candidate.origin.root) && candidate.origin.path.length === 0);
  }

  return { candidateOrigin, apiFor, isGlobalRoot, reassigned };
}

function createBrowserNodePredicates(context: Context,
  { candidateOrigin, apiFor, isGlobalRoot }: Pick<ReturnType<typeof createBrowserOriginResolver>, "candidateOrigin" | "apiFor" | "isGlobalRoot">) {
  function isDeclaredIdentifier(node: TSESTree.Identifier) {
    const variable = variableFor(node, context);
    return Boolean(variable?.identifiers?.includes(node));
  }

  function isPropertyName(node: Node) {
    return node.parent?.type === AST_NODE_TYPES.MemberExpression && !node.parent.computed && node.parent.property === node ||
      node.parent?.type === AST_NODE_TYPES.Property && !node.parent.computed && node.parent.key === node;
  }

  function parentContainer(node: Node) {
    const wrappers = new Set(["TSAsExpression", "TSSatisfiesExpression", "TSTypeAssertion", "TSNonNullExpression", "ChainExpression", "AwaitExpression"]);
    let expression = node;
    let parent = node.parent;
    while (parent && wrappers.has(parent.type) && ("expression" in parent && parent.expression === expression || "argument" in parent && parent.argument === expression)) {
      expression = parent;
      parent = parent.parent;
    }
    return { expression, parent };
  }

  function isVariableInitializer(node: Node) {
    const { parent } = parentContainer(node);
    return parent?.type === AST_NODE_TYPES.VariableDeclarator && unwrap(parent.init) === node;
  }

  function isStorageOperationHandledByParent(node: Node) {
    const { expression, parent } = parentContainer(node);
    if (parent?.type === AST_NODE_TYPES.MemberExpression && parent.object === expression && apiFor(candidateOrigin(parent))?.kind === "storage") return true;
    if (parent?.type === AST_NODE_TYPES.CallExpression && unwrap(parent.callee) === node) return true;
    if (parent?.type === AST_NODE_TYPES.AssignmentExpression && unwrap(parent.left) === node) return true;
    if (parent?.type === AST_NODE_TYPES.UpdateExpression && unwrap(parent.argument) === node) return true;
    return parent?.type === AST_NODE_TYPES.UnaryExpression && parent.operator === "delete" && unwrap(parent.argument) === node;
  }

  function isUnknownWrapperCall(node: TSESTree.CallExpression) {
    const calleeApi = apiFor(candidateOrigin(unwrap(node.callee)));
    if (calleeApi) return false;
    return node.arguments.some((argument) => {
      const candidate = candidateOrigin(argument);
      return Boolean(apiFor(candidate) || isGlobalRoot(candidate));
    });
  }

  function isUnknownWrapperArgument(node: Node) {
    const { expression, parent } = parentContainer(node);
    if (parent?.type !== AST_NODE_TYPES.CallExpression ||
        !parent.arguments.some((argument) => unwrap(argument) === node || argument === expression) ||
        !isUnknownWrapperCall(parent)) return false;
    const candidate = candidateOrigin(node);
    const api = apiFor(candidate);
    // Evaluating a statically known storage handle is itself an API access,
    // even when the caller's behavior remains unknown. Captured network
    // functions alone do not perform IO.
    return !(api?.kind === "storage" && !candidate?.mutable && !api.dynamicBeforeApi);
  }

  function hasParentExpression(node: Node) {
    const { expression, parent } = parentContainer(node);
    return parent?.type === AST_NODE_TYPES.MemberExpression && parent.object === expression ||
      parent?.type === AST_NODE_TYPES.CallExpression && unwrap(parent.callee) === node;
  }

  return { isDeclaredIdentifier, isPropertyName, parentContainer, isVariableInitializer,
    isStorageOperationHandledByParent, isUnknownWrapperCall, isUnknownWrapperArgument, hasParentExpression };
}

function createBrowserBindingHelpers(context: Context, reassigned: ReturnType<typeof createBrowserEffectOrigin>["reassigned"]) {
  function bindingEntries(pattern: Input, trail: string[] = [], entries: BindingEntries = { values: [], dynamic: false, rest: false }) {
    if (pattern?.type === AST_NODE_TYPES.Identifier) entries.values.push({ name: pattern.name, path: trail });
    else if (pattern?.type === AST_NODE_TYPES.AssignmentPattern) bindingEntries(pattern.left, trail, entries);
    else if (pattern?.type === AST_NODE_TYPES.RestElement) entries.rest = true;
    else if (pattern?.type === AST_NODE_TYPES.ObjectPattern) {
      for (const property of pattern.properties) {
        if (property.type === AST_NODE_TYPES.RestElement) { entries.rest = true; continue; }
        if (property.type !== AST_NODE_TYPES.Property) continue;
        const key = property.key.type === AST_NODE_TYPES.Literal ? property.key.value : !property.computed && property.key.type === AST_NODE_TYPES.Identifier ? property.key.name : null;
        if (key === null || key === undefined) { entries.dynamic = true; continue; }
        bindingEntries(property.value, [...trail, String(key)], entries);
      }
    } else if (pattern?.type === AST_NODE_TYPES.ArrayPattern) {
      for (let index = 0; index < pattern.elements.length; index += 1) bindingEntries(pattern.elements[index], [...trail, String(index)], entries);
    }
    return entries;
  }

  function variableBindingMutable(node: Node, name: string) {
    let binding;
    for (let scope: TSESLint.Scope.Scope | null = context.sourceCode.getScope(node); scope; scope = scope.upper) {
      binding = scope.set.get(name);
      if (binding) break;
    }
    return Boolean(binding && reassigned(binding));
  }

  function childOrigin(base: Candidate, path: string[]) {
    return { ...base, origin: { ...base.origin, path: [...base.origin.path, ...path] } };
  }

  return { bindingEntries, variableBindingMutable, childOrigin };
}

export function coreIoVisitors(context: Context, report: IoReport, uncertain: Uncertain = () => {}): Listeners {
  const { candidateOrigin, apiFor, isGlobalRoot, reassigned } = createBrowserOriginResolver(context);
  const handled = new WeakMap<Node, Set<string>>();

  function emit(node: Node, fact: IoFact) {
    let keys = handled.get(node);
    if (!keys) handled.set(node, keys = new Set());
    const key = `fact:${fact.api}:${fact.kind}`;
    if (keys.has(key)) return;
    keys.add(key);
    report(node, fact);
  }

  function markUncertain(node: Node, reason: string) {
    let keys = handled.get(node);
    if (!keys) handled.set(node, keys = new Set());
    const key = `uncertain:${reason}`;
    if (keys.has(key)) return;
    keys.add(key);
    uncertain(node, reason);
  }

  const predicates = createBrowserNodePredicates(context, { candidateOrigin, apiFor, isGlobalRoot });
  const { isDeclaredIdentifier, isPropertyName, parentContainer, isVariableInitializer,
    isStorageOperationHandledByParent, isUnknownWrapperCall, isUnknownWrapperArgument, hasParentExpression } = predicates;

  const { bindingEntries, variableBindingMutable, childOrigin } = createBrowserBindingHelpers(context, reassigned);

  function declarationVisitor(node: TSESTree.VariableDeclarator) {
    if (!node.init) return;
    const base = candidateOrigin(node.init);
    if (!base) return;
    const baseApi = apiFor(base);
    if (base.dynamic && (!baseApi || baseApi.kind === "network" || baseApi.dynamicBeforeApi)) {
      if (isGlobalRoot(base) || baseApi) markUncertain(node, "A browser API path contains a dynamic property key.");
      return;
    }
    const entries = bindingEntries(node.id);
    if (entries.dynamic || entries.rest) {
      if (isGlobalRoot(base) || apiFor(base)) markUncertain(node, "A browser API is captured through a dynamic or rest binding.");
      return;
    }

    const targets = node.id.type === AST_NODE_TYPES.Identifier ? [{ name: node.id.name, path: [] }] : entries.values;
    const candidates = targets.map((target) => ({ target, candidate: childOrigin(base, target.path) }));
    const storageTargets = candidates.map(({ candidate }) => apiFor(candidate))
      .filter((api) => api !== null && api.kind === "storage");
    const relevant = candidates.filter(({ candidate }) => apiFor(candidate) || isGlobalRoot(candidate));
    if (node.parent.kind !== "const" || base.mutable || relevant.some(({ target }) => variableBindingMutable(node, target.name))) {
      if (relevant.length || isGlobalRoot(base) || baseApi) markUncertain(node, "A browser API uses a mutable local alias.");
      return;
    }

    // Capturing a storage object or destructuring one of its APIs is itself a
    // recognized storage access. One declaration is one source expression.
    if (baseApi?.kind === "storage" || storageTargets.length) {
      const apis = new Set(storageTargets.flatMap((api) => api ? [api.api] : []));
      if (!apis.size && baseApi) apis.add(baseApi.api);
      for (const api of apis) emit(node, { api, kind: "storage" });
    }
  }

  function networkCall(node: Node, callee: Candidate, api: NonNullable<ReturnType<typeof apiFor>>, constructor = false) {
    if (api.kind !== "network") return false;
    if (api.tail.length) {
      markUncertain(node, "A network API is invoked through an unsupported wrapper.");
      return true;
    }
    const allowed = constructor ? ["XMLHttpRequest", "WebSocket"].includes(api.api) : api.api === "fetch";
    if (!allowed) return false;
    if (callee.mutable) markUncertain(node, "A network API uses a mutable local alias.");
    else emit(node, { api: api.api, kind: "network" });
    return true;
  }

  function storageCall(node: Node, callee: Candidate, api: NonNullable<ReturnType<typeof apiFor>>) {
    if (api.kind !== "storage") return false;
    if (api.tail.some((part) => wrapperMethods.has(part))) {
      markUncertain(node, "A storage API is invoked through an unsupported wrapper.");
    } else if (callee.mutable) {
      markUncertain(node, "A storage API uses a mutable local alias.");
    } else emit(node, { api: api.api, kind: "storage" });
    return true;
  }

  const browserVisitors = {
    VariableDeclarator: declarationVisitor,
    Identifier(node: TSESTree.Identifier) {
      if (isDeclaredIdentifier(node) || isPropertyName(node)) return;
      if (isUnknownWrapperArgument(node)) return;
      const { expression, parent } = parentContainer(node);
      if (parent?.type === AST_NODE_TYPES.MemberExpression && parent.object === node ||
          parent?.type === AST_NODE_TYPES.MemberExpression && parent.object === expression ||
          parent?.type === AST_NODE_TYPES.CallExpression && unwrap(parent.callee) === node ||
          parent?.type === AST_NODE_TYPES.AssignmentExpression && unwrap(parent.left) === node ||
          parent?.type === AST_NODE_TYPES.UnaryExpression && parent.operator === "delete" && unwrap(parent.argument) === node ||
          isVariableInitializer(node)) return;
      const candidate = candidateOrigin(node);
      const api = apiFor(candidate);
      if (api?.kind === "storage") {
        if (candidate?.mutable) markUncertain(node, "A storage API uses a mutable local alias.");
        else emit(node, { api: api.api, kind: "storage" });
      }
    },
    MemberExpression(node: TSESTree.MemberExpression) {
      const candidate = candidateOrigin(node);
      const api = apiFor(candidate);
      if (candidate?.dynamic) {
        if (isVariableInitializer(node)) return;
        if (hasParentExpression(node)) return;
        if (api?.kind === "storage") {
          if (api.dynamicBeforeApi) markUncertain(node, "A browser API path contains a dynamic property key.");
          else if (candidate?.mutable) markUncertain(node, "A storage API uses a mutable local alias.");
          else if (!isStorageOperationHandledByParent(node)) emit(node, { api: api.api, kind: "storage" });
        } else if (!isStorageOperationHandledByParent(node)) {
          markUncertain(node, "A browser global is accessed with a dynamic property key.");
        }
        return;
      }
      if (api?.kind === "storage") {
        if (isUnknownWrapperArgument(node)) return;
        if (isStorageOperationHandledByParent(node) || isVariableInitializer(node)) return;
        if (candidate?.mutable) markUncertain(node, "A storage API uses a mutable local alias.");
        else emit(node, { api: api.api, kind: "storage" });
      }
    },
    CallExpression(node: TSESTree.CallExpression) {
      const callee = candidateOrigin(unwrap(node.callee));
      const api = apiFor(callee);
      if (callee?.dynamic && (api?.kind === "network" || api?.dynamicBeforeApi)) {
        markUncertain(node, "A browser API path contains a dynamic property key.");
        return;
      }
      if (api && callee) {
        if (api.kind === "network" && networkCall(node, callee, api)) return;
        if (storageCall(node, callee, api)) return;
      }
      if (isUnknownWrapperCall(node)) markUncertain(node, "A browser API is passed through an unsupported wrapper.");
      else if (callee?.dynamic) markUncertain(node, "A browser global is called through a dynamic property key.");
    },
    NewExpression(node: TSESTree.NewExpression) {
      const callee = candidateOrigin(unwrap(node.callee));
      const api = apiFor(callee);
      if (callee?.dynamic && (api?.kind === "network" || api?.dynamicBeforeApi)) {
        markUncertain(node, "A browser API path contains a dynamic property key.");
        return;
      }
      if (api && callee && networkCall(node, callee, api, true)) return;
      if (api?.kind === "storage") {
        if (callee?.mutable) markUncertain(node, "A storage API uses a mutable local alias.");
        else emit(node, { api: api.api, kind: "storage" });
      } else if (callee?.dynamic) markUncertain(node, "A browser global is constructed through a dynamic property key.");
    },
    AssignmentExpression(node: TSESTree.AssignmentExpression) {
      const target = candidateOrigin(unwrap(node.left));
      const api = apiFor(target);
      if (api?.kind !== "storage") return;
      if (api.dynamicBeforeApi) markUncertain(node, "A browser API path contains a dynamic property key.");
      else if (target?.mutable) markUncertain(node, "A storage API uses a mutable local alias.");
      else emit(node, { api: api.api, kind: "storage" });
    },
    UpdateExpression(node: TSESTree.UpdateExpression) {
      const target = candidateOrigin(unwrap(node.argument));
      const api = apiFor(target);
      if (api?.kind !== "storage") return;
      if (api.dynamicBeforeApi) markUncertain(node, "A browser API path contains a dynamic property key.");
      else if (target?.mutable) markUncertain(node, "A storage API uses a mutable local alias.");
      else emit(node, { api: api.api, kind: "storage" });
    },
    UnaryExpression(node: TSESTree.UnaryExpression) {
      if (node.operator !== "delete") return;
      const target = candidateOrigin(unwrap(node.argument));
      const api = apiFor(target);
      if (api?.kind !== "storage") return;
      if (api.dynamicBeforeApi) markUncertain(node, "A browser API path contains a dynamic property key.");
      else if (target?.mutable) markUncertain(node, "A storage API uses a mutable local alias.");
      else emit(node, { api: api.api, kind: "storage" });
    },
  };
  const nodeVisitors = nodeIoVisitors(context, report, uncertain);
  return {
    ...browserVisitors,
    CallExpression(node: TSESTree.CallExpression) {
      browserVisitors.CallExpression(node);
      nodeVisitors.CallExpression(node);
    },
    NewExpression(node: TSESTree.NewExpression) {
      browserVisitors.NewExpression(node);
      nodeVisitors.NewExpression(node);
    },
  };
}

/** Recognize process environment reads as a fact separate from network/storage I/O. */
export function coreProcessEnvironmentVisitors(
  context: Context,
  report: (node: Node, fact: IoFact & { processEnvironment: true }) => void,
): ReturnType<typeof processEnvironmentVisitors> {
  return processEnvironmentVisitors(context, (_node, fact) => report(_node, {
    ...fact,
    processEnvironment: true,
  }));
}
