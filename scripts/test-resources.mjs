import { readTestBudgetInputs, resolveTestBudget } from "@monoatlas/analyzer/testing";

const LOCAL_TEST_POLICY = Object.freeze({
  maxWorkers: 8,
  maxConcurrency: 2,
  // Integration tests launch TypeScript, lint and CLI children. Budget each full process tree.
  budget: Object.freeze({ reserveCpu: 1, reserveMiB: 2048, workerMiB: 1536 }),
});

/** Compatibility adapter for local Vitest configs; the analyzer owns the calculation. */
export function localTestBudget({ ciLimit = null, inputs = readTestBudgetInputs({ ciLimit }) } = {}) {
  const decision = resolveTestBudget(LOCAL_TEST_POLICY, inputs);
  if (decision.status === "over-budget") {
    throw new Error(decision.warnings.join(" ") || "The host cannot fit the test worker budget.");
  }
  for (const warning of decision.warnings) process.emitWarning(warning, { code: "MONOATLAS_TEST_BUDGET" });
  return decision;
}

export function localTestWorkers(options = {}) {
  return localTestBudget(options).maxWorkers;
}


// The controlled adapter supplies both options on the command line after preflight.
// Re-reading free memory here would price the same process tree a second time.
export function vitestProjectLimits({ argv = process.argv, env = process.env } = {}) {
  if (env.MONOATLAS_VITEST_PROFILE_CONTEXT) {
    const workers = argv.find((argument) => /^--maxWorkers=[1-9]\d*$/.test(argument));
    const concurrent = argv.find((argument) => /^--maxConcurrency=[1-9]\d*$/.test(argument));
    if (workers && concurrent) {
      return { maxWorkers: Number(workers.split("=")[1]), maxConcurrency: Number(concurrent.split("=")[1]) };
    }
  }
  return localTestBudget({ ciLimit: env.GITHUB_ACTIONS === "true" ? 6 : null });
}
