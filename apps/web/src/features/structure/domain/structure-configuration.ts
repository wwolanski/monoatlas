import { architectureDecisionCatalog as catalog, setArchitectureExtension } from "@repoatlas/analyzer/architecture";

import { architectureRequirementsEnabled } from "@web/features/structure/domain/architecture-requirements.js";
import type { StructureConfiguration } from "@web/features/structure/domain/structure-configuration.types.js";

/** Apply capability changes to the template and every feature in one transition. */
export function setStructureExtension(configuration: StructureConfiguration, id: string, enabled: boolean): StructureConfiguration {
  const options = setArchitectureExtension(configuration.options, id, enabled);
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
