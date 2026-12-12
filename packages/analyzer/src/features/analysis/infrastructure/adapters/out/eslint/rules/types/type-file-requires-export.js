import {
  isDedicatedTypeFile,
  isTypeDeclaration,
  isTypeScriptImplementationFile,
} from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/types/type-file-utils.js";
import { declaredScaffoldNode } from "#src/features/repository/infrastructure/adapters/out/scaffold-observation.js";
import { typesMessages } from "#src/features/rules/domain/registry/types/index.js";

function hasTypeOnlyReExport(statement) {
  if (statement.type === "ExportAllDeclaration")
    return statement.exportKind === "type";
  if (statement.type !== "ExportNamedDeclaration") return false;
  if (isTypeDeclaration(statement.declaration)) return true;
  if (statement.exportKind === "type") return statement.specifiers.length > 0;
  if (statement.specifiers.length === 0) return false;
  return statement.specifiers.every(
    (specifier) =>
      specifier.type === "ExportSpecifier" && specifier.exportKind === "type",
  );
}

function declaredTypeNames(program) {
  const names = new Set();

  for (const statement of program.body) {
    const declaration =
      statement.type === "ExportNamedDeclaration" ||
      statement.type === "ExportDefaultDeclaration"
        ? statement.declaration
        : statement;

    if (isTypeDeclaration(declaration) && declaration.id?.name) {
      names.add(declaration.id.name);
    }
  }

  return names;
}

function exportsDeclaredType(statement, declarations) {
  if (statement.type !== "ExportNamedDeclaration" || statement.source)
    return false;
  if (isTypeDeclaration(statement.declaration)) return true;

  return statement.specifiers.some(
    (specifier) =>
      specifier.type === "ExportSpecifier" &&
      declarations.has(specifier.local.name),
  );
}

export default {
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
    const settings = context.settings?.monoatlas ?? {};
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
