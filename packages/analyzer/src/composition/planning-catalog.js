import { fingerprintPlanningCatalog } from "#src/infrastructure/workspace/planning-catalog-fingerprint.js";

const catalogs = [
  "domain/architecture/decision-catalog.json",
  "domain/architecture/decision-skeleton.json",
  "infrastructure/generation/seed-templates.json",
  "domain/architecture/library-integration-catalog.json",
  "domain/architecture/client-testing-catalog.json",
  "domain/architecture/application-catalog.json",
  "domain/architecture/repository-config-catalog.json",
];
const sources = [
  "domain/architecture/explicit-architecture.js",
  "domain/architecture/repository-configuration.js",
  "domain/architecture/decisions.js",
  "domain/architecture/change-comparison.js",
  "domain/architecture/change-capabilities.js",
  "application/changes/change-comparison.js",
  "application/changes/contract-transition.js",
  "application/changes/compare-architecture-contracts.js",
  "domain/architecture/decision-preview.js",
  "domain/architecture/library-integrations.js",
  "domain/architecture/lint-executor.js",
  "domain/rules/rule-applications.js",
  "composition/rule-applications.js",
];
const sourceRoot = new URL("../", import.meta.url);
const inputs = {
  catalogs: catalogs.map((file) => new URL(file, sourceRoot)),
  sources: sources.map((file) => new URL(file, sourceRoot)),
  ruleDirectory: new URL("domain/rules/", sourceRoot),
};

/** Select the installed contracts used to validate a previously reviewed plan. */
export function planningCatalogFingerprint() {
  return fingerprintPlanningCatalog(inputs);
}
