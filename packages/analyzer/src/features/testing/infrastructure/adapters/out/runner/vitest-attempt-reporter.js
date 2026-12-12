import fs from "node:fs";

/** Capture the final Vitest test-case objects, including retry metadata. */
export default class VitestAttemptReporter {
  onTestCaseResult(testCase) {
    const result = testCase.result();
    const record = {
      id: testCase.id,
      moduleId: testCase.module.moduleId,
      name: testCase.name,
      fullName: testCase.fullName,
      project: testCase.project?.name ?? null,
      expectedFailure: testCase.options?.fails === true,
      mode: testCase.options?.mode,
      diagnostic: testCase.diagnostic() ? {
        retryCount: testCase.diagnostic().retryCount,
        repeatCount: testCase.diagnostic().repeatCount,
        duration: testCase.diagnostic().duration,
      } : null,
      result: {
        state: result.state,
        duration: result.duration,
        errors: result.errors?.map(({ message, stack }) => ({ message, stack })) ?? [],
      },
    };
    fs.appendFileSync(process.env.MONOATLAS_VITEST_ATTEMPT_REPORT, `${JSON.stringify(record)}\n`);
  }
}
