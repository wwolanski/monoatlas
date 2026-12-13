import path from "node:path";

import ts from "typescript";

import { PortAdapterFactCollector } from "#src/features/repository/infrastructure/observation/port-adapter/collector.js";

type Contract = ts.TypeAliasDeclaration | ts.InterfaceDeclaration;



/** Reuse port recognition; signature closure stays within the same declared ports boundary. */
export function portContractSymbols({ root, references = [], contracts, checker, eligibleFiles }: { root: string; references?: ConstructorParameters<typeof PortAdapterFactCollector>[0]["references"]; contracts: Map<ts.Symbol, {declaration: Contract; sourceFile: ts.SourceFile}>; checker: ts.TypeChecker; eligibleFiles: ReadonlySet<string> }): Set<ts.Symbol> {
  const collector = new PortAdapterFactCollector({ root, references, files: [] });
  const protectedSymbols = new Set<ts.Symbol>();
  const visited = new Set<Contract>();
  const pending = [];
  const boundaryFor = (file: string) => collector.boundary(file, "feature.ports-dir");

  for (const [symbol, { declaration, sourceFile }] of contracts) {
    const boundary = boundaryFor(sourceFile.fileName);
    if (boundary && collector.isPortTarget(sourceFile.fileName, declaration, boundary.owner).isPort) {
      if (symbol) protectedSymbols.add(symbol);
      pending.push({ declaration, owner: boundary.owner });
    }
  }

  while (pending.length) {
    const { declaration, owner } = pending.pop()!;
    if (visited.has(declaration)) continue;
    visited.add(declaration);
    const visit = (node: ts.Node) => {
      if (ts.isIdentifier(node)) {
        let symbol = checker.getSymbolAtLocation(node);
        if (symbol && (symbol.flags & ts.SymbolFlags.Alias)) symbol = checker.getAliasedSymbol(symbol);
        for (const target of symbol?.declarations ?? []) {
          if (!ts.isInterfaceDeclaration(target) && !ts.isTypeAliasDeclaration(target)) continue;
          const file = path.resolve(target.getSourceFile().fileName);
          if (!eligibleFiles.has(file) || boundaryFor(file)?.owner !== owner) continue;
          if (symbol) protectedSymbols.add(symbol);
          if (!visited.has(target)) pending.push({ declaration: target, owner });
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(declaration);
  }
  return protectedSymbols;
}
