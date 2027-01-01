export {
  collectModuleTypedefs, collectPackagePortFacts, collectPortAdapterFacts, collectServerPortAdapterFacts,
  createImportOrigins, declaredScaffoldNode, discoverPackageSourceEntrypoints, featureForFile,
  featuresRootForSettings, firstExistingFeatureEntrypoint, isConfiguredProjectFile, isDesignatedPublicApi,
  isFeatureEntrypoint, moduleRootForPublicApi, moduleSpecifierCandidates, observeModuleExports,
  observePortAdapterRelations, packageFacadeForPublicApi, packagePortFiles, publicEntrypointsForSettings,
  resolveEslintModule, resolveModuleSpecifier, typeScriptPathTargets, typeScriptPathsForFile,
} from "#src/features/repository/composition/operations/typescript.js";
export {
  observeStateContextWiring, observeContextHook, observeContextProvider, observeReactContext,
  observeReactContextNames, observeSelectorWrapper, observeZustandFactory, analyzeTypeLocality,
  collectFastifyFacts, collectRepositorySystemFacts, collectServerRuntimeFacts, collectServerStorageFacts,
  collectTestingInventory, observeSemanticPortTypes, isIsolatedLintModule, observeProjectConsumers,
  resolveLocalRunnerBindings, testingSuiteRunner,
} from "#src/features/repository/composition/operations/typescript-observations.js";
export {
  isConfiguredAliasSpecifier, isRelativeSpecifier, staticModuleSpecifier, stripSpecifierQueryAndHash,
} from "#src/features/repository/domain/module-specifier-contract.js";
export { DEFAULT_EXTENSION_MAP } from "#src/features/repository/domain/module-specifier-contract.js";
export { serverPortAdapterReferences } from "#src/features/repository/domain/server-port-references.js";

export type { SemanticPortTypes, SemanticPortObservation } from "#src/features/repository/application/ports/in/types/semantic-port-observation-port.js";
