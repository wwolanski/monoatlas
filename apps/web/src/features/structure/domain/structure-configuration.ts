import { architectureDecisionCatalog as catalog, createReferenceArchitecture, setArchitectureExtension } from "@repoatlas/analyzer/architecture";

import { architectureRequirementsEnabled } from "@web/features/structure/domain/architecture-requirements.js";
import type { StructureConfiguration } from "@web/features/structure/domain/structure-configuration.types.js";

import type { ArchitectureChoiceOption, DecisionReferenceArchitecture } from "@repoatlas/analyzer/architecture";

/** Honor the chosen option and reconcile the other options that depend on it. */
export function setStructureDecision(configuration: StructureConfiguration, featureName: string, id: string, value: string): StructureConfiguration {
  const definition = catalog.decisions[id];
  if (!definition?.options[value]) throw new Error(`Unknown architecture choice ${id}=${value}`);
  const baseline = catalog.blueprints[configuration.options.blueprint ?? "feature-layered"];
  const feature = configuration.featureConfigurations[featureName] ?? { decisions: {}, presets: {} };
  const featureScoped = definition.scope === "feature";
  const presetChoices = featureScoped ? Object.assign({}, ...Object.entries(feature.presets).map(([module, selection]) =>
    catalog.presets[module].options[selection.preset].decisions)) as Record<string, string> : {};
  const effective = { ...baseline.decisions, ...configuration.options.decisions, ...presetChoices, ...(featureScoped ? feature.decisions : {}) };
  const changes: Record<string, string> = { [id]: value };
  effective[id] = value;
  const extensions = { ...baseline.extensions, ...configuration.options.extensions };
  const enabled = (decision: string, choice: string): boolean => architectureRequirementsEnabled(catalog.decisions[decision].requires, extensions) &&
    architectureRequirementsEnabled(catalog.decisions[decision].options[choice].requires, extensions);
  const compatible = (decision: string, choice: string): boolean => enabled(decision, choice) &&
    Object.entries(catalog.decisions[decision].options[choice].requiresDecisions ?? {}).every(([required, allowed]) => allowed.includes(effective[required]));

  // Requirements of the explicit choice take priority over previously selected options.
  const requiredChoices = new Set([id]);
  const pending = [id];
  while (pending.length) {
    const decision = pending.shift()!;
    for (const [required, allowed] of Object.entries(catalog.decisions[decision].options[effective[decision]].requiresDecisions ?? {})) {
      if (!allowed.includes(effective[required])) {
        if (requiredChoices.has(required)) throw new Error(`Conflicting requirements for ${id}=${value}`);
        effective[required] = allowed[0];
        changes[required] = allowed[0];
      }
      if (!requiredChoices.has(required)) {
        requiredChoices.add(required);
        pending.push(required);
      }
    }
  }

  for (let pass = 0; pass < Object.keys(catalog.decisions).length; pass += 1) {
    let changed = false;
    for (const [decision, choice] of Object.entries(effective)) {
      if (!enabled(decision, choice) || compatible(decision, choice)) continue;
      if (requiredChoices.has(decision)) throw new Error(`Conflicting requirements for ${id}=${value}`);
      const alternatives = [...new Set([baseline.decisions[decision], ...Object.keys(catalog.decisions[decision].options)])];
      const replacement = alternatives.find((option) => compatible(decision, option));
      if (!replacement) throw new Error(`No compatible ${decision} option after selecting ${id}=${value}`);
      effective[decision] = replacement;
      changes[decision] = replacement;
      changed = true;
    }
    if (!changed) {
      const repositoryChanges = Object.fromEntries(Object.entries(changes).filter(([decision]) => catalog.decisions[decision].scope === "repository"));
      const featureChanges = Object.fromEntries(Object.entries(changes).filter(([decision]) => catalog.decisions[decision].scope === "feature"));
      return { ...configuration,
        options: { ...configuration.options, decisions: { ...configuration.options.decisions, ...repositoryChanges } },
        featureConfigurations: Object.keys(featureChanges).length
          ? { ...configuration.featureConfigurations, [featureName]: { ...feature, decisions: { ...feature.decisions, ...featureChanges } } }
          : configuration.featureConfigurations,
      };
    }
  }
  throw new Error(`Architecture requirements did not converge for ${id}=${value}`);
}

/** Engine changes can reset dependent choices; other unavailable choices stay disabled. */
export function getStructureDecisionAvailability(reference: DecisionReferenceArchitecture, featureName: string, id: string,
  options: readonly ArchitectureChoiceOption<string>[]): readonly ArchitectureChoiceOption<string>[] {
  if (!Object.values(catalog.modules).some((module) => module.state?.engineDecision === id)) return options;
  const architecture = reference.architecture;
  const configuration: StructureConfiguration = {
    options: { blueprint: architecture.blueprint, decisions: architecture.decisions, extensions: architecture.extensions },
    featureConfigurations: Object.fromEntries(Object.entries(architecture.features).map(([name, feature]) =>
      [name, { decisions: feature.decisions, presets: feature.presets ?? {} }])),
  };
  return options.map((option) => {
    if (option.available || option.reasons.some((reason) => reason.code !== "invalid-composition")) return option;
    try {
      const next = setStructureDecision(configuration, featureName, id, option.value);
      createReferenceArchitecture({ architecture: { ...architecture, ...next.options, features: { ...architecture.features,
        [featureName]: { ...architecture.features[featureName], ...next.featureConfigurations[featureName] },
      } }, featureName });
      return { ...option, available: true, reasons: [] };
    } catch {
      return option;
    }
  });
}

/** Apply capability changes to the template and every feature in one transition. */
export function setStructureExtension(configuration: StructureConfiguration, id: string, enabled: boolean): StructureConfiguration {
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
