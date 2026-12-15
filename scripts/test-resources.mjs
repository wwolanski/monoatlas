import { availableParallelism } from "node:os";

// The integration tests also launch TypeScript, lint providers and CLI children.
// Budget for the whole worker tree and keep a third of available RAM in reserve.
export function localTestWorkers({
  processors = availableParallelism(),
  availableBytes = process.availableMemory(),
  limit = process.env.MONOATLAS_TEST_WORKERS,
} = {}) {
  if (limit !== undefined && !/^[1-9]\d*$/.test(limit)) {
    throw new Error("MONOATLAS_TEST_WORKERS must be a positive integer.");
  }
  const memorySlots = Math.floor(availableBytes * (2 / 3) / (1536 * 1024 ** 2));
  return Math.max(1, Math.min(8, processors - 1, memorySlots, Number(limit ?? 8)));
}
