import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";
import type { RuleSchema } from "#src/features/rules/domain/registry/model.types.js";

const contextProperties = {
  owner: { type: "string", minLength: 1 },
  sourceRoots: { type: "array", items: { type: "string" } },
  testRoot: { type: "string", minLength: 1 },
  suiteIds: { type: "array", items: { type: "string" } },
  requirementIds: { type: "array", items: { type: "string" } },
};
// Empty context denotes an unresolved declaration; a resolved projection must
// provide every owner/scope input, rather than a partially populated context.
export const testingContextSchema = {
  type: "object", properties: contextProperties, additionalProperties: false,
  anyOf: [
    { type: "object", properties: {}, additionalProperties: false },
    { type: "object", properties: contextProperties, required: Object.keys(contextProperties), additionalProperties: false },
  ],
};

const testingSourceRootContextSchema: RuleSchema = {
  type: "object",
  properties: {
    owner: { type: "string", minLength: 1 },
    path: { type: "string", minLength: 1 },
    expectedKind: { enum: ["file", "directory", "file-or-directory"] },
    variant: { type: "string", minLength: 1 },
    actualKind: { enum: ["file", "directory", "missing", "other", "unknown", "blocked-by-file"] },
  },
  anyOf: [
    { type: "object", properties: {}, additionalProperties: false },
    { type: "object", properties: {
      owner: { type: "string", minLength: 1 }, path: { type: "string", minLength: 1 },
      expectedKind: { enum: ["file", "directory", "file-or-directory"] }, variant: { type: "string", minLength: 1 },
      actualKind: { enum: ["file", "directory", "missing", "other", "unknown", "blocked-by-file"] },
    }, required: ["owner", "path", "expectedKind", "variant", "actualKind"], additionalProperties: false },
  ],
};

// Each entry is one independently controlled obligation. Runtime evidence never
// changes file ownership, rule activation, or the meaning of a static requirement.
type TestRequirement = [code: string, name: string, subject: string, summary: string, reason: string, fix: string];

const vitestPolicyContextSchema: RuleSchema = {
  type: "object",
  properties: {
    ...contextProperties,
    nestedAnalysis: {
      type: "object",
      properties: { matlasCheckMaxWorkers: { type: "integer", minimum: 1 } },
      required: ["matlasCheckMaxWorkers"],
      additionalProperties: false,
    },
  },
  required: [...Object.keys(contextProperties), "nestedAnalysis"],
  additionalProperties: false,
};

const vitestPolicyInputs = [
  { path: "testingSystem.vitestPolicy", role: "test-execution-policy", description: "The v2 all-managed-Vitest profile activates static resource requirements and required execution settings." },
  { path: "testingSystem.suites[].runner", role: "runner-selection", description: "Only managed suites resolved to Vitest are in this policy scope." },
  { path: "testingSystem.suites[].files", role: "test-scope", description: "Suite include and exclude selectors identify the files inspected by the bounded static checks." },
  { path: "recognized test AST, owner source roots and resolved execution evidence", role: "checker-facts", description: "Adapters report only recognized operations or effective runner settings; incomplete facts remain unknown." },
];
const vitestV3PolicyInputs = [
  { path: "testingSystem.apiVersion", role: "test-execution-policy", description: "Only an explicitly selected testing-system v3 declaration activates these additional requirements." },
  { path: "testingSystem.vitestPolicy", role: "test-execution-policy", description: "The v3 Vitest profile activates independent state-isolation requirements for managed Vitest suites." },
  { path: "testingSystem.suites[].runner", role: "runner-selection", description: "Only managed suites resolved to Vitest are in this policy scope." },
  { path: "testingSystem.suites[].files", role: "test-scope", description: "Suite include and exclude selectors identify files inspected by the bounded static checks." },
  { path: "recognized test AST facts", role: "checker-facts", description: "The adapter reports only directly recognized process-wide mutations inside concurrent cases or inherited concurrent suites." },
];

const vitestPolicyStaticRules = new Set(["TEST-038", "TEST-039", "TEST-040", "TEST-041", "TEST-044", "TEST-050", "TEST-051", "TEST-052"]);
const vitestPolicyEvidenceRules = new Set(["TEST-046", "TEST-047", "TEST-048", "TEST-049", "TEST-053", "TEST-054", "TEST-055"]);
const vitestV3RuleIds = new Set(["TEST-050", "TEST-051", "TEST-052", "TEST-053", "TEST-054", "TEST-055"]);
const vitestPolicyDetails: Readonly<Record<string, string>> = {
  "TEST-038": "Recognizes direct Node net/http server listen calls with a fixed positive numeric TCP port, including a port in a supported options object. Clients, file sockets, unrelated listen methods, and unresolved wrappers are outside the check.",
  "TEST-039": "Recognizes bounded Node filesystem write APIs with a statically resolved target in a shared working or temporary directory. Dynamic targets and unresolved wrappers remain unknown; common reads are allowed.",
  "TEST-040": "Recognizes direct process.env writes/deletes and vi.stubEnv in a Vitest case marked concurrent, including an inherited concurrent suite. It does not infer races through arbitrary helpers or computed calls.",
  "TEST-041": "Compares recognized write targets with resolved owner source roots, including supported symlink and nearest-existing-parent resolution. A source-root target is reported only as TEST-041, not again as TEST-039.",
  "TEST-044": "Recognizes direct Node spawn or execFile calls whose complete argument array invokes matlas check. Dynamic executables, incomplete arguments, shell commands, and actual CPU usage are not inferred.",
  "TEST-046": "Evaluates only effective isolate values captured for the selected project after CLI overrides. Declared-only settings and incomplete run evidence cannot confirm this requirement.",
  "TEST-047": "Evaluates only effective fileParallelism values captured for the selected project after CLI overrides. A worker limit of one remains compatible when file parallelism is enabled.",
  "TEST-048": "Evaluates only the effective pool captured for the selected project after CLI overrides. Missing or declared-only values remain unconfirmed rather than becoming a violation.",
  "TEST-049": "Evaluates only the effective sequence.concurrent value captured for the selected project after CLI overrides. Local concurrent cases are not prohibited by this global setting check.",
  "TEST-050": "Recognizes direct Vitest fake-timer activation and restoration calls in a concurrent test or inherited concurrent suite. Aliased APIs, arbitrary helpers, and effects from imported modules are outside recognition.",
  "TEST-051": "Recognizes direct assignments, updates, and deletes of process-wide global properties in a concurrent test or inherited concurrent suite. Computed keys, arbitrary helpers, and imported-module effects remain outside recognition.",
  "TEST-052": "Recognizes direct process.chdir calls in a concurrent test or inherited concurrent suite. Aliases, wrappers, and changes made outside the selected test file are outside recognition.",
  "TEST-053": "Compares the environment recorded by the selected run with the suite environment required by executionPolicy.environmentProof. Missing measurements remain unconfirmed; project proof does not establish per-module equivalence.",
  "TEST-054": "Checks the applied Node and Playwright arguments and the resolved Vitest worker limit against the allocation. A limit does not measure active processes.",
  "TEST-055": "Compares the effective Vitest case-concurrency limit recorded for the selected run with executionPolicy.maxConcurrency. Missing or declared-only values remain unconfirmed; this check does not apply to other runners.",
};
const vitestPolicyWarnings = new Set(["TEST-044", "TEST-047"]);

const requirements: TestRequirement[] = [
  ["TEST-008", "mirroredTestDirectories", "directory-layout", "Local mirrored tests must follow their responsibility's path relative to its owner.", "The owner-relative mirror identifies the production responsibility without erasing source roots.", "Move the test to the reported owner-relative mirror; keep cross-responsibility scenarios in integration or e2e."],
  ["TEST-009", "testFileNames", "source-code", "Executable test names must follow their language's explicit level profile.", "An explicit level makes test selection and reports unambiguous.", "Rename the test with its declared unit, integration, or e2e level and update runner selectors and references."],
  ["TEST-010", "testOwnerResolved", "responsibility-location", "Every executable test must have a resolved declared owner.", "Unresolved ownership cannot establish import permissions or the test's expected location.", "Declare the owning boundary or move the test beneath the correct existing owner."],
  ["TEST-011", "testSubjectLocation", "responsibility-location", "A test must be located in the scope determined by its declared subjects and suite placement policy.", "Local behavior and collaboration between owners have different responsibility boundaries.", "Place the scenario in the reported responsibility scope. For a suite that runs within its own workspace, declare host placement if it owns the cross-owner scenario."],
  ["TEST-012", "testDirectoryLevel", "directory-layout", "A test's declared level must agree with its reserved directory category.", "Runner selection and the reported level must describe the same scenario.", "Place integration and e2e scenarios in the matching category or the appropriate local responsibility mirror."],
  ["TEST-013", "scenarioHeaderPresent", "source-code", "Integration and e2e test files must declare a scenario header.", "The scenario declaration identifies the behavior and scope that the test claims to exercise.", "Add a leading scenario header with scenario-id, targets, scenario, flow, and expect."],
  ["TEST-014", "scenarioHeaderSingle", "source-code", "A test file must contain at most one scenario header.", "Multiple scenario declarations give the file ambiguous scope and identity.", "Combine the metadata into a single scenario header or split distinct scenario families into separate files."],
  ["TEST-015", "scenarioHeaderPosition", "source-code", "A scenario header must precede executable code after the allowed preamble.", "A leading declaration allows consistent discovery of the file's scenario contract.", "Move the scenario header before imports and code, after any shebang, license, or required directive."],
  ["TEST-016", "scenarioHeaderSyntax", "source-code", "Scenario metadata must use the supported tag grammar.", "Unknown tags, repeated tags, and malformed values cannot be interpreted consistently.", "Correct the reported tag syntax and use each supported tag at most once."],
  ["TEST-017", "scenarioIdDeclared", "source-code", "A scenario header must declare a non-empty scenario-id.", "Stable scenario identity links cases, variants, requirements, and execution evidence.", "Declare a stable non-empty @scenario-id in the existing header."],
  ["TEST-018", "scenarioTargetsDeclared", "source-code", "A scenario header must declare non-empty targets.", "Explicit subjects let the resolver determine the scenario's scope independently of its location.", "Declare the tested owner, unit, or responsibility in @targets."],
  ["TEST-019", "scenarioDescriptionDeclared", "source-code", "A scenario header must declare a non-empty behavior description.", "The scenario description states the behavior that requires review and evidence.", "Describe the scenario's behavior in @scenario using a concrete non-placeholder value."],
  ["TEST-020", "scenarioFlowDeclared", "source-code", "A scenario header must declare a non-empty flow.", "The flow describes the collaboration the scenario claims to exercise.", "Describe the participating steps in @flow using a concrete non-placeholder value."],
  ["TEST-021", "scenarioExpectationDeclared", "source-code", "A scenario header must declare a non-empty expected result.", "An explicit observable result makes the scenario's intended assertion reviewable.", "Describe the observable result in @expect using a concrete non-placeholder value."],
  ["TEST-022", "scenarioTargetResolves", "source-code", "Each scenario target must resolve to an existing architecture subject.", "An unknown target cannot establish the scenario's responsibility or scope.", "Correct the qualified target reference or declare its actual owner, unit, or responsibility."],
  ["TEST-023", "scenarioRequirementResolves", "source-code", "Each covers reference must identify a declared behavior requirement.", "Unknown requirement links cannot supply traceable behavior evidence.", "Correct @covers or declare the actual behavior requirement in the owning register."],
  ["TEST-024", "scenarioIdUnique", "source-code", "Scenario IDs must be unique within the repository.", "Duplicate scenario identities make evidence and requirement links ambiguous.", "Assign a distinct stable scenario-id to each file's scenario family."],
  ["TEST-025", "testParticipantsConsistent", "source-code", "Declared test participants must agree with recognized harness and runtime facts.", "Contradictory real or mocked participants misstate the scope of execution evidence.", "Correct the participant declaration or harness and locate the scenario according to its actual subjects."],
  ["TEST-026", "primaryTestSuiteDeclared", "source-code", "Every executable test must have a primary test suite.", "An unassigned test has no required execution path.", "Add the test to its intended primary suite's explicit selectors."],
  ["TEST-027", "primaryTestSuiteUnique", "source-code", "A test must not belong to overlapping primary suites.", "Accidental duplicate suite membership obscures execution completeness and case identity.", "Remove the overlapping primary selection; express intended repetition as variants of one suite."],
  ["TEST-028", "declaredTestDiscovered", "source-code", "Every declared test must be selected by its runner's actual discovery.", "A matching declaration glob does not prove that the runner collects the test.", "Repair runner configuration or selectors so real discovery includes the declared test."],
  ["TEST-029", "discoveredTestModeled", "source-code", "Every runner-discovered test must be included in the repository test model.", "Unmodeled runner inputs leave ownership and required execution incomplete.", "Declare the discovered test and owner or correct unintended runner selection."],
  ["TEST-030", "requiredSuiteActive", "source-code", "Each required suite must contain active executable cases.", "An empty required suite cannot verify the behavior assigned to it.", "Provide active cases for the required suite or explicitly correct its declared executable scope."],
  ["TEST-031", "testSkipsJustified", "source-code", "Required cases must not be skipped without an applicable declared allowance.", "Skipped, pending, and expected-failure cases do not establish passed behavior.", "Restore execution or declare a precise current platform or quarantine allowance and replacement evidence where required."],
  ["TEST-032", "coverageDenominatorComplete", "source-code", "Coverage must account for the declared production inventory.", "Omitting unimported production code distorts the coverage denominator.", "Include the reported production files in instrumentation or declare a justified technical exclusion."],
  ["TEST-033", "coverageThresholdMet", "source-code", "Every enforced coverage metric must meet its declared threshold.", "Each owner controls its required coverage independently for each metric.", "Add behavior tests for the reported uncovered scope until the declared metric threshold is met."],
  ["TEST-034", "behaviorRequirementLinked", "source-code", "Every declared behavior requirement must have an active test link.", "A declared requirement without an active test lacks an executable verification path.", "Link an active scenario to the requirement and provide current required-variant evidence and review."],
  ["TEST-037", "testingSourceRootExists", "file-presence", "Each active source root declared by a test owner must resolve to an entry of the expected kind.", "A stale source root leaves the test model without a reliable production subject for ownership and coverage.", "Correct {{path}} in the owner’s sourceRoots, restore the required source entry or remove the obsolete declaration for {{variant}}."],
  ["TEST-038", "testServerPortIsDynamic", "api-call", "A test server must request an available port instead of binding a fixed TCP port.", "A fixed port can already be occupied by another process or parallel test run.", "Listen on port 0 and read the address assigned by the operating system after the server starts."],
  ["TEST-039", "testWritesUsePrivateDirectory", "external-effect", "A test must not write results to a fixed shared path outside production source roots.", "Concurrent attempts can overwrite one another when they share a temporary or working-directory destination.", "Create a private directory with mkdtemp for each attempt, write inside it, and remove only that directory during cleanup."],
  ["TEST-040", "concurrentTestsDoNotMutateProcessEnvironment", "external-effect", "A concurrent test must not mutate process-wide environment variables.", "Another concurrent case can observe a temporary value before the first case restores the process environment.", "Inject the needed value into the unit under test or make the cases sequential and restore state after each case."],
  ["TEST-041", "testsDoNotWriteToSourceRoots", "external-effect", "A test must not write into a resolved production source root.", "A source-tree write changes inputs used by analysis and can affect other tests or later checks.", "Write to a private fixture or temporary copy and leave the owner's source roots unchanged."],
  ["TEST-044", "nestedMatlasCheckWorkerLimit", "project", "A nested matlas check must declare an analysis worker limit within the testing budget.", "Nested full analysis pools can multiply resource use across test workers.", "Pass --workers with an integer no greater than the Vitest policy's nestedAnalysis.matlasCheckMaxWorkers value."],
  ["TEST-046", "vitestExecutionIsolatesFiles", "project", "A required Vitest run must isolate test files as declared by its execution policy.", "Without file isolation, module state can leak from one file into another and change results with execution order.", "Restore the effective isolate setting required by the Vitest policy; a declared setting alone is not evidence of the effective run."],
  ["TEST-047", "vitestExecutionAllowsFileParallelism", "project", "A required Vitest run must allow file parallelism as declared by its execution policy.", "Disabling file parallelism can serialize an entire suite and hide an unintended runner setting.", "Enable effective file parallelism. A one-worker limit remains compatible with this requirement."],
  ["TEST-048", "vitestExecutionUsesDeclaredPool", "project", "A required Vitest run must use the pool declared by its execution policy.", "A different pool changes process isolation and may not meet the selected execution profile.", "Use the effective pool required by the Vitest policy and provide complete run evidence."],
  ["TEST-049", "vitestExecutionDisablesGlobalConcurrentCases", "project", "A required Vitest run must not enable concurrency for every test case.", "Global case concurrency can overlap mutations within a file and invalidate otherwise isolated tests.", "Set sequence.concurrent to false and use local concurrent declarations only after reviewing their independence."],
  ["TEST-050", "concurrentTestsDoNotUseGlobalFakeTimers", "external-effect", "A concurrent test must not install or restore process-wide fake timers.", "Global fake timers affect every test sharing the process and can change another concurrent case's time and scheduled work.", "Use real timers, or make the cases sequential and restore timer state after each case."],
  ["TEST-051", "concurrentTestsDoNotMutateGlobals", "external-effect", "A concurrent test must not mutate process-wide globals.", "Another concurrent case can observe a temporary global value or altered property before it is restored.", "Pass the value through the unit under test or make the cases sequential and restore the original global property after each case."],
  ["TEST-052", "concurrentTestsDoNotChangeWorkingDirectory", "external-effect", "A concurrent test must not change the process working directory.", "Changing process.cwd affects every test and relative file operation sharing the worker process.", "Resolve paths from an explicit test fixture directory, or make the cases sequential and restore the original working directory."],
  ["TEST-053", "vitestExecutionProvesEnvironment", "project", "A required Vitest run must prove the environment required by its execution policy.", "A run in a different environment can pass without checking the declared project or module conditions.", "Run the suite in its declared environment and provide the environment evidence required by executionPolicy.environmentProof."],
  ["TEST-054", "testExecutionRespectsWorkerLimit", "project", "A controlled test run must respect its worker allocation.", "Exceeding the declared worker cap can oversubscribe the test budget and destabilize concurrent work.", "Run through the controlled adapter with a worker count within the declared cap and the available budget."],
  ["TEST-055", "vitestExecutionRespectsConcurrencyLimit", "project", "A required Vitest run must respect its declared maximum case concurrency.", "Exceeding the declared case-concurrency cap can overlap more cases than the execution budget allows.", "Set the effective maxConcurrency at or below executionPolicy.maxConcurrency and include run evidence."],
];

const usesRunnerEvidence = (code: string) => code !== "TEST-037" &&
  (Number(code.slice(-3)) >= 28 && Number(code.slice(-3)) <= 36 || vitestPolicyEvidenceRules.has(code));

export const testingSystemMessages = Object.fromEntries(requirements.map(([code, name, subject, summary, reason, fix]) => [name,
  defineMessage({ code, family: "TEST", subject, summary, reason, fix,
    ...(vitestPolicyDetails[code] ? { details: [vitestPolicyDetails[code]] } : {}),
    ...(code === "TEST-037" ? {
      diagnosticSummary: "{{owner}} expects {{path}} to resolve to {{expectedKind}} in {{variant}}. Found {{actualKind}}.",
    } : {}),
    parametersSchema: code === "TEST-037" ? testingSourceRootContextSchema
      : code === "TEST-044" ? vitestPolicyContextSchema : testingContextSchema,
    capability: usesRunnerEvidence(code) ? "tests.evidence" : "tests.structure",
    certainty: vitestPolicyStaticRules.has(code) ? "static-approximation" : "deterministic", tags: ["tests", "testing-system"],
    ...(vitestPolicyStaticRules.has(code) || vitestPolicyEvidenceRules.has(code)
      ? { defaultSeverity: vitestPolicyWarnings.has(code) ? "warning" as const : "error" as const } : {}),
    configuration: {
      inputs: [
        { path: "testingSystem", role: "test-contract", description: code === "TEST-037"
          ? "Managed owners can specify sourceRootKinds, generatedSourceRoots and sourceRootVariants for declared paths. Missing generated sources need build evidence."
          : "Explicit owner scopes, language profiles, suites, requirements, and required evidence." },
        { path: "workspaces", role: "ownership-scope", description: "Declared repository boundaries; test declarations never create new owner identities." },
        { path: "test-inventory", role: "checker-facts", description: "Observed file roles, metadata, source responsibilities, actual discovery, and current run evidence where applicable." },
        ...(vitestV3RuleIds.has(code) && vitestPolicyEvidenceRules.has(code) ? [
          vitestV3PolicyInputs[0],
          { path: "testingSystem.suites[].runner", role: "runner-selection", description: code === "TEST-054"
            ? "Vitest, node-test and Playwright support controlled worker limits." : "Only Vitest supports this observation." },
          { path: "testingSystem.suites[].executionPolicy", role: "test-execution-policy",
            description: "The suite selects required environment evidence and the applicable worker or concurrency limits." },
        ] : vitestV3RuleIds.has(code) ? vitestV3PolicyInputs
          : vitestPolicyStaticRules.has(code) || vitestPolicyEvidenceRules.has(code) ? vitestPolicyInputs : []),
        ...(code === "TEST-044" ? [{ path: "testingSystem.vitestPolicy.nestedAnalysis.matlasCheckMaxWorkers", role: "execution-budget", description: "The v2 policy is the sole source of the maximum worker count allowed for nested matlas check commands." }] : []),
      ],
      architecture: { status: "unmapped", effects: [], reason: "Applications use the shared testing-system ownership, target, and evidence projection. The spatial client architecture catalog does not render testing-system contracts." },
    },
    executors: [{ provider: "monoatlas", integration: "native",
      rule: vitestPolicyStaticRules.has(code) ? "testing-static-policy"
        : usesRunnerEvidence(code) ? "test-evidence" : "testing-system",
      file: vitestPolicyStaticRules.has(code) ? "src/features/testing/infrastructure/repository/test-execution-policy.js"
        : usesRunnerEvidence(code) ? "src/features/testing/composition/testing-system.js" : "src/features/testing/infrastructure/repository/testing-system.js" },
      ...(code === "TEST-008" ? [{ provider: "monoatlas", integration: "native", rule: "client-test-layout", file: "src/features/analysis/infrastructure/checks/client-testing.js" }] : [])],
  })]));
