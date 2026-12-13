import { withProjectionLimitation } from "#src/features/rules/domain/registry/architecture-metadata.js";
import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";
import type { RuleExecutor } from "#src/features/rules/domain/registry/model.js";

const vitestInputs = [
  { path: "testing.client.runner", role: "runner-selection", description: "Selects Vitest as the client test runner whose ESLint rules are enabled." },
  { path: "testing.roots", role: "test-scope", description: "Configured test roots used to classify files analyzed by Vitest rules." },
  { path: "paths.tests", role: "test-root", description: "Repository test root used when deriving the client test plan." },
];

type VitestRule = [
  source: string | { rule: string; messageIds: string[] }[],
  severity: "error" | "warning", code: string, summary: string, reason: string, fix: string, messageIds?: string[],
];

const definitions: VitestRule[] = [
  ["expect-expect", "error", "VITEST-001", "Tests must assert the behavior they exercise.", "A test without an assertion can pass without checking its intended result.", "Add an assertion for the observable result the test is responsible for."],
  ["no-commented-out-tests", "error", "VITEST-002", "Remove commented-out test code.", "Inactive test code is not executed and can mislead readers about current coverage.", "Delete the obsolete test or restore it as an active test with a clear purpose."],
  ["no-conditional-expect", "error", "VITEST-003", "Keep assertions out of conditional branches.", "A conditional assertion may not run, so the test can pass without checking the expected behavior.", "Make the expected condition part of the test setup, then assert the result unconditionally."],
  ["no-disabled-tests", "warning", "VITEST-018", "Executable tests must provide a callback.", "A test declaration without a callback does not execute a test body.", "Provide a function callback containing the test setup and assertions.", ["missingFunction"]],
  ["no-disabled-tests", "warning", "VITEST-019", "Tests and suites must not be disabled or made pending.", "Disabled and pending tests do not verify behavior and can conceal regressions.", "Restore the test or suite and address the behavior it was meant to cover.", ["pending", "pendingSuite", "pendingTest", "disabledSuite", "disabledTest"]],
  ["no-focused-tests", "error", "VITEST-005", "Do not commit a focused test or suite.", "A focused test causes the runner to omit other tests and can make CI pass without checking the full suite.", "Remove `.only` so the complete configured test suite runs."],
  ["no-identical-title", "error", "VITEST-006", "Use distinct titles for tests in the same suite.", "Duplicate titles make runner output ambiguous and complicate identifying the failing case.", "Give each test a title that describes its distinct input or behavior."],
  ["no-import-node-test", "error", "VITEST-007", "Use Vitest APIs in Vitest test files.", "Node's test runner APIs do not use the configured Vitest runner and can behave differently from the suite.", "Import the equivalent test API from `vitest` and keep the file in the configured Vitest suite."],
  ["no-interpolation-in-snapshots", "error", "VITEST-008", "Keep snapshot contents independent of interpolation values.", "Interpolated snapshot strings can obscure the exact output being checked.", "Assert the complete stable value directly, or use an explicit property or text assertion for the varying value."],
  ["no-mocks-import", "error", "VITEST-009", "Use Vitest's mock API instead of importing its internal mock module.", "The internal mock module is not a stable public API.", "Import `vi` from `vitest` and use its documented mock functions."],
  ["no-standalone-expect", "error", "VITEST-010", "Place each assertion inside a test callback.", "An assertion outside a test is not associated with a test case and may run during module loading.", "Move the assertion into the relevant `it` or `test` callback."],
  ["no-unneeded-async-expect-function", "error", "VITEST-011", "Do not make an assertion callback async unless it awaits work.", "An unnecessary async callback obscures whether the test waits for asynchronous behavior.", "Remove `async` when the callback has no `await`, or await the operation the test must observe."],
  ["prefer-called-exactly-once-with", "error", "VITEST-012", "Use the exact call-count matcher when checking a single invocation.", "A lower-bound call assertion also accepts extra calls and does not prove the intended single-call behavior.", "Use `toHaveBeenCalledExactlyOnceWith(...)` to verify both the arguments and the single invocation."],
  ["require-local-test-context-for-concurrent-snapshots", "error", "VITEST-013", "Give each concurrent snapshot test its own test context.", "Concurrent tests that share snapshot state can write or compare snapshots under the wrong test name.", "Use the test context provided to each concurrent callback for its snapshot assertion."],
  ["valid-describe-callback", "error", "VITEST-020", "Suite declarations must provide a name and function callback.", "A suite callback defines tests during collection; a missing or non-function callback cannot register the suite reliably.", "Pass a descriptive suite name and a function that declares its tests.", ["nameAndCallback", "secondArgumentMustBeFunction"]],
  ["valid-describe-callback", "error", "VITEST-021", "Suite callbacks must not accept unexpected arguments.", "Vitest does not provide arbitrary callback arguments to suite declarations.", "Remove callback parameters that are not supplied by the suite API.", ["unexpectedDescribeArgument"]],
  ["valid-describe-callback", "error", "VITEST-022", "Suite callbacks must not return a value.", "Suite callbacks declare tests during collection; returning a value does not define supported suite behavior.", "Declare tests and hooks in the callback without returning a value.", ["unexpectedReturnInDescribe"]],
  [[{ rule: "valid-expect-in-promise", messageIds: ["expectInFloatingPromise"] }, { rule: "valid-expect", messageIds: ["asyncMustBeAwaited", "promisesWithAsyncAssertionsMustBeAwaited"] }], "error", "VITEST-016", "Await or return asynchronous assertions so Vitest observes their result.", "An unobserved promise assertion can reject after the test has already passed.", "Return or await the assertion promise, and use the appropriate resolves or rejects matcher."],
  ["valid-expect", "error", "VITEST-023", "Pass the supported number of arguments to expect.", "An unsupported argument count makes the asserted value ambiguous or invalid.", "Pass the actual value with an optional assertion message; put the expected value in the matcher call.", ["tooManyArgs", "notEnoughArgs"]],
  ["valid-expect", "error", "VITEST-024", "Call a matcher on each expectation.", "An expectation without a called matcher does not verify a result.", "Call a supported matcher and provide the expected value when it requires one.", ["matcherNotFound", "matcherNotCalled"]],
  ["valid-expect", "error", "VITEST-025", "Use supported modifiers in expectation chains.", "An unknown modifier does not express a valid Vitest assertion.", "Replace the modifier with a supported Vitest modifier such as `resolves`, `rejects`, or `not`.", ["modifierUnknown"]],
  ["valid-title", "error", "VITEST-026", "Use a supported value for each test and suite title.", "Vitest needs a string or supported title function to identify the test in reports.", "Pass a string title or a supported function or class name.", ["titleMustBeString"]],
  ["valid-title", "error", "VITEST-027", "Give each suite and test a non-empty title.", "An empty title makes test output and failure reports difficult to interpret.", "Describe the behavior or case in a non-empty title.", ["emptyTitle"]],
  ["valid-title", "error", "VITEST-028", "Do not repeat the test function name at the start of a title.", "A redundant `it` or `test` prefix makes the reported title less readable.", "Remove the repeated function name from the beginning of the title.", ["duplicatePrefix"]],
  ["valid-title", "error", "VITEST-029", "Remove accidental whitespace at the start or end of titles.", "Leading or trailing spaces make test names harder to scan and compare.", "Trim the title while preserving intentional spaces inside it.", ["accidentalSpace"]],
  ["valid-title", "error", "VITEST-030", "Avoid configured disallowed words in suite and test titles.", "Configured words can make titles misleading or unsuitable for the project's test reports.", "Replace the disallowed word with a precise description of the test behavior.", ["disallowedWord"]],
  ["valid-title", "error", "VITEST-031", "Use suite and test titles that satisfy the configured title pattern.", "Configured title patterns keep reports consistent with the repository's naming requirements.", "Adjust the title to satisfy the configured pattern or update the owning native Vitest rule configuration.", ["mustMatch", "mustNotMatch", "mustMatchCustom", "mustNotMatchCustom"]],
];

const runnerNeutralRules = new Set(["VITEST-001", "VITEST-003", "VITEST-005", "VITEST-018", "VITEST-019"]);
const runnerQualityInputs = [
  { path: "testingSystem.suites[].runner", role: "runner-selection", description: "Selects the supported test runner profile whose test declarations are checked." },
  { path: "recognized test declarations, assertion calls and control flow", role: "checker-facts", description: "The bounded AST adapter maps recognized declarations and assertions to runner-independent test quality requirements." },
];

export const vitestMessages = Object.fromEntries(definitions.map((
  [ruleOrRules, defaultSeverity, code, summary, reason, fix, messageIds],
) => {
  const vitestExecutors: RuleExecutor[] = (Array.isArray(ruleOrRules) ? ruleOrRules : [{ rule: ruleOrRules, messageIds }]).map(({ rule, messageIds: ids }) => ({
    provider: "@vitest/eslint-plugin",
    integration: "eslint-plugin",
    rule: `vitest/${rule}`,
    file: "src/features/analysis/infrastructure/adapters/out/eslint/vitest-eslint-config.js",
    ...(ids ? { messageIds: ids.map((messageId) => `${code}::${messageId}`) } : {}),
  }));
  const commonExecutors: RuleExecutor[] = runnerNeutralRules.has(code) ? ["node-test", "playwright"].map((runner) => ({
    provider: "monoatlas",
    integration: "native",
    rule: `testing-quality/${runner}`,
    file: "src/features/testing/infrastructure/adapters/out/repository/testing-quality.js",
  })) : [];
  const runnerNeutral = runnerNeutralRules.has(code);
  return [code, withProjectionLimitation(defineMessage({
    code,
    summary,
    reason,
    fix,
    ...(code === "VITEST-001" ? { details: [
      "The Node recognizer follows supported same-file helper calls and callback invocations, including observed async calls and subtests. Arbitrary imported wrappers and dynamic dispatch are outside the bounded static analysis.",
    ] } : {}),
    ...(code === "VITEST-003" ? { details: [
      "The Playwright recognizer can evaluate a guard separately for each test registered directly in a const for-of loop over an inline literal array. It follows primitive bindings and preceding local constants. Runtime values and unsupported control flow remain subject to the conditional assertion check.",
    ] } : {}),
    ...(code === "VITEST-019" ? { details: [
      "Disabled or pending declarations violate this requirement. Conditional Node skip options defer the skip decision to runtime. Playwright supports conditional runtime annotations with an explicit reason. Actual skips and required variants remain subject to TEST-031 and test-gate evidence.",
    ] } : {}),
    capability: runnerNeutral ? `tests.quality.${code.toLowerCase()}` : `tests.vitest.${Array.isArray(ruleOrRules) ? "valid-expect" : ruleOrRules}`,
    certainty: "static-approximation",
    ...(runnerNeutral ? {} : { provider: "@vitest/eslint-plugin" }),
    tags: runnerNeutral ? ["tests", "quality"] : ["tests", "vitest", "quality"],
    defaultSeverity,
    configuration: runnerNeutral ? {
      inputs: runnerQualityInputs,
      optionsSchema: { type: "object", properties: {}, additionalProperties: false },
    } : undefined,
    executors: [...vitestExecutors, ...commonExecutors],
  }), runnerNeutral
    ? "This rule evaluates one runner-independent test quality requirement for explicitly managed suites. Its AST adapter recognizes bounded official APIs; custom wrappers and dynamic generation remain partial."
    : "This rule validates Vitest test declarations in files selected by the configured Vitest suites. It is test-code quality analysis, not a spatial architecture effect, so the rule remains explicitly unmapped.", runnerNeutral ? runnerQualityInputs : vitestInputs)];
}));
