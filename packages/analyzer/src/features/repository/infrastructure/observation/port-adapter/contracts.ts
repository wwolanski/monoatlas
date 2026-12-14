import path from "node:path";

import ts from "typescript";

import { returnedExpressions, staticName } from "#src/features/repository/infrastructure/observation/port-adapter/ast.js";
import { type PortAdapterFactCollector, declarationTypeNodes } from "#src/features/repository/infrastructure/observation/port-adapter/collector.js";
import type { CollectedSymbol } from "#src/features/repository/infrastructure/observation/port-adapter/collector.types.js";
import type { ModuleRecords, ResolvedExport } from "#src/features/repository/infrastructure/observation/port-adapter/modules.types.js";

type Contract = ResolvedExport & { operation?: string };
interface Port {
  symbol: CollectedSymbol;
  operations: (string | null)[];
  implementations: { symbolId: string; operation?: string }[];
}

const APPLICATION = "feature.application";
const PORTS = "feature.ports-dir";
const PUBLIC_ENTRY = "feature.public-entry";

function unwrapValue(value: ts.Expression | undefined) {
  while (value && ts.isParenthesizedExpression(value)) value = value.expression;
  return value;
}

function isApplicationImplementation(collector: PortAdapterFactCollector, file: string) {
  return collector.boundary(file, PORTS) ? null : collector.boundary(file, APPLICATION);
}

function functionValue(declaration: ts.Node) {
  if (ts.isFunctionDeclaration(declaration)) return declaration;
  if (!ts.isVariableDeclaration(declaration)) return null;
  let value = declaration.initializer;
  while (value && (ts.isParenthesizedExpression(value) || ts.isSatisfiesExpression(value))) value = value.expression;
  return value && (ts.isArrowFunction(value) || ts.isFunctionExpression(value)) ? value : null;
}

function portOperations(collector: PortAdapterFactCollector, file: string, declaration: ts.Node) {
  const operations = new Set<string | null>();
  const results: ts.TypeNode[] = [];
  const visit = (type: ts.Node): void => {
    if (ts.isParenthesizedTypeNode(type)) return visit(type.type);
    if (ts.isIntersectionTypeNode(type)) {
      for (const part of type.types) visit(part);
    }
    if (ts.isFunctionTypeNode(type) || ts.isConstructorTypeNode(type)) {
      operations.add(null);
      results.push(type.type);
    }
    if (!ts.isInterfaceDeclaration(type) && !ts.isTypeLiteralNode(type)) return;
    for (const member of type.members) {
      if (ts.isCallSignatureDeclaration(member) || ts.isConstructSignatureDeclaration(member)) {
        operations.add(null);
        if (member.type) results.push(member.type);
      }
      if (member.questionToken || !member.name) continue;
      const name = staticName(member.name);
      if (name !== null && (ts.isMethodSignature(member) || ts.isPropertySignature(member) &&
          member.type && collector.callableTypeStatus(file, member.type) === true)) {
        operations.add(name);
        if (ts.isMethodSignature(member) && member.type) results.push(member.type);
        if (ts.isPropertySignature(member) && member.type && ts.isFunctionTypeNode(member.type)) results.push(member.type.type);
      }
    }
  };
  visit(ts.isTypeAliasDeclaration(declaration) ? declaration.type : declaration);
  return { operations: [...operations], results };
}

// Follow only type forms which name the implemented contract itself.
function implementedContracts(collector: PortAdapterFactCollector, module: ModuleRecords, type: ts.Node, seen: Set<ts.Node> = new Set()): Contract[] {
  if (ts.isParenthesizedTypeNode(type) || ts.isFunctionTypeNode(type) || ts.isConstructorTypeNode(type)) {
    return implementedContracts(collector, module, type.type, seen);
  }
  if (ts.isIntersectionTypeNode(type)) {
    return type.types.flatMap((part) => implementedContracts(collector, module, part, seen));
  }
  if (ts.isIndexedAccessTypeNode(type) && ts.isLiteralTypeNode(type.indexType) && ts.isStringLiteral(type.indexType.literal)) {
    const operation = type.indexType.literal.text;
    return implementedContracts(collector, module, type.objectType, seen).filter(({ operation }) => operation === undefined)
      .map((port) => ({ ...port, operation }));
  }
  if (!ts.isTypeReferenceNode(type) && !ts.isExpressionWithTypeArguments(type)) return [];
  const origin = collector.resolveTypeOrigin(module, ts.isExpressionWithTypeArguments(type) ? type.expression : type,
    { allowTypeArguments: true });
  if (origin.status !== "resolved") {
    if (ts.isTypeReferenceNode(type) && type.typeName.getText() === "Promise" && type.typeArguments?.length === 1) {
      return implementedContracts(collector, module, type.typeArguments[0], seen);
    }
    return [];
  }
  if (collector.portDirection(origin.file) === "in") return [origin];
  if (!ts.isTypeAliasDeclaration(origin.declaration) || origin.declaration.typeParameters?.length || seen.has(origin.declaration)) return [];
  return implementedContracts(collector, collector.resolvedModule(origin.file), origin.declaration.type, new Set(seen).add(origin.declaration));
}

function implementationTypes(module: ModuleRecords, declaration: ts.Node) {
  if (/\.d\.[cm]?ts$/i.test(module.file)) return [];
  if (ts.isClassDeclaration(declaration) && !declaration.modifiers?.some(({ kind }) =>
    kind === ts.SyntaxKind.AbstractKeyword || kind === ts.SyntaxKind.DeclareKeyword)) {
    return (declaration.heritageClauses ?? []).filter(({ token }) => token === ts.SyntaxKind.ImplementsKeyword)
      .flatMap(({ types }) => types);
  }
  if (ts.isFunctionDeclaration(declaration) && declaration.body) return declarationTypeNodes(declaration, module);
  if (ts.isVariableDeclaration(declaration) && ts.isIdentifier(declaration.name) && declaration.initializer) {
    let value = declaration.initializer;
    while (ts.isParenthesizedExpression(value) || ts.isSatisfiesExpression(value)) value = value.expression;
    if (ts.isArrowFunction(value) || ts.isFunctionExpression(value) || ts.isObjectLiteralExpression(value)) {
      return declarationTypeNodes(declaration, module);
    }
  }
  return [];
}

function returnedNames(value: ts.Expression | undefined): string[] {
  if (value && ts.isSatisfiesExpression(value)) return returnedNames(unwrapValue(value.expression));
  if (value && ts.isIdentifier(value)) return [value.text];
  if (!value || !ts.isObjectLiteralExpression(value)) return [];
  return value.properties.flatMap((property) => {
    if (ts.isShorthandPropertyAssignment(property)) return [property.name.text];
    if (ts.isPropertyAssignment(property) && staticName(property.name) !== null && ts.isIdentifier(property.initializer)) {
      return [property.initializer.text];
    }
    return [];
  });
}

export function collectInboundContracts(collector: PortAdapterFactCollector): (Port & { usedAsResult: boolean; usedByInboundAdapter: boolean })[] {
  const ports = new Map<string, Port>();
  const resultPorts = new Set();
  const adapterPorts = new Set(collector.adapterPoints.filter(({ direction }) => direction === "in").flatMap(({ ports }) => ports));
  for (const symbol of collector.symbols.values()) {
    if (symbol.direction !== "in" || !symbol.responsibilities.includes("inbound-port")) continue;
    const file = path.resolve(collector.root, symbol.file);
    const module = collector.loadFile(file);
    const declaration = module?.declarations.get(symbol.name)?.declaration ?? module?.moduleTypedefs.get(symbol.name);
    if (!module || !declaration) continue;
    const { operations, results } = portOperations(collector, file, declaration);
    if (operations.length) ports.set(symbol.id, { symbol, operations, implementations: [] });
    for (const { symbol: result } of collector.collectTypeTargets(module, results, symbol.owner, { mode: "adapter" }).targets) {
      if (result?.direction === "in" && result.owner === symbol.owner && result.id !== symbol.id) resultPorts.add(result.id);
    }
  }
  const owners = new Set([...ports.values()].map(({ symbol }) => symbol.owner));
  for (const file of collector.files) {
    const boundary = isApplicationImplementation(collector, file);
    if (!boundary || !owners.has(boundary.owner)) continue;
    const module = collector.loadFile(file);
    if (!module) continue;
    const recognize = (types: readonly ts.Node[]) => types.flatMap((type) => implementedContracts(collector, module, type));
    const record = (name: string, declaration: ts.Node, contracts: Contract[]) => {
      for (const origin of contracts) {
        const port = ports.get(collector.symbolId(boundary.owner, origin.file, origin.name));
        if (!port || origin.operation !== undefined && !port.operations.includes(origin.operation)) continue;
        const point = collector.addSymbol(boundary.owner, file, name, "application-entry", declaration);
        port.implementations.push({ symbolId: point.id, operation: origin.operation });
        collector.addRelation("implementation", point.id, port.symbol.id, point.location,
          origin.operation === undefined ? "explicit-application-port-type" : `explicit-application-port-operation:${origin.operation}`);
      }
    };
    for (const { name, declaration } of module.declarations.values()) {
      record(name, declaration, recognize(implementationTypes(module, declaration)));
      const body = functionValue(declaration)?.body;
      const returns = returnedExpressions(body).map(unwrapValue);
      const variants = returns.map((value) => value && ts.isSatisfiesExpression(value) ? recognize([value.type]) : []);
      const matches = (left: Contract, right: Contract) => left.file === right.file && left.name === right.name && left.operation === right.operation;
      record(name, declaration, (variants[0] ?? []).filter((candidate) =>
        variants.every((variant) => variant.some((other) => matches(candidate, other)))));
      if (!body || !ts.isBlock(body) || !returns.length) continue;
      const exposed = returns.map(returnedNames);
      for (const statement of body.statements) {
        if (!ts.isVariableStatement(statement) || !(statement.declarationList.flags & ts.NodeFlags.Const)) continue;
        for (const local of statement.declarationList.declarations) {
          if (!ts.isIdentifier(local.name)) continue;
          const localName = local.name.text;
          if (!exposed.every((names) => names.includes(localName))) continue;
          record(`${name}.${local.name.text}`, local, recognize(implementationTypes(module, local)));
        }
      }
    }
  }
  return [...ports.values()].map((port) => ({
    ...port, usedAsResult: resultPorts.has(port.symbol.id), usedByInboundAdapter: adapterPorts.has(port.symbol.id),
  }));
}

function signatureTypes(module: ModuleRecords, declaration: ts.Node) {
  const fn = functionValue(declaration);
  const jsdoc = fn ? [...ts.getJSDocTags(fn), ...ts.getJSDocTags(declaration)]
    .filter(ts.isJSDocParameterTag)
    .map((tag) => tag.typeExpression?.type) : [];
  return [...declarationTypeNodes(declaration, module),
    ...(fn?.parameters ?? []).map(({ type }) => type).filter(Boolean),
    ...(fn?.typeParameters ?? []).flatMap(({ constraint, default: fallback }) => [constraint, fallback].filter(Boolean)),
    ...jsdoc].filter((type) => type !== undefined);
}

function signatureSources(collector: PortAdapterFactCollector, module: ModuleRecords, declaration: ts.Node, seen: Set<ts.Node> = new Set()): { module: ModuleRecords; types: ts.Node[]; unknown?: string | null }[] {
  if (seen.has(declaration)) return [];
  seen.add(declaration);
  if (ts.isFunctionDeclaration(declaration)) {
    const overloads = module.sourceFile.statements.filter((statement) =>
      ts.isFunctionDeclaration(statement) && statement.name?.text === declaration.name?.text && !statement.body);
    if (overloads.length) return overloads.map((overload) => ({ module, types: signatureTypes(module, overload) }));
  }
  const types = signatureTypes(module, declaration);
  let value = ts.isVariableDeclaration(declaration) && declaration.initializer;
  while (value && ts.isParenthesizedExpression(value)) value = value.expression;
  if (!types.length && value && ts.isIdentifier(value)) {
    const local = module.declarations.get(value.text);
    if (local?.kind === "value") return signatureSources(collector, module, local.declaration, seen);
    const imported = module.imports.get(value.text);
    const target = imported && !imported.typeOnly && collector.resolveExportFrom(module, imported.name, imported);
    if (target && target.status === "resolved" && target.kind === "value" && !target.typeOnly) {
      return signatureSources(collector, collector.resolvedModule(target.file), target.declaration, seen);
    }
  }
  const fn = functionValue(declaration);
  return [{ module, types, unknown: fn && !fn.type && !declarationTypeNodes(declaration, module).length
    ? "inferred-public-return-type" : null }];
}

interface PublicPortSignature {
  owner: string;
  name?: string;
  location: { file: string; line: number; column: number };
  ports?: string[];
  unknown?: string | null;
}

export function collectPublicPortSignatures(collector: PortAdapterFactCollector): PublicPortSignature[] {
  const signatures = [];
  for (const file of collector.files) {
    const boundary = collector.boundary(file, PUBLIC_ENTRY);
    if (!boundary || !collector.hasDirectionalPorts(boundary.owner)) continue;
    const module = collector.loadFile(file);
    if (!module) continue;
    const owner = boundary.owner;
    const location = collector.location(file, module.sourceFile);
    if (module.stars.length || module.unsupportedExports.length) {
      signatures.push({ owner, location, unknown: "unsupported-public-export" });
    }
    for (const [name, entry] of module.exportEntries) {
      if (entry.typeOnly) continue;
      const origin = collector.resolveExport(module, name);
      const exportLocation = collector.location(file, entry.declaration ?? entry.node ?? module.sourceFile);
      if (origin.status !== "resolved") {
        if (origin.reason !== "external-module") signatures.push({ owner, name, location: exportLocation,
          unknown: origin.reason ?? "unresolved-public-export" });
        continue;
      }
      if (origin.typeOnly || origin.kind !== "value" ||
          origin.file !== file && isApplicationImplementation(collector, origin.file)?.owner !== owner) continue;
      const originModule = collector.resolvedModule(origin.file);
      if (!functionValue(origin.declaration) && !ts.isVariableDeclaration(origin.declaration)) continue;
      const ports = new Set<string>();
      let unknown;
      const sources = signatureSources(collector, originModule, origin.declaration);
      for (const source of sources) {
        const { targets, unresolved } = collector.collectTypeTargets(source.module, source.types, owner, { mode: "public-signature" });
        for (const target of targets) {
          if (target.isPort && target.direction === "out" && target.sameOwner && target.symbol) ports.add(target.symbol.name);
        }
        unknown ??= unresolved ?? source.unknown;
      }
      signatures.push({ owner, name, location: exportLocation, ports: [...ports], unknown });
    }
  }
  return signatures;
}
