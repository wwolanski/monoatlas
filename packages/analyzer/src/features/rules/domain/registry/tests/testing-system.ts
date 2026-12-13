import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";
import type { RuleSchema } from "#src/features/rules/domain/registry/model.js";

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
];

const usesRunnerEvidence = (code: string) => code !== "TEST-037" && Number(code.slice(-3)) >= 28;

export const testingSystemMessages = Object.fromEntries(requirements.map(([code, name, subject, summary, reason, fix]) => [name,
  defineMessage({ code, family: "TEST", subject, summary, reason, fix,
    ...(code === "TEST-037" ? {
      diagnosticSummary: "{{owner}} expects {{path}} to resolve to {{expectedKind}} in {{variant}}. Found {{actualKind}}.",
    } : {}),
    parametersSchema: code === "TEST-037" ? testingSourceRootContextSchema : testingContextSchema,
    capability: usesRunnerEvidence(code) ? "tests.evidence" : "tests.structure",
    certainty: "deterministic", tags: ["tests", "testing-system"],
    configuration: {
      inputs: [
        { path: "testingSystem", role: "test-contract", description: code === "TEST-037"
          ? "Managed owners can specify sourceRootKinds, generatedSourceRoots and sourceRootVariants for declared paths. Missing generated sources need build evidence."
          : "Explicit owner scopes, language profiles, suites, requirements, and required evidence." },
        { path: "workspaces", role: "ownership-scope", description: "Declared repository boundaries; test declarations never create new owner identities." },
        { path: "test-inventory", role: "checker-facts", description: "Observed file roles, metadata, source responsibilities, actual discovery, and current run evidence where applicable." },
      ],
      architecture: { status: "unmapped", effects: [], reason: "Applications use the shared testing-system ownership, target, and evidence projection. The spatial client architecture catalog does not render testing-system contracts." },
    },
    executors: [{ provider: "monoatlas", integration: "native",
      rule: usesRunnerEvidence(code) ? "test-evidence" : "testing-system",
      file: usesRunnerEvidence(code) ? "src/features/testing/composition/testing-system.js" : "src/features/testing/infrastructure/adapters/out/repository/testing-system.js" },
      ...(code === "TEST-008" ? [{ provider: "monoatlas", integration: "native", rule: "client-test-layout", file: "src/features/analysis/infrastructure/adapters/out/checks/client-testing.js" }] : [])],
  })]));
