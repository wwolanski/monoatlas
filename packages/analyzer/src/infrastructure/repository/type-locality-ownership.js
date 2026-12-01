import path from "node:path";

import ts from "typescript";

export function typeDeclarationKey(declaration) {
  return JSON.stringify([path.resolve(declaration.getSourceFile().fileName), declaration.pos, declaration.end, declaration.name?.text]);
}

/** A resolved consumer, rather than a guessed owner from existing filenames, supplies ownership. */
export function isConsumerTypeCompanion(typeFile, consumer) {
  if (path.dirname(typeFile) !== path.dirname(consumer)) return false;
  const name = path.basename(typeFile);
  const stem = name.endsWith(".types.example.ts") ? name.slice(0, -".types.example.ts".length) + ".example"
    : name.endsWith(".types.ts") ? name.slice(0, -".types.ts".length) : null;
  return stem !== null && /\.(?:[cm]?ts|tsx)$/.test(consumer) &&
    path.basename(consumer, path.extname(consumer)) === stem;
}

/** Recognize named signature membership only within the defining file; private aliases can connect members. */
export function localTypeSignatureMembers(declaration, checker) {
  const file = declaration.getSourceFile();
  const members = new Set();
  const visited = new Set();
  const pending = [declaration];
  while (pending.length) {
    const current = pending.pop();
    if (visited.has(current)) continue;
    visited.add(current);
    const visit = (node) => {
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
