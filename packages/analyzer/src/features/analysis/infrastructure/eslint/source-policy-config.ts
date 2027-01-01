import fs from "node:fs";
import path from "node:path";

import { importX } from "eslint-plugin-import-x";

import type { ownerContext } from "#src/features/analysis/infrastructure/eslint/create-config.js";
import type { publicEntrypointOptions } from "#src/features/analysis/infrastructure/eslint/eslint-rule-options.js";
import { explicitExtensionOptions } from "#src/features/analysis/infrastructure/eslint/eslint-rule-options.js";
import { localArchitectureRules } from "#src/features/analysis/infrastructure/eslint/local-architecture-plugin.js";
import { createMonoAtlasImportResolver } from "#src/features/analysis/infrastructure/eslint/oxlint-import-resolver.js";
import { coreBoundaryRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/core-boundaries.js";
import { libraryBoundaryRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/library-boundaries.js";
import { packageLayerBoundaryRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/package-boundaries.js";
import { portAdapterBoundaryRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/port-adapter-boundaries.js";
import { accessRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-access.js";
import { engineRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-engine.js";
import { localStateRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/ui-local-state.js";
import { uiModelPurityRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/ui-model-purity.js";
import { uiTransformPlacementRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/ui-transform-placement.js";
import relativeImportExtensionRule from "#src/features/analysis/infrastructure/eslint/rules/relative-imports/relative-import-extension.js";
import { extensionExecutor, moduleRules, moduleSourceRules } from "#src/features/architecture/contracts.js";
import type { repositoryLibraryIntegrations } from "#src/features/repository/observations.js";

import type { Linter } from "eslint";

type EffectiveConfig = ReturnType<typeof ownerContext>;

// The local rules use typescript-eslint's typed context, which is more
// specific than the generic ESLint plugin interface.
type SourcePolicyConfig = Pick<Linter.Config, "files" | "settings" | "rules"> & {
  plugins: {
    "import-x": typeof importX;
    local: typeof localArchitectureRules;
    "relative-import-extension": { rules: { "require-extension": typeof relativeImportExtensionRule } };
  };
};

export function createSourcePolicyConfig({ sourceModuleFiles, packageFiles, resolverContext, repositoryRoot, effectiveConfig,
  alias, parserProject, source, features, packages, tests, libraryIntegrations, publicEntrypoints, testing,
  oxlintImportResolver, typeScriptResolver, sourceLint, clientRuntime, configuredPublicEntrypointOptions, packageImportGroups, aliasPath }: {
  sourceModuleFiles: string; packageFiles: string | null; resolverContext: object; repositoryRoot: string; effectiveConfig: EffectiveConfig;
  alias: string; parserProject: string | null; source: string; features: string | null; packages: string | null; tests: string | null;
  libraryIntegrations: ReturnType<typeof repositoryLibraryIntegrations>; publicEntrypoints: readonly string[]; testing: EffectiveConfig["testing"];
  oxlintImportResolver: object | null; typeScriptResolver: object; sourceLint: boolean; clientRuntime: boolean;
  configuredPublicEntrypointOptions: ReturnType<typeof publicEntrypointOptions>;
  packageImportGroups: { pattern: string; group: string }[]; aliasPath: (suffix: string) => string;
}): SourcePolicyConfig {
  const compact = (values: (string | null)[]) => values.filter((value): value is string => Boolean(value));
  return {
    files: compact([sourceModuleFiles, packageFiles]),
    settings: {
      monoatlas: {
        resolverContext,
        root: repositoryRoot,
        respectGitignore: effectiveConfig.respectGitignore,
        alias,
        moduleResolutionProjects: parserProject ? [parserProject] : [],
        paths: { source, features, packages, tests },
        architecture: effectiveConfig.architecture,
        libraryIntegrations,
        scaffolding: effectiveConfig.scaffolding,
        publicEntrypoints,
        packagePolicy: effectiveConfig.packagePolicy,
        packageRoot: effectiveConfig.pkg?.root ?? null,
        workspacePackages: effectiveConfig.workspacePackages,
        packageContract: effectiveConfig.pkg?.contract ?? null,
        declaredPackageInventory: effectiveConfig.declaredPackageInventory,
        testing,
        ...(oxlintImportResolver ? { oxlintImportResolver } : {}),
      },
      ...typeScriptResolver,
      "boundaries/additional-dependency-nodes": [
        { selector: "TSImportType > Literal", name: "typescript-import-type", kind: "type" },
        { selector: "TSExternalModuleReference > Literal", name: "typescript-import-equals", kind: "value" },
      ],
    },
    plugins: {
      "import-x": importX,
      local: localArchitectureRules,
      "relative-import-extension": {
        rules: { "require-extension": relativeImportExtensionRule },
      },
    },
    rules: {
      "import-x/no-unresolved": sourceLint ? "error" : "off",
      ...moduleRules,
      ...moduleSourceRules,
      ...Object.fromEntries(Object.keys(packageLayerBoundaryRules).map((name) => [`local/${name}`, "error"])),
      // Core package roles are policy checks for portable packages too.
      ...Object.fromEntries(Object.keys(coreBoundaryRules).map((name) => [`local/${name}`, "error"])),
      ...(clientRuntime ? {
        ...Object.fromEntries(Object.keys(libraryBoundaryRules).map((name) => [`local/${name}`, "error"])),
        ...Object.fromEntries(Object.keys(engineRules).map((name) => [`local/${name}`, "error"])),
        "local/selector-runtime-dependencies": "error",
        "local/selector-external-effects": "error",
        "local/selector-input-mutation": "error",
        ...Object.fromEntries(Object.keys(accessRules).map((name) => [`local/${name}`, "error"])),
        "local/zustand-selected": "error",
        "local/zustand-stable-selector": "error",
        "local/zustand-atomic-selector": "error",
        "local/ui-hook-placement": "error",
        ...Object.fromEntries(Object.keys(localStateRules).map((name) => [`local/${name}`, "error"])),
        ...Object.fromEntries(Object.keys(uiModelPurityRules).map((name) => [`local/${name}`, "error"])),
        "local/explicit-port-dependencies": "error",
        ...Object.fromEntries(Object.keys(portAdapterBoundaryRules).map((name) => [`local/${name}`, "error"])),
        "local/ui-model-placement": "error",
        "local/state-023": "warn",
        "local/state-024": "warn",
        ...Object.fromEntries(Object.keys(uiTransformPlacementRules).map((name) => [`local/${name}`, "warn"])),
      } : {}),

      "local/no-self-public-entrypoint-import": [
        "error",
        configuredPublicEntrypointOptions,
      ],
      "local/public-entrypoint-only": [
        "error",
        configuredPublicEntrypointOptions,
      ],
      "local/test-module-boundary": [
        "error",
        configuredPublicEntrypointOptions,
      ],
      ...(sourceLint ? { "import-x/order": [
        "error",
        {
          groups: [
            "builtin",
            "external",
            "internal",
            ["parent", "sibling", "index"],
            "type",
          ],
          pathGroups: [
            ...packageImportGroups,
            {
              pattern: aliasPath("platform/**"),
              group: "internal",
              position: "before",
            },
            {
              pattern: aliasPath("store/**"),
              group: "internal",
              position: "after",
            },
            {
              pattern: `${alias}/{domain,runtime}/**`,
              group: "internal",
              position: "after",
            },
            {
              pattern: aliasPath("features/**"),
              group: "internal",
              position: "after",
            },
            {
              pattern: aliasPath("lib/**"),
              group: "internal",
              position: "after",
            },
            {
              pattern: aliasPath("components/ui/**"),
              group: "internal",
              position: "after",
            },
          ],
          pathGroupsExcludedImportTypes: ["builtin"],
          alphabetize: { order: "asc", caseInsensitive: true },
          "newlines-between": "always",
        },
      ] } : {}),
      ...(sourceLint ? { [extensionExecutor]: ["error", explicitExtensionOptions(effectiveConfig.rules)] } : {}),
    },
  };
}

export function createImportResolvers({ effectiveConfig, alias, repositoryRoot, source, parserProject }: {
  effectiveConfig: EffectiveConfig; alias: string; repositoryRoot: string; source: string; parserProject: string | null;
}): { oxlintImportResolver: { project?: string; alias?: Record<string, string[]> } | null;
  typeScriptResolver: { "import-x/resolver-next"?: ReturnType<typeof createMonoAtlasImportResolver>[] } } {
  const applicationAlias = effectiveConfig.owner?.kind === "application"
    ? { [alias]: [path.resolve(repositoryRoot, source)] } : null;
  // Keep the resolver's serializable inputs beside the MonoAtlas settings so
  // the Oxlint bridge can reconstruct the resolver instance in its JS runtime.
  const oxlintImportResolver = parserProject || applicationAlias ? {
    ...(parserProject ? { project: parserProject } : {}),
    ...(applicationAlias ? { alias: applicationAlias } : {}),
  } : null;
  const typeScriptResolver = parserProject || applicationAlias ? {
    "import-x/resolver-next": [
      createMonoAtlasImportResolver({
        extensionAlias: { ".js": [".ts", ".tsx", ".js", ".jsx"] },
        ...(parserProject ? { project: parserProject } : {}),
        // JavaScript uses the explicit application alias without needing
        // membership in a TypeScript parser program.
        ...(applicationAlias ? { alias: applicationAlias } : {}),
      }),
    ],
  } : {};

  return { oxlintImportResolver, typeScriptResolver };
}

export function packageImportPathGroups({ repositoryRoot, packages, packagePolicy }: { repositoryRoot: string; packages: string | null; packagePolicy: EffectiveConfig["packagePolicy"] }): { pattern: string; group: string }[] {
  if (!packagePolicy?.enabled || !packages) return [];
  let manifest: unknown;
  try {
    manifest = JSON.parse(fs.readFileSync(path.join(repositoryRoot, packages, "package.json"), "utf8"));
  } catch {
    return [];
  }
  const imports = manifest && typeof manifest === "object" && "imports" in manifest ? manifest.imports : null;
  if (!imports || typeof imports !== "object" || Array.isArray(imports)) return [];
  return Object.keys(imports).filter((specifier) => specifier.startsWith("#")).map((specifier) => ({
    pattern: specifier.replaceAll("*", "**"),
    group: "internal",
  }));
}
