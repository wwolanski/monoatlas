import os from "node:os";
import process from "node:process";

import type { AnalysisOptions } from "#src/features/analysis/domain/run-options.types.js";

const MiB = 1024 * 1024;
// Even one package job may index consumer types across all projects.
// Reserve its full heap before admitting additional parallel workers.
const automaticHeapLimitMb = 3072;

function hostResources() {
  const limit = process.constrainedMemory();
  return {
    processors: os.availableParallelism(),
    availableMb: Math.floor(process.availableMemory() / MiB),
    totalMb: Math.floor(Math.min(os.totalmem(), limit || Infinity) / MiB),
  };
}

type WorkerBudget = { concurrency: number; memoryBudgetMb: number; workerMemoryMb: number };
interface ResourcePlan {
  execution: WorkerBudget & AnalysisOptions["execution"];
  resources: WorkerBudget & ReturnType<typeof hostResources> & { automatic: (keyof WorkerBudget)[] };
}

/** Reserve headroom for the coordinator, tool subprocesses and other applications. */
export function checkResources(requested: AnalysisOptions["execution"] = {}, host = hostResources()): ResourcePlan {
  const { processors, availableMb, totalMb } = host;
  const cpuSlots = Math.max(1, processors - 1);
  const automaticBudget = Math.floor(Math.min(availableMb * 0.6, totalMb * 0.5));
  const memoryBudgetMb = requested.memoryBudgetMb === undefined ? Math.max(1024, automaticBudget) : requested.memoryBudgetMb;
  const workerMemoryMb = requested.workerMemoryMb === undefined ? Math.min(automaticHeapLimitMb, memoryBudgetMb) : requested.workerMemoryMb;
  const concurrency = requested.concurrency === undefined
    ? Math.max(1, Math.min(cpuSlots, Math.floor(memoryBudgetMb / workerMemoryMb))) : requested.concurrency;
  const execution = { ...requested, concurrency, memoryBudgetMb, workerMemoryMb };
  const automatic = (["concurrency", "memoryBudgetMb", "workerMemoryMb"] as const).filter((key) => requested[key] === undefined);
  return { execution, resources: { ...host, concurrency, memoryBudgetMb, workerMemoryMb, automatic } };
}
