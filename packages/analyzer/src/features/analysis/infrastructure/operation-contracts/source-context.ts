import path from "node:path";

import ts from "typescript";

import type { OperationCollectorFactory } from "#src/features/analysis/application/ports/out/workspace-operations-port.js";
import { createResolverContext } from "#src/features/repository/resolver.js";
import { createWorkspaceResolver } from "#src/features/repository/workspace.js";

type Input = Parameters<OperationCollectorFactory>[0];
interface Group {
  roots: Set<string>;
  project?: Input["projects"][number];
  key: string | null;
  context?: {
    cwd: string;
    config?: { tooling?: { alias?: string; rules?: Readonly<Record<string, unknown>> } };
    program: ts.Program;
    checker: ts.TypeChecker;
    source(file: string): ts.SourceFile | undefined;
    relative(file: string): string;
    resolve(specifier: string, containingFile: string, host?: string): string | null;
  };
}
export type SourceContext = NonNullable<Group["context"]> & {
  sourceFile: ts.SourceFile;
  location?: { workspaceId?: string; role?: string };
  testOnly: boolean;
};

type ResolverInputs = Parameters<typeof createWorkspaceResolver>[0];

// The application port carries the same discovered inventory and compiler projects
// through a narrower, provider-independent view.
function resolverInputs(input: Required<Pick<Input, "root" | "inventory" | "projects" | "config">> &
    Pick<ResolverInputs, "resolverContext">): ResolverInputs {
  const { inventory, projects, config, ...rest } = input;
  return { ...rest, inventory: inventory as ResolverInputs["inventory"],
    projects: projects as ResolverInputs["projects"], config: config as ResolverInputs["config"] };
}

function nearestConfig(root: string, filename: string) {
  for (let directory = path.dirname(filename); ; directory = path.dirname(directory)) {
    const config = path.join(directory, "tsconfig.json");
    if (ts.sys.fileExists(config)) return config;
    if (directory === root || directory === path.dirname(directory)) return null;
  }
}

function readOptions(filename: string | null): ts.CompilerOptions {
  if (!filename) return { module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler };
  const read = ts.readConfigFile(filename, ts.sys.readFile.bind(ts.sys));
  if (read.error) throw new Error(ts.flattenDiagnosticMessageText(read.error.messageText, "\n"));
  const parsed = ts.parseJsonConfigFileContent(read.config, ts.sys, path.dirname(filename), undefined, filename);
  const error = parsed.errors.find(({ code }) => code !== 18003);
  if (error) throw new Error(ts.flattenDiagnosticMessageText(error.messageText, "\n"));
  return parsed.options;
}

function sourcePaths(value: unknown, add: (file: string) => void, key = "") {
  if (typeof value === "string" && /^(?:file|\w+File)$/.test(key) && /\.[cm]?[jt]sx?$/.test(value)) add(value);
  else if (value && typeof value === "object") {
    for (const [name, child] of Object.entries(value)) sourcePaths(child, add, name);
  }
}

/** Share one read-only program across the explicitly selected entries of each project. */
export function createSourceContexts({ root, config, projects, inventory, entries }: Input): (entry: { file: string }, location?: SourceContext["location"]) => SourceContext | { unknown: string } {
  const relative = (file: string) => path.relative(root, path.resolve(root, file)).split(path.sep).join("/");
  const local = (file: string) => {
    const name = relative(file);
    return name && !name.startsWith("../") && name !== ".." && !path.isAbsolute(name);
  };
  let workspace: ReturnType<typeof createWorkspaceResolver> | undefined;
  const testFiles = new Set((inventory?.files ?? []).filter((file) => "testOnly" in file && file.testOnly).map(({ path }) => path));
  const groups = new Map<string | null, Group>();
  const byFile = new Map<string, Group>();
  for (const entry of entries) {
    const absolute = path.resolve(root, entry.file);
    if (!local(absolute)) throw new Error(`Invalid operation entry: ${entry.file}`);
    const project = projects.find(({ fileNames }) => fileNames.includes(absolute));
    const key = project?.path ?? nearestConfig(root, absolute);
    if (!groups.has(key)) groups.set(key, { project, key, roots: new Set() });
    const group = groups.get(key)!;
    sourcePaths(entry, (file) => {
      if (local(file)) group.roots.add(path.resolve(root, file));
    });
    byFile.set(entry.file, group);
  }

  function build({ roots, project, key }: Group) {
    const options: ts.CompilerOptions = { ...(project?.options ?? readOptions(key)), allowJs: true, noEmit: true };
    const program = ts.createProgram([...roots], options);
    const checker = program.getTypeChecker();
    // A runtime export condition can select a different source from the
    // declaration loaded by TypeScript. Keep its syntax available to graph checks.
    const extraSources = new Map<string, ts.SourceFile>();
    function source(file: string) {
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
    function resolve(specifier: string, containingFile: string, host?: string) {
      if (inventory && host) {
        if (!workspace) {
          const inputs = { root, inventory, projects, config, resolverContext: createResolverContext() };
          workspace = createWorkspaceResolver(resolverInputs(inputs));
        }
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

  return (entry: { file: string }, location?: { workspaceId?: string; role?: string }) => {
    const group = byFile.get(entry.file);
    if (!group) return { unknown: `Missing operation project for ${entry.file}.` };
    const context = group.context ??= build(group);
    const sourceFile = context.program.getSourceFile(path.resolve(root, entry.file));
    if (!sourceFile) return { unknown: `Could not load the declared source file ${entry.file}.` };
    const syntaxError = context.program.getSyntacticDiagnostics(sourceFile)[0];
    if (syntaxError) return { unknown: ts.flattenDiagnosticMessageText(syntaxError.messageText, "\n") };
    return { ...context, sourceFile, location, testOnly: testFiles.has(entry.file) };
  };
}
