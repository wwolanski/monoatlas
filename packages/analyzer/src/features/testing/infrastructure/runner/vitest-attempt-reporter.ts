interface VitestCase {
  id: string;
  module: { moduleId: string };
  name: string;
  fullName: string;
  project?: { name: string };
  options?: { fails?: boolean; mode?: string };
  result(): { state: string; duration?: number; errors?: readonly { message?: string; stack?: string }[] };
  diagnostic(): { retryCount?: number; repeatCount?: number; duration?: number } | undefined;
}
import fs from "node:fs";

/** Capture the final Vitest test-case objects, including retry metadata. */
export default class VitestAttemptReporter {
  onTestCaseResult(testCase: VitestCase): void {
    const result = testCase.result();
    const diagnostic = testCase.diagnostic();
    const record = {
      id: testCase.id,
      moduleId: testCase.module.moduleId,
      name: testCase.name,
      fullName: testCase.fullName,
      project: testCase.project?.name ?? null,
      expectedFailure: testCase.options?.fails === true,
      mode: testCase.options?.mode,
      diagnostic: diagnostic ? {
        retryCount: diagnostic.retryCount,
        repeatCount: diagnostic.repeatCount,
        duration: diagnostic.duration,
      } : null,
      result: {
        state: result.state,
        duration: result.duration,
        errors: result.errors?.map(({ message, stack }) => ({ message, stack })) ?? [],
      },
    };
    fs.appendFileSync(process.env.MONOATLAS_VITEST_ATTEMPT_REPORT!, `${JSON.stringify(record)}\n`);
  }
}
