import ts from "typescript";

import type { SourceContext } from "#src/features/analysis/infrastructure/operation-contracts/source-context.types.js";
interface TypeResource { type: string; file: string; methods: string[]; module?: never }
interface ModuleResource { module: string; resource: string; methods: string[]; type?: never }
type Resource = TypeResource | ModuleResource;
type TypedResource = TypeResource & { symbol: ts.Symbol | undefined | null };
interface RoleEntry {
  file: string;
  hostOperations?: TypeResource[];
  businessStorage?: Resource[];
  allowedStorage?: Resource[];
  layers?: Record<string, string>;
  transportErrors?: { kind: "constructor" | "factory"; file: string; symbol: string }[];
}
type Point = { line: number; column: number };

const slash = (value: string) => value.replaceAll("\\", "/");
const sourceLocation = (sourceFile: ts.SourceFile, node: ts.Node) => {
  const { line, character } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
  return { line: line + 1, column: character + 1 };
};

function unalias(checker: ts.TypeChecker, symbol: ts.Symbol | undefined) {
  const seen = new Set();
  while (symbol && (symbol.flags & ts.SymbolFlags.Alias) && !seen.has(symbol)) {
    seen.add(symbol);
    const target = checker.getAliasedSymbol(symbol);
    if (!target || target === symbol) break;
    symbol = target;
  }
  return symbol;
}

function exportedSymbol(context: SourceContext, file: string, name: string) {
  const module = context.source(file);
  if (!module) return null;
  const moduleSymbol = context.checker.getSymbolAtLocation(module);
  const exported = moduleSymbol && context.checker.getExportsOfModule(moduleSymbol)
    .find((symbol) => symbol.getName() === name);
  return exported ? unalias(context.checker, exported) : null;
}

function typeContainsSymbol(checker: ts.TypeChecker, type: ts.Type, target: ts.Symbol | null | undefined, seen = new Set<ts.Type>()): boolean {
  if (!type || !target || seen.has(type)) return false;
  seen.add(type);
  const symbols = [type.getSymbol?.(), type.aliasSymbol].filter(Boolean).map((symbol) => unalias(checker, symbol));
  if (symbols.includes(target)) return true;
  if (type.isUnionOrIntersection?.() && type.types.some((member) => typeContainsSymbol(checker, member, target, seen))) return true;
  if (type.flags & ts.TypeFlags.TypeParameter) {
    const constraint = checker.getBaseConstraintOfType(type);
    if (constraint && typeContainsSymbol(checker, constraint, target, seen)) return true;
  }
  const aliasName = type.aliasSymbol?.getName();
  if (["Pick", "Omit", "Partial", "Required", "Readonly"].includes(aliasName ?? "")) {
    for (const argument of type.aliasTypeArguments ?? []) {
      if (typeContainsSymbol(checker, argument, target, seen)) return true;
    }
  }
  if (type.flags & ts.TypeFlags.Object) {
    try {
      if (type.getBaseTypes()?.some((base) => typeContainsSymbol(checker, base, target, seen))) return true;
    } catch { /* Anonymous and mapped object types do not have base types. */ }
  }
  return false;
}

function accessMember(node: ts.Node, checker: ts.TypeChecker) {
  if (ts.isPropertyAccessExpression(node)) return { receiver: node.expression, name: node.name.text };
  if (ts.isElementAccessExpression(node) && node.argumentExpression &&
      (ts.isStringLiteral(node.argumentExpression) || ts.isNoSubstitutionTemplateLiteral(node.argumentExpression))) {
    return { receiver: node.expression, name: node.argumentExpression.text };
  }
  if (ts.isElementAccessExpression(node) && node.argumentExpression && ts.isIdentifier(node.argumentExpression)) {
    const symbol = checker.getSymbolAtLocation(node.argumentExpression);
    const declaration = symbol?.valueDeclaration;
    if (declaration && ts.isVariableDeclaration(declaration) && declaration.initializer &&
        ts.isVariableDeclarationList(declaration.parent) && (declaration.parent.flags & ts.NodeFlags.Const) &&
        (ts.isStringLiteral(declaration.initializer) || ts.isNoSubstitutionTemplateLiteral(declaration.initializer))) {
      return { receiver: node.expression, name: declaration.initializer.text };
    }
  }
  return null;
}

function matchingTypedMember(context: SourceContext, node: ts.Node, references: TypedResource[]) {
  const member = accessMember(node, context.checker);
  if (!member) return null;
  const receiverType = context.checker.getTypeAtLocation(member.receiver);
  const match = references.find((reference) => reference.methods.includes(member.name) &&
    typeContainsSymbol(context.checker, receiverType, reference.symbol));
  return match ? { operation: member.name, resource: match.type }
    : null;
}

function enclosingName(node: ts.Node, fallback: string) {
  for (let current = node.parent; current; current = current.parent) {
    if ((ts.isFunctionDeclaration(current) || ts.isMethodDeclaration(current) || ts.isClassDeclaration(current)) && current.name) {
      return current.name.getText();
    }
    if (ts.isVariableDeclaration(current) && ts.isIdentifier(current.name) && current.initializer &&
        (ts.isArrowFunction(current.initializer) || ts.isFunctionExpression(current.initializer))) return current.name.text;
  }
  return fallback;
}

function collectHostOperations(entry: RoleEntry, context: SourceContext, sourceFile: ts.SourceFile, unknown: string[]) {
  const references = (entry.hostOperations ?? []).map((reference) => ({
    ...reference, symbol: exportedSymbol(context, reference.file, reference.type),
  }));
  for (const reference of references) if (!reference.symbol) unknown.push(`Could not resolve host operation type ${reference.file}#${reference.type}.`);
  const aliases = new Map<ts.Symbol | undefined, NonNullable<ReturnType<typeof matchingTypedMember>>>();
  const candidates: (Point & { view: string; operation: string })[] = [];
  const resolveMember = (expression: ts.Expression) => matchingTypedMember(context, expression, references.filter(({ symbol }) => symbol));
  const bindAlias = (name: ts.Node, operation: ReturnType<typeof matchingTypedMember>) => {
    const symbol = context.checker.getSymbolAtLocation(name);
    if (symbol && operation) aliases.set(symbol, operation);
  };

  const collectAliases = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.initializer) {
      if (ts.isIdentifier(node.name)) bindAlias(node.name, resolveMember(node.initializer));
      else if (ts.isObjectBindingPattern(node.name)) {
        const receiverType = context.checker.getTypeAtLocation(node.initializer);
        for (const element of node.name.elements) {
          if (!ts.isIdentifier(element.name)) continue;
          const property = element.propertyName ?? element.name;
          const operation = ts.isIdentifier(property) || ts.isStringLiteral(property) ? property.text : null;
          const reference = references.find(({ symbol, methods }) => symbol && operation && methods.includes(operation) &&
            typeContainsSymbol(context.checker, receiverType, symbol));
          if (reference && operation) bindAlias(element.name, { operation, resource: reference.type });
        }
      }
    }
    ts.forEachChild(node, collectAliases);
  };
  collectAliases(sourceFile);

  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      let matched = resolveMember(node.expression);
      if (!matched && ts.isIdentifier(node.expression)) matched = aliases.get(context.checker.getSymbolAtLocation(node.expression)) ?? null;
      if (matched) candidates.push({ ...sourceLocation(sourceFile, node), view: enclosingName(node, entry.file), operation: matched.operation });
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return candidates;
}

function collectTransportErrors(entry: RoleEntry, context: SourceContext, sourceFile: ts.SourceFile, unknown: string[]) {
  const targets = (entry.transportErrors ?? []).map((reference) => ({
    ...reference, target: exportedSymbol(context, reference.file, reference.symbol),
  }));
  for (const target of targets) if (!target.target) unknown.push(`Could not resolve transport error ${target.file}#${target.symbol}.`);
  const candidates: (Point & { symbol: string; errorType: string })[] = [];
  const visit = (node: ts.Node) => {
    for (const target of targets) {
      if (!target.target) continue;
      const expected = target.kind === "constructor" ? ts.isNewExpression(node) : ts.isCallExpression(node);
      if (!expected || !(ts.isCallExpression(node) || ts.isNewExpression(node))) continue;
      const symbol = unalias(context.checker, context.checker.getSymbolAtLocation(node.expression));
      if (symbol !== target.target) continue;
      candidates.push({ ...sourceLocation(sourceFile, node), symbol: enclosingName(node, entry.file), errorType: target.symbol });
      break;
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return candidates;
}

function importedCallOrigin(context: SourceContext, expression: ts.Expression): { module: string; operation: string | null } | null {
  const checker = context.checker;
  if (ts.isIdentifier(expression)) {
    const symbol = checker.getSymbolAtLocation(expression);
    for (const declaration of symbol?.getDeclarations?.() ?? []) {
      if (ts.isImportSpecifier(declaration)) {
        const importDeclaration = declaration.parent.parent.parent;
        if (!ts.isStringLiteralLike(importDeclaration.moduleSpecifier)) return null;
        return { module: importDeclaration.moduleSpecifier.text, operation: (declaration.propertyName ?? declaration.name).text };
      }
      if (ts.isNamespaceImport(declaration)) {
        const importDeclaration = declaration.parent.parent;
        if (!ts.isStringLiteralLike(importDeclaration.moduleSpecifier)) return null;
        return { module: importDeclaration.moduleSpecifier.text, operation: null };
      }
      if (ts.isVariableDeclaration(declaration) && declaration.initializer) return importedCallOrigin(context, declaration.initializer);
    }
  }
  if (ts.isPropertyAccessExpression(expression)) {
    const origin = importedCallOrigin(context, expression.expression);
    if (origin) return { ...origin,
      operation: origin.operation === null ? expression.name.text : `${origin.operation}.${expression.name.text}` };
  }
  return null;
}

function unwrap(expression: ts.Expression) {
  let node = expression;
  while (node && (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) ||
    ts.isTypeAssertionExpression(node) || ts.isSatisfiesExpression(node))) node = node.expression;
  return node;
}

function literalText(node: ts.Expression) {
  const value = unwrap(node);
  if (ts.isStringLiteral(value) || ts.isNoSubstitutionTemplateLiteral(value) || ts.isNumericLiteral(value)) return value.text;
  return null;
}

function propertyText(node: ts.Node) {
  if (ts.isIdentifier(node) || ts.isStringLiteral(node) || ts.isNumericLiteral(node)) return node.text;
  return null;
}

function collectPolicyDefinitions(sourceFile: ts.SourceFile) {
  const candidates: (Point & { name: string; pairs: { operation: string | null; decision: string | null }[] })[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer &&
        ts.isObjectLiteralExpression(unwrap(node.initializer))) {
      const map = unwrap(node.initializer);
      if (!ts.isObjectLiteralExpression(map)) return;
      const pairs = map.properties.filter(ts.isPropertyAssignment).map((property) => ({
        operation: propertyText(property.name), decision: literalText(property.initializer),
      })).filter(({ operation, decision }) => operation !== null && decision !== null);
      candidates.push({ ...sourceLocation(sourceFile, node), name: node.name.text, pairs });
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return candidates;
}

const roleName = (role: unknown) => {
  if (typeof role !== "string" || !role.trim()) return null;
  const resolved = role.split(/[.:/]/).at(-1) ?? "";
  return ["unknown", "unresolved", "unmanaged", "none"].includes(resolved.toLowerCase()) ? null : resolved;
};
const pathRole = (entry: RoleEntry, file: string) => Object.entries(entry.layers ?? {})
  .filter(([, root]) => typeof root === "string" &&
    (file === slash(root) || file.startsWith(`${slash(root).replace(/\/$/, "")}/`)))
  .sort((left, right) => right[1].length - left[1].length)[0]?.[0] ?? null;

function layerFact(entry: RoleEntry, context: SourceContext) {
  return roleName(context.location?.role) ?? pathRole(entry, slash(entry.file));
}

function storageOperationKey(reference: Resource, operation: string) {
  return reference.type
    ? `type:${slash(reference.file)}#${reference.type}.${operation}`
    : `module:${reference.module}#${operation}`;
}

function collectStorageCalls(entry: RoleEntry, context: SourceContext, sourceFile: ts.SourceFile, unknown: string[]) {
  const resources = entry.businessStorage ?? [];
  const allowed = entry.allowedStorage ?? [];
  const prepare = (reference: TypeResource) => ({ ...reference, symbol: exportedSymbol(context, reference.file, reference.type) });
  const typed = resources.filter((reference): reference is TypeResource => !!reference.type).map(prepare);
  const allowedTyped = allowed.filter((reference): reference is TypeResource => !!reference.type).map(prepare);
  const modules = resources.filter((reference): reference is ModuleResource => !!reference.module);
  const allowedModules = allowed.filter((reference): reference is ModuleResource => !!reference.module);
  for (const reference of [...typed, ...allowedTyped]) {
    if (!reference.symbol) unknown.push(`Could not resolve storage type ${reference.file}#${reference.type}.`);
  }
  const candidates: (Point & { entry: string; operation: string; resource: string; operationKey: string })[] = [];
  const seen = new Set();
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      const matches = [
        ...typed.filter(({ symbol }) => symbol).flatMap((reference) => {
          const found = matchingTypedMember(context, node.expression, [reference]);
          return found ? [{ ...found, operationKey: storageOperationKey(reference, found.operation) }] : [];
        }),
        ...allowedTyped.filter(({ symbol }) => symbol).flatMap((reference) => {
          const found = matchingTypedMember(context, node.expression, [reference]);
          return found ? [{ ...found, operationKey: storageOperationKey(reference, found.operation) }] : [];
        }),
        ...modules.flatMap((reference) => {
          const origin = importedCallOrigin(context, node.expression);
          return origin?.module === reference.module && origin.operation !== null && reference.methods.includes(origin.operation)
            ? [{ operation: origin.operation, resource: reference.resource,
              operationKey: storageOperationKey(reference, origin.operation) }] : [];
        }),
        ...allowedModules.flatMap((reference) => {
          const origin = importedCallOrigin(context, node.expression);
          return origin?.module === reference.module && origin.operation !== null && reference.methods.includes(origin.operation)
            ? [{ operation: origin.operation, resource: reference.resource,
              operationKey: storageOperationKey(reference, origin.operation) }] : [];
        }),
      ];
      for (const match of matches) {
        const key = `${sourceFile.fileName}:${node.getStart(sourceFile)}:${match.operationKey}`;
        if (seen.has(key)) continue;
        seen.add(key);
        candidates.push({ ...sourceLocation(sourceFile, node), entry: enclosingName(node, entry.file),
          operation: match.operation, resource: match.resource, operationKey: match.operationKey });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return candidates;
}

type RoleFacts = {
  role: string | null;
  unknown: string[];
  calls?: ReturnType<typeof collectHostOperations | typeof collectTransportErrors | typeof collectStorageCalls>;
  declarations?: ReturnType<typeof collectPolicyDefinitions>;
};

export function collectRoleFacts(ruleId: string, entry: RoleEntry, context: SourceContext): RoleFacts {
  const sourceFile = context.source(entry.file);
  if (!sourceFile || !context.checker) return { role: null, calls: [], declarations: [], unknown: [`Could not load configured source ${entry.file}.`] };
  const unknown: string[] = [];
  const role = layerFact(entry, context);
  if (ruleId === "BOUNDARY-064") return { role, calls: collectHostOperations(entry, context, sourceFile, unknown), unknown };
  if (ruleId === "BOUNDARY-065") return { role: roleName(context.location?.role), calls: collectTransportErrors(entry, context, sourceFile, unknown), unknown };
  if (ruleId === "BOUNDARY-066") return { role: roleName(context.location?.role), calls: collectStorageCalls(entry, context, sourceFile, unknown), unknown };
  if (ruleId === "PLACEMENT-004") return { role, declarations: collectPolicyDefinitions(sourceFile), unknown };
  return { role, calls: [], declarations: [], unknown: [`No operation-contract collector is available for ${ruleId}.`] };
}
