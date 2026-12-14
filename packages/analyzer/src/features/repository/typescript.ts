export {
  analyzeTypeLocality, collectFastifyFacts, collectModuleTypedefs, collectPackagePortFacts, collectPortAdapterFacts, collectRepositorySystemFacts, collectServerPortAdapterFacts, collectServerRuntimeFacts, collectServerStorageFacts, collectTestingInventory, createImportOrigins, declaredScaffoldNode, discoverPackageSourceEntrypoints, featureForFile, featuresRootForSettings, firstExistingFeatureEntrypoint, isConfiguredProjectFile, isDesignatedPublicApi, isFeatureEntrypoint, moduleRootForPublicApi, moduleSpecifierCandidates, observeModuleExports, observePortAdapterRelations, isIsolatedLintModule, observeProjectConsumers, packageFacadeForPublicApi, packagePortFiles, publicEntrypointsForSettings, resolveEslintModule, resolveLocalRunnerBindings, resolveModuleSpecifier, testingSuiteRunner, typeScriptPathTargets, typeScriptPathsForFile,
} from "#src/features/repository/composition/operations/typescript.js";
export {
  isConfiguredAliasSpecifier, isRelativeSpecifier, staticModuleSpecifier, stripSpecifierQueryAndHash,
} from "#src/features/repository/domain/module-specifier-contract.js";
export { DEFAULT_EXTENSION_MAP } from "#src/features/repository/domain/module-specifier-contract.js";
export { serverPortAdapterReferences } from "#src/features/repository/domain/server-port-references.js";
