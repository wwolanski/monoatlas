import type { VitestQualityInput, VitestQualityResult } from "#src/features/analysis/application/ports/out/types/vitest-quality-port.js";
import { lintOwnerFiles } from "#src/features/analysis/infrastructure/eslint/oxlint-runner.js";
import { evaluateVitestSuites } from "#src/features/analysis/infrastructure/eslint/testing-system-vitest.js";

export const runTestingSystemVitestQuality: (input: VitestQualityInput) => Promise<VitestQualityResult> =
  evaluateVitestSuites.bind(undefined, lintOwnerFiles);
