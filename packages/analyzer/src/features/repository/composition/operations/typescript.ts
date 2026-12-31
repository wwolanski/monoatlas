import fs from "node:fs";
import path from "node:path";

import ts from "typescript";

import { testingSystemCatalog } from "#src/features/architecture/index.js";
import { isIgnoredPath } from "#src/features/configuration/index.js";
import type { ModuleExportObservation } from "#src/features/repository/application/ports/in/types/module-export-observation-port.js";
import type { StateContextWiringInput } from "#src/features/repository/application/ports/in/types/state-context-wiring-port.js";
import type { BoundOperation } from "#src/features/repository/composition/operations/operation.types.js";
import { resolveEslintModuleWith } from "#src/features/repository/infrastructure/observation/eslint-module-resolver.js";
import { exportBindings } from "#src/features/repository/infrastructure/observation/export-bindings.js";
import { collectFastifyFactsWith } from "#src/features/repository/infrastructure/observation/fastify-facts.js";
import { createFileFactsCache } from "#src/features/repository/infrastructure/observation/file-facts-cache.js";
import { createImportOriginsWith } from "#src/features/repository/infrastructure/observation/import-origins.js";
import { discoverPackageSourceEntrypointsWith, isDesignatedPublicApiWith, isPackageEntrypoint, moduleRootForPublicApiWith, packageFacadeForPublicApiWith, packagePolicyForFile } from "#src/features/repository/infrastructure/observation/module-public-api.js";
import { entrypointPaths, existingFile, featureForFileWith, featuresRootForSettingsWith, firstExistingFeatureEntrypointWith, isConfiguredProjectFileWith, isFeatureEntrypointWith, moduleSpecifierCandidatesWith, publicEntrypointsForSettingsWith, resolveModuleSpecifierWith, resolverState, sourceRootForSettings } from "#src/features/repository/infrastructure/observation/module-specifier-resolver.js";
import { collectPackagePortFactsWith, packagePortFilesWith } from "#src/features/repository/infrastructure/observation/package-port-facts.js";
import { PortAdapterFactCollector } from "#src/features/repository/infrastructure/observation/port-adapter/collector.js";
import { collectModuleTypedefsWith, docTags } from "#src/features/repository/infrastructure/observation/port-adapter/modules.js";
import { collectPortAdapterFactsWith, collectServerPortAdapterFactsWith } from "#src/features/repository/infrastructure/observation/port-adapter-facts.js";
import { observePortAdapterRelationsWith } from "#src/features/repository/infrastructure/observation/port-adapter-observation.js";
import { declaredScaffoldNodeWith } from "#src/features/repository/infrastructure/observation/scaffold-observation.js";
import { observeSemanticPortTypesWith } from "#src/features/repository/infrastructure/observation/semantic-port-types.js";
import { collectServerRuntimeFactsWith } from "#src/features/repository/infrastructure/observation/server-runtime-facts.js";
import { collectServerStorageFactsWith, notesRepositoryFact } from "#src/features/repository/infrastructure/observation/server-storage-facts.js";
import { observeStateContextWiringWith } from "#src/features/repository/infrastructure/observation/state-context-wiring.js";
import { observeContextHookWith, observeContextProviderWith, observeReactContextNamesWith, observeReactContextWith, observeSelectorWrapperWith, observeZustandFactoryWith } from "#src/features/repository/infrastructure/observation/state-origin-summaries.js";
import { collectRepositorySystemFactsWith, consumerFacts } from "#src/features/repository/infrastructure/observation/system-facts.js";
import { collectTestingInventoryWith, resolveLocalRunnerBindingsWith, resolveLocalScript, testingSuiteRunnerWith } from "#src/features/repository/infrastructure/observation/testing-system-inventory.js";
import { analyzeTypeLocalityWith, isIsolatedLintModuleWith, observeProjectConsumersWith, readLocalityProject } from "#src/features/repository/infrastructure/observation/type-locality.mjs";
import { readPathConfig, typeScriptPathTargetsWith, typeScriptPathsForFileWith } from "#src/features/repository/infrastructure/observation/typescript-paths.js";
import { typeScriptProjectMembership } from "#src/features/repository/infrastructure/observation/typescript-project-membership.js";

/** Accept an existing parser tree or a lint buffer without a TypeScript node map. */
export function observeModuleExports(filename: string, input: ts.SourceFile | string): ModuleExportObservation<ts.SourceFile, ts.Node> {
  const file = typeof input === "string" ? ts.createSourceFile(filename, input, ts.ScriptTarget.Latest, true) : input;
  const { explicit, localForwards, forNode } = exportBindings(file);
  return { file, explicit, localForwards, forNode };
}

export const typeScriptPathsForFile = typeScriptPathsForFileWith.bind(undefined, readPathConfig);
export const moduleSpecifierCandidates: BoundOperation<typeof moduleSpecifierCandidatesWith> = moduleSpecifierCandidatesWith.bind(undefined, typeScriptPathsForFile);
export const resolveModuleSpecifier: BoundOperation<typeof resolveModuleSpecifierWith> = resolveModuleSpecifierWith.bind(undefined, moduleSpecifierCandidates);
export const resolveEslintModule: BoundOperation<typeof resolveEslintModuleWith> = resolveEslintModuleWith.bind(undefined, resolveModuleSpecifier);
export const collectFastifyFacts: BoundOperation<typeof collectFastifyFactsWith> = collectFastifyFactsWith.bind(undefined, resolveModuleSpecifier);
export const createImportOrigins: BoundOperation<typeof createImportOriginsWith> = createImportOriginsWith.bind(undefined, resolveModuleSpecifier);
export const discoverPackageSourceEntrypoints = discoverPackageSourceEntrypointsWith.bind(undefined, fs);
export const isDesignatedPublicApi: BoundOperation<typeof isDesignatedPublicApiWith> = isDesignatedPublicApiWith.bind(undefined, isPackageEntrypoint);
export const moduleRootForPublicApi: BoundOperation<typeof moduleRootForPublicApiWith> = moduleRootForPublicApiWith.bind(undefined, packagePolicyForFile);
export const packageFacadeForPublicApi: BoundOperation<typeof packageFacadeForPublicApiWith> = packageFacadeForPublicApiWith.bind(undefined, isPackageEntrypoint);
export const featuresRootForSettings = featuresRootForSettingsWith.bind(undefined, resolverState);
export const featureForFile = featureForFileWith.bind(undefined, featuresRootForSettings);
export const firstExistingFeatureEntrypoint: BoundOperation<typeof firstExistingFeatureEntrypointWith> = firstExistingFeatureEntrypointWith.bind(undefined, existingFile);
export const isConfiguredProjectFile = isConfiguredProjectFileWith.bind(undefined, sourceRootForSettings);
export const isFeatureEntrypoint: BoundOperation<typeof isFeatureEntrypointWith> = isFeatureEntrypointWith.bind(undefined, entrypointPaths);
export const publicEntrypointsForSettings = publicEntrypointsForSettingsWith.bind(undefined, path);
export const collectPortAdapterFacts: BoundOperation<typeof collectPortAdapterFactsWith> = collectPortAdapterFactsWith.bind(undefined, PortAdapterFactCollector);
export const collectPackagePortFacts: BoundOperation<typeof collectPackagePortFactsWith> = collectPackagePortFactsWith.bind(undefined, collectPortAdapterFacts);
export const packagePortFiles: BoundOperation<typeof packagePortFilesWith> = packagePortFilesWith.bind(undefined, isIgnoredPath);
export const collectServerPortAdapterFacts: BoundOperation<typeof collectServerPortAdapterFactsWith> = collectServerPortAdapterFactsWith.bind(undefined, collectPortAdapterFacts);
export const observePortAdapterRelations: BoundOperation<typeof observePortAdapterRelationsWith> = observePortAdapterRelationsWith.bind(undefined, collectPortAdapterFacts);
export const collectModuleTypedefs = collectModuleTypedefsWith.bind(undefined, docTags);
export const declaredScaffoldNode = declaredScaffoldNodeWith.bind(undefined, featureForFile);
export const collectServerRuntimeFacts: BoundOperation<typeof collectServerRuntimeFactsWith> = collectServerRuntimeFactsWith.bind(undefined, resolveModuleSpecifier);
export const collectServerStorageFacts: BoundOperation<typeof collectServerStorageFactsWith> = collectServerStorageFactsWith.bind(undefined, notesRepositoryFact);
export const collectRepositorySystemFacts: BoundOperation<typeof collectRepositorySystemFactsWith> = collectRepositorySystemFactsWith.bind(undefined, consumerFacts);
export const collectTestingInventory: BoundOperation<typeof collectTestingInventoryWith> = collectTestingInventoryWith.bind(undefined, createFileFactsCache);
export const resolveLocalRunnerBindings: BoundOperation<typeof resolveLocalRunnerBindingsWith> = resolveLocalRunnerBindingsWith.bind(undefined, resolveLocalScript);
export const testingSuiteRunner = testingSuiteRunnerWith.bind(undefined, testingSystemCatalog);
export const analyzeTypeLocality: BoundOperation<typeof analyzeTypeLocalityWith> = analyzeTypeLocalityWith.bind(undefined, readLocalityProject);
export const typeScriptPathTargets = typeScriptPathTargetsWith.bind(undefined, path);

export const isIsolatedLintModule: BoundOperation<typeof isIsolatedLintModuleWith> = isIsolatedLintModuleWith.bind(undefined, fs.readFileSync);
export const observeProjectConsumers: BoundOperation<typeof observeProjectConsumersWith> = observeProjectConsumersWith.bind(undefined, readLocalityProject);

export const observeSemanticPortTypes: BoundOperation<typeof observeSemanticPortTypesWith> = observeSemanticPortTypesWith.bind(undefined, typeScriptProjectMembership);

export const observeContextHook: BoundOperation<typeof observeContextHookWith> = observeContextHookWith.bind(undefined, fs.readFileSync);
export const observeReactContext: BoundOperation<typeof observeReactContextWith> = observeReactContextWith.bind(undefined, fs.readFileSync);
export const observeReactContextNames: BoundOperation<typeof observeReactContextNamesWith> = observeReactContextNamesWith.bind(undefined, fs.readFileSync);
export const observeContextProvider: BoundOperation<typeof observeContextProviderWith> = observeContextProviderWith.bind(undefined, fs.readFileSync);
export const observeSelectorWrapper: BoundOperation<typeof observeSelectorWrapperWith> = observeSelectorWrapperWith.bind(undefined, fs.readFileSync);
export const observeZustandFactory: BoundOperation<typeof observeZustandFactoryWith> = observeZustandFactoryWith.bind(undefined, fs.readFileSync);

export const observeStateContextWiring: (input: StateContextWiringInput) => { file: string; name: string; field?: string } | null = observeStateContextWiringWith.bind(undefined, fs, resolveModuleSpecifier);
