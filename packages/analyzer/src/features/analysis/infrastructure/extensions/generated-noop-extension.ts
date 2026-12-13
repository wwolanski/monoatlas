import fs from "node:fs";
import path from "node:path";

import ts from "typescript";

import { GENERATED_NOOP_EXTENSION_SOURCE } from "#src/features/rules/validation.js";

function emptyLiteralExtension(source: string) {
  const file = ts.createSourceFile(".monoatlas/index.js", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  if (("parseDiagnostics" in file && Array.isArray(file.parseDiagnostics) ? file.parseDiagnostics.length : -1) !== 0 || file.statements.length !== 1) return false;
  const [statement] = file.statements;
  if (!ts.isExportAssignment(statement) || statement.isExportEquals || !ts.isObjectLiteralExpression(statement.expression)) return false;

  const fields = new Map<string, ts.Expression>();
  for (const property of statement.expression.properties) {
    if (!ts.isPropertyAssignment(property) || property.name && ts.isComputedPropertyName(property.name)) return false;
    const key = property.name && (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name) ? property.name.text : null);
    if (!key || fields.has(key)) return false;
    fields.set(key, property.initializer);
  }
  if (fields.size !== 3 || !["name", "rules", "checks"].every((key) => fields.has(key))) return false;
  const name = fields.get("name");
  const rules = fields.get("rules");
  const checks = fields.get("checks");
  return !!name && !!rules && !!checks && ts.isStringLiteral(name) && name.text === "repository-custom-rules" &&
    ts.isObjectLiteralExpression(rules) && rules.properties.length === 0 &&
    ts.isArrayLiteralExpression(checks) && checks.elements.length === 0;
}

/** Recognize the emitted no-op or its equivalent static literal without evaluation. */
export function hasGeneratedNoopExtension(root: string): boolean {
  const entryPath = path.join(root, ".monoatlas", "index.js");
  try {
    const source = fs.readFileSync(entryPath, "utf8");
    return source === GENERATED_NOOP_EXTENSION_SOURCE || emptyLiteralExtension(source);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return false;
    throw error;
  }
}
