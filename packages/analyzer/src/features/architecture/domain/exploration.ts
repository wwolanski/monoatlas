import { isArchitectureDecisionVisible } from "#src/features/architecture/domain/choice-explanation.js";
import { getChoiceGuide, getChoiceOptionGuide } from "#src/features/architecture/domain/choice-guide.js";
import { reconcileArchitectureDecision } from "#src/features/architecture/domain/decision-preview.js";
import { architectureDecisionCatalog as catalog, setArchitectureExtension } from "#src/features/architecture/domain/decisions.js";
import type { ArchitectureInput, DecisionReferenceArchitecture, ArchitectureReferenceNode } from "#src/features/architecture/domain/model.js";
import { getNodeInspection } from "#src/features/architecture/domain/node-inspection.js";
import { createReferenceArchitecture } from "#src/features/architecture/domain/reference.js";
import { extensionRequirements } from "#src/features/architecture/domain/validate-catalog.js";

export interface ArchitectureExploration {
  readonly featureName: string;
  readonly architecture: ArchitectureInput;
  readonly reference: DecisionReferenceArchitecture;
  readonly controls: readonly {
    id: string; scope: string; label: string; description: string; enabled: boolean; requires: readonly string[];
  }[];
  readonly choices: readonly {
    id: string; scope: string; label: string; description: string; group: string; value: string; current: string; requires: readonly string[];
    options: readonly { value: string; label: string; description: string; requirements: readonly string[]; dependents: readonly string[] }[];
  }[];
  readonly locations: readonly {
    node: ArchitectureReferenceNode; decisions: readonly string[]; reviews: readonly { id: string; label: string; description: string }[];
  }[];
}
export type ExplorationRequest = { kind: "extension"; id: string; value: boolean } | { kind: "decision"; id: string; value: string };

/** A sandbox is one feature and its repository defaults, never an authored multi-owner configuration. */
export function exploreArchitecture(
  { featureName, extensions = {}, decisions = {} }: { featureName: string; decisions?: Record<string, string>; extensions?: Record<string, boolean> },
): ArchitectureExploration {
  const architecture = { blueprint: "feature-layered", extensions, decisions };
  const reference = createReferenceArchitecture({ architecture, featureName });
  const controls = reference.extensionRecord.map(({ id, enabled, scope }) => {
    const definition = catalog.extensions[id];
    return { id, scope, label: definition.label, description: getChoiceGuide(id) ?? definition.description, enabled,
      requires: extensionRequirements(definition) };
  });
  const activeChoices = reference.decisionRecord.filter(({ active, id }) => active && isArchitectureDecisionVisible(reference, id));
  const choices = activeChoices.map(({ id, scope, value }) => {
    const definition = catalog.decisions[id];
    return { id, scope, value, group: Object.values(catalog.configurationCategories).find((category) => category.modules.includes(definition.module))?.label ?? "Project", label: definition.label, description: getChoiceGuide(id) ?? definition.description,
      current: definition.options[value].label, requires: extensionRequirements(definition),
      options: Object.entries(definition.options).map(([key, option]) => ({
        value: key, label: option.label, description: getChoiceOptionGuide(id, key) ?? option.description,
        dependents: activeChoices.filter((other) => {
          const values = catalog.decisions[other.id].options[other.value].requiresDecisions?.[id];
          return values && !values.includes(key);
        }).map((other) => other.id),
        requirements: [
          ...extensionRequirements(option).map((dependency) => catalog.extensions[dependency].label),
          ...Object.entries(option.requiresDecisions ?? {}).map(([dependency, values]) => {
            const target = catalog.decisions[dependency];
            return target.label + " · " + values.map((entry) => target.options[entry].label).join(" or ");
          }),
        ],
      })) };
  });
  const locations = reference.nodes.map((node) => {
    const inspection = getNodeInspection(node, reference.decisionRecord, reference.policyBindings, reference.flows, reference.presetRecord);
    return { node, decisions: inspection.decisions.filter(({ id }) => isArchitectureDecisionVisible(reference, id)).map(({ id }) => id), reviews: inspection.reviews };
  });
  return { featureName, architecture, reference, controls, choices, locations };
}

/** Resolve prerequisites and dependent resets before displaying any effects. */
export function changeExploration(model: ArchitectureExploration, request: ExplorationRequest): ArchitectureExploration {
  const { featureName, architecture } = model;
  if (request.kind === "extension") {
    const enable = (input: ArchitectureInput, id: string): ArchitectureInput => {
      const definition = catalog.extensions[id];
      if (!definition) throw new TypeError("Unknown extension");
      return setArchitectureExtension(extensionRequirements(definition).reduce(enable, input), id, true);
    };
    const next = request.value ? enable(architecture, request.id) : setArchitectureExtension(architecture, request.id, false);
    return exploreArchitecture({ featureName, extensions: next.extensions, decisions: next.decisions });
  }
  const proposal = reconcileArchitectureDecision({ architecture, featureName, decision: request.id, value: request.value });
  if (!proposal.candidate) throw new TypeError(proposal.conflicts.map(({ message }) => message).join(" "));
  // Reconciliation writes feature overrides. Fold them back into the single template
  // so disabling a capability can retire its dependent decisions in one transition.
  const next = proposal.candidate;
  const feature = next.features?.[featureName];
  return exploreArchitecture({ featureName, extensions: { ...next.extensions, ...feature?.extensions },
    decisions: { ...next.decisions, ...feature?.decisions } });
}

export function compareExplorations(
  before: ArchitectureExploration, after: ArchitectureExploration,
): { changes: { id: string; label: string; before: string; after: string; }[]; added: string[]; removed: string[]; } {
  const settings = (model: ArchitectureExploration) => new Map([
    ...model.controls.map(({ id, label, enabled }) => [id, { label, value: enabled ? "On" : "Off" }] as const),
    ...model.choices.map(({ id, label, current }) => [id, { label, value: current }] as const),
  ]);
  const left = settings(before), right = settings(after);
  const changes = [...new Set([...left.keys(), ...right.keys()])].filter((id) => left.get(id)?.value !== right.get(id)?.value)
    .map((id) => ({ id, label: (right.get(id) ?? left.get(id))!.label,
      before: left.get(id)?.value ?? "Inactive", after: right.get(id)?.value ?? "Inactive" }));
  const paths = (model: ArchitectureExploration) => new Set(model.locations.map(({ node }) => node.path));
  const oldPaths = paths(before), newPaths = paths(after);
  return { changes, added: [...newPaths].filter((path) => !oldPaths.has(path)),
    removed: [...oldPaths].filter((path) => !newPaths.has(path)) };
}
