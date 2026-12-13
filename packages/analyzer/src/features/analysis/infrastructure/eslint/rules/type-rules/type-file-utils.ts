import path from "node:path";

import { AST_NODE_TYPES } from "@typescript-eslint/utils";

import type { Node } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.types.js";

import type { TSESTree } from "@typescript-eslint/utils";

export function isTypeScriptImplementationFile(filename: string): boolean {
  return /\.(?:ts|tsx|mts|cts)$/.test(filename) && !/\.d\.(?:ts|mts|cts)$/.test(filename);
}

export function isInsideTypesDirectory(filename: string): boolean {
  let directory = path.dirname(path.resolve(filename));

  while (true) {
    if (path.basename(directory) === "types") return true;
    const parent = path.dirname(directory);
    if (parent === directory) return false;
    directory = parent;
  }
}

export function isDedicatedTypeFile(filename: string): boolean {
  if (!isTypeScriptImplementationFile(filename) || !filename.endsWith(".ts"))
    return false;
  return (
    /\.types(?:\.example)?\.ts$/.test(path.basename(filename)) ||
    isInsideTypesDirectory(filename)
  );
}

/** Keep typed file selection identical in obligation planning and completed-file evidence. */
export function isTypeRuleFile(element: string | undefined, executorRule: string, file: string): boolean {
  if (element === "typeScriptSource" || element === "typedExpression") return isTypeScriptImplementationFile(file);
  if (element !== "typeContract") return true;
  return executorRule === "local/no-types-types-file"
    ? isTypeScriptImplementationFile(file) && isInsideTypesDirectory(file)
    : isDedicatedTypeFile(file);
}

export function isTypeDeclaration(node: Node | null): node is TSESTree.TSInterfaceDeclaration | TSESTree.TSTypeAliasDeclaration {
  return (
    node?.type === AST_NODE_TYPES.TSInterfaceDeclaration ||
    node?.type === AST_NODE_TYPES.TSTypeAliasDeclaration
  );
}
