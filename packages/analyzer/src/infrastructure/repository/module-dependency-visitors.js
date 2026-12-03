/** A locally declared function named require is not a CommonJS dependency. */
function isUnshadowedRequire(node, context) {
  if (node?.type !== "CallExpression" || node.callee.type !== "Identifier" ||
    node.callee.name !== "require" || node.arguments.length !== 1) return false;
  let scope = context.sourceCode.getScope(node);
  while (scope) {
    const variable = scope.set.get("require");
    if (variable) return variable.defs.length === 0;
    scope = scope.upper;
  }
  return true;
}

/** Visit literal module addresses consistently across architecture controls. */
export function moduleDependencyVisitors(check, context) {
  return {
    ImportDeclaration: (node) => check(node.source, node),
    ExportAllDeclaration: (node) => check(node.source, node),
    ExportNamedDeclaration: (node) => {
      if (node.source) check(node.source, node);
    },
    ImportExpression: (node) => {
      if (node.source.type === "Literal") check(node.source, node);
    },
    CallExpression: (node) => {
      if (isUnshadowedRequire(node, context)) check(node.arguments[0], node);
    },
    TSExternalModuleReference: (node) => check(node.expression, node.parent ?? node),
    TSImportType: (node) => check(node.source ?? node.argument, node),
  };
}
