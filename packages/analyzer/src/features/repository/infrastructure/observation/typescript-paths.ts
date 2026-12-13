import path from "node:path";

import ts from "typescript";

import type { Project, ResolverContext } from "#src/features/repository/application/ports/in/types/module-resolution-settings-port.js";
import { typeScriptProjectMembership } from "#src/features/repository/infrastructure/observation/typescript-project-membership.js";

interface PathCache {
  directories: Map<string, string | null>;
  configs: Map<string, { options: ts.CompilerOptions; configPath: string }>;
}

const noProjects = Object.freeze([]);

const inside = (root: string, file: string) => {
  const relative = path.relative(root, file);
  return relative === "" || relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
};
const remember = <T>(cache: Map<string, T>, key: string, value: T) => {
  if (cache.size >= 10_000) cache.delete(cache.keys().next().value!);
  cache.set(key, value);
};

/** Expand the most specific declared paths key, retaining all possible targets. */
export function typeScriptPathTargetsWith(paths: typeof path, specifier: string, options: ts.CompilerOptions, configPath: string): string[] {
  const mappings = options?.paths ?? {};
  const matches = Object.keys(mappings).filter((key) => {
    if (key === specifier) return true;
    if (!key.includes("*") || key.indexOf("*") !== key.lastIndexOf("*")) return false;
    const [before, after] = key.split("*");
    return specifier.length >= before.length + after.length && specifier.startsWith(before) && specifier.endsWith(after);
  });
  const key = matches.includes(specifier) ? specifier
    : matches.sort((a, b) => b.indexOf("*") - a.indexOf("*") || b.length - a.length)[0];
  if (!key) return [];
  const [before, after = ""] = key.split("*");
  const capture = key.includes("*") ? specifier.slice(before.length, specifier.length - after.length) : "";
  const base = options.baseUrl ?? (typeof options.pathsBasePath === "string" ? options.pathsBasePath : undefined) ?? paths.dirname(configPath);
  return [...new Set(mappings[key].map((target) => paths.resolve(base, target.replaceAll("*", capture))))];
}

export const typeScriptPathTargets = typeScriptPathTargetsWith.bind(undefined, path);

/** Read alias facts only; this does not establish TypeScript project membership. */
export function typeScriptPathsForFileWith(useReadPathConfig: typeof readPathConfig, importer: string, root: string, resolverContext: ResolverContext, projects: readonly (string | Project)[] = noProjects): { options: ts.CompilerOptions; configPath: string; }[] {
  const cache: PathCache = resolverContext.cache("typescript-paths", () => ({ directories: new Map(), configs: new Map() }));
  const membership = typeScriptProjectMembership(projects, resolverContext);
  const applicable = membership.applicableProjects(importer);
  const selected = applicable.length ? applicable : /\.[cm]?[jt]sx?$/.test(importer) ? [] : projects;
  const explicit = selected.map((project) => path.resolve(root, typeof project === "string" ? project : project.path))
    .filter((file) => inside(path.dirname(file), importer) && ts.sys.fileExists(file))
    .sort((a, b) => path.dirname(b).length - path.dirname(a).length);
  if (explicit.length) {
    const directory = path.dirname(explicit[0]);
    return explicit.filter((file) => path.dirname(file) === directory).map((file) => useReadPathConfig(file, cache));
  }
  const visited = [];
  let directory = path.dirname(importer);
  let configPath: string | null | undefined = null;
  while (inside(root, directory)) {
    const key = JSON.stringify([root, directory]);
    if (cache.directories.has(key)) {
      configPath = cache.directories.get(key);
      break;
    }
    visited.push(key);
    for (const name of ["tsconfig.json", "jsconfig.json"]) {
      const candidate = path.join(directory, name);
      if (ts.sys.fileExists(candidate)) { configPath = candidate; break; }
    }
    if (configPath || directory === root) break;
    directory = path.dirname(directory);
  }
  for (const key of visited) remember(cache.directories, key, configPath);
  return configPath ? [useReadPathConfig(configPath, cache)] : [];
}

export const typeScriptPathsForFile = typeScriptPathsForFileWith.bind(undefined, readPathConfig);

export function readPathConfig(configPath: string, cache: PathCache): { options: ts.CompilerOptions; configPath: string } {
  if (!cache.configs.has(configPath)) {
    const read = ts.readConfigFile(configPath, (file) => ts.sys.readFile(file));
    if (read.error) throw new Error(ts.flattenDiagnosticMessageText(read.error.messageText, "\n"));
    // File coverage is owned by project discovery; avoid traversing sources here.
    const parsed = ts.parseJsonConfigFileContent(read.config, { ...ts.sys, readDirectory: () => [] },
      path.dirname(configPath), undefined, configPath);
    const errors = parsed.errors.filter(({ code }) => code !== 18002 && code !== 18003);
    if (errors.length) throw new Error(errors.map((error) => ts.flattenDiagnosticMessageText(error.messageText, "\n")).join("\n"));
    remember(cache.configs, configPath, { options: parsed.options, configPath });
  }
  return cache.configs.get(configPath)!;
}
