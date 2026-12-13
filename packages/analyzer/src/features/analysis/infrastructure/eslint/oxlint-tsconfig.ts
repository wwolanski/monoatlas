import fs from "node:fs";
import path from "node:path";

import ts from "typescript";

export interface OxlintParserConfig {
  rules?: Record<string, unknown>;
  languageOptions?: {
    parser?: { name?: string; latestEcmaVersion?: number; meta?: { name?: string; latestEcmaVersion?: number } };
    parserOptions?: { project?: unknown; tsconfigRootDir?: unknown; projectService?: unknown; programs?: unknown };
  };
}
export interface ProjectRouteReason { code: string; kind: "capability" | "configuration"; message: string }
type ProjectLookupResult = { project: string | null; reason: ProjectRouteReason | null };
interface ParsedProject { options: ts.CompilerOptions; files: Set<string> }
export interface OxlintProjectLookup {
  (config: OxlintParserConfig, file: string, root: string): string | null;
  explain: (config: OxlintParserConfig, file: string, root: string, options?: { typeAware?: boolean }) => ProjectLookupResult;
}

function configuredProject(config: OxlintParserConfig, root: string): string | null {
  const { project, tsconfigRootDir } = config.languageOptions?.parserOptions ?? {};
  if (typeof project !== "string") return null;
  const base = typeof tsconfigRootDir === "string" ? path.resolve(tsconfigRootDir) : path.resolve(root);
  return path.resolve(base, project);
}

function nearestStandardTsconfig(directory: string, boundary: string): string | null {
  while (directory === boundary || directory.startsWith(`${boundary}${path.sep}`)) {
    const candidate = path.join(directory, "tsconfig.json");
    if (fs.existsSync(candidate)) return candidate;
    if (directory === boundary) break;
    directory = path.dirname(directory);
  }
  return null;
}

function parsedProject(project: string): ParsedProject | null {
  try {
    const configDiagnostics: ts.Diagnostic[] = [];
    const parsed = ts.getParsedCommandLineOfConfigFile(project, {}, {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic(diagnostic: ts.Diagnostic) { configDiagnostics.push(diagnostic); },
    });
    if (!parsed || parsed.errors.length || configDiagnostics.length) return null;
    return { options: parsed.options, files: new Set(parsed.fileNames.map((file) => path.resolve(file))) };
  } catch {
    return null;
  }
}

/** Prove project membership once for a lint plan without caching between plans. */
export function createOxlintProjectLookup(): OxlintProjectLookup {
  const parsedProjects = new Map<string, ParsedProject | null>();
  const nearestProjects = new Map<string, string | null>();

  function parseProject(project: string): ParsedProject | null {
    if (parsedProjects.has(project)) return parsedProjects.get(project) ?? null;
    const parsed = parsedProject(project);
    parsedProjects.set(project, parsed);
    return parsed;
  }

  const explain = (config: OxlintParserConfig, file: string, root: string,
    { typeAware = true }: { typeAware?: boolean } = {}): ProjectLookupResult => {
    const resolvedFile = path.resolve(file);
    const parserOptions = config.languageOptions?.parserOptions ?? {};
    if (parserOptions.projectService || Array.isArray(parserOptions.programs) && parserOptions.programs.length > 0) {
      return { project: null, reason: { code: "typescript-program-service-selection", kind: "capability",
        message: "Oxlint cannot select or validate a TypeScript program supplied through parserOptions.projectService or parserOptions.programs." } };
    }
    if (!typeAware && !parserOptions.project) return { project: null, reason: null };
    const project = configuredProject(config, root);
    if (!project || typeAware && path.basename(project) !== "tsconfig.json") {
      return { project: null, reason: { code: "project-selection-not-standard", kind: "capability",
        message: "Oxlint project discovery cannot be proven equivalent to ESLint for this parser project setting." } };
    }
    if (typeAware) {
      const directory = path.dirname(resolvedFile);
      const boundary = path.resolve(root);
      const key = `${boundary}\0${directory}`;
      if (!nearestProjects.has(key)) nearestProjects.set(key, nearestStandardTsconfig(directory, boundary));
      if (nearestProjects.get(key) !== project) {
        return { project: null, reason: { code: "oxlint-selects-a-different-tsconfig", kind: "capability",
          message: "Oxlint discovers a different tsconfig.json than ESLint selected." } };
      }
    }
    const parsed = parseProject(project);
    if (!parsed) {
      return { project: null, reason: { code: "tsconfig-could-not-be-resolved", kind: "configuration",
        message: "The selected TypeScript project could not be resolved completely." } };
    }
    if (!parsed.files.has(resolvedFile)) {
      return { project: null, reason: { code: "file-is-outside-typescript-project", kind: "configuration",
        message: "The linted file is not included in the selected TypeScript project." } };
    }
    if (typeAware && parsed.options.baseUrl) {
      return { project: null, reason: { code: "oxlint-tsconfig-baseUrl-unsupported", kind: "capability",
        message: "The pinned Oxlint type-aware backend rejects tsconfig.json files with baseUrl (Option 'baseUrl' has been removed)." } };
    }
    return { project, reason: null };
  };
  return Object.assign((config: OxlintParserConfig, file: string, root: string) => explain(config, file, root).project, { explain });
}

/** Prove ESLint and Oxlint select the same standard project and file set. */
export function oxlintOwnedTypeScriptProject(config: OxlintParserConfig, file: string, root: string): string | null {
  return createOxlintProjectLookup()(config, file, root);
}
