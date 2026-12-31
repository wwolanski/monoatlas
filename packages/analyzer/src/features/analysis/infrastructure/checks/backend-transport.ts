import ts from "typescript";

// A source-local, bounded call graph. Symbols from the checker prevent a local
// parameter or declaration from being mistaken for an imported transport.
const checkers = new WeakMap<ts.SourceFile, ts.TypeChecker>();
export function checkerFor(source: ts.SourceFile): ts.TypeChecker {
  const cached = checkers.get(source);
  if (cached) return cached;
  const host = ts.createCompilerHost({ noLib: true, noResolve: true });
  host.getSourceFile = (name) => name === source.fileName ? source : undefined;
  host.fileExists = (name) => name === source.fileName;
  host.readFile = (name) => name === source.fileName ? source.text : undefined;
  const checker = ts.createProgram([source.fileName], { noLib: true, noResolve: true }, host).getTypeChecker();
  checkers.set(source, checker);
  return checker;
}

type Callable = ts.FunctionDeclaration | ts.FunctionExpression | ts.ArrowFunction | ts.MethodDeclaration;
function callable(node: ts.Node): node is Callable {
  return ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node) || ts.isMethodDeclaration(node);
}

/** Trace calls through local helpers to a value import of the selected transport. */
export function hasIndirectTransportEndpoint(statement: ts.Node, source: ts.SourceFile, clientImports: ReadonlySet<string>): boolean {
  if (!clientImports.size) return false;
  const checker = checkerFor(source);
  const transport = new Set<ts.Symbol>();
  const pathImports = new Set<ts.Symbol>();
  for (const item of source.statements) {
    if (!ts.isImportDeclaration(item) || !ts.isStringLiteral(item.moduleSpecifier) || item.importClause?.isTypeOnly) continue;
    const bindings = item.importClause?.namedBindings;
    if (!bindings || !ts.isNamedImports(bindings)) continue;
    for (const binding of bindings.elements) {
      if (binding.isTypeOnly) continue;
      const symbol = checker.getSymbolAtLocation(binding.name);
      if (!symbol) continue;
      const imported = binding.propertyName?.text ?? binding.name.text;
      if (clientImports.has(item.moduleSpecifier.text) && imported === "httpRequest") transport.add(symbol);
      if (/(?:^|_)PATHS$/.test(imported)) pathImports.add(symbol);
    }
  }
  if (!transport.size) return false;
  const symbolAt = (id: ts.Identifier) => checker.getSymbolAtLocation(id);
  const endpoint = (expression: ts.Expression, known: ReadonlySet<ts.Symbol>, seen = new Set<ts.Symbol>()): boolean => {
    if (seen.size >= 16) return false;
    if (ts.isStringLiteralLike(expression)) return expression.text.startsWith("/");
    if (ts.isTemplateExpression(expression)) return expression.head.text.startsWith("/") || expression.templateSpans.some((span) => endpoint(span.expression, known, seen));
    if (ts.isBinaryExpression(expression) && expression.operatorToken.kind === ts.SyntaxKind.PlusToken) return endpoint(expression.left, known, seen) || endpoint(expression.right, known, seen);
    if (ts.isParenthesizedExpression(expression) || ts.isAsExpression(expression)) return endpoint(expression.expression, known, seen);
    if (ts.isPropertyAccessExpression(expression) && ts.isIdentifier(expression.expression)) return pathImports.has(symbolAt(expression.expression)!);
    if (ts.isCallExpression(expression) && ts.isPropertyAccessExpression(expression.expression) && ts.isIdentifier(expression.expression.expression)) return pathImports.has(symbolAt(expression.expression.expression)!);
    if (ts.isIdentifier(expression)) {
      const symbol = symbolAt(expression);
      if (!symbol || seen.has(symbol)) return false;
      if (known.has(symbol)) return true;
      seen.add(symbol);
      return Boolean(symbol.declarations?.some((declaration) => ts.isVariableDeclaration(declaration) &&
        ts.isVariableDeclarationList(declaration.parent) && (declaration.parent.flags & ts.NodeFlags.Const) &&
        declaration.initializer && endpoint(declaration.initializer, known, seen)));
    }
    return false;
  };
  const active = new Set<ts.Node>();
  let budget = 300;
  const scan = (node: ts.Node, known: ReadonlySet<ts.Symbol>, root = false): boolean => {
    if (--budget < 0) return false;
    if (callable(node) && !root) return false;
    if (ts.isCallExpression(node)) {
      const expression = node.expression;
      if (ts.isIdentifier(expression)) {
        const symbol = symbolAt(expression);
        if (symbol && transport.has(symbol) && node.arguments[0] && endpoint(node.arguments[0], known)) return true;
        for (const declaration of symbol?.declarations ?? []) {
          const target = callable(declaration) ? declaration : ts.isVariableDeclaration(declaration) && declaration.initializer && callable(declaration.initializer) ? declaration.initializer : undefined;
          if (!target?.body || active.has(target)) continue;
          const next = new Set(known);
          target.parameters.forEach((parameter, index) => {
            const arg = node.arguments[index];
            if (arg && ts.isIdentifier(parameter.name) && endpoint(arg, known)) {
              const param = symbolAt(parameter.name);
              if (param) next.add(param);
            }
          });
          active.add(target);
          const found = scan(target.body, next, true);
          active.delete(target);
          if (found) return true;
        }
      }
    }
    // Methods returned as part of the exported API are executable entry points.
    if (ts.isReturnStatement(node) && node.expression && ts.isObjectLiteralExpression(node.expression)) {
      for (const property of node.expression.properties) {
        if (ts.isMethodDeclaration(property) && property.body && scan(property.body, known, true)) return true;
        if (ts.isPropertyAssignment(property) && callable(property.initializer) && property.initializer.body && scan(property.initializer.body, known, true)) return true;
        if (ts.isShorthandPropertyAssignment(property)) {
          const symbol = checker.getShorthandAssignmentValueSymbol(property);
          for (const declaration of symbol?.declarations ?? []) if (callable(declaration) && declaration.body && scan(declaration.body, known, true)) return true;
        }
      }
    }
    return ts.forEachChild(node, (child) => scan(child, known)) === true;
  };
  if (ts.isVariableStatement(statement)) {
    return statement.declarationList.declarations.some((declaration) => {
      const init = declaration.initializer;
      if (!init) return false;
      if (callable(init) && init.body) return scan(init.body, new Set(), true);
      if (ts.isObjectLiteralExpression(init)) return init.properties.some((property) => {
        if (ts.isMethodDeclaration(property) && property.body) return scan(property.body, new Set(), true);
        if (ts.isPropertyAssignment(property) && callable(property.initializer) && property.initializer.body) return scan(property.initializer.body, new Set(), true);
        return false;
      });
      return false;
    });
  }
  if (ts.isPropertyAssignment(statement) && callable(statement.initializer) && statement.initializer.body) {
    return scan(statement.initializer.body, new Set(), true);
  }
  return scan(statement, new Set(), true);
}
