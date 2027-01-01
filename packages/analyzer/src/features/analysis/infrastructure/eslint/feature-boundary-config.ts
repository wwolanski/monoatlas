import boundaries from "eslint-plugin-boundaries";

import { identifyImportBoundaryPolicy } from "#src/features/analysis/infrastructure/eslint/import-boundary-policies.js";
import type { createImportBoundaryPolicies } from "#src/features/analysis/infrastructure/eslint/import-boundary-policies.js";
import type { normalizeArchitecture } from "#src/features/architecture/index.js";
import { corePresentationDependencyPatterns, domainInfrastructureDependencyPatterns, legacyPresentationDependencyPatterns, profileBoundaryElements } from "#src/features/architecture/index.js";
import { lintMessageRegistry } from "#src/features/rules/index.js";

import type { Linter } from "eslint";

const { architecture: architectureMessages } = lintMessageRegistry;

export function createFeatureBoundaryConfig({ sourceModuleFiles, packageFiles, testOnlyFilePatterns, repositoryRoot,
  featurePath, architecture, featureModulePattern, source, sourceElementPattern, parserProject, importBoundaryPolicies, aliasPath }: {
  sourceModuleFiles: string; packageFiles: string | null; testOnlyFilePatterns: string[]; repositoryRoot: string;
  featurePath: (suffix: string) => string; architecture: ReturnType<typeof normalizeArchitecture>; featureModulePattern: string;
  source: string; sourceElementPattern: string; parserProject: string | null;
  importBoundaryPolicies: ReturnType<typeof createImportBoundaryPolicies>; aliasPath: (suffix: string) => string;
}): Pick<Linter.Config, "files" | "ignores" | "settings" | "rules"> & { plugins: { boundaries: typeof boundaries } } {
  const nestedGlob = (root: string, suffix: string) => root === "." ? suffix : `${root}/${suffix}`;
  const compact = (values: (string | null)[]) => values.filter((value): value is string => Boolean(value));
  return {
    files: compact([sourceModuleFiles, packageFiles]),
    ignores: testOnlyFilePatterns,
    plugins: { boundaries },
    settings: {
      "boundaries/root-path": repositoryRoot,
      "boundaries/elements": [
        {
          type: "feature-domain",
          pattern: featurePath("domain"),
          capture: ["feature"],
          partialMatch: false,
        },
        {
          type: "feature-application",
          pattern: featurePath("application"),
          capture: ["feature"],
          partialMatch: false,
        },
        {
          type: "feature-infrastructure",
          pattern: featurePath("infrastructure"),
          capture: ["feature"],
          partialMatch: false,
        },
        {
          type: "feature-ui",
          pattern: featurePath(architecture ? "ui" : "components"),
          capture: ["feature"],
          partialMatch: false,
        },
        {
          type: "feature-ui",
          pattern: architecture ? "__monoatlas_legacy_overlays_disabled__" : featurePath("overlays"),
          capture: ["feature"],
          partialMatch: false,
        },
        {
          // This is the feature-local composition root, not an Application/UI layer.
          type: "feature-composition",
          pattern: featurePath("composition"),
          capture: ["feature"],
          partialMatch: false,
        },
        {
          type: "feature-module",
          pattern: featureModulePattern,
          capture: ["feature"],
          partialMatch: false,
        },
        ...(architecture ? profileBoundaryElements(source) : []),
        {
          type: "shared",
          pattern: nestedGlob(source, "shared"),
          partialMatch: false,
        },
        {
          type: "shared-domain",
          pattern: nestedGlob(source, "domain"),
          partialMatch: false,
        },
        {
          type: "app-composition",
          pattern: nestedGlob(source, "app"),
          partialMatch: false,
        },
        {
          type: "shared-ui",
          pattern: nestedGlob(source, "components/ui"),
          partialMatch: false,
        },
        {
          type: "src-support",
          pattern: sourceElementPattern,
          partialMatch: false,
        },
      ],
      "boundaries/files": testOnlyFilePatterns.map((pattern: string) => ({
        category: "test-only",
        pattern,
      })),
      ...(parserProject
        ? {
            "import/resolver": {
              typescript: {
                extensionAlias: { ".js": [".ts", ".tsx", ".js", ".jsx"] },
                project: parserProject,
              },
            },
          }
        : {}),
    },
    rules: {
      "boundaries/dependencies": [
        "error",
        {
          default: "allow",
          checkAllOrigins: true,
          checkInternals: true,
          checkUnknownLocals: true,
          policies: [
            ...importBoundaryPolicies,
            ...(architecture ? [identifyImportBoundaryPolicy({
              from: { element: { type: ["feature-domain", "shared-domain", "shared-pure"] } },
              disallow: { dependency: { source: domainInfrastructureDependencyPatterns } },
              message: architectureMessages.domainToInfrastructureFramework.message,
            }, "BOUNDARY-012")] : []),
            identifyImportBoundaryPolicy({
              from: { element: { type: ["feature-domain", "shared-domain", ...(architecture ? ["shared-pure"] : [])] } },
              disallow: {
                to: {
                  module: {
                    origin: "external",
                    source: architecture ? corePresentationDependencyPatterns : legacyPresentationDependencyPatterns,
                  },
                },
              },
              message: architectureMessages.domainToUiFramework.message,
            }, "BOUNDARY-011"),
            identifyImportBoundaryPolicy({
              from: { element: { type: ["feature-domain", "shared-domain", ...(architecture ? ["shared-pure"] : [])] } },
              disallow: {
                dependency: {
                    source: [
                      "zustand",
                      "zustand/**",
                      "xstate",
                      "xstate/**",
                      "@xstate/**",
                    ],
                },
              },
              message: architectureMessages.domainStateFramework.message,
            }, "BOUNDARY-014"),
            identifyImportBoundaryPolicy({
              from: { element: { type: ["feature-domain", "shared-domain", ...(architecture ? ["shared-pure"] : [])] } },
              disallow: { dependency: { source: [aliasPath("store/**")] } },
              message: architectureMessages.domainApplicationStore.message,
            }, "BOUNDARY-015"),
            identifyImportBoundaryPolicy({
              from: { element: { type: ["feature-domain", "shared-domain"] } },
              disallow: {
                dependency: {
                  source: [aliasPath("components/**"), aliasPath("hooks/**")],
                },
              },
              message: architectureMessages.domainToUi.message,
            }, "BOUNDARY-003"),
          ],
        },
      ],
    },
  };
}
