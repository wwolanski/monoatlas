import fs from "node:fs";
import path from "node:path";

import ts from "typescript";

import { serverModuleBoundaryPaths } from "#src/features/architecture/domain/server-architecture.js";

const slash = (value) => value.split(path.sep).join("/");
const unwrap = (node) => {
  while (node && (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isTypeAssertionExpression(node) ||
    ts.isNonNullExpression(node) || ts.isSatisfiesExpression(node))) node = node.expression;
  return node;
};

function parseFile(root, file) {
  try {
    const text = fs.readFileSync(path.resolve(root, file), "utf8");
    const extension = path.extname(file).toLowerCase();
    const kind = extension === ".tsx" ? ts.ScriptKind.TSX : [".ts", ".mts", ".cts"].includes(extension) ? ts.ScriptKind.TS : ts.ScriptKind.JS;
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
    return (source.parseDiagnostics ?? []).length ? null : source;
  } catch {
    return null;
  }
}

function importedBindings(source, file, expectedTargets) {
  const bindings = new Map();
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

function exportedFunction(source, name) {
  return source.statements.find((statement) => ts.isFunctionDeclaration(statement) && statement.name?.text === name &&
    statement.modifiers?.some(({ kind }) => kind === ts.SyntaxKind.ExportKeyword)) ?? null;
}

function returnedAdapter(source, exportedName, importedName) {
  const declaration = exportedFunction(source, exportedName);
  if (!declaration?.body) return false;
  let matched = false;
  const visit = (node) => {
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

function notesRepositoryFact(root, compositionFile, applicationFile, unit, application) {
  const source = parseFile(root, compositionFile);
  const applicationSource = parseFile(root, applicationFile);
  if (!source || !applicationSource) return null;
  const boundaries = serverModuleBoundaryPaths(application.architecture, unit.id, unit.path);
  const adapterDirectory = path.posix.relative(unit.path,
    boundaries.adaptersOut ?? boundaries.adapters);
  const targets = new Map([
    ["createMemoryNotesRepository", new Set(["in-memory-notes-repository.ts", "in-memory-notes-repository-adapter.ts"]
      .map((name) => `${unit.path}/${adapterDirectory}/${name}`))],
    ["createPostgresNotesRepository", new Set(["postgres-notes-repository.ts", "postgres-notes-repository-adapter.ts"]
      .map((name) => `${unit.path}/${adapterDirectory}/${name}`))],
  ]);
  const imports = importedBindings(source, compositionFile, targets);
  const memory = [...imports].some(([local, imported]) => imported === "createMemoryNotesRepository" &&
    returnedAdapter(source, "createMemoryNotesRepository", local));
  const postgres = [...imports].some(([local, imported]) => imported === "createPostgresNotesRepository" &&
    returnedAdapter(source, "createPostgresNotesRepository", local));
  if (!memory) return null;
  const publicEntry = `${unit.path}/${application.architecture.entries.public}`;
  const appImports = importedBindings(applicationSource, applicationFile, new Map([
    ["createMemoryNotesRepository", publicEntry], ["createPostgresNotesRepository", publicEntry],
  ]));
  const appFactory = application.architecture.fastify?.entry?.export;
  const buildApp = exportedFunction(applicationSource, appFactory);
  if (!buildApp?.body) return null;
  let selection = null;
  for (const statement of buildApp.body.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (!ts.isIdentifier(declaration.name) || declaration.name.text !== "repository" || !declaration.initializer) continue;
      const initializer = unwrap(declaration.initializer);
      if (!ts.isBinaryExpression(initializer) || initializer.operatorToken.kind !== ts.SyntaxKind.QuestionQuestionToken ||
          !ts.isPropertyAccessExpression(unwrap(initializer.left)) || unwrap(initializer.left).expression.getText(applicationSource) !== "options" ||
          unwrap(initializer.left).name.text !== "repository") return null;
      const fallback = unwrap(initializer.right);
      let selectedCall = null;
      if (ts.isCallExpression(fallback) && ts.isIdentifier(fallback.expression) && fallback.arguments.length === 0) {
        selectedCall = fallback;
      } else if (ts.isCallExpression(fallback) && fallback.arguments.length === 0 && ts.isParenthesizedExpression(fallback.expression)) {
        const factory = unwrap(fallback.expression);
        if (ts.isArrowFunction(factory) && ts.isBlock(factory.body)) {
          for (const inner of factory.body.statements) {
            if (!ts.isReturnStatement(inner) || !inner.expression) continue;
            const returned = unwrap(inner.expression);
            if (!ts.isCallExpression(returned) || !ts.isIdentifier(returned.expression) || returned.arguments.length !== 1) continue;
            const argument = unwrap(returned.arguments[0]);
            if (!ts.isObjectLiteralExpression(argument) || !argument.properties.some((property) =>
              ts.isPropertyAssignment(property) && property.name.getText(applicationSource) === "connectionString" &&
              ts.isIdentifier(unwrap(property.initializer)) && unwrap(property.initializer).text === "databaseUrl")) continue;
            selectedCall = returned;
          }
        }
      }
      if (!selectedCall || !ts.isIdentifier(selectedCall.expression)) return null;
      const imported = appImports.get(selectedCall.expression.text);
      if (!["createMemoryNotesRepository", "createPostgresNotesRepository"].includes(imported)) return null;
      if (imported === "createPostgresNotesRepository" && !postgres || imported === "createMemoryNotesRepository" && !memory) return null;
      selection = { storage: imported === "createPostgresNotesRepository" ? "postgres" : "memory",
        path: applicationFile, line: applicationSource.getLineAndCharacterOfPosition(selectedCall.getStart(applicationSource)).line + 1 };
    }
  }
  return selection;
}

function inventoryCompositionFact(root, file, unit, application) {
  const source = parseFile(root, file);
  if (!source) return null;
  const boundaries = serverModuleBoundaryPaths(application.architecture, unit.id, unit.path);
  const adapterDirectory = path.posix.relative(unit.path,
    boundaries.adaptersOut ?? boundaries.adapters);
  const targets = new Map([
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

  const callsOn = (statements, instance) => statements.flatMap((statement) => {
    if (!ts.isExpressionStatement(statement)) return [];
    const expression = unwrap(ts.isAwaitExpression(statement.expression) ? statement.expression.expression : statement.expression);
    return ts.isCallExpression(expression) && ts.isPropertyAccessExpression(expression.expression) &&
      expression.expression.name.text === "register" && ts.isIdentifier(expression.expression.expression) &&
      expression.expression.expression.text === instance ? [expression] : [];
  });
  const usesStockReader = (node) => {
    let matched = false;
    const visit = (child) => {
      if (ts.isPropertyAccessExpression(child) && child.name.text === "getAvailableStock" &&
          ts.isIdentifier(child.expression) && child.expression.text === "stock") matched = true;
      if (!matched) ts.forEachChild(child, visit);
    };
    visit(node);
    return matched;
  };
  const hasOption = (options, name, valid) => ts.isObjectLiteralExpression(options) && options.properties.some((property) => {
    if (ts.isShorthandPropertyAssignment(property)) return property.name.text === name && valid(property.name);
    return ts.isPropertyAssignment(property) && property.name.getText(source) === name && valid(property.initializer);
  });
  const hasRegistrationPair = (statements, instance) => {
    const calls = callsOn(statements, instance);
    const availability = calls.some((call) => ts.isIdentifier(call.arguments[0]) && call.arguments[0].text === availabilityPlugin &&
      usesStockReader(call.arguments[1] ?? call));
    const reservation = calls.some((call) => ts.isIdentifier(call.arguments[0]) && call.arguments[0].text === reservationPlugin &&
      hasOption(call.arguments[1], "reserve", (value) => ts.isIdentifier(unwrap(value)) && unwrap(value).text === "reserve"));
    return availability && reservation;
  };

  let recognized = false;
  let line;
  for (const statement of source.statements) {
    if (!ts.isFunctionDeclaration(statement) || !statement.body ||
        !statement.modifiers?.some(({ kind }) => kind === ts.SyntaxKind.DefaultKeyword)) continue;
    const stockDeclaration = statement.body.statements.flatMap((item) => ts.isVariableStatement(item) ?
      [...item.declarationList.declarations] : []).find((declaration) => ts.isIdentifier(declaration.name) &&
        declaration.name.text === "stock" && declaration.initializer && ts.isCallExpression(unwrap(declaration.initializer)) &&
        ts.isIdentifier(unwrap(declaration.initializer).expression) && unwrap(declaration.initializer).expression.text === adapter &&
        unwrap(declaration.initializer).arguments.length === 1 && ts.isIdentifier(unwrap(declaration.initializer).arguments[0]) &&
        unwrap(declaration.initializer).arguments[0].text === "initialStock");
    const reservationDeclaration = statement.body.statements.flatMap((item) => ts.isVariableStatement(item) ?
      [...item.declarationList.declarations] : []).find((declaration) => ts.isIdentifier(declaration.name) &&
        declaration.name.text === "reserve" && declaration.initializer && ts.isCallExpression(unwrap(declaration.initializer)) &&
        ts.isIdentifier(unwrap(declaration.initializer).expression) && unwrap(declaration.initializer).expression.text === useCase &&
        unwrap(declaration.initializer).arguments.length === 1 && stockDeclaration &&
        ts.isIdentifier(unwrap(declaration.initializer).arguments[0]) && unwrap(declaration.initializer).arguments[0].text === "stock");
    if (!stockDeclaration || !reservationDeclaration) continue;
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

/** Recognize only the generated Notes repository and Inventory composition bindings. */
export function collectServerStorageFacts({ root, files, application } = {}) {
  const fileSet = new Set((files ?? []).map((file) => typeof file === "string" ? file : file?.path).filter(Boolean));
  const facts = [];
  const unknown = [];
  for (const unit of application?.units ?? []) {
    const declared = application.architecture?.modules?.[unit.id]?.storage;
    if (declared !== "memory" && declared !== "postgres") continue;
    const notesComposition = `${unit.path}/${application.architecture.layers.composition}/repository.ts`;
    const appFactory = application.root === "." ? application.architecture.fastify?.entry?.file
      : `${application.root}/${application.architecture.fastify?.entry?.file}`;
    const inventoryComposition = `${unit.path}/${application.architecture.layers.composition}/fastify-plugin.ts`;
    const recognized = [
      fileSet.has(notesComposition) && fileSet.has(appFactory) ? notesRepositoryFact(root, notesComposition, appFactory, unit, application) : null,
      fileSet.has(inventoryComposition) ? inventoryCompositionFact(root, inventoryComposition, unit, application) : null,
    ].filter(Boolean);
    if (recognized.length === 1) facts.push({ unitId: unit.id, declared, observed: recognized[0].storage,
      path: recognized[0].path, line: recognized[0].line });
    else unknown.push({ ruleId: "SERVER-003", applicationId: application.id, unitId: unit.id,
      path: fileSet.has(inventoryComposition) ? inventoryComposition : fileSet.has(notesComposition) ? notesComposition : unit.path,
      reason: recognized.length > 1 ? "Multiple generated storage bindings are recognized." :
        "Storage is not bound through a recognized generated Notes or Inventory composition." });
  }
  return { facts, unknown };
}
