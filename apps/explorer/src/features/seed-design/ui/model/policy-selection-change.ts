import { comparePolicyEffects, compareRuleApplications, materializeArchitecture, previewArchitectureDecision, projectOwnerArchitecture, resolveArchitecturePolicyModel, resolveRuleApplications } from "@monoatlas/analyzer/architecture";

import { catalog } from "@explorer/shared/ui/architecture/model/catalog-presentation.js";

import type { ArchitectureDecisionPreview, ArchitectureInput, ResolvedPolicyEffect, RuleApplication, SeedProject } from "@monoatlas/analyzer/architecture";

interface PolicySelectionChange {
  applications: readonly RuleApplication[];
  effects: readonly ResolvedPolicyEffect[];
  comparison: Pick<ArchitectureDecisionPreview, "candidateModel"> | null;
  configurationOnly: boolean;
  details: Pick<ArchitectureDecisionPreview, "configurationChanges" | "consequences"> | null;
}

function editorArchitecture(project: SeedProject): ArchitectureInput {
  const { architecture } = projectOwnerArchitecture("react-client", project.design.architecture);
  return {
    blueprint: architecture.blueprint,
    layers: architecture.layers,
    extensions: architecture.extensions,
    decisions: Object.fromEntries(Object.entries(architecture.decisions).filter((entry): entry is [string, string] => entry[1] !== null)),
    features: Object.fromEntries(Object.entries(architecture.features).map(([id, feature]) => [id, {
      presets: feature.presets,
      extensions: feature.extensions,
      decisions: Object.fromEntries(Object.entries(feature.decisions).filter((entry): entry is [string, string] => entry[1] !== null)),
    }])),
  };
}

/** Present effective decision differences, independent of how defaults were authored. */
function decisionChanges(before: SeedProject, after: SeedProject, decisionId: string, owner: string): ArchitectureDecisionPreview["configurationChanges"] {
  const records = (project: SeedProject) => new Map(project.references.flatMap((reference) => reference.decisionRecord).map((record) => [`${record.owner}:${record.id}`, record]));
  const previous = records(before), current = records(after);
  return [...new Set([...previous.keys(), ...current.keys()])].flatMap((key) => {
    const oldRecord = previous.get(key), newRecord = current.get(key);
    if (!oldRecord?.active && !newRecord?.active) return [];
    const oldValue = oldRecord?.value ?? null, newValue = newRecord?.value ?? null;
    if (oldValue === newValue) return [];
    const record = newRecord ?? oldRecord!;
    const requested = record.id === decisionId && record.owner === owner;
    const scope = record.scope === "repository" ? "architecture" : `architecture.features.${record.owner}`;
    return [{ path: `${scope}.decisions.${record.id}`, operation: "replace" as const, before: oldValue, after: newValue, requested,
      reason: requested ? "Selected configuration change." : "Related configuration change." }];
  });
}

/** Compare applied snapshots; the preceding edit is the baseline for every change. */
export function policySelectionChange(project: SeedProject, previousProject: SeedProject | undefined, decisionId: string, owner: string): PolicySelectionChange {
  const current = resolveRuleApplications({ references: project.references });
  const model = resolveArchitecturePolicyModel({ references: project.references });
  const linked = (effect: typeof model.effects[number]): boolean => effect.owner === owner && effect.origins.some((origin) => origin.decision?.id === decisionId);
  const effects = model.effects.filter(linked);
  if (!previousProject || previousProject === project) return { applications: current.applications, effects, comparison: null, configurationOnly: false, details: null };
  const previous = resolveRuleApplications({ references: previousProject.references });
  const previousModel = resolveArchitecturePolicyModel({ references: previousProject.references });
  const linkedEffects = [...new Map([...previousModel.effects.filter(linked), ...effects].map((effect) => [effect.instanceId, effect])).values()];
  const ids = new Set(linkedEffects.map((effect) => effect.instanceId));
  const record = (snapshot: SeedProject) => snapshot.references.flatMap((reference) => reference.decisionRecord).find((decision) => decision.id === decisionId && decision.owner === owner);
  const before = record(previousProject), after = record(project);
  const valueChanged = before?.value !== after?.value;
  const effectChanges = comparePolicyEffects(previousModel, model).changes.filter((effect) => ids.has(effect.instanceId));
  const changed = valueChanged || effectChanges.some((effect) => effect.status !== "unchanged");
  if (!changed) return { applications: current.applications, effects, comparison: null, configurationOnly: false, details: null };
  const targets = new Set(linkedEffects.map((effect) => `${effect.owner}:${effect.definitionId}`));
  const linkedApplication = (application: RuleApplication): boolean => targets.has(`${application.owner}:${application.target.id}`);
  const applicationChanges = compareRuleApplications({ ...previous, applications: previous.applications.filter(linkedApplication) }, { ...current, applications: current.applications.filter(linkedApplication) });
  const configurationOnly = valueChanged && !effectChanges.some((effect) => effect.semanticChange) &&
    ![...applicationChanges.enable, ...applicationChanges.disable, ...applicationChanges.change, ...applicationChanges.unresolved].length;
  const comparison = { candidateModel: { applications: current.applications, effects: model.effects } };
  // The shared reconciler supplies related-choice explanations only when its result
  // matches the applied effective contract. Status and choices use real snapshots.
  const reconciled = valueChanged && after ? previewArchitectureDecision({ architecture: editorArchitecture(previousProject), paths: previousProject.design.paths,
    decision: decisionId, value: after.value, featureName: catalog.decisions[decisionId].scope === "feature" ? owner : undefined, featureNames: Object.keys(previousProject.design.architecture.features) }) : null;
  const effective = (architecture: ArchitectureInput) => JSON.stringify(materializeArchitecture(architecture, { featureNames: Object.keys(project.design.architecture.features) }));
  const scope = (snapshot: SeedProject) => JSON.stringify({ paths: snapshot.design.paths, featureNames: Object.keys(snapshot.design.architecture.features) });
  const details = reconciled?.candidate && scope(previousProject) === scope(project) && effective(reconciled.candidate) === effective(editorArchitecture(project))
    ? { configurationChanges: decisionChanges(previousProject, project, decisionId, owner), consequences: reconciled.consequences } : null;
  return { applications: previous.applications, effects: linkedEffects, comparison, configurationOnly, details };
}
