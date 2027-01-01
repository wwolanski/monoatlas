import { withConfigurationInputs } from "#src/features/rules/domain/registry/define-message.js";
import type { RuleDefinition, RuleInput } from "#src/features/rules/domain/registry/model.types.js";

const architectureInputs = [
  { path: "architecture", role: "architecture-profile", description: "Optional versioned feature-layered contract; layers maps architectural roles to directory names." },
  { path: "paths.source", role: "scope", description: "Production source root analyzed by architecture rules." },
  { path: "paths.features", role: "layout", description: "Feature-module root and public API entrypoint scope." },
  { path: "paths.packages", role: "scope", description: "Optional package source scope." },
  { path: "paths.tests", role: "classification", description: "Optional dedicated test-only scope." },
  { path: "alias", role: "resolution", description: "Canonical internal import alias used in dependency patterns." },
];

export const configuredWithInputs = (definition: RuleDefinition, inputs: readonly RuleInput[] = []): RuleDefinition => {
  const byPath = new Map([...architectureInputs, ...(definition.configuration?.inputs ?? []), ...inputs]
    .map((input) => [input.path, input]));
  return withConfigurationInputs(definition, [...byPath.values()]);
};
export const configured = (definition: RuleDefinition): RuleDefinition => configuredWithInputs(definition);

export const moduleEntryInputs = [
  { path: "rules.BOUNDARY-007.options.entrypoints", role: "public-api", description: "Client entry filenames are relative to each feature directory." },
  { path: "applications.<id>.architecture.entries.public", role: "public-api", description: "Server module entry for the business API. HTTP registration and bootstrap have separate roles." },
  { path: "packages.<id>.architecture.extensions.package-policy", role: "package-toggle", description: "Enables public entry checks for this package." },
  { path: "packages.<id>.architecture.decisions.layout", role: "layout", description: "Feature-layered packages have per-feature entries. Layered packages and resolved auto layouts use declared module entries." },
  { path: "packages.<id>.architecture.features.<name>.decisions.public-entries", role: "public-api", description: "Feature-relative public files checked alongside the feature index.ts." },
  { path: "packages.<id>.architecture.decisions.source-entrypoints", role: "public-api", description: "Source paths of distribution facades relative to their package root." },
  { path: "packages.<id>.architecture.decisions.contract.entries", role: "public-api", description: "Additional public source paths declared in the package contract." },
];
export const distributionEntry = { path: "package.json#exports", role: "public-api", description: "Static package exports can identify a distribution facade when the source path or its build mapping is known." };
