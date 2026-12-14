import { AST_NODE_TYPES } from "@typescript-eslint/utils";

import type { Context } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.types.js";
import { observeModuleExports } from "#src/features/repository/typescript.js";

import type { TSESTree } from "@typescript-eslint/utils";

/** Use the lint buffer even when the file has not been saved. Oxlint does
 * not supply the TypeScript node map, so parse only candidate modules. */
export function localExportBindings(context: Context, program: TSESTree.Program): {
  source: string; imported: string; exported: string; indirect: boolean; loc: TSESTree.SourceLocation;
}[] {
  if (!program.body.some(node => node.type === AST_NODE_TYPES.ImportDeclaration) ||
      !program.body.some(node => node.type === AST_NODE_TYPES.ExportDefaultDeclaration ||
        node.type === AST_NODE_TYPES.ExportNamedDeclaration && !node.source)) return [];
  const source = context.sourceCode;
  const mapped = source.parserServices?.esTreeNodeToTSNodeMap?.get(program);
  const { file, localForwards } = observeModuleExports(context.filename, mapped ?? source.text);
  return localForwards.map(({ node, ...binding }) => {
    const start = file.getLineAndCharacterOfPosition(node.getStart(file));
    const end = file.getLineAndCharacterOfPosition(node.end);
    return { ...binding, loc: {
      start: { line: start.line + 1, column: start.character },
      end: { line: end.line + 1, column: end.character },
    } };
  });
}
