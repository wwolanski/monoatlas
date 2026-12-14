import { architectureDecisionCatalog, createReferenceArchitecture, reconcileArchitectureDecision, setArchitectureExtension } from "@monoatlas/analyzer/architecture";

import { architectureRequirementIds, architectureRequirementsEnabled } from "@web/shared/lib/architecture-requirements.js";

import type { SeedConfiguration } from "@web/features/seed-design/domain/seed-configuration.types.js";

import type { ArchitectureChoiceOption, DecisionReferenceArchitecture } from "@monoatlas/analyzer/architecture";

/** Keep inactive choices in the editor, outside the architecture sent to the resolver. */
export function activeDecisions(decisions: Readonly<Record<string, string | null>>, enabled: Readonly<Record<string, boolean>>): Record<string, string> {
  return Object.fromEntries(Object.entries(decisions).filter((entry): entry is [string, string] => {
    const [id, value] = entry;
    const definition = architectureDecisionCatalog.decisions[id];
    return value !== null && architectureRequirementsEnabled(definition.requires, enabled) &&
      architectureRequirementsEnabled(definition.options[value]?.requires, enabled);
  }));
}

/** Honor the chosen option and reconcile the other options that depend on it. */
export function setSeedDecision(configuration: SeedConfiguration, featureName: string | undefined, id: string, value: string, featureNames: readonly string[] = Object.keys(configuration.featureConfigurations)): SeedConfiguration {
  // The editor retains dormant defaults for disabled capabilities. Only active
  // selections belong to the architecture contract passed to the shared resolver.
  const baseline = architectureDecisionCatalog.blueprints[configuration.options.blueprint ?? "feature-layered"];
  const extensions = { ...baseline.extensions, ...configuration.options.extensions };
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
  if (id !== "ui-model" && !Object.values(architectureDecisionCatalog.modules).some((module) => module.state?.engineDecision === id)) return options;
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

/** Apply repository-level capability changes to the template and every feature. */
export function setSeedExtension(configuration: SeedConfiguration, id: string, enabled: boolean, owner?: string): SeedConfiguration {
  if (owner !== undefined) {
    if (architectureDecisionCatalog.extensions[id].scope !== "feature") return configuration;
    const current = configuration.featureConfigurations[owner] ?? { decisions: {}, presets: {} };
    return { ...configuration, featureConfigurations: { ...configuration.featureConfigurations,
      [owner]: { ...current, extensions: { ...current.extensions, [id]: enabled } },
    } };
  }
  if (enabled) {
    for (const required of architectureRequirementIds(architectureDecisionCatalog.extensions[id].requires)) {
      const disabledLocally = Object.values(configuration.featureConfigurations).some((feature) => feature.extensions?.[required] === false);
      if (!configuration.options.extensions[required] || disabledLocally) configuration = setSeedExtension(configuration, required, true);
    }
  }
  const options = setArchitectureExtension(configuration.options, id, enabled);
  if (architectureDecisionCatalog.extensions[id].scope === "repository") return { options, featureConfigurations: configuration.featureConfigurations };
  const blueprintId = options.blueprint ?? "feature-layered";
  const blueprint = architectureDecisionCatalog.blueprints[blueprintId];
  const previousGlobalExtensions = { ...blueprint.extensions, ...configuration.options.extensions };
  const nextGlobalExtensions = { ...blueprint.extensions, ...options.extensions };
  const featureConfigurations = Object.fromEntries(Object.entries(configuration.featureConfigurations).map(([name, feature]) => {
    const previousFeatureExtensions = { ...previousGlobalExtensions, ...feature.extensions };
    const transitioned = setArchitectureExtension({
      blueprint: blueprintId,
      decisions: {},
      extensions: previousFeatureExtensions,
    }, id, enabled);
    const nextFeatureExtensions = { ...blueprint.extensions, ...transitioned.extensions };
    const localExtensions = { ...feature.extensions };
    for (const extensionId of Object.keys(architectureDecisionCatalog.extensions)) {
      const affectedByTransition = previousFeatureExtensions[extensionId] !== nextFeatureExtensions[extensionId];
      const affectedGlobally = previousGlobalExtensions[extensionId] !== nextGlobalExtensions[extensionId];
      if (extensionId !== id && !affectedByTransition && !affectedGlobally) continue;
      if (nextFeatureExtensions[extensionId] === nextGlobalExtensions[extensionId]) delete localExtensions[extensionId];
      else localExtensions[extensionId] = nextFeatureExtensions[extensionId];
    }
    const featureExtensions = { ...nextGlobalExtensions, ...localExtensions };
    return [name, {
      decisions: activeDecisions(feature.decisions, featureExtensions),
      presets: Object.fromEntries(Object.entries(feature.presets).filter(([module]) =>
        architectureRequirementsEnabled(architectureDecisionCatalog.presets[module].requires, featureExtensions))),
      ...(Object.keys(localExtensions).length ? { extensions: localExtensions } : {}),
    }];
  }));
  return { options, featureConfigurations };
}
