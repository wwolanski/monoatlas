import path from "node:path";

import ts from "typescript";

interface Site { path: string; symbol: string; line?: number; column?: number }
interface Edge { path: string; specifier: string | null; target: string | null; sourceTarget?: string | null; testOnly?: boolean }
interface Options {
  root: string;
  definitionFiles: readonly string[];
  productionFiles: readonly string[];
  engine: "zustand" | "react" | "custom";
  importEdges?: readonly Edge[];
  project?: StateRealizationProject;
}
interface Definition { site: Site; consumers: Site[] }

interface ProjectOptions { root: string; files: readonly string[]; importEdges?: readonly Edge[] }

interface StateRealizationProject {
  readonly root: string;
  readonly files: ReadonlySet<string>;
  readonly program: ts.Program;
  readonly checker: ts.TypeChecker;
  readonly sourceFor: (file: string, unresolved: string[]) => ts.SourceFile | undefined;
}

/** A compiler project is shared only by observations in one workspace check. */
export function createStateRealizationProject(options: ProjectOptions): StateRealizationProject {
  const root = path.resolve(options.root);
  const absolute = (file: string) => path.resolve(root, file);
  const relative = (file: string) => path.relative(root, file).split(path.sep).join("/");
  const files = new Set(options.files.map(absolute));
  const compilerOptions: ts.CompilerOptions = { allowJs: true, jsx: ts.JsxEmit.Preserve, module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler, target: ts.ScriptTarget.Latest, noLib: true, types: [] };
  const edgesBySource = Map.groupBy((options.importEdges ?? []).filter(({ testOnly }) => !testOnly), ({ path }) => absolute(path));
  const host = ts.createCompilerHost(compilerOptions);
  host.resolveModuleNames = (names, containingFile) => names.map((name) => {
    const edge = edgesBySource.get(containingFile)?.find(({ specifier }) => specifier === name);
    const target = edge?.sourceTarget ?? edge?.target;
    if (target) return { resolvedFileName: absolute(target), extension: /\.tsx$/.test(target) ? ts.Extension.Tsx : /\.jsx$/.test(target) ? ts.Extension.Jsx : /\.js$/.test(target) ? ts.Extension.Js : ts.Extension.Ts };
    return ts.resolveModuleName(name, containingFile, compilerOptions, host).resolvedModule;
  });
  const program = ts.createProgram([...files], compilerOptions, host);
  const checker = program.getTypeChecker();
  const parseErrors = new Map<string, string>();
  const sourceFor = (file: string, unresolved: string[]) => {
    const source = program.getSourceFile(file);
    if (!source) {
      unresolved.push(`Cannot read state source ${relative(file)}.`);
      return;
    }
    if (!parseErrors.has(file)) {
      const error = program.getSyntacticDiagnostics(source)[0];
      parseErrors.set(file, error ? ts.flattenDiagnosticMessageText(error.messageText, " ") : "");
    }
    const error = parseErrors.get(file);
    if (!error) return source;
    unresolved.push(`Cannot parse state source ${relative(file)}: ${error}`);
  };
  return { root, files, program, checker, sourceFor };
}

function createStateObservation(options: Options) {
  const root = path.resolve(options.root);
  const absolute = (file: string) => path.resolve(root, file);
  const relative = (file: string) => path.relative(root, file).split(path.sep).join("/");
  const definitionPaths = new Set(options.definitionFiles.map(absolute));
  const productionPaths = new Set(options.productionFiles.map(absolute));
  const files = [...new Set([...definitionPaths, ...productionPaths])];
  const project = options.project;
  if (project && (project.root !== root || files.some((file) => !project.files.has(file)))) {
    throw new Error("Shared state project does not cover the requested root and source inventory.");
  }
  const { program, checker, sourceFor } = project ?? createStateRealizationProject({ root, files, importEdges: options.importEdges });
  const definitions: Definition[] = [];
  const unresolvedDefinitions: string[] = [];
  const unresolvedUses: string[] = [];
  const identities = new Map<ts.Symbol, Definition>();
  const factories = new Map<ts.Symbol, Definition>();
  const canonical = (symbol: ts.Symbol | undefined): ts.Symbol | undefined => {
    if (!symbol) return undefined;
    if (symbol.flags & ts.SymbolFlags.Alias) {
      const target = checker.getAliasedSymbol(symbol);
      return target.name === "unknown" ? symbol : target;
    }
    return symbol;
  };
  const symbolAt = (node: ts.Node) => canonical(checker.getSymbolAtLocation(node));
  const site = (node: ts.Node, name: string): Site => {
    const source = node.getSourceFile();
    const position = source.getLineAndCharacterOfPosition(node.getStart(source));
    return { path: relative(source.fileName), symbol: name, line: position.line + 1, column: position.character + 1 };
  };
  const unwrap = (node: ts.Expression): ts.Expression => {
    while (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isTypeAssertionExpression(node) || ts.isNonNullExpression(node) || ts.isSatisfiesExpression(node)) node = node.expression;
    return node;
  };
  const importName = (node: ts.Expression, packages: readonly string[], names: readonly string[]): boolean => {
    node = unwrap(node);
    const symbol = checker.getSymbolAtLocation(ts.isPropertyAccessExpression(node) ? node.expression : node);
    for (const declaration of symbol?.declarations ?? []) {
      const imp = ts.isImportSpecifier(declaration) ? declaration.parent.parent.parent : undefined;
      if (imp && ts.isImportDeclaration(imp) && !imp.importClause?.isTypeOnly && ts.isStringLiteral(imp.moduleSpecifier) && packages.includes(imp.moduleSpecifier.text)) {
        if (ts.isImportSpecifier(declaration) && !declaration.isTypeOnly) return names.includes((declaration.propertyName ?? declaration.name).text);
      }
      if (ts.isNamespaceImport(declaration) && !declaration.parent.isTypeOnly && ts.isImportDeclaration(declaration.parent.parent) && ts.isStringLiteral(declaration.parent.parent.moduleSpecifier) && packages.includes(declaration.parent.parent.moduleSpecifier.text) && ts.isPropertyAccessExpression(node)) return names.includes(node.name.text);
    }
    return false;
  };
  const callNamed = (node: ts.Expression, packages: readonly string[], names: readonly string[]): boolean => {
    node = unwrap(node);
    if (!ts.isCallExpression(node)) return false;
    return importName(node.expression, packages, names) || (ts.isCallExpression(node.expression) && importName(node.expression.expression, packages, names));
  };
  const hasStateBody = (node: ts.Node): boolean => {
    let found = false;
    const visit = (child: ts.Node) => {
      if (ts.isObjectLiteralExpression(child) && child.properties.length > 0) found = true;
      if (!found) ts.forEachChild(child, visit);
    };
    visit(node);
    return found;
  };
  const hasStateReturn = (node: ts.Node): boolean => {
    let found = false;
    const visit = (child: ts.Node): void => {
      if (child !== node && ts.isFunctionLike(child)) return;
      if (ts.isReturnStatement(child) && child.expression && hasStateBody(child.expression)) found = true;
      if (!found) ts.forEachChild(child, visit);
    };
    visit(node);
    return found;
  };
  const isDefinition = (node: ts.Expression): boolean => {
    node = unwrap(node);
    if (options.engine === "zustand") {
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "assign" &&
          ts.isIdentifier(node.expression.expression) && node.expression.expression.text === "Object" &&
          !(symbolAt(node.expression.expression)?.declarations ?? []).some((declaration) => !declaration.getSourceFile().isDeclarationFile)) {
        return !!node.arguments[0] && isDefinition(node.arguments[0]);
      }
      if (!callNamed(node, ["zustand", "zustand/vanilla"], ["create", "createStore"]) || !ts.isCallExpression(node)) return false;
      return node.arguments.some((argument) => {
        if (hasStateBody(argument)) return true;
        if (!ts.isArrowFunction(argument) && !ts.isFunctionExpression(argument)) return false;
        const body = argument.body;
        return !ts.isBlock(body) && ts.isCallExpression(unwrap(body));
      });
    }
    if (options.engine === "react") return callNamed(node, ["react"], ["createContext"]);
    if (ts.isObjectLiteralExpression(node)) {
      const methods = new Set(node.properties.map((property) => property.name && (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name)) ? property.name.text : ""));
      return methods.has("subscribe") && (methods.has("getState") || methods.has("getSnapshot"));
    }
    return false;
  };
  return { options, root, absolute, relative, definitionPaths, productionPaths, program, checker, sourceFor,
    definitions, unresolvedDefinitions, unresolvedUses, identities, factories, canonical, symbolAt, site, unwrap, callNamed, isDefinition, hasStateReturn };
}
type Observation = ReturnType<typeof createStateObservation>;

// A typed initializer and reducer in the owned role establish a state model
// independently of whether a runtime or consumer currently exists.
function collectTypedReactState(context: Observation, source: ts.SourceFile): void {
  const { symbolAt, unwrap, identities, definitions, site } = context;
  const typeSymbol = (type: ts.TypeNode | undefined) => type && ts.isTypeReferenceNode(type) ? symbolAt(type.typeName) : undefined;
  const initializers = source.statements.flatMap((statement) => ts.isVariableStatement(statement) && (statement.declarationList.flags & ts.NodeFlags.Const)
    ? [...statement.declarationList.declarations].filter((declaration) => ts.isIdentifier(declaration.name) && declaration.initializer &&
      ts.isObjectLiteralExpression(unwrap(declaration.initializer)) && (unwrap(declaration.initializer) as ts.ObjectLiteralExpression).properties.length > 0 && typeSymbol(declaration.type)) : []);
  for (const statement of source.statements) {
    if (!ts.isFunctionDeclaration(statement) || !statement.name || !statement.body || statement.parameters.length < 2) continue;
    const [state, action] = statement.parameters;
    const stateType = typeSymbol(state.type);
    if (!stateType || typeSymbol(statement.type) !== stateType || !ts.isIdentifier(state.name) || !ts.isIdentifier(action.name)) continue;
    const stateSymbol = symbolAt(state.name);
    const actionSymbol = symbolAt(action.name);
    let updatesState = false;
    let readsAction = false;
    const visit = (node: ts.Node): void => {
      if (node !== statement.body && ts.isFunctionLike(node)) return;
      if (ts.isSpreadAssignment(node) && ts.isIdentifier(node.expression) && symbolAt(node.expression) === stateSymbol) {
        let parent: ts.Node | undefined = node.parent;
        while (parent && parent !== statement.body && !ts.isReturnStatement(parent)) parent = parent.parent;
        if (parent && ts.isReturnStatement(parent)) updatesState = true;
      }
      if (ts.isIdentifier(node) && symbolAt(node) === actionSymbol) readsAction = true;
      ts.forEachChild(node, visit);
    };
    visit(statement.body);
    if (!updatesState || !readsAction) continue;
    const matched = initializers.filter((declaration) => typeSymbol(declaration.type) === stateType);
    if (!matched.length) continue;
    for (const name of [statement.name, ...matched.map((declaration) => declaration.name).filter(ts.isIdentifier)]) {
      const symbol = symbolAt(name);
      if (!symbol || identities.has(symbol)) continue;
      const definition = { site: site(name, name.text), consumers: [] };
      definitions.push(definition);
      identities.set(symbol, definition);
    }
  }
}

function collectStateDefinitions(context: Observation): void {
  const { options, definitionPaths, sourceFor, unresolvedDefinitions, definitions, identities, factories, symbolAt, site, callNamed, isDefinition, hasStateReturn } = context;
  let customCandidate = false;
  for (const file of definitionPaths) {
    const source = sourceFor(file, unresolvedDefinitions);
    if (!source) continue;
    if (options.engine === "react") collectTypedReactState(context, source);
    if (options.engine === "custom" && source.statements.some((statement) => !ts.isImportDeclaration(statement) &&
        !ts.isExportDeclaration(statement) && !ts.isInterfaceDeclaration(statement) && !ts.isTypeAliasDeclaration(statement) &&
        !ts.isEmptyStatement(statement))) customCandidate = true;
    const visit = (node: ts.Node) => {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && isDefinition(node.initializer)) {
        const definition = { site: site(node.name, node.name.text), consumers: [] };
        definitions.push(definition);
        const symbol = symbolAt(node.name);
        if (symbol) identities.set(symbol, definition);
        let parent: ts.Node | undefined = node.parent;
        while (parent && !ts.isSourceFile(parent) && !ts.isFunctionLike(parent)) parent = parent.parent;
        if (parent && ts.isFunctionLike(parent) && parent.name && ts.isIdentifier(parent.name)) {
          let returned = false;
          const findReturn = (child: ts.Node) => {
            if (child !== parent && ts.isFunctionLike(child)) return;
            if (ts.isReturnStatement(child) && child.expression && ts.isIdentifier(child.expression) && symbolAt(child.expression) === symbol) returned = true;
            ts.forEachChild(child, findReturn);
          };
          ts.forEachChild(parent, findReturn);
          const owner = symbolAt(parent.name);
          if (owner && returned) factories.set(owner, definition);
        }
      }
      if (options.engine === "react" && ts.isFunctionDeclaration(node) && node.name && /^use[A-Z]/.test(node.name.text) && node.body) {
        let hasState = false;
        const check = (child: ts.Node) => {
          if (ts.isCallExpression(child) && callNamed(child, ["react"], ["useState", "useReducer"])) hasState = true;
          ts.forEachChild(child, check);
        };
        check(node.body);
        if (hasState) {
          const definition = { site: site(node.name, node.name.text), consumers: [] };
          definitions.push(definition);
          const symbol = symbolAt(node.name); if (symbol) identities.set(symbol, definition);
        }
      }
      // A role-owned initializer or transition returning state is a definition even
      // before its React runtime has a consumer.
      if (options.engine === "react" && ts.isFunctionDeclaration(node) && node.name && node.body &&
          /(?:initialState|(?:create|initial)[A-Za-z0-9_]*State|reducer|transition)$/i.test(node.name.text) && hasStateReturn(node.body) &&
          !identities.has(symbolAt(node.name)!)) {
        const definition = { site: site(node.name, node.name.text), consumers: [] };
        definitions.push(definition);
        const symbol = symbolAt(node.name); if (symbol) identities.set(symbol, definition);
      }
      // Follow both named declarations and functions stored in a named variable.
      const initializer = ts.isVariableDeclaration(node) ? node.initializer : undefined;
      const callable = ts.isFunctionDeclaration(node) ? node
        : initializer && (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer)) ? initializer : undefined;
      const name = ts.isFunctionDeclaration(node) ? node.name
        : ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) ? node.name : undefined;
      if (name && callable?.body) {
        const returns: ts.Expression[] = [];
        const collect = (child: ts.Node): void => {
          if (ts.isFunctionLike(child)) return;
          if (ts.isReturnStatement(child) && child.expression) returns.push(child.expression);
          ts.forEachChild(child, collect);
        };
        if (ts.isBlock(callable.body)) collect(callable.body);
        else returns.push(callable.body);
        if (returns.length && returns.every(isDefinition)) {
          const definition = { site: site(name, name.text), consumers: [] };
          definitions.push(definition);
          const symbol = symbolAt(name); if (symbol) factories.set(symbol, definition);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  if (customCandidate && !definitions.length) unresolvedDefinitions.push("Custom state definitions outside the recognized subscribe/getState contract are unknown.");
}

function createStateResolver(context: Observation) {
  const { checker, canonical, symbolAt, identities, factories, unwrap, callNamed } = context;
  const resolveMemoProperty = (expression: ts.PropertyAccessExpression, seen: Set<ts.Node>): Definition | undefined => {
    if (!ts.isIdentifier(expression.expression)) return undefined;
    const owner = symbolAt(expression.expression);
    for (const declaration of owner?.declarations ?? []) if (ts.isVariableDeclaration(declaration) && declaration.initializer && ts.isCallExpression(declaration.initializer) && callNamed(declaration.initializer, ["react"], ["useMemo"])) {
      const callback = declaration.initializer.arguments[0];
      if (!callback || !ts.isArrowFunction(callback)) continue;
      let value: ts.Expression | undefined = ts.isBlock(callback.body) ? undefined : unwrap(callback.body);
      if (ts.isBlock(callback.body)) {
        const returns = callback.body.statements.filter(ts.isReturnStatement);
        if (returns.length === 1 && returns[0].expression) value = unwrap(returns[0].expression);
      }
      if (!value || !ts.isObjectLiteralExpression(value)) continue;
      const property = value.properties.find((item) => item.name && (ts.isIdentifier(item.name) || ts.isStringLiteral(item.name)) && item.name.text === expression.name.text);
      if (property && ts.isPropertyAssignment(property)) return resolve(property.initializer, seen);
      if (property && ts.isShorthandPropertyAssignment(property)) {
        const target = canonical(checker.getShorthandAssignmentValueSymbol(property));
        const item = target?.declarations?.find((entry) => ts.isVariableDeclaration(entry) && entry.initializer);
        if (item && ts.isVariableDeclaration(item) && item.initializer) return resolve(item.initializer, seen);
      }
    }
    return undefined;
  };
  // Resolve aliases and factory results to their underlying definition, including local bindings.
  const resolve = (expression: ts.Expression, seen = new Set<ts.Node>()): Definition | undefined => {
    expression = unwrap(expression);
    if (seen.has(expression)) return undefined;
    seen.add(expression);
    if (ts.isIdentifier(expression)) {
      const local = checker.getSymbolAtLocation(expression);
      if ((local?.declarations ?? []).some((declaration) => ts.isImportSpecifier(declaration) &&
          (declaration.isTypeOnly || declaration.parent.parent.isTypeOnly))) return undefined;
      const symbol = symbolAt(expression);
      if (!symbol) return undefined;
      const direct = identities.get(symbol); if (direct) return direct;
      for (const declaration of symbol.declarations ?? []) if (ts.isVariableDeclaration(declaration) && declaration.initializer) {
        const result = resolve(declaration.initializer, seen); if (result) return result;
      }
      for (const declaration of symbol.declarations ?? []) if (ts.isBindingElement(declaration) && ts.isArrayBindingPattern(declaration.parent) && declaration.parent.elements[0] === declaration) {
        const variable = declaration.parent.parent;
        if (!ts.isVariableDeclaration(variable) || !variable.initializer || !ts.isCallExpression(variable.initializer) ||
            !callNamed(variable.initializer, ["react"], ["useState"])) continue;
        const initial = variable.initializer.arguments[0];
        if (!initial) continue;
        const value = ts.isArrowFunction(initial) && !ts.isBlock(initial.body) ? initial.body : initial;
        if (ts.isIdentifier(value)) {
          const local = checker.getSymbolAtLocation(value);
          const typeOnly = local?.declarations?.some((item) => ts.isImportSpecifier(item) && (item.isTypeOnly || item.parent.parent.isTypeOnly));
          const factory = !typeOnly && symbolAt(value);
          if (factory && factories.has(factory)) return factories.get(factory);
        }
        const result = resolve(value, seen);
        if (result) return result;
      }
    }
    if (ts.isPropertyAccessExpression(expression)) {
      const result = resolveMemoProperty(expression, seen);
      if (result) return result;
    }
    if (ts.isCallExpression(expression)) {
      const factory = symbolAt(expression.expression);
      if (factory && factories.has(factory)) return factories.get(factory);
    }
    return undefined;
  };
  const reactStateValue = (node: ts.Node, seen = new Set<ts.Node>()): boolean => {
    if (seen.has(node)) return false;
    seen.add(node);
    if (ts.isCallExpression(node) && callNamed(node, ["react"], ["useState", "useReducer"])) return true;
    if (ts.isIdentifier(node)) {
      const symbol = symbolAt(node);
      for (const declaration of symbol?.declarations ?? []) {
        if (ts.isVariableDeclaration(declaration) && declaration.initializer && reactStateValue(declaration.initializer, seen)) return true;
        if (ts.isBindingElement(declaration)) {
          const variable = declaration.parent.parent;
          if (ts.isVariableDeclaration(variable) && variable.initializer && reactStateValue(variable.initializer, seen)) return true;
        }
      }
    }
    return ts.forEachChild(node, (child) => reactStateValue(child, seen) || undefined) === true;
  };
  // Trace only arguments to React state hooks, and then the resulting binding
  // into a provider value. A shared context name alone does not establish that
  // a provider belongs to this role's state.
  const reactSources = (node: ts.Node, seen = new Set<ts.Node>()): Set<Definition> => {
    const found = new Set<Definition>();
    const visit = (child: ts.Node, inHook = false): void => {
      if (seen.has(child)) return;
      seen.add(child);
      if (ts.isCallExpression(child) && callNamed(child, ["react"], ["useState", "useReducer"])) {
        for (const argument of child.arguments) visit(argument, true);
        return;
      }
      if (ts.isIdentifier(child)) {
        const shorthand = ts.isShorthandPropertyAssignment(child.parent) && child.parent.name === child
          ? checker.getShorthandAssignmentValueSymbol(child.parent) : undefined;
        const symbol = canonical(shorthand) ?? symbolAt(child);
        const definition = symbol && identities.get(symbol);
        if (inHook && definition) found.add(definition);
        if (!inHook) for (const declaration of symbol?.declarations ?? []) {
          if (ts.isVariableDeclaration(declaration) && declaration.initializer) visit(declaration.initializer);
          if (ts.isBindingElement(declaration)) {
            const variable = declaration.parent.parent;
            if (ts.isVariableDeclaration(variable) && variable.initializer) visit(variable.initializer);
          }
        }
      }
      ts.forEachChild(child, (nested) => visit(nested, inHook));
    };
    visit(node);
    return found;
  };
  return { resolve, reactStateValue, reactSources };
}
type StateResolver = ReturnType<typeof createStateResolver>;

function collectStateProviders(context: Observation, resolver: StateResolver) {
  const { options, productionPaths, program, checker, symbolAt, canonical, unwrap, callNamed, factories } = context;
  const { resolve, reactStateValue, reactSources } = resolver;
  const contexts = new Map<ts.Symbol, Set<Definition>>();
  const contextFields = new Map<ts.Symbol, Map<string, Set<Definition>>>();
  const incompleteContexts = new Set<ts.Symbol>();
  const providedContexts = new Set<Definition>();
  if (options.engine === "react") for (const file of productionPaths) {
    const source = program.getSourceFile(file);
    if (!source) continue;
    const visit = (node: ts.Node) => {
      if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && ts.isPropertyAccessExpression(node.tagName) && node.tagName.name.text === "Provider") {
        const definition = resolve(node.tagName.expression);
        const value = node.attributes.properties.find((item) => ts.isJsxAttribute(item) && item.name.getText(source) === "value");
        if (value && ts.isJsxAttribute(value) && value.initializer && ts.isJsxExpression(value.initializer) && value.initializer.expression) {
          if (definition && reactStateValue(value.initializer.expression)) providedContexts.add(definition);
          const context = symbolAt(node.tagName.expression);
          if (context) {
            const linked = contexts.get(context) ?? new Set<Definition>();
            for (const source of reactSources(value.initializer.expression)) linked.add(source);
            contexts.set(context, linked);
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  const valueSymbolAt = (node: ts.Node): ts.Symbol | undefined => {
    const symbol = ts.isIdentifier(node) && ts.isShorthandPropertyAssignment(node.parent) && node.parent.name === node
      ? checker.getShorthandAssignmentValueSymbol(node.parent) : checker.getSymbolAtLocation(node);
    if (symbol?.declarations?.some((declaration) =>
      ts.isImportSpecifier(declaration) && (declaration.isTypeOnly || declaration.parent.parent.isTypeOnly) ||
      ts.isNamespaceImport(declaration) && declaration.parent.isTypeOnly ||
      ts.isImportClause(declaration) && declaration.isTypeOnly)) return undefined;
    return canonical(symbol);
  };
  const constantDeclaration = (declaration: ts.VariableDeclaration) =>
    ts.isVariableDeclarationList(declaration.parent) && Boolean(declaration.parent.flags & ts.NodeFlags.Const);
  const zustandProviderValue = (expression: ts.Expression, seen = new Set<ts.Node>()): Definition | undefined => {
    expression = unwrap(expression);
    if (seen.has(expression) || seen.size >= 32 || !ts.isIdentifier(expression)) return undefined;
    seen.add(expression);
    const symbol = valueSymbolAt(expression);
    for (const declaration of symbol?.declarations ?? []) {
      if (ts.isVariableDeclaration(declaration) && constantDeclaration(declaration) && declaration.initializer) {
        const found = zustandProviderValue(declaration.initializer, seen);
        if (found) return found;
      }
      if (!ts.isBindingElement(declaration) || !ts.isArrayBindingPattern(declaration.parent) || declaration.parent.elements[0] !== declaration) continue;
      const variable = declaration.parent.parent;
      if (!ts.isVariableDeclaration(variable) || !constantDeclaration(variable) || !variable.initializer ||
        !ts.isCallExpression(variable.initializer) || !callNamed(variable.initializer, ["react"], ["useState"]) || variable.initializer.arguments.length !== 1) continue;
      const argument = unwrap(variable.initializer.arguments[0]);
      if (ts.isIdentifier(argument)) {
        const factory = valueSymbolAt(argument);
        if (factory && factories.has(factory)) return factories.get(factory);
      }
      if (ts.isArrowFunction(argument) && argument.parameters.length === 0 && !ts.isBlock(argument.body)) return resolve(argument.body);
    }
    return undefined;
  };
  const isContextSymbol = (symbol: ts.Symbol) => symbol.declarations?.some((declaration) =>
    ts.isVariableDeclaration(declaration) && declaration.initializer && callNamed(declaration.initializer, ["react"], ["createContext"])) === true;
  const memoObject = (expression: ts.Expression): ts.ObjectLiteralExpression | undefined => {
    expression = unwrap(expression);
    if (!ts.isIdentifier(expression)) return undefined;
    const symbol = valueSymbolAt(expression);
    for (const declaration of symbol?.declarations ?? []) {
      if (!ts.isVariableDeclaration(declaration) || !constantDeclaration(declaration) || !declaration.initializer ||
          !ts.isCallExpression(declaration.initializer) || !callNamed(declaration.initializer, ["react"], ["useMemo"])) continue;
      const callback = declaration.initializer.arguments[0];
      if (!callback || !ts.isArrowFunction(callback) || ts.isBlock(callback.body)) continue;
      const value = unwrap(callback.body);
      if (ts.isObjectLiteralExpression(value)) return value;
    }
    return undefined;
  };
  if (options.engine === "zustand") for (const file of productionPaths) {
    const source = program.getSourceFile(file);
    if (!source) continue;
    const visit = (node: ts.Node): void => {
      if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && ts.isPropertyAccessExpression(node.tagName) && node.tagName.name.text === "Provider") {
        const context = valueSymbolAt(node.tagName.expression);
        if (context && isContextSymbol(context)) {
          const attributes = node.attributes.properties.filter((item) => ts.isJsxAttribute(item) && item.name.getText(source) === "value");
          const value = attributes[0];
          const expression = value && ts.isJsxAttribute(value) && value.initializer && ts.isJsxExpression(value.initializer) ? value.initializer.expression : undefined;
          const definition = expression && zustandProviderValue(expression);
          const object = expression && memoObject(expression);
          if (object && !object.properties.some(ts.isSpreadAssignment)) {
            const fields = contextFields.get(context) ?? new Map<string, Set<Definition>>();
            const previous = new Set(fields.keys());
            const found = new Set<string>();
            const names = new Set<string>();
            for (const property of object.properties) {
              if (!property.name || !(ts.isIdentifier(property.name) || ts.isStringLiteral(property.name))) { incompleteContexts.add(context); continue; }
              const name = property.name.text;
              if (names.has(name)) incompleteContexts.add(context);
              names.add(name);
              const field = ts.isShorthandPropertyAssignment(property) ? property.name : ts.isPropertyAssignment(property) ? property.initializer : undefined;
              const owner = field && zustandProviderValue(field);
              if (owner) { const linked = fields.get(name) ?? new Set<Definition>(); linked.add(owner); fields.set(name, linked); found.add(name); }
            }
            if (!found.size || contexts.has(context) || (contextFields.has(context) && (previous.size !== found.size || [...previous].some((name) => !found.has(name))))) incompleteContexts.add(context);
            contextFields.set(context, fields);
          }
          if ((!definition && !object) || (object && object.properties.some(ts.isSpreadAssignment)) || attributes.length !== 1 || node.attributes.properties.some(ts.isJsxSpreadAttribute)) incompleteContexts.add(context);
          else {
            if (definition) {
              if (contextFields.has(context)) incompleteContexts.add(context);
              const linked = contexts.get(context) ?? new Set<Definition>();
              linked.add(definition);
              contexts.set(context, linked);
            }
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  const subscriptionContext = (expression: ts.Expression, seen = new Set<ts.Node>()): { context: ts.Symbol; field?: string } | undefined => {
    expression = unwrap(expression);
    if (seen.has(expression) || seen.size >= 32) return undefined;
    seen.add(expression);
    if (ts.isPropertyAccessExpression(expression)) {
      const target = subscriptionContext(expression.expression, seen);
      return target && !target.field ? { context: target.context, field: expression.name.text } : undefined;
    }
    if (ts.isCallExpression(expression) && callNamed(expression, ["react"], ["useContext"]) && expression.arguments.length === 1) {
      const context = valueSymbolAt(expression.arguments[0]);
      return context && { context };
    }
    if (ts.isIdentifier(expression)) {
      const symbol = valueSymbolAt(expression);
      for (const declaration of symbol?.declarations ?? []) if (productionPaths.has(path.resolve(declaration.getSourceFile().fileName)) &&
        ts.isVariableDeclaration(declaration) && constantDeclaration(declaration) && declaration.initializer) {
        const context = subscriptionContext(declaration.initializer, seen);
        if (context) return context;
      }
    }
    if (!ts.isCallExpression(expression) || expression.arguments.length || !ts.isIdentifier(expression.expression)) return undefined;
    const symbol = valueSymbolAt(expression.expression);
    for (const declaration of symbol?.declarations ?? []) {
      if (!productionPaths.has(path.resolve(declaration.getSourceFile().fileName)) || !ts.isFunctionDeclaration(declaration) || declaration.parameters.length || !declaration.body) continue;
      const statements = declaration.body.statements;
      const last = statements.at(-1);
      if (!last || !ts.isReturnStatement(last) || !last.expression) continue;
      const guarded = statements.slice(0, -1).every((statement) => ts.isVariableStatement(statement) && Boolean(statement.declarationList.flags & ts.NodeFlags.Const) ||
        ts.isIfStatement(statement) && !statement.elseStatement && (ts.isThrowStatement(statement.thenStatement) ||
          ts.isBlock(statement.thenStatement) && statement.thenStatement.statements.length === 1 && ts.isThrowStatement(statement.thenStatement.statements[0])));
      if (guarded) return subscriptionContext(last.expression, seen);
    }
    return undefined;
  };
  return { contexts, contextFields, incompleteContexts, providedContexts, subscriptionContext };
}
type StateProviders = ReturnType<typeof collectStateProviders>;

function collectStateUses(context: Observation, resolver: StateResolver, providers: StateProviders): void {
  const { options, productionPaths, sourceFor, unresolvedUses, relative, symbolAt, site, callNamed } = context;
  const { resolve } = resolver;
  const { contexts, contextFields, incompleteContexts, providedContexts, subscriptionContext } = providers;
  for (const file of productionPaths) {
    const source = sourceFor(file, unresolvedUses);
    if (!source) continue;
    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node)) {
        let definition: Definition | undefined;
        const name = node.expression.getText(source);
        if (ts.isPropertyAccessExpression(node.expression) && ["getState", "getSnapshot", "subscribe", "setState"].includes(node.expression.name.text)) definition = resolve(node.expression.expression);
        else if (options.engine === "zustand") definition = resolve(node.expression);
        else if (options.engine === "react" && callNamed(node, ["react"], ["useContext"]) && node.arguments[0]) definition = resolve(node.arguments[0]);
        else if (options.engine === "react") definition = resolve(node.expression);
        if (options.engine === "react" && callNamed(node, ["react"], ["useContext"]) && node.arguments[0]) {
          const context = symbolAt(node.arguments[0]);
          for (const linked of (context && contexts.get(context)) || []) {
            const consumer = site(node, name);
            if (!linked.consumers.some((item) => item.path === consumer.path && item.line === consumer.line && item.column === consumer.column)) linked.consumers.push(consumer);
          }
        }
        if (options.engine === "zustand" && callNamed(node, ["zustand", "zustand/react"], ["useStore"]) && node.arguments[0]) {
          const target = subscriptionContext(node.arguments[0]);
          const context = target?.context;
          const linked = context && (target.field ? contextFields.get(context)?.get(target.field) : contexts.get(context));
          if (context && linked?.size === 1 && !incompleteContexts.has(context)) {
            const owner = [...linked][0];
            const consumer = site(node, name);
            if (!owner.consumers.some((item) => item.path === consumer.path && item.line === consumer.line && item.column === consumer.column)) owner.consumers.push(consumer);
          } else if (context && (linked?.size || incompleteContexts.has(context))) {
            unresolvedUses.push(`Cannot determine a unique Zustand provider for context in ${relative(file)}.`);
          }
        }
        if (definition && (options.engine !== "react" || providedContexts.has(definition) || /^use[A-Z]/.test(definition.site.symbol))) {
          const consumer = site(node, name);
          if (!definition.consumers.some((item) => item.path === consumer.path && item.line === consumer.line && item.column === consumer.column)) definition.consumers.push(consumer);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
}

/** Recognize bounded state definitions and operations on their actual values. */
export function observeStateRealization(options: Options): {
  definitions: Definition[]; unresolvedDefinitions: string[]; unresolvedUses: string[];
} {
  const context = createStateObservation(options);
  collectStateDefinitions(context);
  const resolver = createStateResolver(context);
  const providers = collectStateProviders(context, resolver);
  collectStateUses(context, resolver, providers);
  return { definitions: context.definitions, unresolvedDefinitions: context.unresolvedDefinitions, unresolvedUses: context.unresolvedUses };
}
