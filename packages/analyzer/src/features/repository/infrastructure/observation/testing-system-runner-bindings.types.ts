export type Runner = "node-test" | "vitest" | "playwright";
export type RunnerBindings = Map<string, { runner: Runner; importedName: string }>;
export type ModuleCache = Map<string, RunnerBindings>;
export interface ModuleOptions { root?: string; filename?: string; moduleCache?: ModuleCache }
