import fs from "node:fs";
import path from "node:path";

import ts from "typescript";

import type { ServerArchitectureConfig } from "#src/features/architecture/index.js";
import { serverModuleBoundaryPaths } from "#src/features/architecture/index.js";

const slash = (value: string) => value.split(path.sep).join("/");
interface Unit { id: string; path: string }
interface Application { id: string; root: string; architecture: ServerArchitectureConfig; units: readonly Unit[] }
const unwrap = (node: ts.Expression) => {
  while (node && (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isTypeAssertionExpression(node) ||
    ts.isNonNullExpression(node) || ts.isSatisfiesExpression(node))) node = node.expression;
  return node;
};

function identifierText(expression: ts.Expression) {
  const node = unwrap(expression);
  return ts.isIdentifier(node) ? node.text : undefined;
}

function parseFile(root: string, file: string) {
  try {
    const text = fs.readFileSync(path.resolve(root, file), "utf8");
    const extension = path.extname(file).toLowerCase();
    const kind = extension === ".tsx" ? ts.ScriptKind.TSX : [".ts", ".mts", ".cts"].includes(extension) ? ts.ScriptKind.TS : ts.ScriptKind.JS;
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
    return ((source as ts.SourceFile & { parseDiagnostics?: ts.Diagnostic[] }).parseDiagnostics ?? []).length ? null : source;
  } catch {
    return null;
  }
}

function importedBindings(source: ts.SourceFile, file: string, expectedTargets: Map<string, string | Set<string>>) {
  const bindings = new Map<string, string>();
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier) ||
        !statement.importClause?.namedBindings || !ts.isNamedImports(statement.importClause.namedBindings)) continue;
    const target = slash(path.posix.normalize(path.posix.join(path.posix.dirname(file), statement.moduleSpecifier.text)));
    for (const item of statement.importClause.namedBindings.elements) {
      const imported = (item.propertyName ?? item.name).text;
      const expected = expectedTargets.get(imported);
      if (expected === target || expected instanceof Set && expected.has(target)) bindings.set(item.name.text, imported);
    }
  }
  return bindings;
}

function exportedFunction(source: ts.SourceFile, name: string | undefined) {
  return source.statements.find((statement): statement is ts.FunctionDeclaration => ts.isFunctionDeclaration(statement) && statement.name?.text === name &&
    !!statement.modifiers?.some(({ kind }) => kind === ts.SyntaxKind.ExportKeyword)) ?? null;
}

function returnedAdapter(source: ts.SourceFile, exportedName: string, importedName: string) {
  const declaration = exportedFunction(source, exportedName);
  if (!declaration?.body) return false;
  let matched = false;
  const visit = (node: ts.Node) => {
    if (ts.isReturnStatement(node) && node.expression) {
      const expression = unwrap(node.expression);
      matched ||= ts.isCallExpression(expression) && ts.isIdentifier(expression.expression) &&
        expression.expression.text === importedName;
    }
    ts.forEachChild(node, visit);
  };
  visit(declaration.body);
  return matched;
}

function notesAdapterTargets(unit: Unit, application: Application) {
  const boundaries = serverModuleBoundaryPaths(application.architecture, unit.id, unit.path);
  const adapterDirectory = path.posix.relative(unit.path, boundaries.adaptersOut ?? boundaries.adapters);
  return new Map<string, string | Set<string>>([
    ["createMemoryNotesRepository", new Set(["in-memory-notes-repository.ts", "in-memory-notes-repository-adapter.ts"]
      .map((name) => `${unit.path}/${adapterDirectory}/${name}`))],
    ["createPostgresNotesRepository", new Set(["postgres-notes-repository.ts", "postgres-notes-repository-adapter.ts"]
      .map((name) => `${unit.path}/${adapterDirectory}/${name}`))],
  ]);
}

function recognizedMemoryOverride(statement: ts.ReturnStatement, body: ts.Block, imports: Map<string, string>) {
  const branch = statement.parent;
  if (!ts.isIfStatement(branch) || branch.parent !== body || branch.thenStatement !== statement || branch.elseStatement) return false;
  const condition = unwrap(branch.expression);
  if (!ts.isBinaryExpression(condition) || condition.operatorToken.kind !== ts.SyntaxKind.EqualsEqualsEqualsToken) return false;
  const left = unwrap(condition.left);
  const right = unwrap(condition.right);
  const returned = statement.expression && unwrap(statement.expression);
  return ts.isPropertyAccessExpression(left) && identifierText(left.expression) === "options" && left.name.text === "storage" &&
    ts.isStringLiteral(right) && right.text === "memory" && returned && ts.isCallExpression(returned) &&
    returned.arguments.length === 0 && imports.get(identifierText(returned.expression) ?? "") === "createMemoryNotesRepository";
}

function selectedNotesRepository(source: ts.SourceFile, statements: readonly ts.Statement[], imports: Map<string, string>) {
  const declarations = statements.flatMap((statement) => ts.isVariableStatement(statement)
    ? [...statement.declarationList.declarations] : []);
  const repository = declarations.find((declaration) => ts.isIdentifier(declaration.name) && declaration.name.text === "repository");
  if (!repository?.initializer) return null;
  const initializer = unwrap(repository.initializer);
  if (!ts.isBinaryExpression(initializer) || initializer.operatorToken.kind !== ts.SyntaxKind.QuestionQuestionToken) return null;
  const left = unwrap(initializer.left);
  if (!ts.isPropertyAccessExpression(left) || identifierText(left.expression) !== "options" || left.name.text !== "repository") return null;
  const fallback = unwrap(initializer.right);
  if (!ts.isCallExpression(fallback) || fallback.arguments.length !== 0) return null;
  let selectedCall = fallback;
  const factory = unwrap(fallback.expression);
  if (ts.isArrowFunction(factory) && ts.isBlock(factory.body)) {
    // The generated PostgreSQL fallback ends with the default adapter call.
    // Its optional memory override is an earlier conditional return.
    const terminal = factory.body.statements.at(-1);
    if (!terminal || !ts.isReturnStatement(terminal) || !terminal.expression) return null;
    const body = factory.body;
    const earlyReturns: ts.ReturnStatement[] = [];
    const visit = (node: ts.Node) => {
      if (ts.isReturnStatement(node)) {
        if (node !== terminal) earlyReturns.push(node);
      } else if (!ts.isFunctionLike(node)) ts.forEachChild(node, visit);
    };
    visit(body);
    if (earlyReturns.length > 1 || earlyReturns.some((statement) => !recognizedMemoryOverride(statement, body, imports))) return null;
    const returned = unwrap(terminal.expression);
    if (!ts.isCallExpression(returned) || returned.arguments.length !== 1) return null;
    const argument = unwrap(returned.arguments[0]);
    if (!ts.isObjectLiteralExpression(argument) || !argument.properties.some((property) =>
      ts.isPropertyAssignment(property) && property.name.getText(source) === "connectionString" &&
      identifierText(property.initializer) === "databaseUrl")) return null;
    selectedCall = returned;
  }
  const imported = imports.get(identifierText(selectedCall.expression) ?? "");
  if (imported === "createMemoryNotesRepository" && selectedCall.arguments.length === 0 ||
      imported === "createPostgresNotesRepository" && selectedCall.arguments.length === 1) {
    return { storage: imported === "createPostgresNotesRepository" ? "postgres" : "memory",
      path: source.fileName, line: source.getLineAndCharacterOfPosition(selectedCall.getStart(source)).line + 1 };
  }
  return null;
}

export function notesRepositoryFact(root: string, compositionFile: string, applicationFile: string, unit: Unit, application: Application): { storage: string; path: string; line: number } | null {
  const source = parseFile(root, compositionFile);
  const applicationSource = parseFile(root, applicationFile);
  if (!source || !applicationSource) return null;
  const imports = importedBindings(source, compositionFile, notesAdapterTargets(unit, application));
  const memory = [...imports].some(([local, imported]) => imported === "createMemoryNotesRepository" &&
    returnedAdapter(source, "createMemoryNotesRepository", local));
  const postgres = [...imports].some(([local, imported]) => imported === "createPostgresNotesRepository" &&
    returnedAdapter(source, "createPostgresNotesRepository", local));
  if (!memory) return null;
  const publicEntry = `${unit.path}/${application.architecture.entries.public}`;
  const publicTargets = new Map([["createMemoryNotesRepository", publicEntry]]);
  if (postgres) publicTargets.set("createPostgresNotesRepository", publicEntry);
  const appImports = importedBindings(applicationSource, applicationFile, publicTargets);
  const buildApp = exportedFunction(applicationSource, application.architecture.fastify?.entry?.export);
  return buildApp?.body ? selectedNotesRepository(applicationSource, buildApp.body.statements, appImports) : null;
}

function notesModuleStorageFact(root: string, file: string, unit: Unit, application: Application) {
  const source = parseFile(root, file);
  if (!source) return null;
  const imports = importedBindings(source, file, notesAdapterTargets(unit, application));
  const exported = source.statements.find(ts.isExportAssignment);
  if (!exported || exported.isExportEquals || identifierText(exported.expression) !== "registerNotesModule") return null;
  const declaration = source.statements.flatMap((statement) => ts.isVariableStatement(statement)
    ? [...statement.declarationList.declarations] : []).find((item) => ts.isIdentifier(item.name) && item.name.text === "registerNotesModule");
  if (!declaration?.initializer) return null;
  const plugin = unwrap(declaration.initializer);
  return ts.isArrowFunction(plugin) && ts.isBlock(plugin.body)
    ? selectedNotesRepository(source, plugin.body.statements, imports) : null;
}

function inventoryCompositionFact(root: string, file: string, unit: Unit, application: Application) {
  const source = parseFile(root, file);
  if (!source) return null;
  const boundaries = serverModuleBoundaryPaths(application.architecture, unit.id, unit.path);
  const adapterDirectory = path.posix.relative(unit.path,
    boundaries.adaptersOut ?? boundaries.adapters);
  const targets = new Map<string, string | Set<string>>([
    ["createInMemoryStockAdapter", new Set(["in-memory-stock.ts", "in-memory-stock-adapter.ts"]
      .map((name) => `${unit.path}/${adapterDirectory}/${name}`))],
    ["createStockReservationUseCase", `${unit.path}/${application.architecture.layers.application}/stock-reservation.ts`],
    ["stockAvailabilityPlugin", `${unit.path}/${application.architecture.layers.presentation}/http/stock-availability.ts`],
    ["stockReservationPlugin", `${unit.path}/${application.architecture.layers.presentation}/http/stock-reservation.ts`],
  ]);
  const imports = importedBindings(source, file, targets);
  const adapters = [...imports].filter(([, imported]) => imported === "createInMemoryStockAdapter").map(([local]) => local);
  const useCases = [...imports].filter(([, imported]) => imported === "createStockReservationUseCase").map(([local]) => local);
  const availabilityPlugins = [...imports].filter(([, imported]) => imported === "stockAvailabilityPlugin").map(([local]) => local);
  const reservationPlugins = [...imports].filter(([, imported]) => imported === "stockReservationPlugin").map(([local]) => local);
  if (adapters.length !== 1 || useCases.length !== 1 || availabilityPlugins.length !== 1 || reservationPlugins.length !== 1) return null;
  const adapter = adapters[0];
  const useCase = useCases[0];
  const availabilityPlugin = availabilityPlugins[0];
  const reservationPlugin = reservationPlugins[0];

  const callsOn = (statements: readonly ts.Statement[], instance: string) => statements.flatMap((statement) => {
    if (!ts.isExpressionStatement(statement)) return [];
    const expression = unwrap(ts.isAwaitExpression(statement.expression) ? statement.expression.expression : statement.expression);
    return ts.isCallExpression(expression) && ts.isPropertyAccessExpression(expression.expression) &&
      expression.expression.name.text === "register" && ts.isIdentifier(expression.expression.expression) &&
      expression.expression.expression.text === instance ? [expression] : [];
  });
  const usesStockReader = (node: ts.Node) => {
    let matched = false;
    const visit = (child: ts.Node) => {
      if (ts.isPropertyAccessExpression(child) && child.name.text === "getAvailableStock" &&
          ts.isIdentifier(child.expression) && child.expression.text === "stock") matched = true;
      if (!matched) ts.forEachChild(child, visit);
    };
    visit(node);
    return matched;
  };
  const hasOption = (options: ts.Expression, name: string, valid: (node: ts.Expression) => boolean) => ts.isObjectLiteralExpression(options) && options.properties.some((property) => {
    if (ts.isShorthandPropertyAssignment(property)) return property.name.text === name && valid(property.name);
    return ts.isPropertyAssignment(property) && property.name.getText(source) === name && valid(property.initializer);
  });
  const hasRegistrationPair = (statements: readonly ts.Statement[], instance: string) => {
    const calls = callsOn(statements, instance);
    const availability = calls.some((call) => ts.isIdentifier(call.arguments[0]) && call.arguments[0].text === availabilityPlugin &&
      usesStockReader(call.arguments[1] ?? call));
    const reservation = calls.some((call) => ts.isIdentifier(call.arguments[0]) && call.arguments[0].text === reservationPlugin &&
      hasOption(call.arguments[1], "reserve", (value) => identifierText(value) === "reserve"));
    return availability && reservation;
  };

  let recognized = false;
  let line = 1;
  for (const statement of source.statements) {
    if (!ts.isFunctionDeclaration(statement) || !statement.body ||
        !statement.modifiers?.some(({ kind }) => kind === ts.SyntaxKind.DefaultKeyword)) continue;
    const declarations = statement.body.statements.flatMap((item) =>
      ts.isVariableStatement(item) ? [...item.declarationList.declarations] : []);
    const hasFactory = (name: string, factory: string, arg: string) => declarations.some((declaration) => {
      if (!ts.isIdentifier(declaration.name) || declaration.name.text !== name || !declaration.initializer) return false;
      const call = unwrap(declaration.initializer);
      return ts.isCallExpression(call) && ts.isIdentifier(call.expression) && call.expression.text === factory &&
        call.arguments.length === 1 && ts.isIdentifier(call.arguments[0]) && call.arguments[0].text === arg;
    });
    if (!hasFactory("stock", adapter, "initialStock") || !hasFactory("reserve", useCase, "stock")) continue;
    const direct = hasRegistrationPair(statement.body.statements, statement.parameters[0]?.name?.getText(source) ?? "app");
    const scoped = callsOn(statement.body.statements, statement.parameters[0]?.name?.getText(source) ?? "app").some((call) => {
      const callback = unwrap(call.arguments[0]);
      return ts.isFunctionExpression(callback) && callback.body && callback.parameters[0]?.name?.getText(source) &&
        hasRegistrationPair(callback.body.statements, callback.parameters[0].name.getText(source));
    });
    if (direct || scoped) {
      recognized = true;
      line = source.getLineAndCharacterOfPosition(statement.getStart(source)).line + 1;
      break;
    }
  }
  return recognized ? { storage: "memory", path: file, line } : null;
}

interface StorageFacts {
  facts: { unitId: string; declared: "memory" | "postgres"; observed: string; path: string; line: number }[];
  unknown: { ruleId: string; applicationId: string; unitId: string; path: string; reason: string }[];
}

/** Recognize only the generated Notes repository and Inventory composition bindings. */
export function collectServerStorageFactsWith(useNotesRepositoryFact: typeof notesRepositoryFact, { root = process.cwd(), files, application }: { root?: string; files?: readonly (string | { path: string })[]; application?: Application } = {}): StorageFacts {
  const fileSet = new Set((files ?? []).map((file) => typeof file === "string" ? file : file?.path).filter(Boolean));
  const facts = [];
  const unknown = [];
  if (!application) return { facts: [], unknown: [] };
  for (const unit of application.units ?? []) {
    const declared = application.architecture?.modules?.[unit.id]?.storage;
    if (declared !== "memory" && declared !== "postgres") continue;
    const notesComposition = `${unit.path}/${application.architecture.layers.composition}/repository.ts`;
    const appFactory = application.root === "." ? application.architecture.fastify?.entry?.file
      : `${application.root}/${application.architecture.fastify?.entry?.file}`;
    const httpComposition = `${unit.path}/${application.architecture.layers.composition}/fastify-plugin.ts`;
    const recognized = [
      fileSet.has(notesComposition) && appFactory && fileSet.has(appFactory) ? useNotesRepositoryFact(root, notesComposition, appFactory, unit, application) : null,
      fileSet.has(httpComposition) ? notesModuleStorageFact(root, httpComposition, unit, application) : null,
      fileSet.has(httpComposition) ? inventoryCompositionFact(root, httpComposition, unit, application) : null,
    ].filter((fact) => fact != null);
    if (recognized.length === 1) facts.push({ unitId: unit.id, declared, observed: recognized[0].storage,
      path: recognized[0].path, line: recognized[0].line });
    else unknown.push({ ruleId: "SERVER-003", applicationId: application.id, unitId: unit.id,
      path: fileSet.has(httpComposition) ? httpComposition : fileSet.has(notesComposition) ? notesComposition : unit.path,
      reason: recognized.length > 1 ? "Multiple generated storage bindings are recognized." :
        "Storage is not bound through a recognized generated Notes or Inventory composition." });
  }
  return { facts, unknown };
}
