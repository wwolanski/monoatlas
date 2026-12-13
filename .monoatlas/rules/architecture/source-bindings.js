import fs from "node:fs";
import ts from "typescript";

// The adapter keeps only names and edges. Retaining full ASTs for all packages
// here would duplicate the TypeScript project's memory during self-check.
function loadedNames(call) {
  let expression = call;
  while (ts.isAwaitExpression(expression.parent) || ts.isParenthesizedExpression(expression.parent)) expression = expression.parent;
  const parent = expression.parent;
  if (ts.isPropertyAccessExpression(parent)) return [parent.name.text];
  if (ts.isVariableDeclaration(parent) && ts.isObjectBindingPattern(parent.name)) {
    return parent.name.elements.map((binding) => binding.dotDotDotToken ? "*" : (binding.propertyName ?? binding.name).text);
  }
  return ["*"];
}

// Bind only files importing Node's module API. This local program follows
// variable initializers without resolving dependencies or loading libraries.
// Matching declarations, rather than spellings, keeps shadowed helpers local.
function nodeLoaders(source) {
  const imported = new Map();
  const isModule = (literal) => literal && ts.isStringLiteralLike(literal) && ["node:module", "module"].includes(literal.text);
  for (const statement of source.statements) {
    if (ts.isImportEqualsDeclaration(statement) && !statement.isTypeOnly &&
        ts.isExternalModuleReference(statement.moduleReference) && isModule(statement.moduleReference.expression)) {
      imported.set(statement, "module");
    }
    if (!ts.isImportDeclaration(statement) || !isModule(statement.moduleSpecifier)) continue;
    const clause = statement.importClause;
    if (!clause || clause.isTypeOnly) continue;
    if (clause.name) imported.set(clause, "module");
    const named = clause.namedBindings;
    if (named && ts.isNamespaceImport(named)) imported.set(named, "module");
    for (const item of named?.elements ?? []) {
      if (item.isTypeOnly) continue;
      const name = (item.propertyName ?? item.name).text;
      if (name === "createRequire") imported.set(item, "factory");
      if (name === "default" || name === "Module") imported.set(item, "module");
    }
  }
  if (!imported.size && !/\b(?:require|import)\s*\(\s*["'`](?:node:)?module["'`]/.test(source.text)) return () => false;
  const options = { allowJs: true, noResolve: true, noLib: true, types: [], noEmit: true };
  const host = ts.createCompilerHost(options);
  host.getSourceFile = (name) => name === source.fileName ? source : undefined;
  const checker = ts.createProgram([source.fileName], options, host).getTypeChecker();
  function member(base, key, seen) {
    if (kind(base, seen) !== "module") return null;
    if (key === "createRequire") return "factory";
    return key === "Module" || key === "default" ? "module" : null;
  }
  function kind(expression, seen = new Set()) {
    if (ts.isParenthesizedExpression(expression) || ts.isAsExpression(expression) ||
        ts.isNonNullExpression(expression) || ts.isSatisfiesExpression(expression)) return kind(expression.expression, seen);
    if (ts.isAwaitExpression(expression) && ts.isCallExpression(expression.expression) &&
        expression.expression.expression.kind === ts.SyntaxKind.ImportKeyword && isModule(expression.expression.arguments[0])) return "module";
    if (ts.isCallExpression(expression) && ts.isIdentifier(expression.expression) &&
        expression.expression.text === "require" && isModule(expression.arguments[0])) return "module";
    if (ts.isCallExpression(expression)) return kind(expression.expression, seen) === "factory" ? "loader" : null;
    if (ts.isPropertyAccessExpression(expression)) return member(expression.expression, expression.name.text, seen);
    if (ts.isElementAccessExpression(expression) && ts.isStringLiteralLike(expression.argumentExpression)) {
      return member(expression.expression, expression.argumentExpression.text, seen);
    }
    if (!ts.isIdentifier(expression)) return null;
    const declaration = checker.getSymbolAtLocation(expression)?.declarations?.[0];
    if (!declaration || seen.has(declaration)) return null;
    if (ts.isVariableDeclaration(declaration) && declaration.initializer) {
      return kind(declaration.initializer, seen.add(declaration));
    }
    if (ts.isBindingElement(declaration) && ts.isObjectBindingPattern(declaration.parent) && !declaration.dotDotDotToken) {
      const variable = declaration.parent.parent;
      const key = declaration.propertyName ?? declaration.name;
      if (!ts.isVariableDeclaration(variable) || !variable.initializer) return null;
      if (ts.isComputedPropertyName(key) && !ts.isStringLiteralLike(key.expression)) return null;
      return member(variable.initializer, ts.isComputedPropertyName(key) ? key.expression.text : key.text, seen.add(declaration));
    }
    return imported.get(declaration);
  }
  return (expression) => kind(expression) === "loader";
}

export function parseSource(file) {
  const source = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  const isNodeLoader = nodeLoaders(source);
  const imports = [];
  const computed = [];
  let workerLaunch = false;
  const bindings = new Map();
  const exports = new Map();
  const declarations = new Set();
  const duplicates = new Set();
  const expose = (name, value) => {
    if (exports.has(name)) duplicates.add(name);
    exports.set(name, value);
  };
  const visit = (node) => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      const specifier = node.moduleSpecifier?.text;
      const clause = node.importClause?.namedBindings ?? node.exportClause;
      const typeOnly = Boolean(node.isTypeOnly || node.importClause?.isTypeOnly || source.isDeclarationFile);
      const names = [];
      const add = (name, alias, erased) => {
        const binding = { specifier, name, typeOnly: typeOnly || erased };
        names.push(binding);
        if (ts.isExportDeclaration(node)) expose(alias, binding);
        else bindings.set(alias, binding);
      };
      if (node.importClause?.name) add("default", node.importClause.name.text, false);
      if (clause?.elements) {
        for (const element of clause.elements) add((element.propertyName ?? element.name).text, element.name.text, element.isTypeOnly);
      } else if (clause || ts.isExportDeclaration(node)) add("*", clause?.name?.text ?? "*", false);
      // With verbatimModuleSyntax, inline type-only specifiers still emit an
      // empty import/export, and evaluating the target can have side effects.
      if (specifier) imports.push({ specifier, names, typeOnly });
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteral(node.argument.literal)) {
      let qualifier = node.qualifier;
      while (qualifier && ts.isQualifiedName(qualifier)) qualifier = qualifier.left;
      imports.push({ specifier: node.argument.literal.text, typeOnly: true, names: [{ name: qualifier?.text ?? "*", typeOnly: true }] });
    } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      imports.push({ specifier: node.moduleReference.expression.text, typeOnly: node.isTypeOnly, names: [{ name: "*", typeOnly: node.isTypeOnly }] });
    } else if (ts.isNewExpression(node) && /^(?:(?:globalThis|window|self)\.)?(?:Worker|SharedWorker)$/.test(node.expression.getText(source))) {
      workerLaunch = true;
    } else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        node.expression.getText(source) === "require" || isNodeLoader(node.expression))) {
      if (node.arguments[0] && ts.isStringLiteralLike(node.arguments[0])) {
        imports.push({
          specifier: node.arguments[0].text,
          typeOnly: false,
          dynamic: node.expression.kind === ts.SyntaxKind.ImportKeyword,
          names: loadedNames(node).map((name) => ({ name, typeOnly: false })),
        });
      } else computed.push(node.getText(source));
    }
    for (const comment of node.jsDoc ?? []) visit(comment);
    ts.forEachChild(node, visit);
  };
  visit(source);
  for (const statement of source.statements) {
    if (ts.isExportAssignment(statement) || statement.modifiers?.some(({ kind }) => kind === ts.SyntaxKind.DefaultKeyword)) {
      expose("default", { defined: true });
      continue;
    }
    const names = ts.isVariableStatement(statement) ? statement.declarationList.declarations.map(({ name }) => name.text) : [statement.name?.text];
    for (const name of names.filter(Boolean)) {
      declarations.add(name);
      if (statement.modifiers?.some(({ kind }) => kind === ts.SyntaxKind.ExportKeyword)) exports.set(name, { defined: true });
    }
  }
  for (const [name, binding] of exports) {
    if (!binding.defined && !binding.specifier) {
      exports.set(name, bindings.get(binding.name) ?? { defined: declarations.has(binding.name) });
    }
  }
  const thinFacade = source.isDeclarationFile || source.statements.length > 0 && duplicates.size === 0 &&
    source.statements.every((statement) => ts.isExportDeclaration(statement) && statement.moduleSpecifier &&
      statement.exportClause && ts.isNamedExports(statement.exportClause) && statement.exportClause.elements.length > 0);
  return { imports, exports, thinFacade, computed, duplicates, workerLaunch };
}
