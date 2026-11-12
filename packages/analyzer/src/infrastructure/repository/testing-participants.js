import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { minimatch } from "minimatch";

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
  }
  return { mocks, childProcessCalls };
}

function ownerForTarget(system, target) {
  const normalized = slash(target);
  return system.owners.filter((owner) => owner.sourceRoots.some((sourceRoot) => inside(sourceRoot, normalized)))
    .sort((left, right) => right.root.length - left.root.length)[0] ?? null;
}

function workspaceEntrypoint(system, suite, root, command, args, options) {
  let target = null;
  if (command === "fork") target = literal(args[0]);
  else if (args[1] && ts.isArrayLiteralExpression(args[1])) {
    const entries = args[1].elements.map(literal);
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
  for (const edge of graph?.edges ?? []) {
    if (!edgesByFile.has(edge.path)) edgesByFile.set(edge.path, []);
    edgesByFile.get(edge.path).push(edge);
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
            const matches = edges.filter((edge) => edge.specifier === specifier && ownerReference(edge.toOwner));
            if (matches.length === 1) observations.push({ file: file.path, owner: ownerReference(matches[0].toOwner), kind: "mock",
              evidence: { kind: "mock-call", line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1, specifier } });
            else limitations.push({ capability: "participant-topology", path: file.path,
              unknown: true,
              reason: `Mock target ${JSON.stringify(specifier)} does not resolve to one known business-unit owner.` });
          }
        }
        if (ts.isIdentifier(expression) && bindings.childProcessCalls.has(expression.text)) {
          const observedOwner = workspaceEntrypoint(system, activeSuite, root, expression.text, node.arguments, node.arguments[2]);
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
