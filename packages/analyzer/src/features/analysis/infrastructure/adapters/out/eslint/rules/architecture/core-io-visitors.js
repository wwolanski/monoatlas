import { createBrowserEffectOrigin } from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/browser-effect-origin.js";
import { nodeIoVisitors, processEnvironmentVisitors as nodeProcessEnvironmentVisitors } from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/node-effect-visitors.js";
import { propertyName, unwrap, variableFor } from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/state-context.js";

const globalRoots = new Set(["globalThis", "window", "self"]);
const networkApis = new Set(["fetch", "XMLHttpRequest", "WebSocket"]);
const storageApis = new Set(["localStorage", "sessionStorage", "indexedDB"]);
const wrapperMethods = new Set(["bind", "call", "apply"]);

/** Recognize statically attributable browser IO operations without applying policy. */
export function coreIoVisitors(context, report, uncertain = () => {}) {
  const { effectOrigin, bindingPath, reassigned } = createBrowserEffectOrigin(context);
  const handled = new WeakMap();

  function candidateOrigin(node, seen = new Set()) {
    node = unwrap(node);
    if (!node || seen.has(node)) return null;
    const next = new Set([...seen, node]);

    const known = effectOrigin(node);
    if (known) return { origin: known, mutable: aliasIsMutable(node), dynamic: false };

    if (node.type === "Identifier") {
      const variable = variableFor(node, context);
      const definition = variable?.defs[0];
      if (!definition) {
        if (globalRoots.has(node.name)) return { origin: { root: node.name, path: [] }, mutable: false, dynamic: false };
        if ([...networkApis, ...storageApis].includes(node.name)) return { origin: { root: `direct:${node.name}`, path: [] }, mutable: false, dynamic: false };
        return null;
      }
      if (definition.type !== "Variable" || !definition.node.init) return null;
      const base = candidateOrigin(definition.node.init, next);
      const path = bindingPath(definition.node.id, node.name);
      if (!base || path === null) return null;
      return {
        ...base,
        origin: { ...base.origin, path: [...base.origin.path, ...path] },
        mutable: base.mutable || definition.parent.kind !== "const" || reassigned(variable),
      };
    }

    if (node.type === "MemberExpression") {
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

  function aliasIsMutable(node, seen = new Set()) {
    node = unwrap(node);
    if (!node || seen.has(node)) return false;
    const next = new Set([...seen, node]);
    if (node.type === "MemberExpression") return aliasIsMutable(node.object, next);
    if (node.type !== "Identifier") return false;
    const variable = variableFor(node, context);
    const definition = variable?.defs[0];
    if (definition?.type !== "Variable" || !definition.node.init) return false;
    return definition.parent.kind !== "const" || reassigned(variable) || aliasIsMutable(definition.node.init, next);
  }

  function apiFor(candidate) {
    if (!candidate) return null;
    const { root, path } = candidate.origin;
    let api;
    let tail;
    let apiIndex;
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

  function isGlobalRoot(candidate) {
    return Boolean(candidate && globalRoots.has(candidate.origin.root) && candidate.origin.path.length === 0);
  }

  function emit(node, fact) {
    let keys = handled.get(node);
    if (!keys) handled.set(node, keys = new Set());
    const key = `fact:${fact.api}:${fact.kind}`;
    if (keys.has(key)) return;
    keys.add(key);
    report(node, fact);
  }

  function markUncertain(node, reason) {
    let keys = handled.get(node);
    if (!keys) handled.set(node, keys = new Set());
    const key = `uncertain:${reason}`;
    if (keys.has(key)) return;
    keys.add(key);
    uncertain(node, reason);
  }

  function isDeclaredIdentifier(node) {
    const variable = variableFor(node, context);
    return Boolean(variable?.identifiers?.includes(node));
  }

  function isPropertyName(node) {
    return node.parent?.type === "MemberExpression" && !node.parent.computed && node.parent.property === node ||
      node.parent?.type === "Property" && !node.parent.computed && node.parent.key === node;
  }

  function parentContainer(node) {
    const wrappers = new Set(["TSAsExpression", "TSSatisfiesExpression", "TSTypeAssertion", "TSNonNullExpression", "ChainExpression", "AwaitExpression"]);
    let expression = node;
    let parent = node.parent;
    while (parent && wrappers.has(parent.type) && (parent.expression === expression || parent.argument === expression)) {
      expression = parent;
      parent = parent.parent;
    }
    return { expression, parent };
  }

  function isVariableInitializer(node) {
    const { parent } = parentContainer(node);
    return parent?.type === "VariableDeclarator" && unwrap(parent.init) === node;
  }

  function isStorageOperationHandledByParent(node) {
    const { expression, parent } = parentContainer(node);
    if (parent?.type === "MemberExpression" && parent.object === expression && apiFor(candidateOrigin(parent))?.kind === "storage") return true;
    if (parent?.type === "CallExpression" && unwrap(parent.callee) === node) return true;
    if (parent?.type === "AssignmentExpression" && unwrap(parent.left) === node) return true;
    if (parent?.type === "UpdateExpression" && unwrap(parent.argument) === node) return true;
    return parent?.type === "UnaryExpression" && parent.operator === "delete" && unwrap(parent.argument) === node;
  }

  function isUnknownWrapperCall(node) {
    const calleeApi = apiFor(candidateOrigin(unwrap(node.callee)));
    if (calleeApi) return false;
    return node.arguments.some((argument) => {
      const candidate = candidateOrigin(argument);
      return Boolean(apiFor(candidate) || isGlobalRoot(candidate));
    });
  }

  function isUnknownWrapperArgument(node) {
    const { expression, parent } = parentContainer(node);
    if (parent?.type !== "CallExpression" ||
        !parent.arguments.some((argument) => unwrap(argument) === node || argument === expression) ||
        !isUnknownWrapperCall(parent)) return false;
    const candidate = candidateOrigin(node);
    const api = apiFor(candidate);
    // Evaluating a statically known storage handle is itself an API access,
    // even when the caller's behavior remains unknown. Captured network
    // functions alone do not perform IO.
    return !(api?.kind === "storage" && !candidate.mutable && !api.dynamicBeforeApi);
  }

  function hasParentExpression(node) {
    const { expression, parent } = parentContainer(node);
    return parent?.type === "MemberExpression" && parent.object === expression ||
      parent?.type === "CallExpression" && unwrap(parent.callee) === node;
  }

  function bindingEntries(pattern, trail = [], entries = { values: [], dynamic: false, rest: false }) {
    if (pattern?.type === "Identifier") entries.values.push({ name: pattern.name, path: trail });
    else if (pattern?.type === "AssignmentPattern") bindingEntries(pattern.left, trail, entries);
    else if (pattern?.type === "RestElement") entries.rest = true;
    else if (pattern?.type === "ObjectPattern") {
      for (const property of pattern.properties) {
        if (property.type === "RestElement") { entries.rest = true; continue; }
        if (property.type !== "Property") continue;
        const key = property.computed ? property.key.type === "Literal" ? property.key.value : null : property.key.name ?? property.key.value;
        if (key === null || key === undefined) { entries.dynamic = true; continue; }
        bindingEntries(property.value, [...trail, String(key)], entries);
      }
    } else if (pattern?.type === "ArrayPattern") {
      for (let index = 0; index < pattern.elements.length; index += 1) bindingEntries(pattern.elements[index], [...trail, String(index)], entries);
    }
    return entries;
  }

  function variableBindingMutable(node, name) {
    let binding;
    for (let scope = context.sourceCode.getScope(node); scope; scope = scope.upper) {
      binding = scope.set.get(name);
      if (binding) break;
    }
    return Boolean(binding && reassigned(binding));
  }

  function childOrigin(base, path) {
    return { ...base, origin: { ...base.origin, path: [...base.origin.path, ...path] } };
  }

  function declarationVisitor(node) {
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

    const targets = node.id.type === "Identifier" ? [{ name: node.id.name, path: [] }] : entries.values;
    const candidates = targets.map((target) => ({ target, candidate: childOrigin(base, target.path) }));
    const storageTargets = candidates.filter(({ candidate }) => apiFor(candidate)?.kind === "storage");
    const relevant = candidates.filter(({ candidate }) => apiFor(candidate) || isGlobalRoot(candidate));
    if (node.parent.kind !== "const" || base.mutable || relevant.some(({ target }) => variableBindingMutable(node, target.name))) {
      if (relevant.length || isGlobalRoot(base) || baseApi) markUncertain(node, "A browser API uses a mutable local alias.");
      return;
    }

    // Capturing a storage object or destructuring one of its APIs is itself a
    // recognized storage access. One declaration is one source expression.
    if (baseApi?.kind === "storage" || storageTargets.length) {
      const apis = new Set(storageTargets.map(({ candidate }) => apiFor(candidate).api));
      if (!apis.size && baseApi) apis.add(baseApi.api);
      for (const api of apis) emit(node, { api, kind: "storage" });
    }
  }

  function networkCall(node, callee, api, constructor = false) {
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

  function storageCall(node, callee, api) {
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
    Identifier(node) {
      if (isDeclaredIdentifier(node) || isPropertyName(node)) return;
      if (isUnknownWrapperArgument(node)) return;
      const { expression, parent } = parentContainer(node);
      if (parent?.type === "MemberExpression" && parent.object === node ||
          parent?.type === "MemberExpression" && parent.object === expression ||
          parent?.type === "CallExpression" && unwrap(parent.callee) === node ||
          parent?.type === "AssignmentExpression" && unwrap(parent.left) === node ||
          parent?.type === "UnaryExpression" && parent.operator === "delete" && unwrap(parent.argument) === node ||
          isVariableInitializer(node)) return;
      const candidate = candidateOrigin(node);
      const api = apiFor(candidate);
      if (api?.kind === "storage") {
        if (candidate.mutable) markUncertain(node, "A storage API uses a mutable local alias.");
        else emit(node, { api: api.api, kind: "storage" });
      }
    },
    MemberExpression(node) {
      const candidate = candidateOrigin(node);
      const api = apiFor(candidate);
      if (candidate?.dynamic) {
        if (isVariableInitializer(node)) return;
        if (hasParentExpression(node)) return;
        if (api?.kind === "storage") {
          if (api.dynamicBeforeApi) markUncertain(node, "A browser API path contains a dynamic property key.");
          else if (candidate.mutable) markUncertain(node, "A storage API uses a mutable local alias.");
          else if (!isStorageOperationHandledByParent(node)) emit(node, { api: api.api, kind: "storage" });
        } else if (!isStorageOperationHandledByParent(node)) {
          markUncertain(node, "A browser global is accessed with a dynamic property key.");
        }
        return;
      }
      if (api?.kind === "storage") {
        if (isUnknownWrapperArgument(node)) return;
        if (isStorageOperationHandledByParent(node) || isVariableInitializer(node)) return;
        if (candidate.mutable) markUncertain(node, "A storage API uses a mutable local alias.");
        else emit(node, { api: api.api, kind: "storage" });
      }
    },
    CallExpression(node) {
      const callee = candidateOrigin(unwrap(node.callee));
      const api = apiFor(callee);
      if (callee?.dynamic && (api?.kind === "network" || api?.dynamicBeforeApi)) {
        markUncertain(node, "A browser API path contains a dynamic property key.");
        return;
      }
      if (api) {
        if (api.kind === "network" && networkCall(node, callee, api)) return;
        if (storageCall(node, callee, api)) return;
      }
      if (isUnknownWrapperCall(node)) markUncertain(node, "A browser API is passed through an unsupported wrapper.");
      else if (callee?.dynamic) markUncertain(node, "A browser global is called through a dynamic property key.");
    },
    NewExpression(node) {
      const callee = candidateOrigin(unwrap(node.callee));
      const api = apiFor(callee);
      if (callee?.dynamic && (api?.kind === "network" || api?.dynamicBeforeApi)) {
        markUncertain(node, "A browser API path contains a dynamic property key.");
        return;
      }
      if (api && networkCall(node, callee, api, true)) return;
      if (api?.kind === "storage") {
        if (callee.mutable) markUncertain(node, "A storage API uses a mutable local alias.");
        else emit(node, { api: api.api, kind: "storage" });
      } else if (callee?.dynamic) markUncertain(node, "A browser global is constructed through a dynamic property key.");
    },
    AssignmentExpression(node) {
      const target = candidateOrigin(unwrap(node.left));
      const api = apiFor(target);
      if (api?.kind !== "storage") return;
      if (api.dynamicBeforeApi) markUncertain(node, "A browser API path contains a dynamic property key.");
      else if (target.mutable) markUncertain(node, "A storage API uses a mutable local alias.");
      else emit(node, { api: api.api, kind: "storage" });
    },
    UpdateExpression(node) {
      const target = candidateOrigin(unwrap(node.argument));
      const api = apiFor(target);
      if (api?.kind !== "storage") return;
      if (api.dynamicBeforeApi) markUncertain(node, "A browser API path contains a dynamic property key.");
      else if (target.mutable) markUncertain(node, "A storage API uses a mutable local alias.");
      else emit(node, { api: api.api, kind: "storage" });
    },
    UnaryExpression(node) {
      if (node.operator !== "delete") return;
      const target = candidateOrigin(unwrap(node.argument));
      const api = apiFor(target);
      if (api?.kind !== "storage") return;
      if (api.dynamicBeforeApi) markUncertain(node, "A browser API path contains a dynamic property key.");
      else if (target.mutable) markUncertain(node, "A storage API uses a mutable local alias.");
      else emit(node, { api: api.api, kind: "storage" });
    },
  };
  const nodeVisitors = nodeIoVisitors(context, report, uncertain);
  return {
    ...browserVisitors,
    CallExpression(node) {
      browserVisitors.CallExpression(node);
      nodeVisitors.CallExpression(node);
    },
    NewExpression(node) {
      browserVisitors.NewExpression(node);
      nodeVisitors.NewExpression(node);
    },
  };
}

/** Recognize process environment reads as a fact separate from network/storage I/O. */
export function processEnvironmentVisitors(context, report) {
  return nodeProcessEnvironmentVisitors(context, (_node, fact) => report(_node, {
    ...fact,
    processEnvironment: true,
  }));
}
