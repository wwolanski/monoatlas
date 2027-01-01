import type { RunnerCase } from "#src/features/testing/infrastructure/runner/contract.types.js";

interface PlaywrightError { message?: string; value?: string; stack?: string; location?: unknown }
interface PlaywrightSuite {
  title: string; file?: string; projectName?: string; suites?: PlaywrightSuite[];
  specs?: { id: string; file?: string; title: string; projectName?: string;
    tests?: { id?: string; projectName?: string; location?: { file: string }; expectedStatus?: string; status?: string;
      results?: { status: string; retry?: number; duration?: number; errors?: PlaywrightError[] }[] }[] }[];
}
export interface PlaywrightInput {
  config?: { rootDir?: string; projects?: { name: string }[]; filteredProjects?: { name: string }[] };
  suites?: PlaywrightSuite[]; selectedFiles?: string[]; cases?: RunnerCase[];
  errors?: PlaywrightError[];
}
