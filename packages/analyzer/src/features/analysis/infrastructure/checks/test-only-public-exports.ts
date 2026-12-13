import fs from "node:fs";
import path from "node:path";

import { minimatch } from "minimatch";
import ts from "typescript";

import { TEST_ONLY_PUBLIC_EXPORT_RULE_ID } from "#src/features/analysis/domain/provider-rules.js";
import { testOnlyConsumers, type ConsumerRole, type ExportConsumers } from "#src/features/analysis/domain/test-only-public-export.js";
import { DEFAULT_PUBLIC_ENTRYPOINTS } from "#src/features/architecture/index.js";
import type { ReferenceArchitecturePaths } from "#src/features/architecture/index.js";
import { createDiagnostic } from "#src/features/diagnostics/index.js";
import { isRuleEnabled } from "#src/features/repository/index.js";
import { classifyTestFile } from "#src/features/repository/observations.js";
import { createResolverContext } from "#src/features/repository/resolver.js";
import { resolveModuleSpecifier } from "#src/features/repository/typescript.js";
import { getRuleControl } from "#src/features/rules/controls.js";

type Exports = Map<string, ReturnType<typeof locationFor>>;
interface Settings {
  root?: string;
  paths?: ReferenceArchitecturePaths;
  testing?: object;
  alias?: string;
  resolverContext?: ReturnType<typeof createResolverContext>;
}

const SOURCE_EXTENSION = /\.(?:cjs|cts|js|jsx|mjs|mts|ts|tsx)$/i;
const ALWAYS_IGNORED_DIRECTORIES = new Set([
  ".git",
  ".monoatlas",
  ".next",
  "_context",
  "build",
  "coverage",
  "dist",
  "external_repos",
  "node_modules",
  "playwright-report",
  "test-results",
]);

function normalizeRelative(root: string, filename: string) {
  return path.relative(root, filename).replaceAll(path.sep, "/");
}

function isIgnored(root: string, filename: string, patterns: readonly string[]) {
  const relative = normalizeRelative(root, filename);
  return patterns.some((pattern) =>
    minimatch(relative, pattern, { dot: true, matchBase: false }),
  );
}

function collectSourceFiles(root: string, ignores: readonly string[]) {
  const result = [];
  const pending = [root];
  while (pending.length > 0) {
    const directory = pending.pop();
    if (!directory) continue;
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        if (
          ALWAYS_IGNORED_DIRECTORIES.has(entry.name) ||
          isIgnored(root, absolute, ignores)
        ) {
          continue;
        }
        pending.push(absolute);
      } else if (
        entry.isFile() &&
        SOURCE_EXTENSION.test(entry.name) &&
        !entry.name.endsWith(".d.ts") &&
        !isIgnored(root, absolute, ignores)
      ) {
        result.push(absolute);
      }
    }
  }
  return result;
}

function scriptKind(filename: string) {
  if (/\.tsx$/i.test(filename)) return ts.ScriptKind.TSX;
  if (/\.jsx$/i.test(filename)) return ts.ScriptKind.JSX;
  if (/\.(?:js|mjs|cjs)$/i.test(filename)) return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}

function parseSource(filename: string) {
  return ts.createSourceFile(
    filename,
    fs.readFileSync(filename, "utf8"),
    ts.ScriptTarget.Latest,
    true,
    scriptKind(filename),
  );
}

function hasModifier(node: ts.Node, kind: ts.SyntaxKind) {
  return ts.canHaveModifiers(node) && !!ts.getModifiers(node)?.some((modifier) => modifier.kind === kind);
}

function bindingNames(name: ts.BindingName, names: string[] = []) {
  if (ts.isIdentifier(name)) names.push(name.text);
  else {
    for (const element of name.elements ?? []) {
      if (ts.isBindingElement(element)) bindingNames(element.name, names);
    }
  }
  return names;
}

function declarationExportNames(statement: ts.Statement) {
  if (!hasModifier(statement, ts.SyntaxKind.ExportKeyword)) return [];
  if (hasModifier(statement, ts.SyntaxKind.DefaultKeyword)) return ["default"];
  if (ts.isVariableStatement(statement)) {
    return statement.declarationList.declarations.flatMap((declaration) =>
      bindingNames(declaration.name),
    );
  }
  const name = ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement) || ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement) || ts.isEnumDeclaration(statement) || ts.isModuleDeclaration(statement) || ts.isImportEqualsDeclaration(statement) ? statement.name : undefined;
  return name && ts.isIdentifier(name)
    ? [name.text]
    : [];
}

function locationFor(sourceFile: ts.SourceFile, node: ts.Node) {
  const position = sourceFile.getLineAndCharacterOfPosition(
    node.getStart(sourceFile),
  );
  return { line: position.line + 1, column: position.character + 1 };
}

function collectEntrypointExports(filename: string, settings: Settings, visited = new Set<string>()): Exports {
  const absolute = path.normalize(filename);
  if (visited.has(absolute)) return new Map();
  visited.add(absolute);
  const sourceFile = parseSource(absolute);
  const exports: Exports = new Map();

  for (const statement of sourceFile.statements) {
    if (ts.isExportAssignment(statement)) {
      exports.set("default", locationFor(sourceFile, statement));
      continue;
    }
    if (ts.isExportDeclaration(statement)) {
      if (statement.exportClause && ts.isNamedExports(statement.exportClause)) {
        for (const element of statement.exportClause.elements) {
          exports.set(element.name.text, locationFor(sourceFile, element.name));
        }
        continue;
      }
      if (statement.exportClause && ts.isNamespaceExport(statement.exportClause)) {
        exports.set(
          statement.exportClause.name.text,
          locationFor(sourceFile, statement.exportClause.name),
        );
        continue;
      }
      if (!statement.moduleSpecifier || !ts.isStringLiteralLike(statement.moduleSpecifier)) continue;
      const specifier = statement.moduleSpecifier.text;
      const resolved = resolveModuleSpecifier({
        importerPath: absolute,
        specifier,
        settings,
      });
      if (!resolved?.target) continue;
      for (const [name] of collectEntrypointExports(
        resolved.target,
        settings,
        visited,
      )) {
        if (name !== "default") {
          exports.set(name, locationFor(sourceFile, statement));
        }
      }
      continue;
    }
    for (const name of declarationExportNames(statement)) {
      exports.set(name, locationFor(sourceFile, statement));
    }
  }
  return exports;
}

function configuredEntrypoints(ruleControls: object): readonly string[] {
  const value = getRuleControl(ruleControls, "BOUNDARY-007").options.entrypoints;
  return Array.isArray(value) && value.length > 0
    ? value
    : DEFAULT_PUBLIC_ENTRYPOINTS;
}

function discoverFeatureEntrypoints(root: string, paths: ReferenceArchitecturePaths, entrypointNames: readonly string[]) {
  if (!paths.features) return [];
  const featuresRoot = path.resolve(root, paths.features);
  if (!fs.existsSync(featuresRoot)) return [];
  return fs
    .readdirSync(featuresRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) =>
      entrypointNames
        .map((name) => path.resolve(featuresRoot, entry.name, name))
        .filter((filename) => fs.existsSync(filename))
        .map((filename) => ({ feature: entry.name, filename })),
    );
}

function importedNames(node: ts.Node) {
  if (ts.isImportDeclaration(node)) {
    if (!node.importClause) return ["*"];
    const names = [];
    if (node.importClause.name) names.push("default");
    const bindings = node.importClause.namedBindings;
    if (bindings && ts.isNamespaceImport(bindings)) names.push("*");
    else if (bindings) {
      for (const element of bindings.elements) {
        names.push((element.propertyName ?? element.name).text);
      }
    }
    return names;
  }
  if (ts.isExportDeclaration(node)) {
    if (!node.exportClause || ts.isNamespaceExport(node.exportClause)) {
      return ["*"];
    }
    return node.exportClause.elements.map(
      (element) => (element.propertyName ?? element.name).text,
    );
  }
  return ["*"];
}

function moduleSpecifierForNode(node: ts.Node) {
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
    return node.moduleSpecifier && ts.isStringLiteralLike(node.moduleSpecifier)
      ? node.moduleSpecifier.text
      : null;
  }
  if (
    ts.isImportEqualsDeclaration(node) &&
    ts.isExternalModuleReference(node.moduleReference)
  ) {
    return ts.isStringLiteralLike(node.moduleReference.expression) ? node.moduleReference.expression.text : null;
  }
  if (
    ts.isCallExpression(node) &&
    node.arguments.length === 1 &&
    ts.isStringLiteralLike(node.arguments[0]) &&
    (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
      (ts.isIdentifier(node.expression) && node.expression.text === "require"))
  ) {
    return node.arguments[0].text;
  }
  return null;
}

function consumerKind(filename: string, settings: Settings, root: string) {
  const classification = classifyTestFile(filename, settings, root);
  if (!classification) return "production";
  return classification.kind === "module" ? "module-test" : "external-test";
}

interface ObservedConsumers {
  entries: readonly { filename: string; feature: string }[];
  edges: readonly { path: string; target: string; names?: readonly string[] | null; role: ConsumerRole }[];
}

function collectConsumers(files: string[], entrypointsByPath: Map<string, { exports: Exports }>, settings: Settings, root: string, graph?: ObservedConsumers) {
  const consumers = new Map<string, ExportConsumers>();
  const record = (entrypoint: string, names: readonly string[], kind: ConsumerRole, filename: string) => {
    const available = entrypointsByPath.get(entrypoint)?.exports;
    if (!available) return;
    const selected = names.includes("*") ? available.keys() : names;
    for (const name of selected) {
      if (!available.has(name)) continue;
      const key = `${entrypoint}\0${name}`;
      if (!consumers.has(key)) {
        consumers.set(key, {
          production: new Set(),
          "module-test": new Set(),
          "external-test": new Set(),
        });
      }
      consumers.get(key)?.[kind].add(normalizeRelative(root, filename));
    }
  };

  if (graph) {
    for (const edge of graph.edges) {
      // Namespace, side-effect and dynamic imports do not establish which
      // particular symbol a test used. They may still hide legitimate users.
      if (!edge.names && edge.role === "module-test") continue;
      record(path.resolve(root, edge.target), edge.names ?? ["*"], edge.role, path.resolve(root, edge.path));
    }
    return consumers;
  }
  for (const filename of files) {
    const sourceFile = parseSource(filename);
    const kind = consumerKind(filename, settings, root);
    const visit = (node: ts.Node) => {
      const specifier = moduleSpecifierForNode(node);
      if (specifier) {
        const resolved = resolveModuleSpecifier({
          importerPath: filename,
          specifier,
          settings,
        });
        const target = resolved?.target && path.normalize(resolved.target);
        if (target && entrypointsByPath.has(target)) {
          record(target, importedNames(node), kind, filename);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sourceFile);
  }
  return consumers;
}

export function checkTestOnlyPublicExports({
  root = process.cwd(),
  paths = {},
  testing = {},
  alias = "@",
  ignores = [],
  ruleControls = {},
  resolverContext = createResolverContext(),
  graph,
}: Settings & { ignores?: readonly string[]; ruleControls?: object; graph?: ObservedConsumers } = {}): ReturnType<typeof createDiagnostic>[] {
  const absoluteRoot = path.resolve(root);
  const control = getRuleControl(ruleControls, TEST_ONLY_PUBLIC_EXPORT_RULE_ID);
  if (!control.enabled || (!graph && !paths.features)) return [];
  if (Object.keys(control.options).length > 0) {
    throw new TypeError(
      `rules.${TEST_ONLY_PUBLIC_EXPORT_RULE_ID}.options does not accept options`,
    );
  }

  const settings = { root: absoluteRoot, paths, testing, alias, resolverContext };
  const entrypoints = graph?.entries.map((entry) => ({ ...entry, filename: path.resolve(absoluteRoot, entry.filename) })) ?? discoverFeatureEntrypoints(
    absoluteRoot,
    paths,
    configuredEntrypoints(ruleControls),
  );
  const entrypointsByPath = new Map(
    entrypoints.map((entrypoint) => {
      const normalized = path.normalize(entrypoint.filename);
      return [
        normalized,
        {
          ...entrypoint,
          filename: normalized,
          exports: collectEntrypointExports(normalized, settings),
        },
      ];
    }),
  );
  if (entrypointsByPath.size === 0) return [];

  const consumers = collectConsumers(
    graph ? [] : collectSourceFiles(absoluteRoot, ignores),
    entrypointsByPath,
    settings,
    absoluteRoot,
    graph,
  );
  const diagnostics = [];
  for (const [entrypointPath, entrypoint] of entrypointsByPath) {
    const relativeEntrypoint = normalizeRelative(absoluteRoot, entrypointPath);
    if (
      !isRuleEnabled(
        ruleControls,
        TEST_ONLY_PUBLIC_EXPORT_RULE_ID,
        relativeEntrypoint,
        { root: absoluteRoot },
      )
    ) {
      continue;
    }
    for (const [name, location] of entrypoint.exports) {
      const moduleTests = testOnlyConsumers(consumers.get(`${entrypointPath}\0${name}`));
      if (!moduleTests) continue;
      diagnostics.push(
        createDiagnostic({
          ruleId: TEST_ONLY_PUBLIC_EXPORT_RULE_ID,
          capability: "tests.public-api.test-only-export",
          provider: {
            id: "monoatlas",
            rule: "test-only-public-export",
            version: "1",
          },
          severity: control.severity ?? "warning",
          certainty: "static-approximation",
          location: { file: relativeEntrypoint, ...location },
          message:
            `Public export "${name}" from feature "${entrypoint.feature}" is consumed only by module-owned tests. ` +
            "Do not expose implementation solely to make a test import legal. Remove the re-export and test existing public behavior, or move the white-box test to the owning module. Retaining it requires evidence of an external production contract; do not add an exception merely to silence this rule.",
          evidence: {
            symbol: name,
            feature: entrypoint.feature,
            moduleTests,
            productionConsumers: [],
            externalTestConsumers: [],
          },
          fix: { available: false, automatic: false },
        }),
      );
    }
  }
  return diagnostics;
}
