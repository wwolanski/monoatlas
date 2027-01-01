import ts from "typescript";

import { type PortAdapterFactCollector, declarationTypeNodes } from "#src/features/repository/infrastructure/observation/port-adapter/collector.js";
import type { ModuleRecords } from "#src/features/repository/infrastructure/observation/port-adapter/modules.types.js";

const PORT_NODE = "feature.ports-dir";
const ADAPTER_NODE = "feature.adapters-dir";
function simplePointInitializer(declaration: ts.Node) {
  if (!ts.isVariableDeclaration(declaration) || !declaration.initializer) return false;
  let initializer = declaration.initializer;
  while (ts.isParenthesizedExpression(initializer) || ts.isAsExpression(initializer) ||
    ts.isTypeAssertionExpression(initializer) || ts.isSatisfiesExpression(initializer)) {
    initializer = initializer.expression;
  }
  return ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer) || ts.isObjectLiteralExpression(initializer);
}

function unsupportedWrapper(declaration: ts.Node) {
  if (!ts.isVariableDeclaration(declaration) || !declaration.initializer) return false;
  let initializer = declaration.initializer;
  while (ts.isParenthesizedExpression(initializer) || ts.isAsExpression(initializer) ||
    ts.isTypeAssertionExpression(initializer) || ts.isSatisfiesExpression(initializer)) {
    initializer = initializer.expression;
  }
  return ts.isCallExpression(initializer) || ts.isNewExpression(initializer) || ts.isConditionalExpression(initializer);
}

function primitiveValue(declaration: ts.Node) {
  if (!ts.isVariableDeclaration(declaration) || !declaration.initializer) return false;
  let initializer = declaration.initializer;
  while (ts.isParenthesizedExpression(initializer) || ts.isAsExpression(initializer) ||
    ts.isTypeAssertionExpression(initializer) || ts.isSatisfiesExpression(initializer)) {
    initializer = initializer.expression;
  }
  return [
    ts.SyntaxKind.BigIntLiteral,
    ts.SyntaxKind.FalseKeyword,
    ts.SyntaxKind.NullKeyword,
    ts.SyntaxKind.NoSubstitutionTemplateLiteral,
    ts.SyntaxKind.NumericLiteral,
    ts.SyntaxKind.StringLiteral,
    ts.SyntaxKind.TrueKeyword,
  ].includes(initializer.kind);
}

function inboundPortTypeNodes(declaration: ts.Node, module: ModuleRecords) {
  let parameters: readonly ts.ParameterDeclaration[] = [];
  if (ts.isFunctionDeclaration(declaration)) parameters = declaration.parameters;
  if (ts.isVariableDeclaration(declaration)) {
    let initializer = declaration.initializer;
    while (initializer && (ts.isParenthesizedExpression(initializer) || ts.isAsExpression(initializer) ||
      ts.isTypeAssertionExpression(initializer) || ts.isSatisfiesExpression(initializer))) initializer = initializer.expression;
    if (initializer && (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer))) parameters = initializer.parameters;
    else if (declaration.type && ts.isFunctionTypeNode(declaration.type)) parameters = declaration.type.parameters;
  }
  const jsdocTypes = new Map([...ts.getJSDocTags(declaration), ...ts.getJSDocTags(declaration.parent)]
    .filter(ts.isJSDocParameterTag).filter((tag) => tag.typeExpression?.type)
    .map((tag) => [tag.name.getText(module.sourceFile), tag.typeExpression?.type]));
  return parameters.flatMap((parameter) => [parameter.type,
    jsdocTypes.get(parameter.name.getText(module.sourceFile))].filter((type) => type !== undefined));
}

function hasInboundParameterForm(declaration: ts.Node) {
  if (ts.isFunctionDeclaration(declaration)) return true;
  if (!ts.isVariableDeclaration(declaration)) return false;
  if (declaration.type && ts.isFunctionTypeNode(declaration.type)) return true;
  let initializer = declaration.initializer;
  while (initializer && (ts.isParenthesizedExpression(initializer) || ts.isAsExpression(initializer) ||
    ts.isTypeAssertionExpression(initializer) || ts.isSatisfiesExpression(initializer))) initializer = initializer.expression;
  return Boolean(initializer && (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer)));
}

function operationNames(collector: PortAdapterFactCollector, file: string, declaration: ts.Node): string[] {
  const names: string[] = [];
  const visitType = (type: ts.TypeNode) => {
    if (ts.isFunctionTypeNode(type)) { names.push("<call>"); return; }
    if (ts.isIntersectionTypeNode(type)) { type.types.forEach(visitType); return; }
    if (ts.isParenthesizedTypeNode(type)) { visitType(type.type); return; }
    if (ts.isTypeReferenceNode(type)) {
      for (const [name, callable] of collector.pickedMembers(file, type)) {
        if (callable) names.push(name);
      }
      return;
    }
    if (!ts.isTypeLiteralNode(type)) return;
    for (const member of type.members) {
      if (ts.isCallSignatureDeclaration(member)) { names.push("<call>"); continue; }
      if (ts.isConstructSignatureDeclaration(member)) { names.push("<construct>"); continue; }
      if (ts.isMethodSignature(member) && member.name) { names.push(member.name.getText()); continue; }
      if (ts.isPropertySignature(member) && member.name && member.type) {
        const memberName = member.name.getText();
        const before = names.length;
        visitType(member.type);
        if (names.length > before) {
          const nested = names.splice(before);
          names.push(...nested.map((name) => `${memberName}.${name}`));
        }
      }
    }
  };
  if (ts.isInterfaceDeclaration(declaration)) visitType(ts.factory.createTypeLiteralNode(declaration.members));
  else if (ts.isTypeAliasDeclaration(declaration)) visitType(declaration.type);
  else if (ts.isTypeLiteralNode(declaration) || ts.isFunctionTypeNode(declaration)) visitType(declaration);
  return [...new Set(names)].sort();
}

export function collectPortDeclarations(collector: PortAdapterFactCollector): void {
  for (const file of collector.files) {
    const boundary = collector.boundary(file, PORT_NODE);
    if (!boundary) continue;
    const module = collector.loadFile(file);
    if (!module) continue;
    for (const exportName of module.exportEntries.keys()) {
      const origin = collector.resolveExport(module, exportName);
      if (origin.status !== "resolved") continue;
      const originBoundary = collector.boundary(origin.file, PORT_NODE);
      if (originBoundary?.owner === boundary.owner &&
          (ts.isInterfaceDeclaration(origin.declaration) || ts.isTypeAliasDeclaration(origin.declaration))) {
        const checked = collector.isPortTarget(origin.file, origin.declaration, boundary.owner);
        const status = checked.unresolved ? "unknown" : checked.isPort && checked.expected ? "operational" : "type-only";
        const symbolId = collector.symbolId(boundary.owner, origin.file, origin.name);
        collector.portContracts.push({ id: symbolId, owner: boundary.owner, file: origin.file,
          name: origin.name, ...(checked.direction ? { direction: checked.direction } : {}),
          location: collector.locationForDeclaration(origin.file, origin.declaration), status,
          operations: operationNames(collector, origin.file, origin.declaration),
          ...(status === "unknown" ? { reason: "The declared type could not be resolved as an operational port." } : {}) });
      }
      const checked = collector.isPortTarget(origin.file, origin.declaration, boundary.owner);
      if (!checked.isPort || !checked.expected) continue;
      const name = origin.name;
      const direction = checked.direction;
      const symbol = collector.addSymbol(boundary.owner, origin.file, name,
        direction === "in" ? "inbound-port" : "outbound-port", origin.declaration, direction);
      collector.addRelation("declaration", symbol.id, symbol.id, symbol.location, "named-export-in-ports");
    }
    for (const [name, declaration] of module.moduleTypedefs) {
      const checked = collector.isPortTarget(file, declaration, boundary.owner);
      const contractId = collector.symbolId(boundary.owner, file, name);
      if (!collector.portContracts.some((contract) => contract.id === contractId)) {
        const status = checked.unresolved ? "unknown" : checked.isPort && checked.expected ? "operational" : "type-only";
        collector.portContracts.push({ id: contractId, owner: boundary.owner, file, name,
          ...(checked.direction ? { direction: checked.direction } : {}), location: collector.locationForDeclaration(file, declaration),
          status, operations: operationNames(collector, file, declaration),
          ...(status === "unknown" ? { reason: "The declared JSDoc type could not be resolved as an operational port." } : {}) });
      }
      if (!checked.isPort) continue;
      if (collector.symbols.has(collector.symbolId(boundary.owner, file, name))) continue;
      const direction = checked.direction;
      const symbol = collector.addSymbol(boundary.owner, file, name,
        direction === "in" ? "inbound-port" : "outbound-port", declaration, direction);
      collector.addRelation("declaration", symbol.id, symbol.id, symbol.location, "named-jsdoc-typedef-in-ports");
    }
  }
}

export function collectAdapterPoints(collector: PortAdapterFactCollector): void {
  for (const file of collector.files) {
    const boundary = collector.boundary(file, ADAPTER_NODE);
    if (!boundary) continue;
    const module = collector.loadFile(file);
    if (!module) continue;

    for (const unsupported of module.unsupportedExports) {
      collector.addUnknown(file, unsupported, "unsupported-adapter-export", { owner: boundary.owner });
    }
    for (const star of module.stars ?? []) {
      collector.addUnknown(file, module.sourceFile, "unsupported-export-star", { owner: boundary.owner, specifier: star.from });
    }

    for (const [exportName, entry] of module.exportEntries) {
      if (entry.typeOnly || entry.kind === "type") continue;
      if (exportName === "default") {
        collector.addUnknown(file, entry.declaration ?? module.sourceFile, "unsupported-default-adapter-export", { owner: boundary.owner });
        continue;
      }
      const origin = collector.resolveExport(module, exportName);
      if (origin.status !== "resolved") {
        collector.addUnknown(file, module.sourceFile, origin.reason ?? "unresolved-adapter-export", { owner: boundary.owner, name: exportName });
        continue;
      }
      if (origin.typeOnly) continue;
      const actualBoundary = collector.boundary(origin.file, ADAPTER_NODE);
      if (!actualBoundary || actualBoundary.owner !== boundary.owner) {
        collector.addUnknown(file, entry.declaration ?? module.sourceFile, "adapter-export-does-not-resolve-to-own-adapters", { owner: boundary.owner, name: exportName });
        continue;
      }
      const declaration = origin.declaration;
      if (unsupportedWrapper(declaration)) {
        collector.addUnknown(origin.file, declaration, "unsupported-adapter-wrapper", { owner: boundary.owner, name: exportName });
        continue;
      }
      if (!ts.isFunctionDeclaration(declaration) && !simplePointInitializer(declaration)) {
        if (ts.isClassDeclaration(declaration)) {
          collector.addUnknown(origin.file, declaration, "class-adapter-unsupported", { owner: boundary.owner, name: exportName });
        } else if (ts.isVariableDeclaration(declaration) && !primitiveValue(declaration)) {
          collector.addUnknown(origin.file, declaration, "unsupported-adapter-declaration", { owner: boundary.owner, name: exportName });
        }
        continue;
      }
      if (!ts.isFunctionDeclaration(declaration) && !ts.isVariableDeclaration(declaration)) {
        collector.addUnknown(origin.file, declaration, ts.isClassDeclaration(declaration) ? "class-adapter-unsupported" : "unsupported-adapter-declaration", { owner: boundary.owner, name: exportName });
        continue;
      }

      const pointName = exportName;
      const direction = collector.adapterDirection(origin.file);
      const responsibility = direction === "in" ? "inbound-adapter" : "outbound-adapter";
      const symbol = collector.addSymbol(boundary.owner, origin.file, origin.name, responsibility, declaration, direction);
      const location = symbol.location;
      const sourceModule = collector.resolvedModule(origin.file);
      const typeNodes = direction === "in"
        ? inboundPortTypeNodes(declaration, sourceModule)
        : declarationTypeNodes(declaration, sourceModule);
      if (typeNodes.length === 0) {
        const inboundParameterForm = direction === "in" && hasInboundParameterForm(declaration);
        collector.adapterPoints.push({
          symbolId: symbol.id,
          owner: boundary.owner,
          file: symbol.file,
          name: pointName,
          location,
          status: direction === "in" && !inboundParameterForm ? "unknown" : "missing",
          ports: [],
          ...(direction ? { direction } : {}),
          ...(direction === "in" ? { portBindings: [] } : {}),
          reason: direction === "in"
            ? inboundParameterForm
              ? "No supported inbound port type was found on this exported adapter parameter."
              : "This inbound adapter export form does not expose a supported typed parameter."
            : "No supported explicit port declaration was found on this exported adapter point.",
        });
        continue;
      }

      const resolved = collector.collectTypeTargets(sourceModule, typeNodes, boundary.owner, { mode: "adapter" });
      const ownPorts = [...new Set(resolved.targets
        .filter((target) => target.isPort && target.sameOwner && target.symbol)
        .map((target) => target.symbol!.id))];
      const ports = [...new Set(resolved.targets.filter((target) => target.isPort && target.symbol).map((target) => target.symbol!.id))];
      const portBindings = resolved.targets.filter((target) => target.isPort && target.symbol && target.direction)
        .map((target) => ({ id: target.symbol!.id, owner: target.owner!, direction: target.direction! }));
      const matchingPorts = direction === null ? ownPorts : ownPorts.filter((portId) =>
        portBindings.some((binding) => binding.id === portId && binding.direction === direction));
      let status: "unknown" | "invalid" | "declared";
      let reason = null;
      if (resolved.unresolved) {
        status = "unknown";
        reason = resolved.unresolved;
        collector.addUnknown(origin.file, declaration, reason, { symbolId: symbol.id, owner: boundary.owner });
      } else if (matchingPorts.length > 0) {
        status = "declared";
        for (const portId of matchingPorts) {
          collector.addRelation(direction === "in" ? "binding" : "implementation", symbol.id, portId, location,
            direction === "in" ? "explicit-inbound-port-parameter-type" : "explicit-exported-adapter-type");
        }
      } else if (ownPorts.length > 0) {
        status = "invalid";
        reason = direction === "in"
          ? "The declared port does not belong to the inbound direction."
          : "The declared port does not belong to the outbound direction.";
      } else {
        status = "invalid";
        reason = ports.length > 0
          ? "The declared port belongs to another feature."
          : "The declared type resolves to an auxiliary or non-port symbol.";
      }
      collector.adapterPoints.push({ symbolId: symbol.id, owner: boundary.owner, file: symbol.file, name: pointName,
        location, status, ports, ...(direction ? { direction } : {}),
        ...(direction ? { portBindings } : {}), ...(reason ? { reason } : {}) });
    }
  }
}

export function collectInfrastructureImplementations(collector: PortAdapterFactCollector): void {
  for (const file of collector.files) {
    const node = collector.boundary(file, "feature.infrastructure");
    if (!node || collector.boundary(file, ADAPTER_NODE)) continue;
    const module = collector.loadFile(file);
    if (!module) continue;
    for (const [exportName, entry] of module.exportEntries) {
      if (entry.typeOnly || entry.kind === "type") continue;
      const origin = collector.resolveExport(module, exportName);
      if (origin.status !== "resolved" || origin.typeOnly || !ts.isFunctionDeclaration(origin.declaration) && !simplePointInitializer(origin.declaration)) continue;
      const types = declarationTypeNodes(origin.declaration, collector.resolvedModule(origin.file));
      if (!types.length) continue;
      const resolved = collector.collectTypeTargets(collector.resolvedModule(origin.file), types, node.owner, { mode: "adapter" });
      if (resolved.unresolved) continue;
      const ports = resolved.targets.filter((candidate) => candidate.isPort && candidate.sameOwner && candidate.symbol);
      if (ports.length === 0) continue;
      const direction = collector.adapterDirection(origin.file);
      const symbol = collector.addSymbol(node.owner, origin.file, origin.name,
        direction === "in" ? "inbound-adapter" : "outbound-adapter", origin.declaration, direction);
      for (const target of ports) {
        if (target.direction !== direction) continue;
        collector.addRelation(direction === "in" ? "binding" : "implementation", symbol.id, target.symbol!.id,
          symbol.location, direction === "in" ? "explicit-inbound-port-parameter-type" : "explicit-infrastructure-port-type");
      }
    }
  }
}
