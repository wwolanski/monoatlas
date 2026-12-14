import type { ArchitectureContentKind, ServerArchitectureConfig, ServerScheduleConfig, ServerWorkersConfig } from "#src/features/architecture/index.js";
import { scheduleRuntimeFiles, workerRuntimeFiles } from "#src/features/seed/infrastructure/generation/server-background-runtime.js";

/** Stable result contract for projecting a generated server registration file. */
interface ServerRuntimeRegistration {
  readonly kind: "file";
  readonly path: string;
  readonly content: string;
  readonly contentKind: ArchitectureContentKind;
  readonly technical: true;
  readonly reason: { readonly code: string; readonly message: string };
}

/** Return the generated registration source for one background mechanism. */
export function projectServerRuntimeRegistration(
  kind: string, workspaceRoot: string, configuration: ServerWorkersConfig | ServerScheduleConfig,
  architecture: ServerArchitectureConfig,
): ServerRuntimeRegistration | null {
  const entries = kind === "schedule"
    ? scheduleRuntimeFiles(workspaceRoot, configuration as ServerScheduleConfig, architecture)
    : kind === "workers" ? workerRuntimeFiles(workspaceRoot, configuration as ServerWorkersConfig, architecture) : [];
  return entries.find(({ path: file }) => file === `${workspaceRoot}/${configuration.entry.file}`) ?? null;
}
