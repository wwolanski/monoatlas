import fs from "node:fs";
import path from "node:path";

import ts from "typescript";

function configuredProject(config, root) {
  const { project, tsconfigRootDir } = config.languageOptions?.parserOptions ?? {};
  if (typeof project !== "string") return null;
  const base = tsconfigRootDir ? path.resolve(tsconfigRootDir) : path.resolve(root);
  return path.resolve(base, project);
}

function nearestStandardTsconfig(directory, boundary) {
  while (directory === boundary || directory.startsWith(`${boundary}${path.sep}`)) {
    const candidate = path.join(directory, "tsconfig.json");
    if (fs.existsSync(candidate)) return candidate;
    if (directory === boundary) break;
    directory = path.dirname(directory);
  }
  return null;
}

function parsedProject(project) {
  try {
    const configDiagnostics = [];
    const parsed = ts.getParsedCommandLineOfConfigFile(project, {}, {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic(diagnostic) { configDiagnostics.push(diagnostic); },
    });
    if (!parsed || parsed.errors.length || configDiagnostics.length) return null;
    return { options: parsed.options, files: new Set(parsed.fileNames.map((file) => path.resolve(file))) };
  } catch {
    return null;
  }
}

/** Prove project membership once for a lint plan without caching between plans. */
export function createOxlintProjectLookup() {
  const parsedProjects = new Map();
  const nearestProjects = new Map();

  function parseProject(project) {
    if (parsedProjects.has(project)) return parsedProjects.get(project);
    const parsed = parsedProject(project);
    parsedProjects.set(project, parsed);
    return parsed;
  }

  const explain = (config, file, root, { typeAware = true } = {}) => {
    const resolvedFile = path.resolve(file);
    const parserOptions = config.languageOptions?.parserOptions ?? {};
    if (parserOptions.projectService || parserOptions.programs?.length) {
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
  const lookup = (config, file, root) => explain(config, file, root).project;
  lookup.explain = explain;
  return lookup;
}

/** Prove ESLint and Oxlint select the same standard project and file set. */
export function oxlintOwnedTypeScriptProject(config, file, root) {
  return createOxlintProjectLookup()(config, file, root);
}
