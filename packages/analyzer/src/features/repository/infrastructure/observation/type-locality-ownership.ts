import path from "node:path";

import ts from "typescript";

type Contract = ts.TypeAliasDeclaration | ts.InterfaceDeclaration;


export function typeDeclarationKey(declaration: Contract): string {
  return JSON.stringify([path.resolve(declaration.getSourceFile().fileName), declaration.pos, declaration.end, declaration.name?.text]);
}

/** A resolved consumer, rather than a guessed owner from existing filenames, supplies ownership. */
export function isConsumerTypeCompanion(typeFile: string, consumer: string): boolean {
  if (path.dirname(typeFile) !== path.dirname(consumer)) return false;
  const name = path.basename(typeFile);
  const stem = name.endsWith(".types.example.ts") ? name.slice(0, -".types.example.ts".length) + ".example"
    : name.endsWith(".types.ts") ? name.slice(0, -".types.ts".length) : null;
  return stem !== null && /\.(?:[cm]?ts|tsx)$/.test(consumer) &&
    path.basename(consumer, path.extname(consumer)) === stem;
}

/** Recognize named signature membership only within the defining file; private aliases can connect members. */
export function localTypeSignatureMembers(declaration: Contract, checker: ts.TypeChecker): Set<string> {
  const file = declaration.getSourceFile();
  const members = new Set<string>();
  const visited = new Set<Contract>();
  const pending = [declaration];
  while (pending.length) {
    const current = pending.pop()!;
    if (visited.has(current)) continue;
    visited.add(current);
    const visit = (node: ts.Node) => {
      if (ts.isIdentifier(node)) {
        let symbol = checker.getSymbolAtLocation(node);
        if (symbol && (symbol.flags & ts.SymbolFlags.Alias)) symbol = checker.getAliasedSymbol(symbol);
        for (const target of symbol?.declarations ?? []) {
          if ((!ts.isTypeAliasDeclaration(target) && !ts.isInterfaceDeclaration(target)) || target.getSourceFile() !== file) continue;
          if (target !== declaration) members.add(typeDeclarationKey(target));
          if (!visited.has(target)) pending.push(target);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(current);
  }
  return members;
}
