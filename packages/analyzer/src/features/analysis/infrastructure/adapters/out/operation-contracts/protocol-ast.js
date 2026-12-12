import ts from "typescript";

export const unwrap = (node) => {
  while (node && (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node) ||
      ts.isNonNullExpression(node) || ts.isTypeAssertionExpression(node))) node = node.expression;
  return node;
};

export const literal = (node) => {
  node = unwrap(node);
  return node && (ts.isStringLiteralLike(node) || ts.isNoSubstitutionTemplateLiteral(node)) ? node.text : null;
};

function propertyName(node) {
  if (!node) return null;
  if (ts.isIdentifier(node) || ts.isPrivateIdentifier(node)) return node.text;
  return literal(node);
}

export function location(sourceFile, node) {
  if (!sourceFile || !node) return undefined;
  const { line, character } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
  return { line: line + 1, column: character + 1 };
}

export function source(context, file) {
  return file === context.relative(context.sourceFile.fileName) ? context.sourceFile : context.source(file);
}

function namedDeclaration(sourceFile, name, predicate = () => true) {
  let match = null;
  function visit(node) {
    if (match) return;
    if (predicate(node) && node.name && propertyName(node.name) === name) {
      match = node;
      return;
    }
    if (node !== sourceFile && (ts.isFunctionLike(node) || ts.isClassLike(node))) return;
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);
  return match;
}

export function functionDeclaration(sourceFile, name) {
  const declaration = namedDeclaration(sourceFile, name, (node) => ts.isFunctionDeclaration(node) ||
    ts.isMethodDeclaration(node) || ts.isMethodSignature(node) || ts.isVariableDeclaration(node) &&
      node.initializer && (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer)));
  return declaration && ts.isVariableDeclaration(declaration) ? declaration.initializer : declaration;
}

export function valueDeclaration(node, checker) {
  node = unwrap(node);
  if (!node) return null;
  if (ts.isObjectLiteralExpression(node)) return node;
  if (ts.isIdentifier(node)) {
    const symbol = checker.getSymbolAtLocation(node);
    if (!symbol) return null;
    let target = symbol;
    if (target.flags & ts.SymbolFlags.Alias) {
      try { target = checker.getAliasedSymbol(target); } catch { return null; }
    }
    for (const declaration of target.declarations ?? []) {
      if (ts.isVariableDeclaration(declaration) && declaration.initializer) return unwrap(declaration.initializer);
      if (ts.isPropertyAssignment(declaration)) return unwrap(declaration.initializer);
      if (ts.isExportAssignment(declaration)) return unwrap(declaration.expression);
      if (ts.isFunctionDeclaration(declaration) || ts.isMethodDeclaration(declaration)) return declaration;
    }
  }
  return null;
}

export function objectLiteral(node, checker) {
  const value = valueDeclaration(node, checker);
  return value && ts.isObjectLiteralExpression(value) ? value : null;
}

export function typeVariants(entry, context) {
  const sourceFile = source(context, entry.requestFile);
  if (!sourceFile) return { variants: null, reason: `Could not load request type source ${entry.requestFile}.` };
  const declaration = namedDeclaration(sourceFile, entry.requestType, (node) =>
    ts.isTypeAliasDeclaration(node) || ts.isInterfaceDeclaration(node));
  if (!declaration) return { variants: null, reason: `Could not find request type ${entry.requestType} in ${entry.requestFile}.` };
  const type = context.checker.getTypeAtLocation(declaration.name);
  const members = type.isUnion() ? type.types : [type];
  const variants = new Set();
  for (const member of members) {
    const operation = context.checker.getPropertyOfType(member, "op");
    if (!operation) return { variants: null, reason: `Request type ${entry.requestType} has a member without a literal op field.` };
    const operationType = context.checker.getTypeOfSymbolAtLocation(operation, declaration);
    const literalTypes = operationType.isUnion() ? operationType.types : [operationType];
    const values = literalTypes.filter((value) => value.flags & ts.TypeFlags.StringLiteral).map((value) => value.value);
    if (!values.length || values.length !== literalTypes.length) {
      return { variants: null, reason: `Request type ${entry.requestType} has a non-literal op field.` };
    }
    for (const value of values) variants.add(value);
  }
  return variants.size ? { variants: [...variants].sort() } : { variants: null, reason: `Request type ${entry.requestType} has no operation variants.` };
}

export function operationExpression(node, fn) {
  node = unwrap(node);
  if (!node) return false;
  if (ts.isPropertyAccessExpression(node) && ["op", "method"].includes(node.name.text)) return true;
  if (ts.isIdentifier(node)) return ["op", "method", "operation"].includes(node.text) &&
    (fn.parameters ?? []).some((parameter) => propertyName(parameter.name) === node.text);
  return false;
}

export function switchCases(fn, predicate = () => true) {
  const cases = [];
  const dynamicIndexes = [];
  const dynamicCalls = [];
  const body = fn.body;
  if (!body) return { cases, dynamicIndexes, dynamicCalls };
  function visit(node) {
    if (node !== fn && (ts.isFunctionLike(node) || ts.isClassLike(node))) return;
    if (ts.isSwitchStatement(node) && predicate(node.expression)) {
      for (const clause of node.caseBlock.clauses) {
        const value = ts.isCaseClause(clause) ? literal(clause.expression) : null;
        cases.push({ value, clause, switch: node });
      }
    }
    if (ts.isElementAccessExpression(node) && operationExpression(node.argumentExpression, fn)) dynamicIndexes.push(node);
    if (ts.isCallExpression(node) && node.arguments.some((argument) => operationExpression(argument, fn))) dynamicCalls.push(node);
    ts.forEachChild(node, visit);
  }
  visit(body);
  return { cases, dynamicIndexes, dynamicCalls };
}

export function objectKeys(object) {
  const keys = [];
  let dynamic = false;
  if (!object) return { keys, dynamic: true };
  for (const member of object.properties) {
    if (ts.isSpreadAssignment(member)) { dynamic = true; continue; }
    if (!member.name) { dynamic = true; continue; }
    const key = member.name && !member.name.questionToken ? propertyName(member.name) : propertyName(member.name);
    if (key === null) dynamic = true;
    else keys.push(key);
  }
  return { keys: [...new Set(keys)], dynamic };
}

export function indexedMapKeys(expression, context) {
  const callee = unwrap(expression);
  if (!callee || !ts.isElementAccessExpression(callee)) return null;
  const map = objectLiteral(callee.expression, context.checker);
  return map ? objectKeys(map) : { keys: [], dynamic: true };
}

export function callCalleeName(call) {
  const expression = unwrap(call.expression);
  if (ts.isIdentifier(expression)) return expression.text;
  if (ts.isPropertyAccessExpression(expression)) return expression.name.text;
  if (ts.isElementAccessExpression(expression)) return literal(expression.argumentExpression);
  return null;
}

export function callDecoder(call, expected) {
  const expression = unwrap(call.expression);
  if (ts.isIdentifier(expression)) {
    return expression.text === expected.split(".").at(-1) || /^(?:decode|parse|validate|deserialize)/i.test(expression.text) ||
      /(?:response|schema|decoder)$/i.test(expression.text)
      ? expression.text : null;
  }
  if (!ts.isPropertyAccessExpression(expression)) return null;
  if (!["parse", "safeParse", "parseAsync", "safeParseAsync", "decode", "deserialize", "validate"].includes(expression.name.text)) {
    const text = expression.getText(call.getSourceFile());
    return text === expected || /^(?:decode|parse|validate|deserialize)/i.test(expression.name.text) ||
      /(?:response|schema|decoder)$/i.test(expression.name.text) ? text : null;
  }
  const receiver = unwrap(expression.expression);
  if (ts.isIdentifier(receiver)) return receiver.text;
  if (ts.isPropertyAccessExpression(receiver)) return receiver.getText(call.getSourceFile());
  return "<dynamic>";
}

export function functionCalls(fn) {
  const calls = [];
  if (!fn?.body) return calls;
  function visit(node) {
    if (node !== fn.body && (ts.isFunctionLike(node) || ts.isClassLike(node))) return;
    if (ts.isCallExpression(node)) calls.push(node);
    ts.forEachChild(node, visit);
  }
  visit(fn.body);
  return calls;
}

export function staticString(node, checker, seen = new Set()) {
  const value = literal(node);
  if (value !== null) return value;
  node = unwrap(node);
  if (!node || !ts.isIdentifier(node) || seen.has(node.text)) return null;
  const next = new Set([...seen, node.text]);
  const initializer = valueDeclaration(node, checker);
  return initializer ? staticString(initializer, checker, next) : null;
}

const selectorExpression = (node) => {
  node = unwrap(node);
  if (ts.isIdentifier(node)) return ["variant", "platform", "environment", "buildVariant"].includes(node.text);
  if (!ts.isPropertyAccessExpression(node)) return false;
  const path = node.getText(node.getSourceFile());
  return ["process.platform", "process.env.NODE_ENV", "process.env.MONOATLAS_VARIANT", "process.env.BUILD_VARIANT",
    "import.meta.env.MODE", "import.meta.env.VITE_VARIANT"].includes(path);
};

export function conditionForVariant(node, variant, checker, seen = new Set()) {
  node = unwrap(node);
  if (!node) return null;
  if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
  if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.ExclamationToken) {
    const result = conditionForVariant(node.operand, variant, checker, seen);
    return result === null ? null : !result;
  }
  if (ts.isBinaryExpression(node)) {
    const left = conditionForVariant(node.left, variant, checker, seen);
    const right = conditionForVariant(node.right, variant, checker, seen);
    if (node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) return left === false || right === false ? false : left === true && right === true ? true : null;
    if (node.operatorToken.kind === ts.SyntaxKind.BarBarToken) return left === true || right === true ? true : left === false && right === false ? false : null;
    if ([ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken,
      ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken].includes(node.operatorToken.kind)) {
      if (left !== null && right !== null) {
        const equal = left === right;
        return [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken].includes(node.operatorToken.kind) ? equal : !equal;
      }
      const leftText = staticString(node.left, checker);
      const rightText = staticString(node.right, checker);
      if (selectorExpression(node.left) && rightText !== null || selectorExpression(node.right) && leftText !== null) {
        const equal = (selectorExpression(node.left) ? rightText : leftText) === variant;
        return [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken].includes(node.operatorToken.kind) ? equal : !equal;
      }
    }
  }
  if (ts.isIdentifier(node) && !seen.has(node.text)) {
    const initializer = valueDeclaration(node, checker);
    if (initializer && initializer !== node) return conditionForVariant(initializer, variant, checker, new Set([...seen, node.text]));
  }
  return null;
}
