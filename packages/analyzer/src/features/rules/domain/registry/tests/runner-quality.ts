import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";
import { testingContextSchema } from "#src/features/rules/domain/registry/tests/testing-system.js";

const make = (code: string, summary: string, reason: string, fix: string, capability: string, executor: string) => defineMessage({
  code,
  family: "TEST",
  parametersSchema: testingContextSchema,
  subject: "api-call",
  summary,
  reason,
  fix,
  capability,
  certainty: "static-approximation",
  provider: "monoatlas",
  tags: ["tests", "quality", "async"],
  defaultSeverity: "error",
  configuration: {
    inputs: [
      { path: "testingSystem.suites[].runner", role: "runner-selection", description: "Selects the managed Node or Playwright suite whose asynchronous API contract applies." },
      { path: "recognized test AST facts", role: "checker-facts", description: "The bounded runner adapter identifies the assertion or asynchronous browser operation at the reported source location." },
    ],
    optionsSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  executors: [{
    provider: "monoatlas",
    integration: "native",
    rule: executor,
    file: "src/features/testing/infrastructure/adapters/out/repository/testing-quality.js",
  }],
});

/** Node and Playwright assertions expose promises that a runner must observe. */
const nodePlaywrightAsyncAssertion = make(
  "TEST-035",
  "Asynchronous Node and Playwright assertions must be awaited or returned.",
  "A test can finish before an asynchronous assertion settles, hiding a failed expectation.",
  "Await the assertion or return it from the test callback so the runner observes its result.",
  "tests.async-assertions",
  "test-async-assertions",
);

/** Browser automation commands must finish before a test reports its result. */
const playwrightBrowserOperation = make(
  "TEST-036",
  "Playwright browser operations must be awaited or returned.",
  "An unobserved browser operation can continue after the test completes and leave the scenario in an unknown state.",
  "Await the browser operation or return it from the test callback before asserting the outcome.",
  "tests.playwright-browser-operations",
  "playwright-async-operations",
);

export const runnerQualityMessages = {
  nodePlaywrightAsyncAssertion,
  playwrightBrowserOperation,
};
