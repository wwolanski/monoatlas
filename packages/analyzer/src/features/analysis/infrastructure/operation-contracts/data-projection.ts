import ts from "typescript";

import { functionValue, identifier, location, namedDeclaration, returnedExpressions, sourcePath, unwrap } from "#src/features/analysis/infrastructure/operation-contracts/data-utils.js";
import type { ProjectionEntry } from "#src/features/analysis/infrastructure/operation-contracts/data.types.js";
import type { SourceContext } from "#src/features/analysis/infrastructure/operation-contracts/source-context.types.js";

type ProjectionFacts = { file: string; adapter: string; port: string } & (
  | { unknown: string }
  | { unknown?: string; portMethods: string[]; exposedMethods: { method: string; line: number; column: number }[] }
);

function portType(checker: ts.TypeChecker, factory: ts.Node, name: string) {
  // Resolve the port visible at this assignment. Other entries in the same
  // TypeScript project may legitimately use an identically named interface.
  let symbol = checker.getSymbolsInScope(factory, ts.SymbolFlags.Type | ts.SymbolFlags.Alias)
    .find((candidate) => candidate.name === name);
  if (!symbol) return null;
  if (symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
  return checker.getDeclaredTypeOfSymbol(symbol);
}

function unknownShape(type: ts.Type, checker: ts.TypeChecker) {
  return Boolean(type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.TypeParameter)) ||
    checker.getIndexInfosOfType(type).some(({ type: index }) => mayBeCallable(index));
}

function callableProperties(type: ts.Type, checker: ts.TypeChecker, declaration: ts.Node) {
  const methods = new Set<string>();
  for (const property of checker.getPropertiesOfType(type)) {
    const at = property.valueDeclaration ?? property.declarations?.[0] ?? declaration;
    if (at && checker.getTypeOfSymbolAtLocation(property, at).getCallSignatures().length) methods.add(property.name);
  }
  return methods;
}

function mayBeCallable(type: ts.Type) {
  if (type.isUnionOrIntersection()) return type.types.some(mayBeCallable);
  return Boolean(type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) || type.getCallSignatures().length > 0;
}

function proxyExpression(expression: ts.Expression) {
  expression = unwrap(expression);
  if (!expression) return false;
  if (ts.isNewExpression(expression) && identifier(unwrap(expression.expression)) === "Proxy") return true;
  if (ts.isCallExpression(expression) && identifier(unwrap(expression.expression)) === "Proxy") return true;
  return false;
}

export function collectProjection(entry: ProjectionEntry, context: SourceContext): ProjectionFacts {
  const { sourceFile, checker, program } = context;
  const file = sourcePath(context);
  if (!checker || !program) return { file, adapter: entry.adapter, port: entry.port, unknown: "TypeScript type information is unavailable for the adapter projection." };
  const adapterDeclaration = namedDeclaration(sourceFile, entry.adapter);
  const factory = adapterDeclaration && functionValue(adapterDeclaration);
  const port = factory && portType(checker, factory, entry.port);
  if (!factory || !port || unknownShape(port, checker)) return { file, adapter: entry.adapter, port: entry.port,
    unknown: `Could not resolve adapter '${entry.adapter}' and port type '${entry.port}' uniquely.` };
  const portMethods = [...callableProperties(port, checker, factory)];
  const values = returnedExpressions(factory);
  if (!values.length) return { file, adapter: entry.adapter, port: entry.port, unknown: `Adapter '${entry.adapter}' has no statically visible returned value.` };
  const exposed = new Map<string, { method: string; line: number; column: number }>();
  let dynamic = false;
  let proxy = false;
  for (const rawExpression of values) {
    const expression = unwrap(rawExpression);
    if (proxyExpression(expression)) { proxy = true; continue; }
    if (ts.isObjectLiteralExpression(expression) && expression.properties.some((member) => member.name && ts.isComputedPropertyName(member.name) &&
        !ts.isStringLiteralLike(member.name.expression) && !ts.isNumericLiteral(member.name.expression) &&
        mayBeCallable(checker.getTypeAtLocation(member)))) dynamic = true;
    const type = checker.getTypeAtLocation(expression);
    if (unknownShape(type, checker)) { dynamic = true; continue; }
    for (const method of callableProperties(type, checker, expression)) {
      exposed.set(method, { method, ...location(sourceFile, expression) });
    }
  }
  return { file, adapter: entry.adapter, port: entry.port, portMethods, exposedMethods: [...exposed.values()],
    ...(proxy ? { unknown: `Adapter '${entry.adapter}' returns a Proxy; its exposed operations cannot be determined statically.` } :
      dynamic ? { unknown: `Adapter '${entry.adapter}' returns a value with a dynamic operation shape; unlisted operations cannot be determined.` } : {}) };
}
