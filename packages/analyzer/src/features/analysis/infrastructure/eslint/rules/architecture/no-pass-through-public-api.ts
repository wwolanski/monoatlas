import fs from "node:fs";
import path from "node:path";

import { AST_NODE_TYPES } from "@typescript-eslint/utils";
import ts from "typescript";

import { beginRuleObservation } from "#src/features/analysis/infrastructure/eslint/execution-observation.js";
import { localExportBindings } from "#src/features/analysis/infrastructure/eslint/rules/architecture/local-export-bindings.js";
import { ruleSettings } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.js";
import type { Node, Rule, Settings } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.types.js";
import { createResolverContext } from "#src/features/repository/resolver.js";
import { moduleRootForPublicApi, observeModuleExports, resolveModuleSpecifier } from "#src/features/repository/typescript.js";
import { architectureMessages } from "#src/features/rules/index.js";

import type { TSESTree } from "@typescript-eslint/utils";

interface Entry { source: string; importedName: string }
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
}

const MAX_CACHE_ENTRIES = 100_000;

function setBounded<T>(cache: Map<string, T>, key: string, value: T) {
  if (cache.has(key)) cache.delete(key);
  else if (cache.size >= MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next();
    if (!oldest.done) cache.delete(oldest.value);
  }
  cache.set(key, value);
}

function isInside(parentPath: string, candidatePath: string) {
  const relative = path.relative(parentPath, candidatePath);
  return (
    relative === "" ||
    (!relative.startsWith("..") && !path.isAbsolute(relative))
  );
}

function readModule(filePath: string, state: TraceState) {
  const normalizedFilePath = path.normalize(path.resolve(filePath));
  if (state.parsedFileCache.has(normalizedFilePath)) {
    return state.parsedFileCache.get(normalizedFilePath);
  }

  let sourceText;
  try {
    sourceText = fs.readFileSync(normalizedFilePath, "utf8");
  } catch {
    setBounded(state.parsedFileCache, normalizedFilePath, null);
    return null;
  }

  const explicit = new Map<string, Entry[]>();
  const { file: sourceFile, explicit: local, localForwards, forNode } = observeModuleExports(normalizedFilePath, sourceText);
  const stars: string[] = [];
  const moduleStatements: ts.ExportDeclaration[] = [];
  const add = (name: string, entry: Entry) => {
    local.delete(name);
    const entries = explicit.get(name) ?? [];
    entries.push(entry);
    explicit.set(name, entries);
  };
  for (const binding of localForwards) {
    add(binding.exported, { source: binding.source, importedName: binding.imported });
  }
  for (const statement of sourceFile.statements) {
    if (!ts.isExportDeclaration(statement) || !statement.moduleSpecifier || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    moduleStatements.push(statement);
    const source = statement.moduleSpecifier.text;
    for (const binding of forNode(statement) ?? []) {
      if (binding.exported === "*") stars.push(source);
      else add(binding.exported, { source, importedName: binding.imported });
    }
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

function resolveModule(importerPath: string, specifier: string, cwd: string, settings: Settings) {
  return resolveModuleSpecifier({ importerPath, specifier, cwd, settings })?.target;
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
    const target = resolveModule(filePath, entry.source, cwd, resolverOptions);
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

    if (exportName === "*") return { kind: "own", sourceFile: filePath };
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
          const target = resolveModule(filePath, specifier, cwd, resolverOptions);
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
    const resolverOptions = { ...ruleSettings(context) };
    const resolverContext =
      resolverOptions.resolverContext ?? createResolverContext();
    resolverOptions.resolverContext = resolverContext;
    const state: TraceState = resolverContext.cache("no-pass-through-public-api", () => ({
      parsedFileCache: new Map(),
    }));
    const moduleRoot = moduleRootForPublicApi(filename, resolverOptions);
    if (!moduleRoot) return {};

    const cwd = context.cwd ?? process.cwd();
    const tracer = createTracer({ cwd, moduleRoot, resolverOptions, state });

    const report = (loc: TSESTree.SourceLocation, symbol: string, result: Forward) => {
      context.report({
        loc,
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
    return {
      "Program:exit"(program) {
        for (const binding of localExportBindings(context, program)) {
          const target = resolveModule(filename, binding.source, cwd, resolverOptions);
          if (!target) observation.uncertain("The exported binding could not be resolved.");
          if (!target || !isInside(moduleRoot, target)) continue;
          const trace = tracer.traceNamed(target, binding.imported);
          if (trace.kind === "ambiguous" || trace.kind === "absent") observation.uncertain("The exported symbol has no unambiguous origin.");
          const result = forwardResult(filename, trace);
          if (result.kind === "forward") report(binding.loc, binding.exported, result);
        }

        for (const statement of program.body) {
          if (statement.type === AST_NODE_TYPES.ExportAllDeclaration) {
            const target = resolveModule(
              filename,
              statement.source.value,
              cwd,
              resolverOptions,
            );
            if (!target) observation.uncertain("The export target could not be resolved.");
            if (!target || !isInside(moduleRoot, target)) continue;
            const result = tracer.tracePureExportAll(target);
            if (result) report(statement.source.loc, "*", result);
            continue;
          }

          if (statement.type !== AST_NODE_TYPES.ExportNamedDeclaration || !statement.source) continue;
          for (const specifier of statement.specifiers) {
            if (specifier.type !== AST_NODE_TYPES.ExportSpecifier) continue;
            const exportedName = nodeName(specifier.exported);
            const localName = nodeName(specifier.local);
            if (!exportedName || !localName) continue;

            const target = resolveModule(filename, statement.source.value, cwd, resolverOptions);
            if (!target) observation.uncertain("The export target could not be resolved.");
            if (!target || !isInside(moduleRoot, target)) continue;
            const result = tracer.traceNamed(target, localName);
            if (result.kind === "ambiguous" || result.kind === "absent") observation.uncertain("The re-export has no unambiguous origin.");
            if (result.kind === "forward") report(specifier.loc, exportedName, result);
          }
        }
        observation.complete();
      },
    };
  },
};

export default rule;
