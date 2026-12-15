import { describe, expect, it } from "vitest";

import { testsMessages } from "#src/features/rules/domain/registry/tests/index.js";

describe("testsMessages", () => {
  it("exports exactly the category rules", () => {
    expect(Object.keys(testsMessages).sort()).toEqual([
      "behaviorRequirementLinked",
      "coverageDenominatorComplete",
      "coverageThresholdMet",
      "crossModulePrivateImport",
      "declaredTestDiscovered",
      "discoveredTestModeled",
      "exactRunnerCoverageVersion",
      "mirroredTestDirectories",
      "nodePlaywrightAsyncAssertion",
      "playwrightBrowserOperation",
      "primaryTestSuiteDeclared",
      "primaryTestSuiteUnique",
      "requiredSuiteActive",
      "requiredTestFiles",
      "scenarioDescriptionDeclared",
      "scenarioExpectationDeclared",
      "scenarioFlowDeclared",
      "scenarioHeaderPosition",
      "scenarioHeaderPresent",
      "scenarioHeaderSingle",
      "scenarioHeaderSyntax",
      "scenarioIdDeclared",
      "scenarioIdUnique",
      "scenarioRequirementResolves",
      "scenarioTargetResolves",
      "scenarioTargetsDeclared",
      "testDirectoryLevel",
      "testFileNames",
      "testOnlyPublicExport",
      "testOwnerResolved",
      "testParticipantsConsistent",
      "testServerPortIsDynamic",
      "testSkipsJustified",
      "testSubjectLocation",
      "testWritesUsePrivateDirectory",
      "testingSourceRootExists",
      "testsOutsideSource",
      "vitestExecutionAllowsFileParallelism",
      "vitestExecutionDisablesGlobalConcurrentCases",
      "vitestExecutionIsolatesFiles",
      "vitestExecutionUsesDeclaredPool",
      "concurrentTestsDoNotMutateProcessEnvironment",
      "nestedMatlasCheckWorkerLimit",
      "testsDoNotWriteToSourceRoots",
    ].sort());
  });
});
