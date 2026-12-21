import ts from "typescript";

import type { SourceModule } from "#src/features/repository/infrastructure/observation/port-adapter/ast.types.js";
import { moduleRecords } from "#src/features/repository/infrastructure/observation/port-adapter/modules.js";

function isZodModule(specifier: string) {
  return specifier === "zod" || specifier.startsWith("zod/");
}

function names(name: ts.EntityName): string[] {
  return ts.isIdentifier(name) ? [name.text] : [...names(name.left), name.right.text];
}

/** Select the supported computing type expressions, independently of import spelling. */
export function isZodTypeComputation(module: SourceModule, node: ts.Node): node is ts.TypeReferenceNode | ts.ImportTypeNode {
  if (ts.isImportTypeNode(node)) {
    return !!node.qualifier && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteral(node.argument.literal) &&
      isZodModule(node.argument.literal.text) && ["infer", "output"].includes(names(node.qualifier).join("."));
  }
  if (!ts.isTypeReferenceNode(node)) return false;
  const [first, ...rest] = names(node.typeName);
  const binding = moduleRecords(module).imports.get(first);
  if (!binding || !isZodModule(binding.from)) return false;
  if (binding.namespace) return ["infer", "output", "z.infer", "z.output"].includes(rest.join("."));
  if (["z", "default"].includes(binding.name)) return ["infer", "output"].includes(rest.join("."));
  return rest.length === 0 && ["infer", "output"].includes(binding.name);
}
