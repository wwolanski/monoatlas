import { AST_NODE_TYPES } from "@typescript-eslint/utils";

import { type Input, complete, key, properties, property, string, unwrap, value } from "#src/features/analysis/infrastructure/eslint/rules/xstate/ast.js";

import type { TSESTree } from "@typescript-eslint/utils";

export interface State {
  source: TSESTree.ObjectExpression;
  parent: State | null;
  name: string;
  id: string | null;
  path: string[];
  children: Map<string, State | null>;
  knownStates: boolean;
  type: string | null;
}
export interface Machine {
  root: State | null;
  nodes: State[];
  ids: Map<string, State[]>;
  readonly unknownIds: boolean;
}

export function machineTree(config: Input): Machine {
  const nodes: State[] = [];
  const ids = new Map<string, State[]>();
  let unknownIds = false;
  const rootId = string(value(config, "id")) ?? (property(config, "id") || !complete(config) ? null : "(machine)");
  function visit(source: Input, parent: State | null, name: string, path: string[]): State | null {
    source = unwrap(source);
    if (source?.type !== AST_NODE_TYPES.ObjectExpression) { unknownIds = true; return null; }
    const states = value(source, "states");
    const knownStates = complete(states) || (!property(source, "states") && complete(source));
    if (!knownStates) unknownIds = true;
    const explicitId = value(source, "id");
    const id = string(explicitId) ?? (!explicitId && complete(source) && rootId !== null ? [rootId, ...path].join(".") : null);
    if (id === null) unknownIds = true;
    const node: State = { type: null, source, parent, name, id, path, children: new Map(), knownStates };
    nodes.push(node);
    if (id !== null) ids.set(id, [...(ids.get(id) ?? []), node]);
    for (const item of properties(states)) {
      const childKey = key(item);
      if (childKey !== null && property(states, childKey) === item) node.children.set(childKey, visit(item.value, node, childKey, [...path, childKey]));
    }
    const explicitType = value(source, "type");
    node.type = string(explicitType) ?? (!explicitType && complete(source) ? node.children.size > 0 ? "compound" : knownStates ? "atomic" : null : null);
    return node;
  }
  const root = visit(config, null, "(root)", []);
  return { root, nodes, ids, get unknownIds() { return unknownIds; } };
}

function descend(node: State | null, path: string[]): State | null | false {
  for (const part of path) {
    if (!node) return node;
    if (part === "") return node;
    if (!node.children.has(part)) return node.knownStates ? false : null;
    node = node.children.get(part) ?? null;
  }
  return node;
}

// false means disproved; null means the available source cannot decide.
export function resolveTarget(tree: Machine, node: State, target: string): false | State | null {
  if (target === "") return null;
  if (target.includes("\\")) return null;
  if (target.startsWith("#")) {
    const parts = target.slice(1).split(".");
    const found = tree.ids.get(parts.shift() ?? "");
    if (!found) return tree.unknownIds ? null : false;
    return found.length === 1 ? descend(found[0], parts) : null;
  }
  if (target.startsWith(".")) return descend(node, target.slice(1).split("."));
  return node.parent ? descend(node.parent, target.split(".")) : false;
}
