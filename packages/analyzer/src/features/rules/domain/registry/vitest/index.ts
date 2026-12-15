import { withProjectionLimitation } from "#src/features/rules/domain/registry/architecture-metadata.js";
import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";
import type { RuleExecutor, RuleSchema } from "#src/features/rules/domain/registry/model.types.js";

const vitestInputs = [
  { path: "testing.client.runner", role: "runner-selection", description: "Selects Vitest as the client test runner whose ESLint rules are enabled." },
  { path: "testing.roots", role: "test-scope", description: "Configured test roots used to classify files analyzed by Vitest rules." },
  { path: "paths.tests", role: "test-root", description: "Repository test root used when deriving the client test plan." },
];

const vitestPolicyInputs = [
  { path: "testingSystem.vitestPolicy", role: "test-execution-policy", description: "The v2 all-managed-Vitest profile activates native Oxlint rules for managed Vitest suites." },
  { path: "testingSystem.suites[].runner", role: "runner-selection", description: "Selects only managed Vitest suites for these rules." },
  { path: "testingSystem.suites[].files", role: "test-scope", description: "The owning suite's include and exclude selectors identify files analyzed by Oxlint." },
  { path: "recognized Vitest declarations and syntax", role: "checker-facts", description: "Oxlint reports bounded AST findings; unresolved helpers and unsupported syntax remain outside recognition." },
];
const vitestV3PolicyInputs = [
  { path: "testingSystem.apiVersion", role: "test-execution-policy", description: "Only an explicitly selected testing-system v3 declaration activates this native Oxlint rule." },
  { path: "testingSystem.vitestPolicy", role: "test-execution-policy", description: "The v3 Vitest profile activates the hoisted API placement requirement for managed Vitest suites." },
  { path: "testingSystem.suites[].runner", role: "runner-selection", description: "Selects only managed Vitest suites for this rule." },
  { path: "testingSystem.suites[].files", role: "test-scope", description: "The owning suite's include and exclude selectors identify files analyzed by Oxlint." },
  { path: "recognized Vitest declarations and syntax", role: "checker-facts", description: "Oxlint reports bounded AST findings; unresolved helpers and unsupported syntax remain outside recognition." },
];

const nativeOxlintRuleNames: Readonly<Record<string, string>> = {
  "VITEST-016": "require-awaited-expect-poll",
  "VITEST-019": "warn-todo",
  "VITEST-032": "no-conditional-tests",
  "VITEST-033": "max-nested-describe",
  "VITEST-034": "no-duplicate-hooks",
  "VITEST-035": "require-to-throw-message",
  "VITEST-036": "require-hook",
  "VITEST-037": "prefer-import-in-mock",
  "VITEST-038": "no-large-snapshots",
  "VITEST-039": "prefer-snapshot-hint",
  "VITEST-040": "hoisted-apis-on-top",
};
const nativeOnlyRuleIds = new Set(["VITEST-032", "VITEST-033", "VITEST-034", "VITEST-035", "VITEST-036", "VITEST-037", "VITEST-038", "VITEST-039", "VITEST-040"]);
const vitestV3RuleIds = new Set(["VITEST-040"]);
const nativeRuleDetails: Readonly<Record<string, string>> = {
  "VITEST-016": "The native Oxlint executor adds recognition for unobserved expect.poll assertions. The existing JavaScript executor continues to cover other supported asynchronous assertion flows; helper behavior outside the configured analysis remains unresolved.",
  "VITEST-019": "The native Oxlint executor adds Vitest .todo detection. The existing JavaScript executor continues to cover other recognized disabled and pending declarations and non-Vitest runners.",
  "VITEST-032": "Checks conditionally registered Vitest cases when the condition and declaration are visible in the selected file. Runtime-generated or imported declarations may be unresolved.",
  "VITEST-033": "Counts nested describe blocks in the selected source. The initial maximum depth is three and can be changed through this rule's max option.",
  "VITEST-034": "Checks duplicate hooks of the same kind within a suite scope. It does not infer resource ownership or prove that moving work to a hook is safe under concurrent cases.",
  "VITEST-035": "Checks positive toThrow assertions that omit an expected error argument. Negative .not.toThrow assertions are outside this requirement.",
  "VITEST-036": "Checks recognized side-effecting calls during test collection. The allowedFunctionCalls option is initially empty; this rule does not prove that every possible side effect is recognized.",
  "VITEST-037": "The policy matcher selects TypeScript test files only. Static module aliases must resolve for the import expression to receive type checking; dynamic paths remain outside recognition.",
  "VITEST-038": "Counts inline snapshot lines using the configured inlineMaxSize, initially 50. External .snap files are outside the selected check.",
  "VITEST-039": "Checks for a descriptive hint when one test contains multiple snapshot assertions. Review generated snapshot diffs after adding or changing hints.",
  "VITEST-040": "Checks recognized Vitest hoisted APIs such as vi.mock when they appear in runtime locations such as test callbacks. Oxlint does not flag module-level calls merely because they follow a constant declaration. Alias and shadowing resolution follows Oxlint's implementation; dynamic calls and arbitrary wrappers may not be recognized.",
};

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
  ["no-conditional-tests", "warning", "VITEST-032", "Register required test cases unconditionally.", "A conditional declaration can silently omit a case when the condition changes across machines or runs.", "Register the case explicitly and express the required platform or environment through the suite variant."],
  ["max-nested-describe", "warning", "VITEST-033", "Keep Vitest suite nesting within the configured maximum depth.", "Deeply nested describe blocks make inherited setup and scenario context harder to follow.", "Flatten the suite hierarchy or split a distinct scenario family into its own file."],
  ["no-duplicate-hooks", "warning", "VITEST-034", "Use at most one hook of each kind in a suite scope.", "Duplicate hooks of one kind can obscure setup and cleanup order and make failure cleanup harder to review.", "Combine related work into one hook with named steps, or document a narrow exception for independent resources."],
  ["require-to-throw-message", "warning", "VITEST-035", "Positive throw assertions must identify the expected error.", "An empty toThrow assertion also accepts an unrelated setup error and can pass for the wrong reason.", "Pass the expected error class or a stable message pattern; a negative toThrow assertion does not need an argument."],
  ["require-hook", "warning", "VITEST-036", "Keep side effects out of Vitest test collection.", "A write performed while a test file is collected can happen even when its test case does not run.", "Move resource setup and cleanup into the appropriate test or suite lifecycle hook, while keeping test registration in collection."],
  ["prefer-import-in-mock", "warning", "VITEST-037", "Use an import expression for typed module mocks.", "A string module path does not let TypeScript associate the mock factory with the imported module type.", "Use vi.mock(import(\"./module\"), factory) when the path is statically resolvable; keep vi.doMock when installation timing matters."],
  ["no-large-snapshots", "warning", "VITEST-038", "Keep inline snapshots within the configured line limit.", "A large inline snapshot makes meaningful output changes harder to notice during review.", "Assert the stable contract directly or split independent outputs while preserving the full intended verification."],
  ["prefer-snapshot-hint", "warning", "VITEST-039", "Name snapshots when one test contains multiple snapshot assertions.", "Without a hint, snapshot identity depends on call order and makes updates harder to review.", "Pass a descriptive hint for each snapshot assertion and review the resulting snapshot changes."],
  ["hoisted-apis-on-top", "warning", "VITEST-040", "Keep Vitest hoisted APIs at module scope.", "Vitest hoists selected APIs such as vi.mock, so calling them from a test or lifecycle callback gives a misleading runtime location and makes mocks harder to reason about.", "Move the hoisted API call out of the test or lifecycle callback and into module scope after imports and directives."],
];

const runnerNeutralRules = new Set(["VITEST-001", "VITEST-003", "VITEST-005", "VITEST-018", "VITEST-019"]);
const runnerQualityInputs = [
  { path: "testingSystem.suites[].runner", role: "runner-selection", description: "Selects the supported test runner profile whose test declarations are checked." },
  { path: "recognized test declarations, assertion calls and control flow", role: "checker-facts", description: "The bounded AST adapter maps recognized declarations and assertions to runner-independent test quality requirements." },
];

export const vitestMessages = Object.fromEntries(definitions.map((
  [ruleOrRules, defaultSeverity, code, summary, reason, fix, messageIds],
) => {
  const vitestExecutors: RuleExecutor[] = nativeOnlyRuleIds.has(code) ? [] : (Array.isArray(ruleOrRules) ? ruleOrRules : [{ rule: ruleOrRules, messageIds }]).map(({ rule, messageIds: ids }) => ({
    provider: "@vitest/eslint-plugin",
    integration: "eslint-plugin",
    rule: `vitest/${rule}`,
    file: "src/features/analysis/infrastructure/eslint/vitest-eslint-config.js",
    ...(ids ? { messageIds: ids.map((messageId) => `${code}::${messageId}`) } : {}),
  }));
  const nativeRuleName = nativeOxlintRuleNames[code];
  const nativeExecutor: RuleExecutor[] = nativeRuleName ? [{
    provider: "oxlint",
    integration: "native",
    rule: `vitest/${nativeRuleName}`,
    file: "src/features/analysis/infrastructure/eslint/oxlint-vitest-runner.js",
  }] : [];
  const commonExecutors: RuleExecutor[] = runnerNeutralRules.has(code) ? ["node-test", "playwright"].map((runner) => ({
    provider: "monoatlas",
    integration: "native",
    rule: `testing-quality/${runner}`,
    file: "src/features/testing/infrastructure/repository/testing-quality.js",
  })) : [];
  const runnerNeutral = runnerNeutralRules.has(code);
  const optionsSchema: RuleSchema = code === "VITEST-033" ? {
    type: "object", properties: { max: { type: "integer", minimum: 1, default: 3 } }, additionalProperties: false,
  } : code === "VITEST-036" ? {
    type: "object", properties: { allowedFunctionCalls: { type: "array", items: { type: "string", minLength: 1 }, default: [] } }, additionalProperties: false,
  } : code === "VITEST-038" ? {
    type: "object", properties: { inlineMaxSize: { type: "integer", minimum: 0, default: 50 } }, additionalProperties: false,
  } : { type: "object", properties: {}, additionalProperties: false };
  const configurationInputs = [
    ...(runnerNeutral ? runnerQualityInputs : vitestInputs),
    ...(nativeRuleName ? vitestV3RuleIds.has(code) ? vitestV3PolicyInputs : vitestPolicyInputs : []),
  ];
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
    ...(nativeRuleDetails[code] ? { details: [...(code === "VITEST-019" ? [
      "Disabled or pending declarations violate this requirement. Conditional Node skip options defer the skip decision to runtime. Playwright supports conditional runtime annotations with an explicit reason. Actual skips and required variants remain subject to TEST-031 and test-gate evidence.",
    ] : []), nativeRuleDetails[code]] } : {}),
    capability: runnerNeutral ? `tests.quality.${code.toLowerCase()}` : `tests.vitest.${Array.isArray(ruleOrRules) ? "valid-expect" : ruleOrRules}`,
    certainty: "static-approximation",
    ...(nativeOnlyRuleIds.has(code) ? { provider: "oxlint" } : runnerNeutral ? {} : { provider: "@vitest/eslint-plugin" }),
    tags: runnerNeutral ? ["tests", "quality"] : ["tests", "vitest", "quality"],
    defaultSeverity,
    configuration: nativeRuleName ? {
      inputs: configurationInputs,
      optionsSchema,
    } : runnerNeutral ? {
      inputs: configurationInputs,
      optionsSchema,
    } : undefined,
    executors: [...vitestExecutors, ...nativeExecutor, ...commonExecutors],
  }), runnerNeutral
    ? "This rule evaluates one runner-independent test quality requirement for explicitly managed suites. Its AST adapter recognizes bounded official APIs; custom wrappers and dynamic generation remain partial."
    : "This rule validates Vitest test declarations in files selected by the configured Vitest suites. It is test-code quality analysis, not a spatial architecture effect, so the rule remains explicitly unmapped.", configurationInputs)];
}));
