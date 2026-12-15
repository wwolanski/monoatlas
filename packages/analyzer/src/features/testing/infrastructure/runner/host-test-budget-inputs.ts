import { availableParallelism } from "node:os";

import type { TestBudgetInputs } from "#src/features/testing/domain/test-budget.types.js";

function readAvailableParallelism(): number | null {
  try {
    return typeof availableParallelism === "function" ? availableParallelism() : null;
  } catch {
    return null;
  }
}

function readAvailableMemoryMiB(): number | null {
  try {
    const getAvailableMemory = (process as NodeJS.Process & { availableMemory?: () => number }).availableMemory;
    const bytes = typeof getAvailableMemory === "function" ? getAvailableMemory.call(process) : null;
    return bytes !== null && Number.isFinite(bytes) && bytes >= 0 ? bytes / (1024 ** 2) : null;
  } catch {
    return null;
  }
}

function readOptionalLimit(raw: string | undefined, label: string): number | null {
  if (raw === undefined) return null;
  if (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(Number(raw))) {
    throw new TypeError(`${label} must be a positive safe integer.`);
  }
  return Number(raw);
}

/** Read host telemetry and the user override once for a single test invocation. */
export function readHostTestBudgetInputs(options: {
  readonly ciLimit?: number | null;
  readonly readUserLimit?: boolean;
  readonly readCiLimit?: boolean;
} = {}): TestBudgetInputs {
  const userLimit = options.readUserLimit === false ? null
    : readOptionalLimit(process.env.MONOATLAS_TEST_WORKERS, "MONOATLAS_TEST_WORKERS");
  const environmentCiLimit = options.readCiLimit === false ? null
    : readOptionalLimit(process.env.MONOATLAS_CI_TEST_WORKERS, "MONOATLAS_CI_TEST_WORKERS");
  const configuredCiLimit = options.ciLimit ?? null;
  return {
    availableParallelism: readAvailableParallelism(),
    availableMemoryMiB: readAvailableMemoryMiB(),
    userLimit,
    ciLimit: environmentCiLimit === null ? configuredCiLimit
      : configuredCiLimit === null ? environmentCiLimit : Math.min(environmentCiLimit, configuredCiLimit),
  };
}
