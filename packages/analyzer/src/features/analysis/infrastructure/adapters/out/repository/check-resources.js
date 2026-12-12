import os from "node:os";
import process from "node:process";

const MiB = 1024 * 1024;

function hostResources() {
  const limit = process.constrainedMemory();
  return {
    processors: os.availableParallelism(),
    availableMb: Math.floor(process.availableMemory() / MiB),
    totalMb: Math.floor(Math.min(os.totalmem(), limit || Infinity) / MiB),
  };
}

/** Reserve headroom for the coordinator, tool subprocesses and other applications. */
export function checkResources(requested = {}, host = hostResources()) {
  const { processors, availableMb, totalMb } = host;
  const cpuSlots = Math.max(1, processors - 1);
  const automaticBudget = Math.floor(Math.min(availableMb * 0.6, totalMb * 0.5));
  const memoryBudgetMb = requested.memoryBudgetMb === undefined ? Math.max(1024, automaticBudget) : requested.memoryBudgetMb;
  const workerMemoryMb = requested.workerMemoryMb === undefined ? Math.min(1024, memoryBudgetMb) : requested.workerMemoryMb;
  const concurrency = requested.concurrency === undefined
    ? Math.max(1, Math.min(cpuSlots, Math.floor(memoryBudgetMb / workerMemoryMb))) : requested.concurrency;
  const execution = { ...requested, concurrency, memoryBudgetMb, workerMemoryMb };
  const automatic = ["concurrency", "memoryBudgetMb", "workerMemoryMb"].filter((key) => requested[key] === undefined);
  return { execution, resources: { ...host, concurrency, memoryBudgetMb, workerMemoryMb, automatic } };
}
