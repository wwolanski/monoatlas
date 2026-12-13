import { AST_NODE_TYPES } from "@typescript-eslint/utils";

import { ruleSettings } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.js";
import type { Rule } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.types.js";
import {
  isDedicatedTypeFile,
  isTypeDeclaration,
  isTypeScriptImplementationFile,
} from "#src/features/analysis/infrastructure/eslint/rules/type-rules/type-file-utils.js";
import { declaredScaffoldNode } from "#src/features/repository/typescript.js";
import { typesMessages } from "#src/features/rules/index.js";

import type { TSESTree } from "@typescript-eslint/utils";

function hasTypeOnlyReExport(statement: TSESTree.ProgramStatement) {
  if (statement.type === AST_NODE_TYPES.ExportAllDeclaration)
    return statement.exportKind === "type";
  if (statement.type !== AST_NODE_TYPES.ExportNamedDeclaration) return false;
  if (isTypeDeclaration(statement.declaration)) return true;
  if (statement.exportKind === "type") return statement.specifiers.length > 0;
  if (statement.specifiers.length === 0) return false;
  return statement.specifiers.every(
    (specifier) =>
      specifier.type === AST_NODE_TYPES.ExportSpecifier && specifier.exportKind === "type",
  );
}

function declaredTypeNames(program: TSESTree.Program) {
  const names = new Set<string>();

  for (const statement of program.body) {
    const declaration =
      statement.type === AST_NODE_TYPES.ExportNamedDeclaration ||
      statement.type === AST_NODE_TYPES.ExportDefaultDeclaration
        ? statement.declaration
        : statement;

    if (isTypeDeclaration(declaration) && declaration.id?.name) {
      names.add(declaration.id.name);
    }
  }

  return names;
}

function exportsDeclaredType(statement: TSESTree.ProgramStatement, declarations: ReadonlySet<string>) {
  if (statement.type !== AST_NODE_TYPES.ExportNamedDeclaration || statement.source)
    return false;
  if (isTypeDeclaration(statement.declaration)) return true;

  return statement.specifiers.some(
    (specifier) =>
      specifier.type === AST_NODE_TYPES.ExportSpecifier &&
      specifier.local.type === AST_NODE_TYPES.Identifier && declarations.has(specifier.local.name),
  );
}

const rule: Rule<"missingTypeExport"> = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Require dedicated type files to expose a type contract or type-only barrel.",
    },
    schema: [],
    messages: {
      missingTypeExport: typesMessages.missingTypeExport.message,
    },
  },

  create(context) {
    const filename = context.physicalFilename ?? context.filename;
    const settings = ruleSettings(context);
    if (
      !isTypeScriptImplementationFile(filename) ||
      !isDedicatedTypeFile(filename)
    )
      return {};

    return {
      Program(program) {
        if (program.body.length === 0 && declaredScaffoldNode(filename, settings)) return;
        const declarations = declaredTypeNames(program);
        const hasContract = program.body.some(
          (statement) =>
            hasTypeOnlyReExport(statement) ||
            exportsDeclaredType(statement, declarations),
        );
        if (hasContract) return;

        context.report({
          node: program,
          messageId: "missingTypeExport",
        });
      },
    };
  },
};

export default rule;
