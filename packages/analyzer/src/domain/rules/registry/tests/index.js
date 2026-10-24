import { crossModulePrivateImport } from "#src/domain/rules/registry/tests/cross-module-private-import.js";
import { clientTestLayout, clientTestTooling } from "#src/domain/rules/registry/tests/client-testing.js";
import { testOnlyPublicExport } from "#src/domain/rules/registry/tests/test-only-public-export.js";
import { withConfigurationInputs } from "#src/domain/rules/registry/define-message.js";
import { withProjectionLimitation } from "#src/domain/rules/registry/architecture-metadata.js";

const testInputs = [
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
    path: "rules.ARCH-007.options.entrypoints",
    role: "public-api",
    description:
      "Public entrypoints shared with ARCH-007 when evaluating foreign-module imports.",
  },
];

const testMessages = {
  clientTestLayout: withConfigurationInputs(clientTestLayout, [
    { path: "paths.source", role: "source-root", description: "Client source tree whose test files must be moved outside production code." },
    { path: "paths.features", role: "feature-root", description: "Existing feature responsibilities mirrored beneath the client test root." },
    { path: "paths.tests", role: "test-root", description: "Repository test root containing client tests and browser journeys." },
    { path: "testing.client", role: "client-test-selection", description: "Selects the supported client runner and mirrored test plan." },
  ]),
  clientTestTooling: withConfigurationInputs(clientTestTooling, [
    { path: "testing.client", role: "client-test-selection", description: "Selects client test environment, setup, and coverage requirements." },
    { path: "vitest.config.js", role: "provider-config", description: "Declared Vitest configuration file; RepoAtlas checks presence without executing it." },
    { path: "package.json#devDependencies", role: "test-dependencies", description: "Declares supported client test packages in the source owning package." },
    { path: "node_modules", role: "installed-dependencies", description: "Resolves installed versions for the declared client test packages." },
  ]),
  crossModulePrivateImport: withConfigurationInputs(
    crossModulePrivateImport,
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
    definition.code === "TEST-003" || definition.code === "TEST-004"
      ? "This control uses the client testing plan and test roots to determine layout or required tooling. These are scope and provider inputs, not spatial architecture effects, so the rule remains explicitly unmapped."
      : "This control uses test roots, ownership patterns, or the shared ARCH-007 entrypoint contract to classify test code and imports. The shared policy projection does not render test ownership or import edges, so the rule remains explicitly unmapped.")]));
