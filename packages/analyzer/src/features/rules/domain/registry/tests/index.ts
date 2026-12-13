import { withProjectionLimitation } from "#src/features/rules/domain/registry/architecture-metadata.js";
import { withConfigurationInputs } from "#src/features/rules/domain/registry/define-message.js";
import { clientTestRules } from "#src/features/rules/domain/registry/tests/client-testing.js";
import { crossModulePrivateImport } from "#src/features/rules/domain/registry/tests/cross-module-private-import.js";
import { runnerQualityMessages } from "#src/features/rules/domain/registry/tests/runner-quality.js";
import { testOnlyPublicExport } from "#src/features/rules/domain/registry/tests/test-only-public-export.js";
import { testingSystemMessages } from "#src/features/rules/domain/registry/tests/testing-system.js";

const testInputs = [
  { path: "testingSystem", role: "test-contract", description: "Declared test owners, subjects and suites used by the shared test scope resolver." },
  {
    path: "paths.features",
    role: "ownership-scope",
    description: "Feature roots used to determine which module owns a test.",
  },
  {
    path: "testing.roots",
    role: "test-scope",
    description: "Configured roots containing module-owned tests.",
  },
  {
    path: "testing.externalPatterns",
    role: "exclusion",
    description: "Patterns identifying tests that are outside module ownership checks.",
  },
  {
    path: "rules.BOUNDARY-007.options.entrypoints",
    role: "public-api",
    description:
      "Public entrypoints shared with BOUNDARY-007 when evaluating foreign-module imports.",
  },
];

const ownerTestInputs = [
  { path: "testingSystem", role: "test-contract", description: "Test suites supply explicit runner configurations, test roots, and coverage plans." },
  { path: "paths.source", role: "source-root", description: "The owner's source tree inspected for misplaced tests." },
  { path: "paths.features", role: "feature-root", description: "Existing feature responsibilities mirrored beneath the owner's test root." },
  { path: "paths.tests", role: "test-root", description: "The owner's test root for local tests and scenarios." },
  { path: "testing", role: "test-plan", description: "Selects required test files, packages, environment, and coverage." },
  { path: "package.json", role: "test-dependencies", description: "Declares the testing packages required by the runner." },
  { path: "node_modules", role: "installed-dependencies", description: "Resolves installed versions for the selected test plan." },
  { path: "ignores", role: "scan-scope", description: "Repository-relative ignore patterns skip matching test paths." },
];

const clientMessages = Object.fromEntries(Object.entries(clientTestRules).map(([name, definition]) => [
  name, withConfigurationInputs(definition, ownerTestInputs),
]));

const testMessages = {
  ...clientMessages,
  ...testingSystemMessages,
  ...runnerQualityMessages,
  crossModulePrivateImport: withConfigurationInputs(
    { ...crossModulePrivateImport, executors: [...crossModulePrivateImport.executors,
      { provider: "monoatlas", integration: "native", rule: "testing-system", file: "src/features/testing/infrastructure/repository/testing-system.js" },
      { provider: "monoatlas", integration: "native", rule: "server-architecture", file: "src/features/analysis/composition/workspace-server-analysis.js" }] },
    testInputs,
  ),
  testOnlyPublicExport: withConfigurationInputs(testOnlyPublicExport, [
    ...testInputs,
    {
      path: "testing.filePatterns",
      role: "test-scope",
      description: "Patterns used to distinguish tests from production consumers.",
    },
  ]),
};

export const testsMessages = Object.fromEntries(Object.entries(testMessages).map(([name, definition]) => [name,
  withProjectionLimitation(definition,
      definition.code === "TEST-002"
      ? "Only internal entrypoints with a complete repository consumer graph are checked. Published package surfaces and unresolved consumers cannot establish exclusive test use."
      : definition.configuration.inputs.some(({ path }) => path === "testingSystem")
      ? "This requirement uses the shared testing-system ownership, scenario, runner, and evidence model. The spatial client architecture projection does not render testing-system contracts; inspect testing-system facts and execution separately."
      :
      definition.code.startsWith("TEST-") || definition.code.startsWith("DEPS-014")
      ? "This control uses the owner testing plan and test roots to determine layout or required tooling. These are scope and provider inputs, not spatial architecture effects, so the rule remains explicitly unmapped."
      : "This control uses test roots, ownership patterns, or the shared BOUNDARY-007 entrypoint contract to classify test code and imports. The shared policy projection does not render test ownership or import edges, so the rule remains explicitly unmapped.")]));
