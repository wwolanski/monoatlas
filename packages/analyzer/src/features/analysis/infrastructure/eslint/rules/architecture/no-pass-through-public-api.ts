import fs from "node:fs";
import path from "node:path";

import { AST_NODE_TYPES } from "@typescript-eslint/utils";
import ts from "typescript";

import { beginRuleObservation } from "#src/features/analysis/infrastructure/eslint/execution-observation.js";
import { ruleSettings } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.js";
import type { Node, Rule, Settings } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.types.js";
import { createResolverContext } from "#src/features/repository/resolver.js";
import { moduleRootForPublicApi } from "#src/features/repository/typescript.js";
import { architectureMessages } from "#src/features/rules/index.js";

import type { TSESTree } from "@typescript-eslint/utils";

interface Entry { source: string; importedName: string }
type ResolvedBinding = ({ kind: "source" } & Entry) | { kind: "own" | "unknown" | "ambiguous" };
type Binding = ResolvedBinding | { kind: "alias"; targetName: string };
type Forward = { kind: "forward"; passThroughFile: string; sourceFile: string };
type Trace = Forward | { kind: "own"; sourceFile: string } | { kind: "ambiguous" | "absent" };
interface ParsedModule {
  explicit: Map<string, Entry[]>;
  local: Set<string>;
  moduleStatements: ts.ExportDeclaration[];
  sourceFile: ts.SourceFile;
  stars: string[];
}
interface TraceState {
  parsedFileCache: Map<string, ParsedModule | null>;
  fileStatCache: Map<string, fs.Stats | null>;
  resolvedModuleCache: Map<string, string | null>;
  resolverOptionsCacheKeys: WeakMap<Settings, string>;
}

const SOURCE_EXTENSIONS = [".ts", ".tsx", ".js", ".jsx"];
const MAX_CACHE_ENTRIES = 100_000;

function setBounded<T>(cache: Map<string, T>, key: string, value: T) {
  if (cache.has(key)) cache.delete(key);
  else if (cache.size >= MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next();
    if (!oldest.done) cache.delete(oldest.value);
  }
  cache.set(key, value);
}

function stableCacheValue(value: unknown, seen = new Set<object>()): string {
  if (value === null) return "null";
  if (value === undefined) return "undefined";
  if (typeof value !== "object") return JSON.stringify(value);
  if (seen.has(value)) return "[Circular]";

  seen.add(value);
  if (Array.isArray(value)) {
    const result = `[${value
      .map((entry) => stableCacheValue(entry, seen))
      .join(",")}]`;
    seen.delete(value);
    return result;
  }

  const result = `{${Object.keys(value)
    .sort()
    .map(
      (key) =>
        `${JSON.stringify(key)}:${stableCacheValue((value as Record<string, unknown>)[key], seen)}`,
    )
    .join(",")}}`;
  seen.delete(value);
  return result;
}

function resolverOptionsCacheKey(options: Settings, state: TraceState) {
  if (!options || typeof options !== "object") {
    return stableCacheValue(options);
  }
  const cached = state.resolverOptionsCacheKeys.get(options);
  if (cached) return cached;
  const key = stableCacheValue(options);
  state.resolverOptionsCacheKeys.set(options, key);
  return key;
}

function resolutionCacheKey(importerPath: string, specifier: string, cwd: string, resolverOptions: Settings, state: TraceState) {
  return JSON.stringify([
    path.resolve(importerPath),
    specifier,
    path.resolve(cwd),
    resolverOptionsCacheKey(resolverOptions, state),
  ]);
}

function statFor(filePath: string, state: TraceState) {
  const normalizedFilePath = path.normalize(path.resolve(filePath));
  if (state.fileStatCache.has(normalizedFilePath)) {
    return state.fileStatCache.get(normalizedFilePath);
  }

  let stat = null;
  try {
    stat = fs.statSync(normalizedFilePath);
  } catch {
    // A missing candidate is expected while applying extension aliases.
  }
  setBounded(state.fileStatCache, normalizedFilePath, stat);
  return stat;
}

function isInside(parentPath: string, candidatePath: string) {
  const relative = path.relative(parentPath, candidatePath);
  return (
    relative === "" ||
    (!relative.startsWith("..") && !path.isAbsolute(relative))
  );
}

function scriptKind(filePath: string) {
  if (filePath.endsWith(".tsx")) return ts.ScriptKind.TSX;
  if (filePath.endsWith(".jsx")) return ts.ScriptKind.JSX;
  if (filePath.endsWith(".js")) return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}

function hasModifier(node: ts.Node, kind: ts.SyntaxKind) {
  const modifiers = ts.canHaveModifiers(node)
    ? ts.getModifiers(node)
    : undefined;
  return Boolean(modifiers?.some((modifier) => modifier.kind === kind));
}

function readModule(filePath: string, state: TraceState) {
  const normalizedFilePath = path.normalize(path.resolve(filePath));
  if (state.parsedFileCache.has(normalizedFilePath)) {
    return state.parsedFileCache.get(normalizedFilePath);
  }

  const stat = statFor(normalizedFilePath, state);
  if (!stat) {
    setBounded(state.parsedFileCache, normalizedFilePath, null);
    return null;
  }

  let sourceText;
  try {
    sourceText = fs.readFileSync(normalizedFilePath, "utf8");
  } catch {
    setBounded(state.parsedFileCache, normalizedFilePath, null);
    return null;
  }

  const sourceFile = ts.createSourceFile(
    normalizedFilePath,
    sourceText,
    ts.ScriptTarget.Latest,
    true,
    scriptKind(normalizedFilePath),
  );
  const explicit = new Map<string, Entry[]>();
  const local = new Set<string>();
  const bindings = new Map<string, Binding>();
  const aliasCandidates = new Map<string, string>();
  const localExports = [];
  const variables = [];
  const stars: string[] = [];
  const moduleStatements: ts.ExportDeclaration[] = [];

  const addExplicit = (exportedName: string, entry: Entry) => {
    const entries = explicit.get(exportedName) ?? [];
    entries.push(entry);
    explicit.set(exportedName, entries);
  };

  for (const statement of sourceFile.statements) {
    if (ts.isImportDeclaration(statement)) {
      if (!ts.isStringLiteral(statement.moduleSpecifier)) continue;
      const source = statement.moduleSpecifier.text;
      const clause = statement.importClause;
      if (clause?.name) {
        bindings.set(clause.name.text, {
          kind: "source",
          importedName: "default",
          source,
        });
      }
      if (clause?.namedBindings && ts.isNamedImports(clause.namedBindings)) {
        for (const element of clause.namedBindings.elements) {
          bindings.set(element.name.text, {
            kind: "source",
            importedName: element.propertyName?.text ?? element.name.text,
            source,
          });
        }
      }
      if (clause?.namedBindings && ts.isNamespaceImport(clause.namedBindings)) {
        bindings.set(clause.namedBindings.name.text, {
          kind: "source",
          importedName: "*",
          source,
        });
      }
      continue;
    }

    if (ts.isExportDeclaration(statement)) {
      moduleStatements.push(statement);
      const source = statement.moduleSpecifier && ts.isStringLiteral(statement.moduleSpecifier) ? statement.moduleSpecifier.text : undefined;
      if (!statement.exportClause) {
        if (source) stars.push(source);
        continue;
      }
      if (!ts.isNamedExports(statement.exportClause)) continue;

      for (const element of statement.exportClause.elements) {
        const exportedName = element.name.text;
        const importedName = element.propertyName?.text ?? element.name.text;
        if (source) {
          addExplicit(exportedName, {
            importedName,
            source,
          });
        } else {
          localExports.push({ exportedName, localName: importedName });
        }
      }
      continue;
    }

    if (ts.isExportAssignment(statement)) {
      if (!statement.isExportEquals && ts.isIdentifier(statement.expression)) {
        localExports.push({
          exportedName: "default",
          localName: statement.expression.text,
        });
      } else {
        local.add("default");
      }
      continue;
    }

    const exported = hasModifier(statement, ts.SyntaxKind.ExportKeyword);
    const defaulted = hasModifier(statement, ts.SyntaxKind.DefaultKeyword);

    if (ts.isVariableStatement(statement)) {
      const isConst =
        (statement.declarationList.flags & ts.NodeFlags.Const) !== 0;
      for (const declaration of statement.declarationList.declarations) {
        if (!ts.isIdentifier(declaration.name)) continue;
        variables.push({
          exported,
          isConst,
          name: declaration.name.text,
          initializer: declaration.initializer,
        });
      }
      continue;
    }

    if (
      ts.isDeclarationStatement(statement) && statement.name && ts.isIdentifier(statement.name)
    ) {
      bindings.set(statement.name.text, { kind: "own" });
      if (exported && !defaulted) local.add(statement.name.text);
    }
    if (defaulted && exported) local.add("default");
  }

  for (const variable of variables) {
    if (
      variable.isConst &&
      variable.initializer &&
      ts.isIdentifier(variable.initializer)
    ) {
      aliasCandidates.set(variable.name, variable.initializer.text);
    } else {
      bindings.set(variable.name, { kind: "own" });
    }
  }

  let changed = true;
  while (changed) {
    changed = false;
    for (const [name, targetName] of aliasCandidates) {
      if (bindings.has(name)) continue;
      if (!bindings.has(targetName)) continue;
      bindings.set(name, { kind: "alias", targetName });
      changed = true;
    }
  }
  for (const name of aliasCandidates.keys()) {
    if (!bindings.has(name)) bindings.set(name, { kind: "own" });
  }

  const resolveBinding = (name: string, visited = new Set<string>()): ResolvedBinding => {
    if (visited.has(name)) return { kind: "ambiguous" };
    const binding = bindings.get(name);
    if (!binding) return { kind: "unknown" };
    if (binding.kind !== "alias") return binding;
    return resolveBinding(binding.targetName, new Set(visited).add(name));
  };

  const addLocalExport = (exportedName: string, localName: string) => {
    const binding = resolveBinding(localName);
    if (binding.kind === "source") {
      addExplicit(exportedName, binding);
    } else {
      local.add(exportedName);
    }
  };

  for (const variable of variables) {
    if (variable.exported) addLocalExport(variable.name, variable.name);
  }
  for (const entry of localExports) {
    addLocalExport(entry.exportedName, entry.localName);
  }

  const module = {
    explicit,
    local,
    moduleStatements,
    sourceFile,
    stars,
  };
  setBounded(state.parsedFileCache, normalizedFilePath, module);
  return module;
}

function resolveModule(importerPath: string, specifier: string, cwd: string, resolverOptions: Settings, state: TraceState) {
  const cacheKey = resolutionCacheKey(
    importerPath,
    specifier,
    cwd,
    resolverOptions,
    state,
  );
  if (state.resolvedModuleCache.has(cacheKey)) {
    return state.resolvedModuleCache.get(cacheKey);
  }

  const cacheResult = (result: string | null) => {
    setBounded(state.resolvedModuleCache, cacheKey, result);
    return result;
  };
  const cleanSpecifier = specifier.replace(/[?#].*$/, "");
  const alias = resolverOptions.alias ?? "@";
  const source = resolverOptions.paths?.source ?? "src";
  let unresolved;
  if (cleanSpecifier.startsWith(".")) {
    unresolved = path.resolve(path.dirname(importerPath), cleanSpecifier);
  } else if (cleanSpecifier.startsWith(`${alias}/`)) {
    unresolved = path.resolve(cwd, source, cleanSpecifier.slice(alias.length + 1));
  } else {
    return cacheResult(null);
  }

  const extension = path.extname(unresolved);
  const basePath = extension
    ? unresolved.slice(0, -extension.length)
    : unresolved;
  const candidates = extension
    ? [
        ...SOURCE_EXTENSIONS.map(
          (candidateExtension) => `${basePath}${candidateExtension}`,
        ),
        unresolved,
      ]
    : [
        ...SOURCE_EXTENSIONS.map(
          (candidateExtension) => `${unresolved}${candidateExtension}`,
        ),
        ...SOURCE_EXTENSIONS.map((candidateExtension) =>
          path.join(unresolved, `index${candidateExtension}`),
        ),
      ];

  for (const candidate of [...new Set(candidates)]) {
    const stat = statFor(candidate, state);
    if (stat?.isFile()) return cacheResult(path.normalize(candidate));
  }
  return cacheResult(null);
}

function relativeDisplayPath(moduleRoot: string, filePath: string) {
  return path.relative(moduleRoot, filePath).split(path.sep).join("/");
}

function forwardResult(passThroughFile: string, result: Trace): Trace {
  if (result.kind === "own") {
    return {
      kind: "forward",
      passThroughFile,
      sourceFile: result.sourceFile,
    };
  }
  return result;
}

function createTracer({ cwd, moduleRoot, resolverOptions, state }: { cwd: string; moduleRoot: string; resolverOptions: Settings; state: TraceState }) {
  const namedCache = new Map<string, Trace>();

  const traceTarget = (filePath: string, entry: Entry, visited: Set<string>): Trace => {
    const target = resolveModule(filePath, entry.source, cwd, resolverOptions, state);
    if (!target || !isInside(moduleRoot, target)) return { kind: "absent" };
    return forwardResult(
      filePath,
      traceNamed(target, entry.importedName, visited),
    );
  };

  const traceNamed = (filePath: string, exportName: string, visited = new Set<string>()): Trace => {
    const key = `${filePath}\0${exportName}`;
    if (visited.has(key)) return { kind: "ambiguous" };
    const cached = namedCache.get(key);
    if (cached) return cached;
    const nextVisited = new Set(visited).add(key);
    const module = readModule(filePath, state);
    if (!module) return { kind: "absent" };

    const explicitEntries = module.explicit.get(exportName) ?? [];
    let result: Trace;
    if (module.local.has(exportName) || explicitEntries.length > 1) {
      result =
        explicitEntries.length > 0
          ? { kind: "ambiguous" }
          : { kind: "own", sourceFile: filePath };
    } else if (explicitEntries.length === 1) {
      result = traceTarget(filePath, explicitEntries[0], nextVisited);
    } else {
      const starResults = module.stars
        .map((specifier): Trace => {
          const target = resolveModule(filePath, specifier, cwd, resolverOptions, state);
          if (!target || !isInside(moduleRoot, target)) {
            return { kind: "absent" };
          }
          return forwardResult(
            filePath,
            traceNamed(target, exportName, nextVisited),
          );
        })
        .filter((candidate) => candidate.kind !== "absent");
      result =
        starResults.length === 0
          ? { kind: "absent" }
          : starResults.length === 1
            ? starResults[0]
            : { kind: "ambiguous" };
    }

    namedCache.set(key, result);
    return result;
  };

  const tracePureExportAll = (filePath: string, visited = new Set<string>()): Forward | null => {
    if (visited.has(filePath)) return null;
    const module = readModule(filePath, state);
    if (
      !module ||
      module.sourceFile.statements.length !== 1 ||
      module.moduleStatements.length !== 1
    ) {
      return null;
    }
    const [statement] = module.moduleStatements;
    if (statement.exportClause || !statement.moduleSpecifier || !ts.isStringLiteral(statement.moduleSpecifier)) return null;

    const target = resolveModule(
      filePath,
      statement.moduleSpecifier.text,
      cwd,
      resolverOptions,
      state,
    );
    if (!target || !isInside(moduleRoot, target)) return null;

    const nextVisited = new Set(visited).add(filePath);
    const nested = tracePureExportAll(target, nextVisited);
    if (nested) return nested;

    const targetModule = readModule(target, state);
    if (
      !targetModule ||
      targetModule.local.size === 0 ||
      targetModule.explicit.size > 0 ||
      targetModule.stars.length > 0
    ) {
      return null;
    }
    return {
      kind: "forward",
      passThroughFile: filePath,
      sourceFile: target,
    };
  };

  return { traceNamed, tracePureExportAll };
}

function nodeName(node: Node) {
  if (node?.type === AST_NODE_TYPES.Identifier) return node.name;
  if (node?.type === AST_NODE_TYPES.Literal) return String(node.value);
  return null;
}

function rootBindingsFor(program: TSESTree.Program) {
  const bindings = new Map<string, Binding>();
  const aliasCandidates = new Map<string, string>();

  for (const statement of program.body) {
    if (statement.type !== AST_NODE_TYPES.ImportDeclaration) continue;
    const source = statement.source.value;
    for (const specifier of statement.specifiers) {
      if (specifier.type === AST_NODE_TYPES.ImportDefaultSpecifier) {
        bindings.set(specifier.local.name, {
          kind: "source",
          importedName: "default",
          source,
        });
      } else if (specifier.type === AST_NODE_TYPES.ImportSpecifier) {
        bindings.set(specifier.local.name, {
          kind: "source",
          importedName: specifier.imported.type === AST_NODE_TYPES.Identifier ? specifier.imported.name : specifier.imported.value,
          source,
        });
      } else if (specifier.type === AST_NODE_TYPES.ImportNamespaceSpecifier) {
        bindings.set(specifier.local.name, {
          kind: "source",
          importedName: "*",
          source,
        });
      }
    }
  }

  const addDeclaration = (declaration: Node | null) => {
    if (!declaration) return;
    if (
      declaration.type === AST_NODE_TYPES.FunctionDeclaration ||
      declaration.type === AST_NODE_TYPES.ClassDeclaration ||
      declaration.type === AST_NODE_TYPES.TSInterfaceDeclaration ||
      declaration.type === AST_NODE_TYPES.TSTypeAliasDeclaration ||
      declaration.type === AST_NODE_TYPES.TSEnumDeclaration
    ) {
      if (declaration.id?.name) {
        bindings.set(declaration.id.name, { kind: "own" });
      }
      return;
    }
    if (declaration.type !== AST_NODE_TYPES.VariableDeclaration) return;
    for (const declarator of declaration.declarations) {
      if (declarator.id.type !== AST_NODE_TYPES.Identifier) continue;
      if (
        declaration.kind === "const" &&
        declarator.init?.type === AST_NODE_TYPES.Identifier
      ) {
        aliasCandidates.set(declarator.id.name, declarator.init.name);
      } else {
        bindings.set(declarator.id.name, { kind: "own" });
      }
    }
  };

  for (const statement of program.body) {
    if (statement.type === AST_NODE_TYPES.ImportDeclaration) continue;
    if (statement.type === AST_NODE_TYPES.ExportNamedDeclaration) {
      addDeclaration(statement.declaration);
    } else if (statement.type === AST_NODE_TYPES.ExportDefaultDeclaration) {
      if (
        statement.declaration.type === AST_NODE_TYPES.FunctionDeclaration ||
        statement.declaration.type === AST_NODE_TYPES.ClassDeclaration
      ) {
        addDeclaration(statement.declaration);
      }
    } else {
      addDeclaration(statement);
    }
  }

  let changed = true;
  while (changed) {
    changed = false;
    for (const [name, targetName] of aliasCandidates) {
      if (bindings.has(name)) continue;
      if (!bindings.has(targetName)) continue;
      bindings.set(name, { kind: "alias", targetName });
      changed = true;
    }
  }
  for (const name of aliasCandidates.keys()) {
    if (!bindings.has(name)) bindings.set(name, { kind: "own" });
  }

  const resolve = (name: string, visited = new Set<string>()): ResolvedBinding => {
    if (visited.has(name)) return { kind: "ambiguous" };
    const binding = bindings.get(name);
    if (!binding) return { kind: "unknown" };
    if (binding.kind !== "alias") return binding;
    return resolve(binding.targetName, new Set(visited).add(name));
  };

  return { resolve };
}

const rule: Rule<"passThrough"> = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow module public API symbols exposed through pass-through forwarding layers.",
    },
    schema: [],
    messages: {
      passThrough: architectureMessages.passThrough.message,
    },
  },

  create(context) {
    const filename = context.physicalFilename ?? context.filename;
    const resolverOptions = ruleSettings(context);
    const resolverContext =
      resolverOptions.resolverContext ?? createResolverContext();
    const state: TraceState = resolverContext.cache("no-pass-through-public-api", () => ({
      parsedFileCache: new Map(),
      fileStatCache: new Map(),
      resolvedModuleCache: new Map(),
      resolverOptionsCacheKeys: new WeakMap(),
    }));
    const moduleRoot = moduleRootForPublicApi(filename, resolverOptions);
    if (!moduleRoot) return {};

    const cwd = context.cwd ?? process.cwd();
    const tracer = createTracer({ cwd, moduleRoot, resolverOptions, state });

    const report = (node: Node, symbol: string, result: Forward) => {
      context.report({
        node,
        messageId: "passThrough",
        data: {
          passThroughFile: relativeDisplayPath(
            moduleRoot,
            result.passThroughFile,
          ),
          sourceFile: relativeDisplayPath(moduleRoot, result.sourceFile),
          symbol,
        },
      });
    };

    const definition = architectureMessages.passThrough;
    const observation = beginRuleObservation(context, { ruleId: definition.code, executor: definition.executors[0] });
    const traceRootBinding = (binding: ResolvedBinding | null) => {
      if (binding?.kind !== "source") return null;
      const target = resolveModule(filename, binding.source, cwd, resolverOptions, state);
      if (!target) observation.uncertain("The exported binding could not be resolved.");
      if (!target || !isInside(moduleRoot, target)) return null;
      const trace = tracer.traceNamed(target, binding.importedName);
      if (trace.kind === "ambiguous" || trace.kind === "absent") observation.uncertain("The exported symbol has no unambiguous origin.");
      return forwardResult(filename, trace);
    };

    return {
      "Program:exit"(program) {
        const bindings = rootBindingsFor(program);

        for (const statement of program.body) {
          if (statement.type === AST_NODE_TYPES.ExportAllDeclaration) {
            const target = resolveModule(
              filename,
              statement.source.value,
              cwd,
              resolverOptions,
              state,
            );
            if (!target) observation.uncertain("The export target could not be resolved.");
            if (!target || !isInside(moduleRoot, target)) continue;
            const result = tracer.tracePureExportAll(target);
            if (result) report(statement.source, "*", result);
            continue;
          }

          if (statement.type === AST_NODE_TYPES.ExportDefaultDeclaration) {
            const localName = nodeName(statement.declaration);
            const result = traceRootBinding(
              localName ? bindings.resolve(localName) : null,
            );
            if (result?.kind === "forward") {
              report(statement.declaration, "default", result);
            }
            continue;
          }

          if (statement.type !== AST_NODE_TYPES.ExportNamedDeclaration) continue;

          if (statement.declaration?.type === AST_NODE_TYPES.VariableDeclaration) {
            for (const declarator of statement.declaration.declarations) {
              const localName = nodeName(declarator.id);
              const result = traceRootBinding(
                localName ? bindings.resolve(localName) : null,
              );
              if (localName && result?.kind === "forward") {
                report(declarator, localName, result);
              }
            }
          }

          for (const specifier of statement.specifiers) {
            if (specifier.type !== AST_NODE_TYPES.ExportSpecifier) continue;
            const exportedName = nodeName(specifier.exported);
            const localName = nodeName(specifier.local);
            if (!exportedName || !localName) continue;

            if (statement.source) {
              const target = resolveModule(
                filename,
                statement.source.value,
                cwd,
                resolverOptions,
                state,
              );
              if (!target) observation.uncertain("The export target could not be resolved.");
              if (!target || !isInside(moduleRoot, target)) continue;
              const result = tracer.traceNamed(target, localName);
              if (result.kind === "ambiguous" || result.kind === "absent") observation.uncertain("The re-export has no unambiguous origin.");
              if (result.kind === "forward") {
                report(specifier, exportedName, result);
              }
            } else {
              const result = traceRootBinding(bindings.resolve(localName));
              if (result?.kind === "forward") {
                report(specifier, exportedName, result);
              }
            }
          }
        }
        observation.complete();
      },
    };
  },
};

export default rule;
