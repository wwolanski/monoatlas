import type { Settings } from "#src/features/repository/application/ports/in/types/module-resolution-settings-port.js";

/** Bounded owner-local search for a context's statically wired state factory. */
export interface StateContextWiringInput {
  settings: Settings;
  cwd: string;
  scopeRoot: string;
  directories: readonly string[];
  contextFile: string;
  contextName: string;
}
