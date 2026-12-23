import path from "node:path";

import type { ObservedConsumers, ReferenceSettings } from "#src/features/analysis/application/ports/out/types/structure-checks-port.js";
import { TEST_ONLY_PUBLIC_EXPORT_RULE_ID } from "#src/features/analysis/domain/provider-rules.js";
import { testOnlyConsumers } from "#src/features/analysis/domain/test-only-public-export.js";
import { publicExportFacts } from "#src/features/analysis/infrastructure/checks/test-only-public-exports.js";
import { createDiagnostic } from "#src/features/diagnostics/index.js";
import { isRuleEnabled } from "#src/features/repository/index.js";
import { createResolverContext } from "#src/features/repository/resolver.js";
import { getRuleControl } from "#src/features/rules/controls.js";

type Settings = Pick<ReferenceSettings, "root" | "paths" | "testing"> & {
  alias?: string;
  resolverContext?: ReturnType<typeof createResolverContext>;
  respectGitignore?: boolean;
};

export function checkTestOnlyPublicExports({
  root = process.cwd(),
  paths = {},
  testing = {},
  alias = "@",
  ignores = [],
  ruleControls = {},
  resolverContext = createResolverContext(),
  graph,
  respectGitignore,
}: Settings & { ignores?: readonly string[]; ruleControls?: object; graph?: ObservedConsumers } = {}): ReturnType<typeof createDiagnostic>[] {
  const absoluteRoot = path.resolve(root);
  const control = getRuleControl(ruleControls, TEST_ONLY_PUBLIC_EXPORT_RULE_ID);
  if (!control.enabled || (!graph && !paths.features)) return [];
  if (Object.keys(control.options).length > 0) {
    throw new TypeError(
      `rules.${TEST_ONLY_PUBLIC_EXPORT_RULE_ID}.options does not accept options`,
    );
  }

  const settings = { root: absoluteRoot, paths, testing, alias, resolverContext, respectGitignore };
  const { entrypointsByPath, consumers } = publicExportFacts(settings, ruleControls, ignores, graph);
  const diagnostics = [];
  for (const [entrypointPath, entrypoint] of entrypointsByPath) {
    const relativeEntrypoint = path.relative(absoluteRoot, entrypointPath).replaceAll(path.sep, "/");
    if (
      !isRuleEnabled(
        ruleControls,
        TEST_ONLY_PUBLIC_EXPORT_RULE_ID,
        relativeEntrypoint,
        { root: absoluteRoot },
      )
    ) {
      continue;
    }
    for (const [name, location] of entrypoint.exports) {
      const moduleTests = testOnlyConsumers(consumers.get(`${entrypointPath}\0${name}`));
      if (!moduleTests) continue;
      diagnostics.push(
        createDiagnostic({
          ruleId: TEST_ONLY_PUBLIC_EXPORT_RULE_ID,
          capability: "tests.public-api.test-only-export",
          provider: {
            id: "monoatlas",
            rule: "test-only-public-export",
            version: "1",
          },
          severity: control.severity ?? "warning",
          certainty: "static-approximation",
          location: { file: relativeEntrypoint, ...location },
          message:
            `Public export "${name}" from feature "${entrypoint.feature}" is consumed only by module-owned tests. ` +
            "Do not expose implementation solely to make a test import legal. Remove the re-export and test existing public behavior, or move the white-box test to the owning module. Retaining it requires evidence of an external production contract; do not add an exception merely to silence this rule.",
          evidence: {
            symbol: name,
            feature: entrypoint.feature,
            moduleTests,
            productionConsumers: [],
            externalTestConsumers: [],
          },
          fix: { available: false, automatic: false },
        }),
      );
    }
  }
  return diagnostics;
}
