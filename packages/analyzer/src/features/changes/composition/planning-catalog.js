import { fingerprintPlanningCatalog } from "#src/features/changes/infrastructure/adapters/out/workspace/planning-catalog-fingerprint.js";

const catalogs = [
  "features/architecture/domain/decision-catalog.json",
  "features/architecture/domain/decision-skeleton.json",
  "features/seed/infrastructure/adapters/out/generation/seed-templates.json",
  "features/architecture/domain/library-integration-catalog.json",
  "features/architecture/domain/client-testing-catalog.json",
  "features/architecture/domain/application-catalog.json",
  "features/architecture/domain/repository-config-catalog.json",
];
const sources = [
  "features/architecture/domain/explicit-architecture.js",
  "features/architecture/domain/repository-configuration.js",
  "features/architecture/domain/decisions.js",
  "features/changes/domain/change-comparison.js",
  "features/changes/domain/change-capabilities.js",
  "features/changes/application/change-comparison.js",
  "features/changes/application/contract-transition.js",
  "features/changes/application/compare-architecture-contracts.js",
  "features/architecture/domain/decision-preview.js",
  "features/architecture/domain/library-integrations.js",
  "features/architecture/domain/lint-executor.js",
  "features/rules/domain/rule-applications.js",
  "features/rules/composition/rule-applications.js",
];
const sourceRoot = new URL("../../../", import.meta.url);
const inputs = {
  catalogs: catalogs.map((file) => new URL(file, sourceRoot)),
  sources: sources.map((file) => new URL(file, sourceRoot)),
  ruleDirectory: new URL("features/rules/domain/", sourceRoot),
};

/** Select the installed contracts used to validate a previously reviewed plan. */
export function planningCatalogFingerprint() {
  return fingerprintPlanningCatalog(inputs);
}
