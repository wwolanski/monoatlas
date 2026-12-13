import { AST_NODE_TYPES, type TSESTree } from "@typescript-eslint/types";

interface Scope {
  set: ReadonlyMap<string, {defs: readonly unknown[]}>;
  upper: Scope | null;
}
interface Context { sourceCode: {getScope(node: TSESTree.Node): Scope} }

/** A locally declared function named require is not a CommonJS dependency. */
function isUnshadowedRequire(node: TSESTree.CallExpression, context: Context) {
  if (node?.type !== AST_NODE_TYPES.CallExpression || node.callee.type !== AST_NODE_TYPES.Identifier ||
    node.callee.name !== "require" || node.arguments.length !== 1) return false;
  let scope: Scope | null = context.sourceCode.getScope(node);
  while (scope) {
    const variable = scope.set.get("require");
    if (variable) return variable.defs.length === 0;
    scope = scope.upper;
  }
  return true;
}

/** Visit literal module addresses consistently across architecture controls. */
export function moduleDependencyVisitors(check: (source: TSESTree.Node, node: TSESTree.Node) => void, context: Context): {
  [K in "ImportDeclaration" | "ExportAllDeclaration" | "ExportNamedDeclaration" | "ImportExpression" | "CallExpression" | "TSExternalModuleReference" | "TSImportType"]:
    (node: Extract<TSESTree.Node, {type: K}>) => void
} {
  return {
    ImportDeclaration: (node: TSESTree.ImportDeclaration) => check(node.source, node),
    ExportAllDeclaration: (node: TSESTree.ExportAllDeclaration) => check(node.source, node),
    ExportNamedDeclaration: (node: TSESTree.ExportNamedDeclaration) => {
      if (node.source) check(node.source, node);
    },
    ImportExpression: (node: TSESTree.ImportExpression) => {
      if (node.source.type === AST_NODE_TYPES.Literal) check(node.source, node);
    },
    CallExpression: (node: TSESTree.CallExpression) => {
      if (isUnshadowedRequire(node, context)) check(node.arguments[0], node);
    },
    TSExternalModuleReference: (node: TSESTree.TSExternalModuleReference) => check(node.expression, node.parent ?? node),
    TSImportType: (node: TSESTree.TSImportType) => check(node.source ?? (node as TSESTree.TSImportType & {argument: TSESTree.Node}).argument, node),
  };
}
