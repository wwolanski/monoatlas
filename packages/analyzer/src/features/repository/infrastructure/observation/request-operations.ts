import ts from "typescript";

type FunctionNode = ts.FunctionDeclaration | ts.FunctionExpression | ts.ArrowFunction | ts.MethodDeclaration;
type Scope = { values: Map<string, boolean>; locals: Set<string> };

function unwrapped(node: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isTypeAssertionExpression(node) ||
    ts.isNonNullExpression(node) || ts.isSatisfiesExpression(node)) node = node.expression;
  return node;
}

function names(binding: ts.BindingName): string[] {
  return ts.isIdentifier(binding) ? [binding.text] : binding.elements.flatMap((item) =>
    ts.isOmittedExpression(item) ? [] : names(item.name));
}

/** Returns direct effect calls that receive request data or execute under a
 * request-dependent branch. Only awaited calls, standalone calls and returned
 * calls count. Nested functions and callbacks are separate execution scopes.
 * Dynamic dispatch, mutation-based flow and computed property provenance are
 * outside this syntax-only recognition.
 */
export function requestOperations(fn: FunctionNode): ts.Expression[] {
  const scopes: Scope[] = [{ values: new Map(), locals: new Set() }];
  const operations: ts.Expression[] = [];
  for (const parameter of fn.parameters) for (const name of names(parameter.name)) {
    scopes[0].values.set(name, true);
    scopes[0].locals.add(name);
  }
  const lookup = (name: string, field: "values" | "locals") => {
    for (let index = scopes.length - 1; index >= 0; index -= 1) {
      const scope = scopes[index];
      if (field === "values" && scope.values.has(name)) return scope.values.get(name)!;
      if (field === "locals" && scope.locals.has(name)) return true;
    }
    return false;
  };
  const tainted = (input: ts.Expression | undefined): boolean => {
    if (!input) return false;
    const node = unwrapped(input);
    if (ts.isIdentifier(node)) return lookup(node.text, "values");
    if (ts.isPropertyAccessExpression(node)) return tainted(node.expression);
    if (ts.isElementAccessExpression(node)) return tainted(node.expression) || tainted(node.argumentExpression);
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) return [...(node.arguments ?? [])].some(tainted) ||
      ts.isCallExpression(node) && (ts.isPropertyAccessExpression(node.expression) || ts.isElementAccessExpression(node.expression)) && tainted(node.expression.expression);
    if (ts.isConditionalExpression(node)) return tainted(node.condition) || tainted(node.whenTrue) || tainted(node.whenFalse);
    if (ts.isBinaryExpression(node)) return tainted(node.left) || tainted(node.right);
    if (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) return tainted(node.operand);
    if (ts.isAwaitExpression(node) || ts.isTypeOfExpression(node) || ts.isVoidExpression(node)) return tainted(node.expression);
    if (ts.isArrayLiteralExpression(node)) return node.elements.some((item) => !ts.isOmittedExpression(item) && tainted(item));
    if (ts.isObjectLiteralExpression(node)) return node.properties.some((property) => {
      if (ts.isSpreadAssignment(property)) return tainted(property.expression);
      if (ts.isPropertyAssignment(property)) return tainted(property.initializer);
      if (ts.isShorthandPropertyAssignment(property)) return lookup(property.name.text, "values") || tainted(property.objectAssignmentInitializer);
      return false;
    });
    if (ts.isTemplateExpression(node)) return node.templateSpans.some((span) => tainted(span.expression));
    return false;
  };
  const directEffect = (call: ts.CallExpression) => {
    let value: ts.Node = call;
    while (ts.isParenthesizedExpression(value.parent) || ts.isAsExpression(value.parent) || ts.isNonNullExpression(value.parent) || ts.isSatisfiesExpression(value.parent)) value = value.parent;
    const parent = value.parent;
    return ts.isAwaitExpression(parent) && parent.expression === value ||
      ts.isExpressionStatement(parent) && parent.expression === value ||
      ts.isReturnStatement(parent) && parent.expression === value;
  };
  const isLocallyBoundTarget = (expression: ts.Expression) => {
    const node = unwrapped(expression);
    const target = ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node) ? node.expression : node;
    return ts.isIdentifier(target) && lookup(target.text, "locals");
  };
  const scanExpression = (expression: ts.Expression | undefined, control: boolean) => {
    if (!expression) return;
    const visit = (node: ts.Node) => {
      if (ts.isFunctionLike(node) || ts.isClassLike(node)) return;
      if (ts.isCallExpression(node) && directEffect(node) && !isLocallyBoundTarget(node.expression) &&
          (control || node.arguments.some((argument) => tainted(argument)) || tainted(node.expression))) operations.push(node.expression);
      ts.forEachChild(node, visit);
    };
    visit(expression);
  };
  const bind = (binding: ts.BindingName, value: ts.Expression | undefined) => {
    const scope = scopes.at(-1)!;
    const depends = tainted(value);
    for (const name of names(binding)) {
      scope.locals.add(name);
      scope.values.set(name, depends);
    }
  };
  const block = (body: ts.Block, control: boolean) => {
    const scope = { values: new Map<string, boolean>(), locals: new Set<string>() };
    scopes.push(scope);
    for (const statement of body.statements) {
      if (ts.isFunctionDeclaration(statement) && statement.name) scope.locals.add(statement.name.text);
      if (ts.isClassDeclaration(statement) && statement.name) scope.locals.add(statement.name.text);
    }
    for (const statement of body.statements) visit(statement, control);
    scopes.pop();
  };
  const visit = (statement: ts.Statement, control: boolean): void => {
    if (ts.isBlock(statement)) return block(statement, control);
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        // A conditional initializer used to select an implementation is setup code.
        if (declaration.initializer && ts.isConditionalExpression(unwrapped(declaration.initializer))) {
          scanExpression((unwrapped(declaration.initializer) as ts.ConditionalExpression).condition, control);
        } else scanExpression(declaration.initializer, control);
        bind(declaration.name, declaration.initializer);
      }
      return;
    }
    if (ts.isExpressionStatement(statement)) return scanExpression(statement.expression, control);
    if (ts.isReturnStatement(statement) || ts.isThrowStatement(statement)) return scanExpression(statement.expression, control);
    if (ts.isIfStatement(statement)) {
      scanExpression(statement.expression, control);
      const branchControl = control || tainted(statement.expression);
      visit(statement.thenStatement, branchControl);
      if (statement.elseStatement) visit(statement.elseStatement, branchControl);
      return;
    }
    if (ts.isSwitchStatement(statement)) {
      scanExpression(statement.expression, control);
      const branchControl = control || tainted(statement.expression);
      for (const clause of statement.caseBlock.clauses) {
        if (ts.isCaseClause(clause)) scanExpression(clause.expression, control);
        for (const child of clause.statements) visit(child, branchControl);
      }
      return;
    }
    if (ts.isForStatement(statement)) {
      scopes.push({ values: new Map(), locals: new Set() });
      if (statement.initializer && ts.isVariableDeclarationList(statement.initializer)) {
        for (const declaration of statement.initializer.declarations) bind(declaration.name, declaration.initializer);
      } else if (statement.initializer) scanExpression(statement.initializer, control);
      scanExpression(statement.condition, control);
      scanExpression(statement.incrementor, control);
      visit(statement.statement, control || tainted(statement.condition));
      scopes.pop();
      return;
    }
    if (ts.isForOfStatement(statement) || ts.isForInStatement(statement)) {
      scanExpression(statement.expression, control);
      scopes.push({ values: new Map(), locals: new Set() });
      if (ts.isVariableDeclarationList(statement.initializer)) for (const declaration of statement.initializer.declarations) bind(declaration.name, statement.expression);
      visit(statement.statement, control || tainted(statement.expression));
      scopes.pop();
      return;
    }
    if (ts.isWhileStatement(statement) || ts.isDoStatement(statement)) {
      scanExpression(statement.expression, control);
      return visit(statement.statement, control || tainted(statement.expression));
    }
    if (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) return;
    ts.forEachChild(statement, (node) => {
      if (ts.isExpression(node)) scanExpression(node, control);
      else if (ts.isStatement(node)) visit(node, control);
    });
  };
  if (fn.body && ts.isBlock(fn.body)) block(fn.body, false);
  else if (fn.body) scanExpression(fn.body, false);
  return [...new Set(operations)];
}

export function requestOperationRecognizerSource(): string {
  return [requestOperations, unwrapped, names].map(helper => helper.toString()).join("\0");
}
