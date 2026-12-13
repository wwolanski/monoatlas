import { lintOwnerFiles } from "#src/features/analysis/infrastructure/eslint/oxlint-runner.js";
import { evaluateVitestSuites } from "#src/features/analysis/infrastructure/eslint/testing-system-vitest.js";

export const runTestingSystemVitestQuality: (input: Parameters<typeof evaluateVitestSuites>[1]) => ReturnType<typeof evaluateVitestSuites> = evaluateVitestSuites.bind(undefined, lintOwnerFiles);
