import path from "node:path";

import ts from "typescript";

const stylesheet = (specifier) => /\.(?:css|scss|sass|less|styl)(?:[?#].*)?$/i.test(specifier);
const normalize = (value) => path.posix.normalize(value.replaceAll("\\", "/"));
const stringLiteral = (node) => node && (ts.isStringLiteralLike(node) || ts.isNoSubstitutionTemplateLiteral(node)) ? node.text : null;
const location = (sourceFile, node) => {
  const { line, character } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
  return { line: line + 1, column: character + 1 };
};

function valueSymbol(symbol, checker) {
  if (!symbol) return true;
  if (symbol.flags & ts.SymbolFlags.Alias && checker) {
    try { symbol = checker.getAliasedSymbol(symbol); } catch { return true; }
  }
  return (symbol.flags & ts.SymbolFlags.Value) !== 0;
}

function importHasRuntimeValue(node, checker) {
  const clause = node.importClause;
  if (!clause) return true;
  if (clause.isTypeOnly) return false;
  if (clause.name && valueSymbol(checker?.getSymbolAtLocation(clause.name), checker)) return true;
  const bindings = clause.namedBindings;
  if (!bindings) return Boolean(clause.name);
  if (ts.isNamespaceImport(bindings)) return valueSymbol(checker?.getSymbolAtLocation(bindings.name), checker);
  return bindings.elements.length === 0 || bindings.elements.some((item) =>
    !item.isTypeOnly && valueSymbol(checker?.getSymbolAtLocation(item.name), checker));
}

function exportHasRuntimeValue(node, checker) {
  if (node.isTypeOnly) return false;
  const clause = node.exportClause;
  if (!clause) return true;
  if (!ts.isNamedExports(clause)) return true;
  return clause.elements.length === 0 || clause.elements.some((item) =>
    !item.isTypeOnly && valueSymbol(checker?.getSymbolAtLocation(item.name), checker));
}

function exportedValues(sourceFile, checker) {
  return sourceFile.statements.some((statement) => {
    if (ts.isExportDeclaration(statement)) return exportHasRuntimeValue(statement, checker);
    if (ts.isExportAssignment(statement)) return true;
    const modifiers = ts.canHaveModifiers(statement) ? ts.getModifiers(statement) ?? [] : [];
    return modifiers.some(({ kind }) => kind === ts.SyntaxKind.ExportKeyword) &&
      !ts.isInterfaceDeclaration(statement) && !ts.isTypeAliasDeclaration(statement);
  });
}

function moduleEdges(sourceFile, file, checker) {
  const edges = [];
  const hasValueExports = exportedValues(sourceFile, checker);
  for (const statement of sourceFile.statements) {
    let node = null;
    if (ts.isImportDeclaration(statement) && importHasRuntimeValue(statement, checker)) node = statement;
    else if (ts.isExportDeclaration(statement) && exportHasRuntimeValue(statement, checker)) node = statement;
    else if (ts.isImportEqualsDeclaration(statement) && !statement.isTypeOnly &&
        ts.isExternalModuleReference(statement.moduleReference)) node = statement;
    if (!node) continue;
    const specifier = ts.isImportEqualsDeclaration(node)
      ? stringLiteral(node.moduleReference.expression)
      : stringLiteral(node.moduleSpecifier);
    if (specifier === null) continue;
    edges.push({ from: file, specifier, ...location(sourceFile, node), hasValueExports });
  }
  return edges;
}

function sourceFileFor(file, context) {
  const absolute = path.resolve(context.cwd, file);
  const program = context.program;
  const fromProgram = program?.getSourceFile(absolute) ?? program?.getSourceFiles().find((sourceFile) =>
    normalize(context.relative(sourceFile.fileName)) === normalize(file));
  if (fromProgram) return fromProgram;

  const supplied = context.source?.(file);
  if (supplied && typeof supplied === "object" && supplied.kind === ts.SyntaxKind.SourceFile) return supplied;
  const contents = typeof supplied === "string" ? supplied : null;
  if (contents === null) return null;
  const extension = path.extname(file).toLowerCase();
  const scriptKind = extension === ".tsx" ? ts.ScriptKind.TSX : extension === ".jsx" ? ts.ScriptKind.JSX
    : [".ts", ".mts", ".cts"].includes(extension) ? ts.ScriptKind.TS : ts.ScriptKind.JS;
  return ts.createSourceFile(absolute, contents, ts.ScriptTarget.Latest, true, scriptKind);
}

function isConfiguredAlias(specifier, context) {
  const paths = context.program?.getCompilerOptions?.().paths ?? {};
  return Object.keys(paths).some((pattern) => {
    const star = pattern.indexOf("*");
    if (star < 0) return specifier === pattern;
    return specifier.startsWith(pattern.slice(0, star)) && specifier.endsWith(pattern.slice(star + 1));
  });
}

function mayBeLocal(specifier, context) {
  const toolingAlias = context.config?.tooling?.alias;
  const configuredToolingAlias = typeof toolingAlias === "string" &&
    (specifier === toolingAlias || specifier.startsWith(`${toolingAlias.replace(/\/$/, "")}/`));
  return specifier.startsWith(".") || specifier.startsWith("#") || configuredToolingAlias || isConfiguredAlias(specifier, context);
}

function rememberUnknown(unknowns, reason, evidence) {
  const key = `${reason}:${JSON.stringify(evidence)}`;
  if (!unknowns.some((item) => item.key === key)) unknowns.push({ key, reason, evidence });
}

function resolveTarget(edge, context, host, unknowns) {
  const target = context.resolve(edge.specifier, edge.from, host);
  if (typeof target === "string" && target.length > 0) return normalize(target);
  if (mayBeLocal(edge.specifier, context)) {
    rememberUnknown(unknowns, `Could not resolve static import "${edge.specifier}" from ${edge.from} for the ${host} host.`, edge);
  }
  return null;
}

function deferredImportUnknowns(sourceFile, file, context) {
  const unknowns = [];
  function visit(node) {
    if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        ts.isIdentifier(node.expression) && node.expression.text === "require")) {
      const dynamic = node.expression.kind === ts.SyntaxKind.ImportKeyword;
      const specifier = node.arguments[0] ? stringLiteral(node.arguments[0]) : null;
      if (specifier === null || mayBeLocal(specifier, context)) {
        const point = location(sourceFile, node);
        const reason = specifier === null
          ? `Computed ${dynamic ? "dynamic import" : "require"} in ${file}:${point.line}:${point.column} may load a local module; reachability cannot be established.`
          : `${dynamic ? "Deferred import" : "CommonJS require"} "${specifier}" in ${file}:${point.line}:${point.column} is outside the static module graph.`;
        rememberUnknown(unknowns, reason, { file, specifier, ...point });
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);
  return unknowns;
}

function collectStyles(entry, context) {
  const host = entry.host;
  const root = normalize(entry.file);
  const unknowns = [];
  const firstSource = sourceFileFor(root, context);
  if (!firstSource) return { file: root, host, stylesheet: null, unknowns: [{ reason: `Could not read entry source ${root}.`, evidence: { file: root } }] };
  const queue = [{ file: root, sourceFile: firstSource, chain: [] }];
  const seen = new Set([root]);
  let styleDependency = null;

  for (let cursor = 0; cursor < queue.length && !styleDependency; cursor += 1) {
    const current = queue[cursor];
    if (current.sourceFile.isDeclarationFile) continue;
    for (const unknown of deferredImportUnknowns(current.sourceFile, current.file, context)) {
      rememberUnknown(unknowns, unknown.reason, unknown.evidence);
    }
    for (const edge of moduleEdges(current.sourceFile, current.file, context.checker)) {
      if (stylesheet(edge.specifier)) {
        const target = context.resolve(edge.specifier, edge.from, host);
        styleDependency = { stylesheet: target ?? edge.specifier, chain: [...current.chain, { ...edge, target }] };
        break;
      }
      const target = resolveTarget(edge, context, host, unknowns);
      if (!target || seen.has(target)) continue;
      const sourceFile = sourceFileFor(target, context);
      if (!sourceFile) {
        rememberUnknown(unknowns, `Could not read resolved import target ${target}.`, { ...edge, target });
        continue;
      }
      seen.add(target);
      queue.push({ file: target, sourceFile, chain: [...current.chain, { ...edge, target }] });
    }
  }
  return { file: root, host, stylesheet: styleDependency, unknowns: unknowns.map(({ reason, evidence }) => ({ reason, evidence })) };
}

const inside = (root, file) => file === root || file.startsWith(`${root}/`);

function collectTooling(entry, context) {
  const root = normalize(entry.file);
  const applicationRoot = normalize(entry.applicationRoot);
  const approved = new Set(entry.applicationEntrypoints.map(normalize));
  const firstSource = sourceFileFor(root, context);
  const unknowns = [];
  if (!firstSource) return { file: root, privateImports: [], unknowns: [{ reason: `Could not read tooling entry source ${root}.`, evidence: { file: root } }] };

  const queue = [{ file: root, sourceFile: firstSource, chain: [], throughApprovedEntrypoint: false }];
  const seen = new Set([`${root}:false`]);
  const privateImports = new Map();
  for (let cursor = 0; cursor < queue.length; cursor += 1) {
    const current = queue[cursor];
    if (current.sourceFile.isDeclarationFile) continue;
    for (const unknown of deferredImportUnknowns(current.sourceFile, current.file, context)) {
      rememberUnknown(unknowns, unknown.reason, unknown.evidence);
    }
    for (const edge of moduleEdges(current.sourceFile, current.file, context.checker)) {
      const target = resolveTarget(edge, context, "node", unknowns);
      if (!target) continue;
      let throughApprovedEntrypoint = current.throughApprovedEntrypoint;
      if (inside(applicationRoot, target)) {
        if (!throughApprovedEntrypoint && !approved.has(target)) {
          if (!privateImports.has(target)) privateImports.set(target, { target, chain: [...current.chain, { ...edge, target }] });
          continue;
        }
        throughApprovedEntrypoint = true;
      }
      const state = `${target}:${throughApprovedEntrypoint}`;
      if (seen.has(state)) continue;
      const sourceFile = sourceFileFor(target, context);
      if (!sourceFile) {
        rememberUnknown(unknowns, `Could not read resolved import target ${target}.`, { ...edge, target });
        continue;
      }
      seen.add(state);
      queue.push({ file: target, sourceFile, chain: [...current.chain, { ...edge, target }], throughApprovedEntrypoint });
    }
  }
  return { file: root, applicationRoot, privateImports: [...privateImports.values()],
    unknowns: unknowns.map(({ reason, evidence }) => ({ reason, evidence })) };
}

/** Recognize static runtime import/re-export edges and resolve each under its configured host. */
export function collect(ruleId, entry, context) {
  if (ruleId === "BOUNDARY-067") return collectStyles(entry, context);
  if (ruleId === "BOUNDARY-069") return collectTooling(entry, context);
  return {};
}
