import type { WorkerSupervisor } from "#cli/run-supervisor.types.js";

import type { RunObserverOptions } from "@monoatlas/analyzer/run-events";


type Options = RunObserverOptions & { supervisor?: WorkerSupervisor; onCommitStarted?: () => void };
export interface RunObservation {
  supervisor?: WorkerSupervisor;
  start(repositoryRoot: string): Promise<Options>;
}
