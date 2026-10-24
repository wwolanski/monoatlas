import { defineMessage } from "#src/domain/rules/registry/define-message.js";
import { withProjectionLimitation } from "#src/domain/rules/registry/architecture-metadata.js";

const vitestInputs = [
  { path: "testing.client.runner", role: "runner-selection", description: "Selects Vitest as the client test runner whose ESLint rules are enabled." },
  { path: "testing.roots", role: "test-scope", description: "Configured test roots used to classify files analyzed by Vitest rules." },
  { path: "paths.tests", role: "test-root", description: "Repository test root used when deriving the client test plan." },
];

const definitions = [
  ["expect-expect", "error", "VITEST-001", "Tests must assert the behavior they exercise.", "A test without an assertion can pass without checking its intended result.", "Add an assertion for the observable result the test is responsible for."],
  ["no-commented-out-tests", "error", "VITEST-002", "Remove commented-out test code.", "Inactive test code is not executed and can mislead readers about current coverage.", "Delete the obsolete test or restore it as an active test with a clear purpose."],
  ["no-conditional-expect", "error", "VITEST-003", "Keep assertions out of conditional branches.", "A conditional assertion may not run, so the test can pass without checking the expected behavior.", "Make the expected condition part of the test setup, then assert the result unconditionally."],
  ["no-disabled-tests", "warning", "VITEST-004", "Do not leave tests skipped.", "A skipped test provides no coverage and can hide a known regression.", "Restore the test and fix its setup or behavior. If the behavior is no longer supported, remove the obsolete test."],
  ["no-focused-tests", "error", "VITEST-005", "Do not commit a focused test or suite.", "A focused test causes the runner to omit other tests and can make CI pass without checking the full suite.", "Remove `.only` so the complete configured test suite runs."],
  ["no-identical-title", "error", "VITEST-006", "Use distinct titles for tests in the same suite.", "Duplicate titles make runner output ambiguous and complicate identifying the failing case.", "Give each test a title that describes its distinct input or behavior."],
  ["no-import-node-test", "error", "VITEST-007", "Use Vitest APIs in Vitest test files.", "Node's test runner APIs do not use the configured Vitest runner and can behave differently from the suite.", "Import the equivalent test API from `vitest` and keep the file in the configured Vitest suite."],
  ["no-interpolation-in-snapshots", "error", "VITEST-008", "Keep snapshot contents independent of interpolation values.", "Interpolated snapshot strings can obscure the exact output being checked.", "Assert the complete stable value directly, or use an explicit property or text assertion for the varying value."],
  ["no-mocks-import", "error", "VITEST-009", "Use Vitest's mock API instead of importing its internal mock module.", "The internal mock module is not a stable public API.", "Import `vi` from `vitest` and use its documented mock functions."],
  ["no-standalone-expect", "error", "VITEST-010", "Place each assertion inside a test callback.", "An assertion outside a test is not associated with a test case and may run during module loading.", "Move the assertion into the relevant `it` or `test` callback."],
  ["no-unneeded-async-expect-function", "error", "VITEST-011", "Do not make an assertion callback async unless it awaits work.", "An unnecessary async callback obscures whether the test waits for asynchronous behavior.", "Remove `async` when the callback has no `await`, or await the operation the test must observe."],
  ["prefer-called-exactly-once-with", "error", "VITEST-012", "Use the exact call-count matcher when checking a single invocation.", "A lower-bound call assertion also accepts extra calls and does not prove the intended single-call behavior.", "Use `toHaveBeenCalledExactlyOnceWith(...)` to verify both the arguments and the single invocation."],
  ["require-local-test-context-for-concurrent-snapshots", "error", "VITEST-013", "Give each concurrent snapshot test its own test context.", "Concurrent tests that share snapshot state can write or compare snapshots under the wrong test name.", "Use the test context provided to each concurrent callback for its snapshot assertion."],
  ["valid-describe-callback", "error", "VITEST-014", "Keep suite declarations synchronous and provide a suite callback.", "A suite callback defines tests during collection; asynchronous setup there can make test registration unpredictable.", "Declare tests synchronously in the suite callback and move asynchronous setup into hooks or test callbacks."],
  ["valid-expect", "error", "VITEST-015", "Use a valid Vitest assertion and matcher chain.", "An invalid assertion shape cannot reliably verify the expected result.", "Use a supported `expect(actual).matcher(expected)` form and check the matcher name and arguments."],
  ["valid-expect-in-promise", "error", "VITEST-016", "Await or return promise assertions so Vitest observes their result.", "An unobserved promise assertion can reject after the test has already passed.", "Return or await the assertion promise, and use the appropriate resolves or rejects matcher."],
  ["valid-title", "error", "VITEST-017", "Give each suite and test a valid, descriptive title.", "A missing or invalid title makes test output and failure reports difficult to interpret.", "Pass a non-empty string or supported title function that identifies the behavior under test."],
];

const camelCase = (value) => value.replace(/-([a-z])/g, (_match, letter) => letter.toUpperCase());

export const vitestMessages = Object.fromEntries(definitions.map((
  [rule, defaultSeverity, code, summary, reason, fix],
) => [
  camelCase(rule),
  withProjectionLimitation(defineMessage({
    code,
    summary,
    reason,
    fix,
    capability: `tests.vitest.${rule}`,
    certainty: "static-approximation",
    provider: "@vitest/eslint-plugin",
    tags: ["tests", "vitest", "quality"],
    defaultSeverity,
    executors: [{
      provider: "@vitest/eslint-plugin",
      integration: "eslint-plugin",
      rule: `vitest/${rule}`,
      file: "src/infrastructure/eslint/vitest-eslint-config.js",
    }],
  }), "This rule validates Vitest test declarations in files selected by the configured client test runner and test roots. It is test-code quality analysis, not a spatial architecture effect, so the rule remains explicitly unmapped.", vitestInputs),
]));
