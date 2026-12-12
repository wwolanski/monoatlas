import path from "node:path";

import ts from "typescript";

import { PortAdapterFactCollector } from "#src/features/repository/infrastructure/adapters/out/port-adapter/collector.js";

/** Reuse port recognition; signature closure stays within the same declared ports boundary. */
export function portContractSymbols({ root, references = [], contracts, checker, eligibleFiles }) {
  const collector = new PortAdapterFactCollector({ root, references, files: [] });
  const protectedSymbols = new Set();
  const visited = new Set();
  const pending = [];
  const boundaryFor = (file) => collector.boundary(file, "feature.ports-dir");

  for (const [symbol, { declaration, sourceFile }] of contracts) {
    const boundary = boundaryFor(sourceFile.fileName);
    if (boundary && collector.isPortTarget(sourceFile.fileName, declaration, boundary.owner).isPort) {
      protectedSymbols.add(symbol);
      pending.push({ declaration, owner: boundary.owner });
    }
  }

  while (pending.length) {
    const { declaration, owner } = pending.pop();
    if (visited.has(declaration)) continue;
    visited.add(declaration);
    const visit = (node) => {
      if (ts.isIdentifier(node)) {
        let symbol = checker.getSymbolAtLocation(node);
        if (symbol && (symbol.flags & ts.SymbolFlags.Alias)) symbol = checker.getAliasedSymbol(symbol);
        for (const target of symbol?.declarations ?? []) {
          if (!ts.isInterfaceDeclaration(target) && !ts.isTypeAliasDeclaration(target)) continue;
          const file = path.resolve(target.getSourceFile().fileName);
          if (!eligibleFiles.has(file) || boundaryFor(file)?.owner !== owner) continue;
          protectedSymbols.add(symbol);
          if (!visited.has(target)) pending.push({ declaration: target, owner });
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(declaration);
  }
  return protectedSymbols;
}
