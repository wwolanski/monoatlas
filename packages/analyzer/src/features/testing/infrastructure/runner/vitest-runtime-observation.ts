import fs from "node:fs/promises";
import path from "node:path";

const CONFIG_FILES = [
  "vitest.config.ts", "vitest.config.mts", "vitest.config.cts", "vitest.config.js", "vitest.config.mjs", "vitest.config.cjs",
  "vite.config.ts", "vite.config.mts", "vite.config.cts", "vite.config.js", "vite.config.mjs", "vite.config.cjs",
];
const OBSERVER_TEMPLATE = [
  'import { expect } from "vitest";',
  'const output = typeof process === "undefined" ? undefined : process.env.MONOATLAS_VITEST_ENVIRONMENT_OBSERVATION;',
  'const projectId = __PROJECT_ID__;',
  'const state = expect.getState();',
  'const moduleId = state.testPath;',
  'if (output && typeof moduleId === "string" && typeof state.environment === "string") {',
  '  try { const fs = await import("node:" + "fs/promises"); await fs.appendFile(output, `${JSON.stringify({ moduleId, environment: state.environment, projectId })}\\n`); } catch { /* Runtime observation is unavailable in non-Node workers. */ }',
  '}',
  "",
].join("\n");

interface VitestRuntimeObservation {
  configPath: string;
  observationPath: string;
}

/** Add a temporary setup file while preserving the suite's resolved Vite/Vitest configuration. */
export async function prepareVitestRuntimeObservation(
  directory: string,
  cwd: string,
  declaredConfig: string | undefined,
): Promise<VitestRuntimeObservation> {
  const observerPath = path.join(directory, "environment-observer.mjs");
  const configPath = path.join(directory, "vitest-observation.config.mjs");
  const observationPath = path.join(directory, "environment-observations.jsonl");
  const configSource = [
    'import { createRequire } from "node:module";',
    `const cwd = ${JSON.stringify(cwd)};`,
    `const directory = ${JSON.stringify(directory)};`,
    `const declaredConfig = ${JSON.stringify(declaredConfig ? path.resolve(cwd, declaredConfig) : null)};`,
    `const observer = ${JSON.stringify(observerPath)};`,
    `const observerTemplate = ${JSON.stringify(OBSERVER_TEMPLATE)};`,
    'const require = createRequire(`${cwd}/package.json`);',
    'const { loadConfigFromFile } = await import(require.resolve("vite"));',
    'const fs = await import("node:fs/promises");',
    'const nodePath = require("node:path");',
    'let configFile = declaredConfig;',
    `if (!configFile) { configFile = ${JSON.stringify(CONFIG_FILES)}.map((name) => nodePath.resolve(cwd, name)).find((candidate) => require("node:fs").existsSync(candidate)) ?? null; }`,
    'let base = {};',
    'if (configFile) { const loaded = await loadConfigFromFile({ command: "serve", mode: "test" }, configFile, cwd); if (!loaded) throw new Error(`Could not load Vitest config ${configFile}.`); base = loaded.config; }',
    'const makeObserverSource = (projectId) => observerTemplate.replace("__PROJECT_ID__", JSON.stringify(projectId));',
    'await fs.writeFile(observer, makeObserverSource(null));',
    'const toArray = (value) => Array.isArray(value) ? value : value ? [value] : [];',
    'const projects = Array.isArray(base.test?.projects) ? await Promise.all(base.test.projects.map(async (project, index) => {',
    '  if (!project || typeof project !== "object" || !project.test || typeof project.test !== "object") return project;',
    '  const projectId = typeof project.test.name === "string" ? project.test.name : typeof project.name === "string" ? project.name : null;',
    '  const projectObserver = nodePath.join(directory, `environment-observer-${index}.mjs`);',
    '  await fs.writeFile(projectObserver, makeObserverSource(projectId));',
    '  return { ...project, test: { ...project.test, setupFiles: [...toArray(project.test.setupFiles), projectObserver] } };',
    '})) : undefined;',
    'const test = { ...base.test, setupFiles: [...toArray(base.test?.setupFiles), observer], ...(projects ? { projects } : {}) };',
    'export default { ...base, test };',
    "",
  ].join("\n");
  await fs.writeFile(configPath, configSource);
  return { configPath, observationPath };
}
