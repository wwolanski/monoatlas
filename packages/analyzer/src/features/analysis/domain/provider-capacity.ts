import type { AnalysisOptions } from "#src/features/analysis/domain/run-options.types.js";

type Settings = Required<NonNullable<AnalysisOptions["execution"]>>;
const DEFAULT_EXECUTION = Object.freeze({
  concurrency: 1,
  memoryBudgetMb: 2048,
  workerMemoryMb: 1024,
  timeoutMs: 120_000,
});
const MAX_TIMER_DELAY_MS = 2_147_483_647;
const EXECUTION_KEYS = new Set(Object.keys(DEFAULT_EXECUTION));

export function admittedWorkerCount({ concurrency, memoryBudgetMb, workerMemoryMb }: Omit<Settings, "timeoutMs">): number {
  return Math.min(concurrency, Math.floor(memoryBudgetMb / workerMemoryMb));
}

export function workspaceProviderCapacity(execution: Partial<Settings> = {}): number {
  return admittedWorkerCount(executionSettings(execution));
}

export function executionSettings(execution: Partial<Settings> = {}): Settings {
  if (!execution || typeof execution !== "object" || Array.isArray(execution)) {
    throw new TypeError("Provider execution settings must be an object.");
  }
  const unknownKeys = Object.keys(execution).filter((key) => !EXECUTION_KEYS.has(key));
  if (unknownKeys.length) throw new TypeError(`Unknown provider execution setting(s): ${unknownKeys.join(", ")}.`);
  const settings: Settings = { ...DEFAULT_EXECUTION };
  for (const key of Object.keys(DEFAULT_EXECUTION) as (keyof Settings)[]) {
    const value = execution[key] === undefined ? DEFAULT_EXECUTION[key] : execution[key];
    if (!Number.isSafeInteger(value) || value <= 0) {
      throw new TypeError(`Provider execution ${key} must be a positive integer.`);
    }
    settings[key] = value;
  }
  if (settings.timeoutMs > MAX_TIMER_DELAY_MS) {
    throw new RangeError(`Provider execution timeoutMs must not exceed ${MAX_TIMER_DELAY_MS} ms.`);
  }
  if (settings.workerMemoryMb > settings.memoryBudgetMb) {
    throw new RangeError(`Provider memory budget (${settings.memoryBudgetMb} MiB) cannot support one provider worker (${settings.workerMemoryMb} MiB). ` +
      "Increase --memory-budget if the host has enough free memory, or lower --worker-memory.");
  }
  return settings;
}
