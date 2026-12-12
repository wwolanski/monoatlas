export function unwrap(node) {
  while (node && ["TSAsExpression", "TSSatisfiesExpression", "TSNonNullExpression", "ChainExpression"].includes(node.type)) node = node.expression;
  return node;
}

export function key(property) {
  if (property?.type !== "Property" || property.computed || property.kind !== "init") return null;
  return property.key.type === "Identifier" ? property.key.name : String(property.key.value);
}

export function properties(node) {
  return unwrap(node)?.type === "ObjectExpression" ? unwrap(node).properties : [];
}

export function complete(node) {
  return unwrap(node)?.type === "ObjectExpression" && properties(node).every((property) => key(property) !== null);
}

// Only a final, explicit property can survive unknown spread/computed writes.
export function property(node, name) {
  let found;
  for (const item of properties(node)) {
    if (key(item) === null) found = undefined;
    else if (key(item) === name) found = item;
  }
  return found;
}

export const value = (node, name) => unwrap(property(node, name)?.value);
export const string = (node) => unwrap(node)?.type === "Literal" && typeof unwrap(node).value === "string" ? unwrap(node).value : undefined;

function variable(context, node) {
  if (node?.type !== "Identifier") return null;
  for (let scope = context.sourceCode.getScope(node); scope; scope = scope.upper) {
    const found = scope.set.get(node.name);
    if (found) return found;
  }
  return null;
}

export function initializer(context, node) {
  node = unwrap(node);
  const binding = variable(context, node);
  const definition = binding?.defs[0];
  if (definition?.type !== "Variable" || definition.parent.kind !== "const" || definition.node.id.type !== "Identifier") return null;
  if (binding.references.some((reference) => reference.isWrite() && !reference.init)) return null;
  return unwrap(definition.node.init);
}

export function importedApi(context, node) {
  node = unwrap(node);
  const member = node?.type === "MemberExpression" && !node.computed;
  const binding = variable(context, member ? node.object : node);
  const definition = binding?.defs[0];
  if (definition?.type !== "ImportBinding" || definition.parent.source.value !== "xstate" || definition.parent.importKind === "type" || definition.node.importKind === "type") return null;
  if (member) return definition.node.type === "ImportNamespaceSpecifier" ? node.property.name : null;
  return definition.node.type === "ImportSpecifier" ? definition.node.imported.name : null;
}

export function setupCall(context, node) {
  node = unwrap(node);
  if (node?.type === "Identifier") node = initializer(context, node);
  return node?.type === "CallExpression" && importedApi(context, node.callee) === "setup" ? node : null;
}

export function machineCall(context, node) {
  if (importedApi(context, node.callee) === "createMachine") return true;
  const callee = unwrap(node.callee);
  return callee?.type === "MemberExpression" && !callee.computed && callee.property.name === "createMachine" && Boolean(setupCall(context, callee.object));
}

export function transitions(state) {
  const result = [];
  const add = (node, kind) => {
    node = unwrap(node);
    if (node?.type === "ArrayExpression") node.elements.forEach((item) => add(item, kind));
    else if (node) result.push({ node, kind });
  };
  for (const name of ["on", "after"]) {
    const eventMap = value(state, name);
    for (const item of properties(eventMap)) if (key(item) !== null && property(eventMap, key(item)) === item) add(item.value, name);
  }
  for (const name of ["always", "onDone"]) add(value(state, name), name);
  const invoke = value(state, "invoke");
  for (const actor of invoke?.type === "ArrayExpression" ? invoke.elements : [invoke]) {
    for (const name of ["onDone", "onError", "onSnapshot"]) add(value(actor, name), `invoke.${name}`);
  }
  return result;
}

export function targets(transition) {
  const target = transition.type === "ObjectExpression" ? value(transition, "target") : transition;
  return target?.type === "ArrayExpression" ? target.elements.filter(Boolean) : target ? [target] : [];
}
