import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { minimatch } from "minimatch";
import ts from "typescript";

const slash = (value) => value.split(path.sep).join("/");
const inside = (parent, child) => parent === "." || parent === child || child.startsWith(`${parent}/`);
const literal = (node) => ts.isStringLiteralLike(node) ? node.text : null;
function ownerReference(owner) {
  if (owner?.applicationId) return `application:${owner.applicationId}`;
  if (owner?.packageId) return `package:${owner.packageId}`;
  if (owner?.technicalId) return `technical:${owner.technicalId}`;
  return null;
}

function imports(sourceFile) {
  const mocks = new Set();
  const childProcessCalls = new Set();
  const fileUrlConversions = new Set();
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    const module = statement.moduleSpecifier.text;
    const clause = statement.importClause;
    const bindings = clause?.namedBindings;
    if (module === "vitest" && bindings && ts.isNamedImports(bindings)) {
      for (const element of bindings.elements) if ((element.propertyName?.text ?? element.name.text) === "vi") mocks.add(element.name.text);
    }
    if (["node:child_process", "child_process"].includes(module) && bindings && ts.isNamedImports(bindings)) {
      for (const element of bindings.elements) {
        const imported = element.propertyName?.text ?? element.name.text;
        if (["spawn", "spawnSync", "execFile", "execFileSync", "fork"].includes(imported)) childProcessCalls.add(element.name.text);
      }
    }
    if (module === "node:url" && bindings && ts.isNamedImports(bindings)) {
      for (const element of bindings.elements) if ((element.propertyName?.text ?? element.name.text) === "fileURLToPath") {
        fileUrlConversions.add(element.name.text);
      }
    }
  }
  return { mocks, childProcessCalls, fileUrlConversions };
}

function ownerForTarget(system, target) {
  const normalized = slash(target);
  return system.owners.filter((owner) => [...(owner.sourceRoots ?? []), owner.testRoot].filter(Boolean)
    .some((sourceRoot) => inside(sourceRoot, normalized)))
    .sort((left, right) => right.root.length - left.root.length)[0] ?? null;
}

function bindsName(binding, name) {
  if (ts.isIdentifier(binding)) return binding.text === name;
  return binding.elements.some((element) => ts.isBindingElement(element) && bindsName(element.name, name));
}

function localDeclaration(reference, name) {
  for (let scope = reference.parent; scope; scope = scope.parent) {
    if (ts.isFunctionLike(scope) && scope.parameters.some((parameter) => bindsName(parameter.name, name))) return scope;
    if (ts.isCatchClause(scope) && scope.variableDeclaration && bindsName(scope.variableDeclaration.name, name)) return scope;
    if ((ts.isForStatement(scope) || ts.isForInStatement(scope) || ts.isForOfStatement(scope)) &&
        scope.initializer && ts.isVariableDeclarationList(scope.initializer) &&
        scope.initializer.declarations.some((declaration) => bindsName(declaration.name, name))) return scope;
    if (!ts.isBlock(scope) && !ts.isSourceFile(scope)) continue;
    for (const statement of scope.statements) {
      if (ts.isVariableStatement(statement)) {
        const declaration = statement.declarationList.declarations.find((item) => bindsName(item.name, name));
        if (declaration) return declaration;
      } else if ((ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) && statement.name?.text === name) {
        return statement;
      } else if (ts.isImportDeclaration(statement)) {
        const clause = statement.importClause;
        const imports = clause?.namedBindings;
        if (clause?.name?.text === name || imports && (ts.isNamespaceImport(imports) ? imports.name.text === name
          : imports.elements.some((element) => element.name.text === name))) return statement;
      }
    }
  }
  return null;
}

function staticEntrypointValue(node, source, bindings, root, file, seen = new Set()) {
  const direct = literal(node);
  if (direct !== null) return direct;
  if (ts.isIdentifier(node) && !seen.has(node.text)) {
    const declaration = localDeclaration(node, node.text);
    if (declaration && ts.isVariableDeclaration(declaration) && ts.isIdentifier(declaration.name) &&
        ts.isVariableDeclarationList(declaration.parent) && (declaration.parent.flags & ts.NodeFlags.Const) !== 0 &&
        declaration.initializer && declaration.end < node.getStart(source)) {
      return staticEntrypointValue(declaration.initializer, source, bindings, root, file, new Set(seen).add(node.text));
    }
    return null;
  }
  if (!ts.isCallExpression(node) || !ts.isIdentifier(node.expression) || !bindings.fileUrlConversions.has(node.expression.text) ||
      !ts.isImportDeclaration(localDeclaration(node.expression, node.expression.text) ?? node.expression) ||
      node.arguments.length !== 1 || !ts.isNewExpression(node.arguments[0])) return null;
  const url = node.arguments[0];
  if (!ts.isIdentifier(url.expression) || url.expression.text !== "URL" || localDeclaration(url.expression, "URL") || url.arguments?.length !== 2 ||
      literal(url.arguments[0]) === null || url.arguments[1].getText(source) !== "import.meta.url") return null;
  try {
    const importer = pathToFileURL(path.resolve(root, file));
    return fileURLToPath(new URL(literal(url.arguments[0]), importer));
  } catch { return null; }
}

function workspaceEntrypoint(system, suite, root, file, source, bindings, command, args, options) {
  let target = null;
  if (command === "fork") target = staticEntrypointValue(args[0], source, bindings, root, file.path);
  else if (args[1] && ts.isArrayLiteralExpression(args[1])) {
    const entries = args[1].elements.map((entry) => staticEntrypointValue(entry, source, bindings, root, file.path));
    target = entries.find((entry) => entry && /\.[cm]?[jt]sx?$/i.test(entry)) ?? null;
  }
  if (!target) return null;
  const cwdProperty = options && ts.isObjectLiteralExpression(options)
    ? options.properties.find((property) => ts.isPropertyAssignment(property) && property.name.getText() === "cwd") : null;
  const cwd = cwdProperty && ts.isPropertyAssignment(cwdProperty) ? literal(cwdProperty.initializer) : null;
  const base = cwd ? path.resolve(root, cwd) : path.resolve(root, suite?.cwd ?? ".");
  const repoTarget = slash(path.relative(root, path.resolve(base, target)));
  const owner = ownerForTarget(system, repoTarget);
  if (!owner) return null;
  return owner.owner.startsWith("application:") ? { owner: owner.owner } : { harness: true };
}

/** Recognize only literal mock targets, literal workspace process entrypoints and explicit unknown fetch URLs. */
export function inspectTestingParticipants({ root, system, files = [], graph } = {}) {
  const observations = [];
  const limitations = [];
  const edgesByFile = new Map();
  const resolvedEdgesBySpecifier = new Map();
  for (const edge of graph?.edges ?? []) {
    if (!edgesByFile.has(edge.path)) edgesByFile.set(edge.path, []);
    edgesByFile.get(edge.path).push(edge);
    if (edge.status !== "resolved" || !edge.specifier || !ownerReference(edge.toOwner)) continue;
    const candidates = resolvedEdgesBySpecifier.get(edge.specifier) ?? [];
    candidates.push(edge);
    resolvedEdgesBySpecifier.set(edge.specifier, candidates);
  }
  for (const file of files) {
    if (!(file.level === "integration" || file.level === "e2e")) continue;
    let source;
    try { source = ts.createSourceFile(file.path, fs.readFileSync(path.resolve(root, file.path), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX); }
    catch { source = null; }
    if (!source) {
      limitations.push({ capability: "participant-topology", path: file.path, unknown: true, reason: "Test source could not be read for participant fact recognition." });
      continue;
    }
    if (source.parseDiagnostics.length) {
      limitations.push({ capability: "participant-topology", path: file.path, unknown: true, reason: "Test source has parse errors; participant facts are unavailable." });
      continue;
    }
    const bindings = imports(source);
    const edges = edgesByFile.get(file.path) ?? [];
    const resolverContexts = new Set(edges.filter((edge) => edge.fromWorkspaceId && edge.host)
      .map((edge) => JSON.stringify([edge.fromWorkspaceId, edge.host])));
    const suite = system.suites.find((entry) => entry.owner === file.owner && entry.files.include.some((pattern) => {
      return minimatch(file.path, pattern, { dot: true }) &&
        !entry.files.exclude.some((excluded) => minimatch(file.path, excluded, { dot: true }));
    }));
    const assignedSuite = file.assignedSuites?.length === 1 ? system.suites.find(({ id }) => id === file.assignedSuites[0]) : null;
    const activeSuite = assignedSuite ?? suite;
    const visit = (node) => {
      if (ts.isCallExpression(node)) {
        const expression = node.expression;
        if (ts.isPropertyAccessExpression(expression) && ts.isIdentifier(expression.expression) && bindings.mocks.has(expression.expression.text) &&
            ["mock", "doMock"].includes(expression.name.text)) {
          const specifier = literal(node.arguments[0]);
          if (specifier !== null) {
            const localMatches = edges.filter((edge) => edge.specifier === specifier && edge.status === "resolved" && ownerReference(edge.toOwner));
            const knownOwners = localMatches.length
              ? new Set(localMatches.map((edge) => ownerReference(edge.toOwner)))
              : new Set((resolvedEdgesBySpecifier.get(specifier) ?? [])
                .filter((edge) => resolverContexts.has(JSON.stringify([edge.fromWorkspaceId, edge.host])))
                .map((edge) => ownerReference(edge.toOwner)));
            const owner = knownOwners.size === 1 ? [...knownOwners][0] : null;
            if (owner && owner !== file.owner) observations.push({ file: file.path, owner, kind: "mock",
              evidence: { kind: "mock-call", line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1, specifier } });
            else if (!owner) limitations.push({ capability: "participant-topology", path: file.path,
              unknown: true,
              reason: `Mock target ${JSON.stringify(specifier)} does not resolve to one known business-unit owner.` });
          }
        }
        if (ts.isIdentifier(expression) && bindings.childProcessCalls.has(expression.text)) {
          const observedOwner = workspaceEntrypoint(system, activeSuite, root, file, source, bindings,
            expression.text, node.arguments, node.arguments[2]);
          if (observedOwner?.owner) observations.push({ file: file.path, owner: observedOwner.owner, kind: "real",
            evidence: { kind: "workspace-process-entrypoint", line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1 } });
          else if (!observedOwner?.harness) limitations.push({ capability: "participant-topology", path: file.path, unknown: true,
            reason: "A recognized child-process API has no statically attributable workspace entrypoint." });
        }
        if (ts.isIdentifier(expression) && expression.text === "fetch" && node.arguments.length && literal(node.arguments[0]) === null) {
          limitations.push({ capability: "participant-topology", path: file.path,
            unknown: true,
            reason: "A fetch call uses a dynamic URL; its runtime participant owner cannot be established." });
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    if (!observations.some((fact) => fact.file === file.path) && !limitations.some((item) => item.path === file.path)) {
      limitations.push({ capability: "participant-topology", path: file.path,
        reason: "No recognized harness or runtime participant fact was found; declared scenario targets are not treated as observations." });
    }
  }
  return { observations, limitations, capability: limitations.length ? "partial" : "observed" };
}
