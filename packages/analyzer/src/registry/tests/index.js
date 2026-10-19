import { crossModulePrivateImport } from "#src/registry/tests/cross-module-private-import.js";
import { testOnlyPublicExport } from "#src/registry/tests/test-only-public-export.js";
import { withConfigurationInputs } from "#src/registry/define-message.js";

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

export const testsMessages = {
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
