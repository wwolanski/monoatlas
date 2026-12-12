import path from "node:path";

import ts from "typescript";

import { createResolverContext } from "#src/features/repository/infrastructure/adapters/out/resolver-context.js";
import { createWorkspaceResolver } from "#src/features/repository/infrastructure/adapters/out/workspace-resolver.js";

function nearestConfig(root, filename) {
  for (let directory = path.dirname(filename); ; directory = path.dirname(directory)) {
    const config = path.join(directory, "tsconfig.json");
    if (ts.sys.fileExists(config)) return config;
    if (directory === root || directory === path.dirname(directory)) return null;
  }
}

function readOptions(filename) {
  if (!filename) return { module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler };
  const read = ts.readConfigFile(filename, ts.sys.readFile);
  if (read.error) throw new Error(ts.flattenDiagnosticMessageText(read.error.messageText, "\n"));
  const parsed = ts.parseJsonConfigFileContent(read.config, ts.sys, path.dirname(filename), undefined, filename);
  const error = parsed.errors.find(({ code }) => code !== 18003);
  if (error) throw new Error(ts.flattenDiagnosticMessageText(error.messageText, "\n"));
  return parsed.options;
}

function sourcePaths(value, add, key) {
  if (typeof value === "string" && /^(?:file|\w+File)$/.test(key) && /\.[cm]?[jt]sx?$/.test(value)) add(value);
  else if (value && typeof value === "object") {
    for (const [name, child] of Object.entries(value)) sourcePaths(child, add, name);
  }
}

/** Share one read-only program across the explicitly selected entries of each project. */
export function createSourceContexts({ root, config, projects, inventory, entries }) {
  const relative = (file) => path.relative(root, path.resolve(root, file)).split(path.sep).join("/");
  const local = (file) => {
    const name = relative(file);
    return name && !name.startsWith("../") && name !== ".." && !path.isAbsolute(name);
  };
  let workspace;
  const testFiles = new Set((inventory?.files ?? []).filter(({ testOnly }) => testOnly).map(({ path }) => path));
  const groups = new Map();
  const byFile = new Map();
  for (const entry of entries) {
    const absolute = path.resolve(root, entry.file);
    if (!local(absolute)) throw new Error(`Invalid operation entry: ${entry.file}`);
    const project = projects.find(({ fileNames }) => fileNames.includes(absolute));
    const key = project?.path ?? nearestConfig(root, absolute);
    if (!groups.has(key)) groups.set(key, { project, key, roots: new Set() });
    const group = groups.get(key);
    sourcePaths(entry, (file) => {
      if (local(file)) group.roots.add(path.resolve(root, file));
    });
    byFile.set(entry.file, group);
  }

  function build({ roots, project, key }) {
    const options = { ...(project?.options ?? readOptions(key)), allowJs: true, noEmit: true };
    const program = ts.createProgram([...roots], options);
    const checker = program.getTypeChecker();
    // A runtime export condition can select a different source from the
    // declaration loaded by TypeScript. Keep its syntax available to graph checks.
    const extraSources = new Map();
    function source(file) {
      if (!local(file)) return undefined;
      const absolute = path.resolve(root, file);
      const known = program.getSourceFile(absolute) ?? extraSources.get(absolute);
      if (known) return known;
      const text = ts.sys.readFile(absolute);
      if (text === undefined) return undefined;
      const parsed = ts.createSourceFile(absolute, text, ts.ScriptTarget.Latest, true);
      extraSources.set(absolute, parsed);
      return parsed;
    }
    function resolve(specifier, containingFile, host) {
      if (inventory && host) {
        workspace ??= createWorkspaceResolver({ root, inventory, projects, config, resolverContext: createResolverContext() });
        const edge = workspace.resolve({ path: relative(containingFile), specifier, host });
        if (edge.status === "resolved") {
          const file = edge.sourceTarget ?? edge.target;
          if (!file || !local(file) || relative(file).includes("node_modules/")) return null;
          return relative(file);
        }
        if (["blocked", "builtin", "missing-artifact"].includes(edge.status)) return null;
      }
      const conditions = host ? [...new Set([...(options.customConditions ?? []), host])] : undefined;
      const resolution = host ? { ...options, moduleResolution: ts.ModuleResolutionKind.Bundler, customConditions: conditions } : options;
      const target = ts.resolveModuleName(specifier, path.resolve(root, containingFile), resolution, ts.sys).resolvedModule;
      return target && local(target.resolvedFileName) ? relative(target.resolvedFileName) : null;
    }
    return { cwd: root, config, program, checker, source, relative, resolve };
  }

  return (entry, location) => {
    const group = byFile.get(entry.file);
    const context = group.context ??= build(group);
    const sourceFile = context.program.getSourceFile(path.resolve(root, entry.file));
    if (!sourceFile) return { unknown: `Could not load the declared source file ${entry.file}.` };
    const syntaxError = context.program.getSyntacticDiagnostics(sourceFile)[0];
    if (syntaxError) return { unknown: ts.flattenDiagnosticMessageText(syntaxError.messageText, "\n") };
    return { ...context, sourceFile, location, testOnly: testFiles.has(entry.file) };
  };
}
