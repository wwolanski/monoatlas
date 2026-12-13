export { resolveEslintModule } from "#src/features/repository/infrastructure/observation/eslint-module-resolver.js";
export { collectFastifyFacts } from "#src/features/repository/infrastructure/observation/fastify-facts.js";
export { createImportOrigins } from "#src/features/repository/infrastructure/observation/import-origins.js";
export {
  discoverPackageSourceEntrypoints, isDesignatedPublicApi, moduleRootForPublicApi,
  packageFacadeForPublicApi,
} from "#src/features/repository/infrastructure/observation/module-public-api.js";
export {
  featureForFile, featuresRootForSettings, firstExistingFeatureEntrypoint,
  isConfiguredAliasSpecifier, isConfiguredProjectFile, isFeatureEntrypoint, isRelativeSpecifier,
  moduleSpecifierCandidates, publicEntrypointsForSettings, resolveModuleSpecifier,
  staticModuleSpecifier, stripSpecifierQueryAndHash,
} from "#src/features/repository/infrastructure/observation/module-specifier-resolver.js";
export { DEFAULT_EXTENSION_MAP } from "#src/features/repository/domain/module-specifier-contract.js";
export { collectPackagePortFacts, packagePortFiles } from "#src/features/repository/infrastructure/observation/package-port-facts.js";
export {
  collectPortAdapterFacts, collectServerPortAdapterFacts, serverPortAdapterReferences,
} from "#src/features/repository/infrastructure/observation/port-adapter-facts.js";
export { observePortAdapterRelations } from "#src/features/repository/infrastructure/observation/port-adapter-observation.js";
export { collectModuleTypedefs } from "#src/features/repository/infrastructure/observation/port-adapter/modules.js";
export { declaredScaffoldNode } from "#src/features/repository/infrastructure/observation/scaffold-observation.js";
export { collectServerRuntimeFacts } from "#src/features/repository/infrastructure/observation/server-runtime-facts.js";
export { collectServerStorageFacts } from "#src/features/repository/infrastructure/observation/server-storage-facts.js";
export { collectRepositorySystemFacts } from "#src/features/repository/infrastructure/observation/system-facts.js";
export {
  collectTestingInventory, resolveLocalRunnerBindings, testingSuiteRunner,
} from "#src/features/repository/infrastructure/observation/testing-system-inventory.js";
export { analyzeTypeLocality } from "#src/features/repository/infrastructure/observation/type-locality.mjs";
export { typeScriptPathTargets, typeScriptPathsForFile } from "#src/features/repository/infrastructure/observation/typescript-paths.js";
