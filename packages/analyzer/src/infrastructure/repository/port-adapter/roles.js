import ts from "typescript";

import { declarationTypeNodes } from "#src/infrastructure/repository/port-adapter/collector.js";

const PORT_NODE = "feature.ports-dir";
const ADAPTER_NODE = "feature.adapters-dir";
function simplePointInitializer(declaration) {
  if (!ts.isVariableDeclaration(declaration) || !declaration.initializer) return false;
  let initializer = declaration.initializer;
  while (ts.isParenthesizedExpression(initializer) || ts.isAsExpression(initializer) ||
    ts.isTypeAssertionExpression(initializer) || ts.isSatisfiesExpression(initializer)) {
    initializer = initializer.expression;
  }
  return ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer) || ts.isObjectLiteralExpression(initializer);
}

function unsupportedWrapper(declaration) {
  if (!ts.isVariableDeclaration(declaration) || !declaration.initializer) return false;
  let initializer = declaration.initializer;
  while (ts.isParenthesizedExpression(initializer) || ts.isAsExpression(initializer) ||
    ts.isTypeAssertionExpression(initializer) || ts.isSatisfiesExpression(initializer)) {
    initializer = initializer.expression;
  }
  return ts.isCallExpression(initializer) || ts.isNewExpression(initializer) || ts.isConditionalExpression(initializer);
}

function primitiveValue(declaration) {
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

export function collectPortDeclarations(collector) {
  for (const file of collector.files) {
    const boundary = collector.boundary(file, PORT_NODE);
    if (!boundary) continue;
    const module = collector.loadFile(file);
    if (!module) continue;
    for (const exportName of module.exportEntries.keys()) {
      const origin = collector.resolveExport(module, exportName);
      if (origin.status !== "resolved") continue;
      const checked = collector.isPortTarget(origin.file, origin.declaration, boundary.owner);
      if (!checked.isPort || !checked.expected) continue;
      const name = origin.name;
      const symbol = collector.addSymbol(boundary.owner, origin.file, name, "outbound-port", origin.declaration);
      collector.addRelation("declaration", symbol.id, symbol.id, symbol.location, "named-export-in-ports");
    }
    for (const [name, declaration] of module.moduleTypedefs) {
      if (!collector.isPortTarget(file, declaration, boundary.owner).isPort) continue;
      if (collector.symbols.has(collector.symbolId(boundary.owner, file, name))) continue;
      const symbol = collector.addSymbol(boundary.owner, file, name, "outbound-port", declaration);
      collector.addRelation("declaration", symbol.id, symbol.id, symbol.location, "named-jsdoc-typedef-in-ports");
    }
  }
}

export function collectAdapterPoints(collector) {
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
      const symbol = collector.addSymbol(boundary.owner, origin.file, origin.name, "outbound-adapter", declaration);
      const location = symbol.location;
      const typeNodes = declarationTypeNodes(declaration, collector.loadFile(origin.file));
      if (typeNodes.length === 0) {
        collector.adapterPoints.push({
          symbolId: symbol.id,
          file: symbol.file,
          name: pointName,
          location,
          status: "missing",
          ports: [],
          reason: "No supported explicit port declaration was found on this exported adapter point.",
        });
        continue;
      }

      const resolved = collector.collectTypeTargets(collector.loadFile(origin.file), typeNodes, boundary.owner, { mode: "adapter" });
      const ownPorts = [...new Set(resolved.targets
        .filter((target) => target.isPort && target.sameOwner && target.symbol)
        .map((target) => target.symbol.id))];
      const ports = [...new Set(resolved.targets.filter((target) => target.isPort && target.symbol).map((target) => target.symbol.id))];
      let status;
      let reason = null;
      if (resolved.unresolved) {
        status = "unknown";
        reason = resolved.unresolved;
        collector.addUnknown(origin.file, declaration, reason, { symbolId: symbol.id, owner: boundary.owner });
      } else if (ownPorts.length > 0) {
        status = "declared";
        for (const portId of ownPorts) {
          collector.addRelation("implementation", symbol.id, portId, location, "explicit-exported-adapter-type");
        }
      } else {
        status = "invalid";
        reason = ports.length > 0
          ? "The declared port belongs to another feature."
          : "The declared type resolves to an auxiliary or non-port symbol.";
      }
      collector.adapterPoints.push({ symbolId: symbol.id, file: symbol.file, name: pointName, location, status, ports, ...(reason ? { reason } : {}) });
    }
  }
}

export function collectInfrastructureImplementations(collector) {
  for (const file of collector.files) {
    const node = collector.boundary(file, "feature.infrastructure");
    if (!node || collector.boundary(file, ADAPTER_NODE)) continue;
    const module = collector.loadFile(file);
    if (!module) continue;
    for (const [exportName, entry] of module.exportEntries) {
      if (entry.typeOnly || entry.kind === "type") continue;
      const origin = collector.resolveExport(module, exportName);
      if (origin.status !== "resolved" || origin.typeOnly || !ts.isFunctionDeclaration(origin.declaration) && !simplePointInitializer(origin.declaration)) continue;
      const types = declarationTypeNodes(origin.declaration, collector.loadFile(origin.file));
      if (!types.length) continue;
      const resolved = collector.collectTypeTargets(collector.loadFile(origin.file), types, node.owner, { mode: "adapter" });
      if (resolved.unresolved) continue;
      const ports = resolved.targets.filter((candidate) => candidate.isPort && candidate.sameOwner && candidate.symbol);
      if (ports.length === 0) continue;
      const symbol = collector.addSymbol(node.owner, origin.file, origin.name, "outbound-adapter", origin.declaration);
      for (const target of ports) {
        collector.addRelation("implementation", symbol.id, target.symbol.id, symbol.location, "explicit-infrastructure-port-type");
      }
    }
  }
}
