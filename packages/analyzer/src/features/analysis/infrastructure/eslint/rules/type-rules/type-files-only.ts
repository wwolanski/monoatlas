import { AST_NODE_TYPES } from "@typescript-eslint/utils";

import type { Node, Rule } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.types.js";
import {
  isDedicatedTypeFile,
  isTypeDeclaration,
  isTypeScriptImplementationFile,
} from "#src/features/analysis/infrastructure/eslint/rules/type-rules/type-file-utils.js";
import { typesMessages } from "#src/features/rules/index.js";

import type { TSESTree } from "@typescript-eslint/utils";

function declarationLabel(node: Node) {
  const labels: Record<string, string> = {
    VariableDeclaration: "variable",
    FunctionDeclaration: "function",
    TSDeclareFunction: "function",
    ClassDeclaration: "class",
    TSEnumDeclaration: "enum",
  };
  const label = labels[node.type] ?? node.type;
  if (node.type === AST_NODE_TYPES.VariableDeclaration) {
    const names = node.declarations
      .map((declaration) => declaration.id.type === AST_NODE_TYPES.Identifier ? declaration.id.name : undefined)
      .filter(Boolean);
    if (names.length > 0) return `${label} "${names.join(", ")}"`;
  }
  const name = "id" in node && node.id && "name" in node.id ? node.id.name : undefined;
  if (name) return `${label} "${name}"`;
  return label;
}

function reportLabel(node: TSESTree.ProgramStatement) {
  if (node.type === AST_NODE_TYPES.ImportDeclaration) {
    return `runtime import from "${node.source.value}"`;
  }

  if (node.type === AST_NODE_TYPES.ExportAllDeclaration) {
    return `runtime re-export from "${node.source.value}"`;
  }

  if (node.type === AST_NODE_TYPES.ExportNamedDeclaration) {
    if (node.source) return `runtime re-export from "${node.source.value}"`;
    if (node.declaration) return declarationLabel(node.declaration);
    return "runtime export";
  }

  if (node.type === AST_NODE_TYPES.ExportDefaultDeclaration && node.declaration) {
    return declarationLabel(node.declaration);
  }

  if (node.type === AST_NODE_TYPES.ExpressionStatement) return "side-effect statement";
  if (node.type === AST_NODE_TYPES.VariableDeclaration) return declarationLabel(node);
  if (
    node.type === AST_NODE_TYPES.FunctionDeclaration ||
    node.type === AST_NODE_TYPES.TSDeclareFunction
  ) {
    return declarationLabel(node);
  }
  if (node.type === AST_NODE_TYPES.ClassDeclaration) return declarationLabel(node);
  if (node.type === AST_NODE_TYPES.TSEnumDeclaration) return declarationLabel(node);
  return node.type;
}

function isExplicitTypeOnlyImport(node: TSESTree.ImportDeclaration) {
  if (node.importKind === "type") return true;
  if (node.specifiers.length === 0) return false;
  return node.specifiers.every((specifier) => "importKind" in specifier && specifier.importKind === "type");
}

function isExplicitTypeOnlyExport(node: TSESTree.ProgramStatement) {
  if (node.type === AST_NODE_TYPES.ExportAllDeclaration) return node.exportKind === "type";
  if (node.type !== AST_NODE_TYPES.ExportNamedDeclaration) return false;
  if (isTypeDeclaration(node.declaration)) return true;
  if (node.exportKind === "type") return true;
  if (node.specifiers.length === 0) return !node.source && !node.declaration;
  return node.specifiers.every(
    (specifier) =>
      specifier.type === AST_NODE_TYPES.ExportSpecifier && specifier.exportKind === "type",
  );
}

function isAllowedStatement(node: TSESTree.ProgramStatement) {
  if (isTypeDeclaration(node) || node.type === AST_NODE_TYPES.EmptyStatement) return true;
  if (node.type === AST_NODE_TYPES.ImportDeclaration) return isExplicitTypeOnlyImport(node);
  if (node.type === AST_NODE_TYPES.ExportNamedDeclaration)
    return isExplicitTypeOnlyExport(node);
  if (node.type === AST_NODE_TYPES.ExportAllDeclaration)
    return isExplicitTypeOnlyExport(node);
  if (
    node.type === AST_NODE_TYPES.ExportDefaultDeclaration &&
    isTypeDeclaration(node.declaration)
  )
    return true;
  return false;
}

const rule: Rule<"runtimeConstruct"> = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Reserve dedicated type files for compile-time type contracts.",
    },
    schema: [],
    messages: {
      runtimeConstruct: typesMessages.runtimeConstruct.message,
    },
  },

  create(context) {
    const filename = context.physicalFilename ?? context.filename;
    if (
      !isTypeScriptImplementationFile(filename) ||
      !isDedicatedTypeFile(filename)
    )
      return {};

    return {
      Program(program) {
        for (const statement of program.body) {
          if (isAllowedStatement(statement)) continue;
          context.report({
            node: statement,
            messageId: "runtimeConstruct",
            data: { construct: reportLabel(statement) },
          });
        }
      },
    };
  },
};

export default rule;
