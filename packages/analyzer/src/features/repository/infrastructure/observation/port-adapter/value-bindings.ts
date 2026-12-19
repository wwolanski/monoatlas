import ts from "typescript";

import { bindingNames } from "#src/features/repository/infrastructure/observation/port-adapter/ast.js";
import type { ModuleRecords } from "#src/features/repository/infrastructure/observation/port-adapter/modules.types.js";

const scopeVarBindings = new WeakMap<ts.Node, Map<string, ts.VariableDeclaration>>();
const scopeWrites = new WeakMap<ts.Node, Set<ts.Identifier>>();
const nestedScopeWrites = new WeakMap<ts.Node, Set<ts.Identifier>>();

function declaredNames(statement: ts.Statement) {
  if (ts.isVariableStatement(statement)) return statement.declarationList.declarations.flatMap((declaration) => bindingNames(declaration.name));
  if ((ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement) || ts.isEnumDeclaration(statement) ||
      ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)) && statement.name) {
    return [statement.name.text];
  }
  return [];
}

function assignmentTargets(scope: ts.Node, includeNested = false) {
  const cache = includeNested ? nestedScopeWrites : scopeWrites;
  const cached = cache.get(scope);
  if (cached) return cached;
  const targets = new Set<ts.Identifier>();
  const collectTargetNames = (node: ts.Node) => {
    if (ts.isIdentifier(node)) {
      targets.add(node);
    } else if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
      collectTargetNames(node.expression);
    } else if (ts.isParenthesizedExpression(node)) {
      collectTargetNames(node.expression);
    } else if (ts.isObjectLiteralExpression(node)) {
      for (const property of node.properties) {
        if (ts.isShorthandPropertyAssignment(property)) targets.add(property.name);
        else if (ts.isPropertyAssignment(property)) collectTargetNames(property.initializer);
        else if (ts.isSpreadAssignment(property)) collectTargetNames(property.expression);
      }
    } else if (ts.isArrayLiteralExpression(node)) {
      for (const element of node.elements) {
        if (!ts.isOmittedExpression(element)) collectTargetNames(element);
      }
    } else if (ts.isSpreadElement(node)) {
      collectTargetNames(node.expression);
    } else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      collectTargetNames(node.left);
    }
  };
  const visit = (node: ts.Node) => {
    if (!includeNested && node !== scope && ts.isFunctionLike(node)) return;
    if (ts.isBinaryExpression(node) && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
      node.operatorToken.kind <= ts.SyntaxKind.LastAssignment) {
      collectTargetNames(node.left);
    }
    if ((ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) &&
      [ts.SyntaxKind.PlusPlusToken, ts.SyntaxKind.MinusMinusToken].includes(node.operator)) {
      collectTargetNames(node.operand);
    }
    if (ts.isDeleteExpression(node)) collectTargetNames(node.expression);
    if ((ts.isForInStatement(node) || ts.isForOfStatement(node)) && !ts.isVariableDeclarationList(node.initializer)) {
      collectTargetNames(node.initializer);
    }
    ts.forEachChild(node, visit);
  };
  visit(scope);
  cache.set(scope, targets);
  return targets;
}

export function assignmentNames(scope: ts.Node): Set<string> {
  return new Set([...assignmentTargets(scope)].map(target => target.text));
}

function varBindings(scope: ts.Node) {
  const cached = scopeVarBindings.get(scope);
  if (cached) return cached;
  const bindings = new Map<string, ts.VariableDeclaration>();
  const visit = (node: ts.Node) => {
    if (node !== scope && (ts.isFunctionLike(node) || ts.isClassLike(node))) return;
    if (ts.isVariableDeclarationList(node) && !(node.flags & ts.NodeFlags.BlockScoped)) {
      for (const declaration of node.declarations) {
        for (const name of bindingNames(declaration.name)) bindings.set(name, declaration);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(scope);
  scopeVarBindings.set(scope, bindings);
  return bindings;
}

export function lexicalBinding(module: ModuleRecords, reference: ts.Identifier): ts.Node | null | undefined {
  const name = reference.text;
  const matches = (declaration: ts.ParameterDeclaration | ts.VariableDeclaration | undefined) => declaration?.name && bindingNames(declaration.name).includes(name);
  for (let scope = reference.parent; scope; scope = scope.parent) {
    if (ts.isFunctionLike(scope)) {
      if ((ts.isFunctionDeclaration(scope) || ts.isFunctionExpression(scope)) && scope.name?.text === name) return scope;
      const parameter = scope.parameters.find(matches);
      if (parameter) return parameter;
    }
    if (ts.isCatchClause(scope) && matches(scope.variableDeclaration)) return scope.variableDeclaration;
    if ((ts.isForStatement(scope) || ts.isForInStatement(scope) || ts.isForOfStatement(scope)) &&
        scope.initializer && ts.isVariableDeclarationList(scope.initializer)) {
      const declaration = scope.initializer.declarations.find(matches);
      if (declaration) return declaration;
    }
    const statements = ts.isCaseBlock(scope) ? scope.clauses.flatMap((clause) => [...clause.statements]) : ts.isBlock(scope) || ts.isModuleBlock(scope) || ts.isSourceFile(scope) ? scope.statements : undefined;
    for (const statement of statements ?? []) {
      if (!declaredNames(statement).includes(name)) continue;
      return ts.isVariableStatement(statement) ? statement.declarationList.declarations.find(matches) : statement;
    }
    if (ts.isFunctionLike(scope) || scope === module.sourceFile) {
      // A var in a sibling block still shadows imports and outer constants.
      const variable = varBindings(scope).get(name);
      if (variable) return variable;
    }
  }
  return null;
}

export function immutableInitializer(binding: ts.Node | null | undefined, reference: ts.Identifier, sourceFile: ts.SourceFile): ts.Expression | undefined {
  return binding && ts.isVariableDeclaration(binding) && ts.isIdentifier(binding.name) &&
    ts.isVariableDeclarationList(binding.parent) && Boolean(binding.parent.flags & ts.NodeFlags.Const) &&
    ts.isVariableStatement(binding.parent.parent) && binding.end <= reference.getStart(sourceFile)
    ? binding.initializer : undefined;
}

export function bindingWritten(module: ModuleRecords, scope: ts.Node, binding: ts.Node, name: string): boolean {
  return [...assignmentTargets(scope, true)].some(target => target.text === name && lexicalBinding(module, target) === binding);
}
