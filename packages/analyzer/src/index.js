export { analyzeRepository } from "#src/analysis/analyze-repository.js";
export { inspectRepositoryPath } from "#src/analysis/inspect-repository-path.js";

export {
  checkerCertainties,
  createDiagnostic,
  diagnosticSeverities,
  diagnosticsSummary,
  formatDiagnostic,
} from "#src/core/index.js";
export { defineRepoExtension } from "#src/extension/index.js";
export {
  checkFileLines,
  checkReferenceStructure,
  checkSourceDirectory,
  checkTestOnlyPublicExports,
  checkLibraryDependencies,
  checkReactPlatform,
  normalizeKnipReport,
  resolveTypeScriptBin,
  runKnip,
  runTypecheck,
} from "#src/providers/index.js";
export { lintMessageRegistry } from "#src/registry/message-registry.js";
export { applyRepositoryChangePlan } from "#src/analysis/apply-repository-change.js";
