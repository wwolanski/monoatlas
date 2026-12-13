import path from "node:path";

import ts from "typescript";

/**
 * Preserve an existing alphabetical convention when rewritten paths change its
 * order. Only adjacent bound imports from the same original directory and of
 * the same type/value kind participate. Comments and side-effect imports are
 * barriers; other code and previously unsorted groups remain untouched.
 * The resulting bytes are part of the reviewable plan, never an apply-time fix.
 */
export function preserveMigrationImportOrder(file: string, original: string, rewritten: string, alias = "@"): string {
  const parse = (contents: string) => ts.createSourceFile(file, contents, ts.ScriptTarget.Latest, true);
  const before = parse(original);
  const after = parse(rewritten);
  const compare = (left: string, right: string) => {
    const a = left.toLowerCase();
    const b = right.toLowerCase();
    return a < b ? -1 : a > b ? 1 : 0;
  };
  const importKey = (node: ts.Statement) => {
    if (!ts.isImportDeclaration(node) || !node.importClause || !ts.isStringLiteral(node.moduleSpecifier)) return null;
    const specifier = node.moduleSpecifier.text;
    // Bare packages have independently owned initialization and grouping.
    if (!specifier.startsWith(".") && !(alias && specifier.startsWith(`${alias.replace(/\/+$/, "")}/`))) return null;
    return `${node.importClause.isTypeOnly ? "type" : "value"}:${path.posix.dirname(specifier)}`;
  };
  const edits: { start: number, end: number, contents: string }[] = [];
  type LiteralImport = ts.ImportDeclaration & { moduleSpecifier: ts.StringLiteral };
  let run: { before: LiteralImport, after: LiteralImport, key: string }[] = [];
  const flush = () => {
    if (run.length < 2) { run = []; return; }
    const sortedBefore = run.every((entry, index) => index === 0 ||
      compare(run[index - 1].before.moduleSpecifier.text, entry.before.moduleSpecifier.text) <= 0);
    const changed = run.some((entry) => entry.before.moduleSpecifier.text !== entry.after.moduleSpecifier.text);
    if (sortedBefore && changed) {
      const ordered = [...run].sort((a, b) => compare(a.after.moduleSpecifier.text, b.after.moduleSpecifier.text));
      if (ordered.some((entry, index) => entry !== run[index])) {
        const contents = ordered.map((entry, index) => {
          const gap = index === 0 ? "" : rewritten.slice(run[index - 1].after.end, run[index].after.getStart(after));
          return gap + rewritten.slice(entry.after.getStart(after), entry.after.end);
        }).join("");
        edits.push({ start: run[0].after.getStart(after), end: run[run.length - 1].after.end, contents });
      }
    }
    run = [];
  };
  for (const [index, node] of before.statements.entries()) {
    const next = after.statements[index];
    const key = importKey(node);
    if (!key || !next || !ts.isImportDeclaration(next) || !ts.isStringLiteral(next.moduleSpecifier) ||
        !/^\s*$/.test(original.slice(node.getFullStart(), node.getStart(before)))) { flush(); continue; }
    const previous = run.at(-1);
    if (previous && (previous.key !== key || !/^\s*$/.test(original.slice(previous.before.end, node.getStart(before))))) flush();
    run.push({ before: node as LiteralImport, after: next as LiteralImport, key });
  }
  flush();
  let result = rewritten;
  for (const edit of edits.reverse()) result = result.slice(0, edit.start) + edit.contents + result.slice(edit.end);
  return result;
}
