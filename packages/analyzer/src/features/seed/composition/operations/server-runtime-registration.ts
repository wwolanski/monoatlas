import type { ServerArchitectureConfig, ServerScheduleConfig, ServerWorkersConfig } from "#src/features/architecture/index.js";
import type { generatedEntry } from "#src/features/seed/infrastructure/generation/server-module-files.js";
import { scheduleRuntimeFiles, workerRuntimeFiles } from "#src/features/seed/infrastructure/generation/server-runtime.js";

/** Return the generated registration source for one background mechanism. */
export function projectServerRuntimeRegistration(
  kind: string, workspaceRoot: string, configuration: ServerWorkersConfig | ServerScheduleConfig,
  architecture: ServerArchitectureConfig,
): ReturnType<typeof generatedEntry> | null {
  const entries = kind === "schedule"
    ? scheduleRuntimeFiles(workspaceRoot, configuration as ServerScheduleConfig, architecture)
    : kind === "workers" ? workerRuntimeFiles(workspaceRoot, configuration as ServerWorkersConfig, architecture) : [];
  return entries.find(({ path: file }) => file === `${workspaceRoot}/${configuration.entry.file}`) ?? null;
}
