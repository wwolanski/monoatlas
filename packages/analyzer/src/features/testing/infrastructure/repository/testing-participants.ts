import fs from "node:fs";
import { isBuiltin } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { minimatch } from "minimatch";
import ts from "typescript";

interface OwnerReference {
  kind?: string; applicationId?: string; packageId?: string; technicalId?: string;
}
interface Edge {
  path: string; specifier?: string | null; status?: string; host?: string | null;
  fromWorkspaceId?: string | null; toOwner?: OwnerReference | null;
}
interface Suite {
  id: string; owner: string; cwd?: string;
  files: { include: readonly string[]; exclude: readonly string[] };
}
interface System {
  owners: readonly { owner: string; root: string; sourceRoots?: readonly string[]; testRoot?: string | null }[];
  suites: readonly Suite[];
}
interface ScenarioFile { path: string; owner?: string | null; level?: string | null; assignedSuites?: readonly string[] }
interface Inspection {
  root: string; system: System; files?: readonly ScenarioFile[]; graph?: { edges?: readonly Edge[] } | null;
}
interface Observation {
  file: string; owner: string; kind: "mock" | "real";
  evidence: { kind: "mock-call"; line: number; specifier: string } | { kind: "workspace-process-entrypoint"; line: number };
}
interface Limitation { capability: "participant-topology"; path: string; unknown?: boolean; reason: string; line?: number; column?: number }
type Bindings = ReturnType<typeof imports>;

const slash = (value: string) => value.split(path.sep).join("/");
const inside = (parent: string, child: string) => parent === "." || parent === child || child.startsWith(`${parent}/`);
const literal = (node: ts.Node | undefined) => node && ts.isStringLiteralLike(node) ? node.text : null;
function ownerReference(owner: OwnerReference | null | undefined) {
  if (owner?.applicationId) return `application:${owner.applicationId}`;
  if (owner?.packageId) return `package:${owner.packageId}`;
  if (owner?.technicalId) return `technical:${owner.technicalId}`;
  return null;
}

function imports(sourceFile: ts.SourceFile) {
  const mocks = new Map<string, ts.ImportDeclaration>();
  const childProcessCalls = new Map<string, { statement: ts.ImportDeclaration; command: string }>();
  const fileUrlConversions = new Map<string, ts.ImportDeclaration>();
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    const module = statement.moduleSpecifier.text;
    const clause = statement.importClause;
    const bindings = clause?.namedBindings;
    if (module === "vitest" && bindings && ts.isNamedImports(bindings)) {
      for (const element of bindings.elements) if ((element.propertyName?.text ?? element.name.text) === "vi") mocks.set(element.name.text, statement);
    }
    if (["node:child_process", "child_process"].includes(module) && bindings && ts.isNamedImports(bindings)) {
      for (const element of bindings.elements) {
        const imported = element.propertyName?.text ?? element.name.text;
        if (["spawn", "spawnSync", "execFile", "execFileSync", "fork"].includes(imported)) {
          childProcessCalls.set(element.name.text, { statement, command: imported });
        }
      }
    }
    if (module === "node:url" && bindings && ts.isNamedImports(bindings)) {
      for (const element of bindings.elements) if ((element.propertyName?.text ?? element.name.text) === "fileURLToPath") {
        fileUrlConversions.set(element.name.text, statement);
      }
    }
  }
  return { mocks, childProcessCalls, fileUrlConversions };
}

function ownerForTarget(system: System, target: string) {
  const normalized = slash(target);
  return system.owners.filter((owner) => [...(owner.sourceRoots ?? []), owner.testRoot].filter((item): item is string => !!item)
    .some((sourceRoot) => inside(sourceRoot, normalized)))
    .sort((left, right) => right.root.length - left.root.length)[0] ?? null;
}

function bindsName(binding: ts.BindingName, name: string): boolean {
  if (ts.isIdentifier(binding)) return binding.text === name;
  return binding.elements.some((element) => ts.isBindingElement(element) && bindsName(element.name, name));
}

function localDeclaration(reference: ts.Node, name: string) {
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

function staticEntrypointValue(node: ts.Node | undefined, source: ts.SourceFile, bindings: Bindings, root: string, file: string, seen = new Set<string>()): string | null {
  if (!node) return null;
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
  if (!ts.isCallExpression(node) || !ts.isIdentifier(node.expression)) return null;
  const fileUrlImport = bindings.fileUrlConversions.get(node.expression.text);
  if (!fileUrlImport || localDeclaration(node.expression, node.expression.text) !== fileUrlImport ||
      node.arguments.length !== 1 || !ts.isNewExpression(node.arguments[0])) return null;
  const url = node.arguments[0];
  if (!ts.isIdentifier(url.expression) || url.expression.text !== "URL" || localDeclaration(url.expression, "URL") || url.arguments?.length !== 2 ||
      literal(url.arguments[0]) === null || url.arguments[1].getText(source) !== "import.meta.url") return null;
  try {
    const importer = pathToFileURL(path.resolve(root, file));
    return fileURLToPath(new URL(literal(url.arguments[0])!, importer));
  } catch { return null; }
}

function workspaceEntrypoint(system: System, suite: Suite | undefined, root: string, file: ScenarioFile, source: ts.SourceFile,
  bindings: Bindings, command: string, args: readonly ts.Expression[], options: ts.Expression | undefined) {
  let target = null;
  if (command === "fork") target = staticEntrypointValue(args[0], source, bindings, root, file.path);
  else if (args[1] && ts.isArrayLiteralExpression(args[1])) {
    const executable = args[0];
    const receiver = executable && ts.isPropertyAccessExpression(executable) && executable.name.text === "execPath"
      ? executable.expression : null;
    const processNode = receiver && (ts.isIdentifier(receiver)
      ? receiver.text === "process" && !localDeclaration(receiver, "process")
      : ts.isPropertyAccessExpression(receiver) && receiver.name.text === "process" &&
        ts.isIdentifier(receiver.expression) && receiver.expression.text === "globalThis" &&
        !localDeclaration(receiver.expression, "globalThis"));
    if (!processNode && literal(executable) !== "node") return null;
    const [first, afterSeparator] = args[1].elements;
    const hasSeparator = literal(first) === "--";
    target = staticEntrypointValue(hasSeparator ? afterSeparator : first, source, bindings, root, file.path);
    if (!target || (!hasSeparator && target.startsWith("-")) || !/\.[cm]?[jt]sx?$/i.test(target)) return null;
  }
  if (!target) return null;
  let cwd = null;
  if (!path.isAbsolute(target) && options) {
    if (!ts.isObjectLiteralExpression(options)) return null;
    for (const property of options.properties) {
      if (ts.isSpreadAssignment(property)) return null;
      if (property.name && ts.isComputedPropertyName(property.name)) return null;
      const propertyName = property.name && (ts.isIdentifier(property.name) || ts.isStringLiteralLike(property.name))
        ? property.name.text : null;
      if (propertyName !== "cwd") continue;
      if (!ts.isPropertyAssignment(property)) return null;
      cwd = literal(property.initializer);
      if (cwd === null) return null;
    }
  }
  if (cwd === "") return null;
  const suiteRoot = path.resolve(root, suite?.cwd ?? ".");
  const base = cwd === null ? suiteRoot : path.resolve(suiteRoot, cwd);
  const targetPath = path.resolve(base, target);
  const repoTarget = slash(path.relative(root, targetPath));
  const owner = ownerForTarget(system, repoTarget);
  if (!owner) return null;
  return owner.owner.startsWith("application:") ? { owner: owner.owner } : { harness: true };
}

/** Recognize only literal mock targets, literal workspace process entrypoints and explicit unknown fetch URLs. */
export function inspectTestingParticipants({ root, system, files = [], graph }: Inspection = { root: ".", system: { owners: [], suites: [] } }): { observations: Observation[]; limitations: Limitation[]; capability: string; } {
  const observations: Observation[] = [];
  const limitations: Limitation[] = [];
  const edgesByFile = new Map<string, Edge[]>();
  const resolvedEdgesBySpecifier = new Map<string, Edge[]>();
  for (const edge of graph?.edges ?? []) {
    if (!edgesByFile.has(edge.path)) edgesByFile.set(edge.path, []);
    edgesByFile.get(edge.path)!.push(edge);
    if (edge.status !== "resolved" || !edge.specifier || !ownerReference(edge.toOwner)) continue;
    const candidates = resolvedEdgesBySpecifier.get(edge.specifier) ?? [];
    candidates.push(edge);
    resolvedEdgesBySpecifier.set(edge.specifier, candidates);
  }
  for (const file of files) {
    if (!(file.level === "integration" || file.level === "e2e")) continue;
    let source: ts.SourceFile | null;
    try { source = ts.createSourceFile(file.path, fs.readFileSync(path.resolve(root, file.path), "utf8"), ts.ScriptTarget.Latest, true); }
    catch { source = null; }
    if (!source) {
      limitations.push({ capability: "participant-topology", path: file.path, unknown: true, reason: "Test source could not be read for participant fact recognition." });
      continue;
    }
    if ((source as ts.SourceFile & { parseDiagnostics: ts.Diagnostic[] }).parseDiagnostics.length) {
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
    const { assignedSuites } = file;
    const assignedSuite = assignedSuites?.length === 1 ? system.suites.find(({ id }) => id === assignedSuites[0]) : null;
    const activeSuite = assignedSuite ?? suite;
    const unknownCall = (node: ts.CallExpression, reason: string) => {
      const { line, character } = source.getLineAndCharacterOfPosition(node.getStart(source));
      limitations.push({ capability: "participant-topology", path: file.path, unknown: true,
        line: line + 1, column: character + 1, reason });
    };
    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node)) {
        const expression = node.expression;
        const mockImport = ts.isPropertyAccessExpression(expression) && ts.isIdentifier(expression.expression)
          ? bindings.mocks.get(expression.expression.text) : null;
        if (mockImport && ts.isPropertyAccessExpression(expression) && ts.isIdentifier(expression.expression) &&
            localDeclaration(expression.expression, expression.expression.text) === mockImport &&
            ["mock", "doMock"].includes(expression.name.text)) {
          const argument = node.arguments[0];
          const specifier = literal(argument) ?? (argument && ts.isCallExpression(argument) &&
            argument.expression.kind === ts.SyntaxKind.ImportKeyword ? literal(argument.arguments[0]) : null);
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
            else if (!owner && !isBuiltin(specifier) && !edges.some((edge) => edge.specifier === specifier && edge.status === "builtin"))
              unknownCall(node, `Mock target ${JSON.stringify(specifier)} does not resolve to one known business-unit owner.`);
          } else unknownCall(node, "A mock call has no statically attributable module target.");
        }
        const childProcessImport = ts.isIdentifier(expression) ? bindings.childProcessCalls.get(expression.text) : null;
        if (childProcessImport && ts.isIdentifier(expression) && localDeclaration(expression, expression.text) === childProcessImport.statement) {
          const optionsIndex = childProcessImport.command === "fork" && node.arguments[1] &&
            !ts.isArrayLiteralExpression(node.arguments[1]) ? 1 : 2;
          const observedOwner = workspaceEntrypoint(system, activeSuite, root, file, source, bindings,
            childProcessImport.command, node.arguments, node.arguments[optionsIndex]);
          if (observedOwner?.owner) observations.push({ file: file.path, owner: observedOwner.owner, kind: "real",
            evidence: { kind: "workspace-process-entrypoint", line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1 } });
          else if (!observedOwner?.harness)
            unknownCall(node, "A recognized child-process API has no statically attributable workspace entrypoint.");
        }
        if (ts.isIdentifier(expression) && expression.text === "fetch" && !localDeclaration(expression, "fetch") &&
            node.arguments.length && literal(node.arguments[0]) === null) {
          unknownCall(node, "A dynamic URL prevents identifying the runtime participant for fetch. Check where the harness obtains the endpoint.");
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
