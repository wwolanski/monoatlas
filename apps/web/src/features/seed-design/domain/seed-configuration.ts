import { architectureDecisionCatalog as catalog, createReferenceArchitecture, reconcileArchitectureDecision, setArchitectureExtension } from "@repoatlas/analyzer/architecture";

import { architectureRequirementsEnabled } from "@web/shared/lib/architecture-requirements.js";

import type { SeedConfiguration } from "@web/features/seed-design/domain/seed-configuration.types.js";

import type { ArchitectureChoiceOption, DecisionReferenceArchitecture } from "@repoatlas/analyzer/architecture";

/** Honor the chosen option and reconcile the other options that depend on it. */
export function setSeedDecision(configuration: SeedConfiguration, featureName: string | undefined, id: string, value: string, featureNames: readonly string[] = Object.keys(configuration.featureConfigurations)): SeedConfiguration {
  // The editor retains dormant defaults for disabled capabilities. Only active
  // selections belong to the architecture contract passed to the shared resolver.
  const baseline = catalog.blueprints[configuration.options.blueprint ?? "feature-layered"];
  const extensions = { ...baseline.extensions, ...configuration.options.extensions };
  const activeDecisions = (decisions: Readonly<Record<string, string>>, enabled: Readonly<Record<string, boolean>>): Record<string, string> =>
    Object.fromEntries(Object.entries(decisions).filter(([decision, choice]) => architectureRequirementsEnabled(catalog.decisions[decision].requires, enabled) &&
      architectureRequirementsEnabled(catalog.decisions[decision].options[choice]?.requires, enabled)));
  const architecture = { ...configuration.options, decisions: activeDecisions(configuration.options.decisions, extensions),
    features: Object.fromEntries(Object.entries(configuration.featureConfigurations).map(([name, feature]) =>
      [name, { ...feature, decisions: activeDecisions(feature.decisions, { ...extensions, ...feature.extensions }) }])) };
  const proposal = reconcileArchitectureDecision({ architecture, featureName, featureNames, decision: id, value });
  if (!proposal.candidate) throw new Error(proposal.conflicts.map(({ message }) => message).join("; "));
  const { features = {}, ...options } = proposal.candidate;
  return { options: { ...options, decisions: { ...configuration.options.decisions, ...options.decisions }, extensions: { ...configuration.options.extensions, ...options.extensions } },
    featureConfigurations: Object.fromEntries(Object.entries(features).map(([name, feature]) =>
      [name, { ...feature, decisions: { ...configuration.featureConfigurations[name]?.decisions,
        ...Object.fromEntries(Object.entries(feature.decisions ?? {}).filter((entry): entry is [string, string] => typeof entry[1] === "string")) }, presets: feature.presets ?? {} }])) };
}

/** Parent decisions can reset dependent choices; other unavailable choices stay disabled. */
export function getSeedDecisionAvailability(reference: DecisionReferenceArchitecture, featureName: string | undefined, id: string,
  options: readonly ArchitectureChoiceOption<string>[]): readonly ArchitectureChoiceOption<string>[] {
  if (id !== "ui-model" && !Object.values(catalog.modules).some((module) => module.state?.engineDecision === id)) return options;
  const architecture = reference.architecture;
  const configuration: SeedConfiguration = {
    options: { blueprint: architecture.blueprint, decisions: architecture.decisions, extensions: architecture.extensions },
    featureConfigurations: Object.fromEntries(Object.entries(architecture.features).map(([name, feature]) =>
      [name, { decisions: feature.decisions, presets: feature.presets ?? {} }])),
  };
  return options.map((option) => {
    if (option.available || option.reasons.some((reason) => reason.code !== "invalid-composition")) return option;
    try {
      const next = setSeedDecision(configuration, featureName, id, option.value);
      const features = featureName === undefined ? architecture.features : { ...architecture.features,
        [featureName]: { ...architecture.features[featureName], ...next.featureConfigurations[featureName] },
      };
      createReferenceArchitecture({ architecture: { ...architecture, ...next.options, features }, ...(featureName === undefined ? {} : { featureName }) });
      return { ...option, available: true, reasons: [] };
    } catch {
      return option;
    }
  });
}

/** Apply capability changes to the template and every feature in one transition. */
export function setSeedExtension(configuration: SeedConfiguration, id: string, enabled: boolean): SeedConfiguration {
  const options = setArchitectureExtension(configuration.options, id, enabled);
  if (catalog.extensions[id].scope === "repository") return { options, featureConfigurations: configuration.featureConfigurations };
  const extensions = { ...catalog.blueprints[options.blueprint ?? "feature-layered"].extensions, ...options.extensions };
  const featureConfigurations = Object.fromEntries(Object.entries(configuration.featureConfigurations).map(([name, feature]) => [name, {
    decisions: Object.fromEntries(Object.entries(feature.decisions).filter(([id, value]) => {
      const definition = catalog.decisions[id];
      return architectureRequirementsEnabled(definition.requires, extensions) &&
        architectureRequirementsEnabled(definition.options[value].requires, extensions);
    })),
    presets: Object.fromEntries(Object.entries(feature.presets).filter(([module]) =>
      architectureRequirementsEnabled(catalog.presets[module].requires, extensions))),
  }]));
  return { options, featureConfigurations };
}
