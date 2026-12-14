import ts from "typescript";

import type { FactorySummary } from "#src/features/repository/infrastructure/observation/import-facts-cache.types.js";

function unwrap(expression: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(expression) || ts.isAsExpression(expression) ||
    ts.isTypeAssertionExpression(expression) || ts.isNonNullExpression(expression) ||
    ts.isSatisfiesExpression(expression)) expression = expression.expression;
  return expression;
}

function modifiers(node: ts.Node) {
  return ts.canHaveModifiers(node) ? ts.getModifiers(node) : undefined;
}

/** Summarize small, syntactically provable exported factories without resolving types. */
export function factorySummaries(file: ts.SourceFile): FactorySummary[] {
  const declarations = new Map<string, ts.Node>();
  const exported = new Map<string, { declaration: ts.Node; lineNode: ts.Node }>();
  for (const statement of file.statements) {
    if (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) {
      if (statement.name) declarations.set(statement.name.text, statement);
      const flags = modifiers(statement);
      if (flags?.some(item => item.kind === ts.SyntaxKind.ExportKeyword)) {
        const name = flags.some(item => item.kind === ts.SyntaxKind.DefaultKeyword) ? "default" : statement.name?.text;
        if (name) exported.set(name, { declaration: statement, lineNode: statement });
      }
    } else if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (!ts.isIdentifier(declaration.name)) continue;
        declarations.set(declaration.name.text, declaration);
        if (modifiers(statement)?.some(item => item.kind === ts.SyntaxKind.ExportKeyword)) {
          exported.set(declaration.name.text, { declaration, lineNode: declaration });
        }
      }
    }
  }
  for (const statement of file.statements) {
    if (ts.isExportDeclaration(statement) && !statement.moduleSpecifier &&
      statement.exportClause && ts.isNamedExports(statement.exportClause)) {
      for (const element of statement.exportClause.elements) {
        const local = (element.propertyName ?? element.name).text;
        const declaration = declarations.get(local);
        if (declaration) exported.set(element.name.text, { declaration, lineNode: element });
      }
    }
  }

  const summaries: FactorySummary[] = [];
  for (const [name, record] of exported) {
    const { declaration } = record;
    const position = file.getLineAndCharacterOfPosition(record.lineNode.getStart(file)).line + 1;
    if (ts.isClassDeclaration(declaration)) {
      summaries.push({ exported: name, line: position, creates: true });
      continue;
    }
    const initializer = ts.isVariableDeclaration(declaration) ? declaration.initializer : undefined;
    const fn = ts.isFunctionDeclaration(declaration) ? declaration : initializer &&
      (ts.isArrowFunction(unwrap(initializer)) || ts.isFunctionExpression(unwrap(initializer))
        ? unwrap(initializer) as ts.ArrowFunction | ts.FunctionExpression : undefined);
    if (!fn) { summaries.push({ exported: name, line: position }); continue; }

    const parameters = new Map<string, number>();
    fn.parameters.forEach((parameter, index) => {
      if (ts.isIdentifier(parameter.name)) parameters.set(parameter.name.text, index);
    });
    const aliases = new Map<string, Set<number>>();
    const body = fn.body;
    const shadowed = new Set<string>();
    if (body && ts.isBlock(body)) {
      const detectShadowing = (node: ts.Node) => {
        if (node !== body && (ts.isFunctionLike(node) || ts.isClassLike(node))) return;
        if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && parameters.has(node.name.text)) shadowed.add(node.name.text);
        else if ((ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) && node.name && parameters.has(node.name.text)) shadowed.add(node.name.text);
        ts.forEachChild(node, detectShadowing);
      };
      detectShadowing(body);
    }
    for (const name of shadowed) parameters.delete(name);
    if (body && ts.isBlock(body)) {
      const collectAliases = (node: ts.Node) => {
        if (node !== body && (ts.isFunctionLike(node) || ts.isClassLike(node))) return;
        if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer &&
          ts.isVariableDeclarationList(node.parent) && (node.parent.flags & ts.NodeFlags.Const) !== 0) {
          const found = parameterRefs(node.initializer);
          if (found.size) aliases.set(node.name.text, found);
        }
        ts.forEachChild(node, collectAliases);
      };
      const parameterRefs = (expression: ts.Expression): Set<number> => projectionRefs(unwrap(expression), parameters, aliases);
      collectAliases(body);
    }

    const returned: ts.Expression[] = [];
    if (body && !ts.isBlock(body)) returned.push(body);
    else if (body) {
      const collectReturns = (node: ts.Node) => {
        if (node !== body && (ts.isFunctionLike(node) || ts.isClassLike(node))) return;
        if (ts.isReturnStatement(node) && node.expression) returned.push(node.expression);
        ts.forEachChild(node, collectReturns);
      };
      collectReturns(body);
    }
    const foundParameters = new Set<number>();
    let creates = false;
    for (const expression of returned) {
      for (const index of projectionRefs(unwrap(expression), parameters, aliases)) foundParameters.add(index);
      const value = unwrap(expression);
      const callable = (node: ts.Expression) => ts.isIdentifier(node) &&
        declarations.get(node.text)?.kind === ts.SyntaxKind.FunctionDeclaration && !parameters.has(node.text);
      if (createsValue(value) || ts.isObjectLiteralExpression(value) && value.properties.some(property =>
        ts.isShorthandPropertyAssignment(property) && callable(property.name) ||
        ts.isPropertyAssignment(property) && callable(property.initializer)) || ts.isIdentifier(value) && !parameters.has(value.text) &&
          declarations.get(value.text)?.kind === ts.SyntaxKind.FunctionDeclaration) creates = true;
    }
    summaries.push({ exported: name, line: position,
      ...(foundParameters.size === 1 ? { parameter: [...foundParameters][0] } : {}),
      ...(creates ? { creates: true } : {}) });
  }
  return summaries;
}

function projectionRefs(expression: ts.Expression, parameters: ReadonlyMap<string, number>, aliases: ReadonlyMap<string, Set<number>>): Set<number> {
  const result = new Set<number>();
  const visit = (node: ts.Expression) => {
    node = unwrap(node);
    if (ts.isIdentifier(node)) {
      const parameter = parameters.get(node.text);
      if (parameter !== undefined) result.add(parameter);
      else for (const alias of aliases.get(node.text) ?? []) result.add(alias);
    } else if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
      // Reading a member of an injected value exposes a part of that value.
      visit(node.expression);
    } else if (ts.isObjectLiteralExpression(node)) {
      for (const property of node.properties) {
        if (ts.isPropertyAssignment(property)) visit(property.initializer);
        else if (ts.isShorthandPropertyAssignment(property)) visit(property.name);
        else if (ts.isSpreadAssignment(property)) visit(property.expression);
      }
    } else if (ts.isArrayLiteralExpression(node)) {
      for (const element of node.elements) if (ts.isExpression(element)) visit(element);
    } else if (ts.isConditionalExpression(node)) {
      visit(node.whenTrue);
      visit(node.whenFalse);
    } else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.CommaToken) {
      visit(node.right);
    }
  };
  visit(expression);
  return result;
}

function createsValue(expression: ts.Expression): boolean {
  if (ts.isObjectLiteralExpression(expression)) return expression.properties.some(property =>
    ts.isMethodDeclaration(property) || ts.isPropertyAssignment(property) && (
      ts.isArrowFunction(property.initializer) || ts.isFunctionExpression(property.initializer) ||
      ts.isNewExpression(property.initializer)));
  if (ts.isNewExpression(expression) ||
    ts.isArrowFunction(expression) || ts.isFunctionExpression(expression)) return true;
  if (ts.isCallExpression(expression) && ts.isPropertyAccessExpression(expression.expression) &&
    ts.isIdentifier(expression.expression.expression) && expression.expression.expression.text === "Object" &&
    expression.expression.name.text === "freeze") return expression.arguments.some(argument => createsValue(unwrap(argument)));
  if (ts.isConditionalExpression(expression)) return createsValue(unwrap(expression.whenTrue)) || createsValue(unwrap(expression.whenFalse));
  return false;
}

/** Includes helper implementations in the import-facts cache recognizer digest. */
export function factorySummaryRecognizerSource(): string {
  return [factorySummaries, unwrap, modifiers, projectionRefs, createsValue].map(helper => helper.toString()).join("\0");
}
