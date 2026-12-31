import {
  type ArchitectureChangeObservation,
  architectureDecisionCatalog, type ArchitecturePortTransitionPreview,
  type ArchitectureSeedPlan, compareConfigurationChanges, createReferenceArchitecture,
  getDeclaredPortAdapterRelations, libraryIntegrationCatalog, normalizeScaffolding,
  type ReferenceArchitecture, type ReferenceArchitecturePaths, resolveApplicationPaths, type SeedSelection,
  selectActiveSeedSelection, type RepositoryModel
} from "#src/features/architecture/index.js";
import type { Comparison } from "#src/features/changes/application/change-comparison.types.js";
import { recordContractTransitionObservation } from "#src/features/changes/application/contract-transition.js";
import { architectureTransitionRequests, getArchitectureChangeCapability } from "#src/features/changes/domain/change-capabilities.js";
import type { ChangeRequest } from "#src/features/changes/domain/change-capabilities.types.js";
import { differences, integrationPrerequisiteExtensions, proposeArchitectureContract, recordChanges, structure } from "#src/features/changes/domain/change-comparison.js";
import type { Contract } from "#src/features/changes/domain/change-comparison.types.js";
import type {
  DomainArchitectureContractComparison, ContractComparisonInput,
} from "#src/features/changes/domain/decision-preview.types.js";

type Mutable<T> = { -readonly [K in keyof T]: T[K] };
interface Services<C extends DomainArchitectureContractComparison> {
  getArchitectureSeedPlan(this: void, reference: ReferenceArchitecture, options: { includeRoots: ("packages" | "tests")[]; selection: SeedSelection }): Pick<ArchitectureSeedPlan, "entries">;
  compareArchitectureContracts(this: void, input: ContractComparisonInput): C;
}
interface ComparisonOptions {
  paths?: ReferenceArchitecturePaths;
  featureNames?: readonly string[];
  repositoryOwner?: { model: RepositoryModel; applicationId: string };
}

const within = (parent: string, target: string) => target === parent || target.startsWith(`${parent}/`);

/** Record the current filesystem view on both sides; no migration has been applied. */
export function recordPortTransitionObservation<T extends Pick<Comparison, "scope" | "observation"> & { portTransition?: Mutable<ArchitecturePortTransitionPreview> }>(comparison: T): T {
  if (!comparison.portTransition) return comparison;
  const { path: scopePath } = comparison.scope;
  const files = comparison.observation.entries.filter((entry) => entry.kind === "file" && within(scopePath, entry.path)).map((entry) => entry.path).sort();
  const imports = comparison.observation.imports.filter((entry) =>
    within(scopePath, entry.path) || entry.target && within(scopePath, entry.target));
  comparison.portTransition.observation = {
    before: { files, imports },
    after: { files, imports },
    afterBasis: "current-filesystem-under-target-contract",
  };
  comparison.portTransition.relations = {
    before: comparison.observation.portsAndAdapters ?? comparison.portTransition.relations.before,
    targetAssessment: comparison.observation.targetPortsAndAdapters ?? comparison.portTransition.relations.targetAssessment,
  };
  comparison.portTransition.preservedFiles = files;
  return comparison;
}

/** Browser-safe comparison of intent and observations; no checks or filesystem writes. */
export function compareArchitectureChange<C extends DomainArchitectureContractComparison>({ contract, change, observation = { entries: [], imports: [], limitations: [] }, paths: requestedPaths, featureNames = [], repositoryOwner }: ComparisonOptions & { contract: Contract; change: ChangeRequest; observation?: ArchitectureChangeObservation }, { getArchitectureSeedPlan, compareArchitectureContracts }: Services<C>): Comparison<C> {
  const capability = getArchitectureChangeCapability(change);
  const proposal = proposeArchitectureContract(contract, change);
  const paths = requestedPaths ?? (contract?.applications
    ? resolveApplicationPaths(contract.applications, contract.paths ?? {}, { allowResolved: true })
    : contract?.paths);
  const repositoryScope = change.scope?.kind === "repository";
  const applicationScope = change.scope?.kind === "application" ? change.scope : null;
  const referenceFeature = repositoryScope || applicationScope ? Object.keys(contract.architecture.features ?? {})[0] ?? "monoatlas" : change.feature;
  const before = createReferenceArchitecture({ architecture: contract.architecture, paths, featureName: referenceFeature });
  const after = createReferenceArchitecture({ architecture: proposal.contract.architecture, paths, featureName: referenceFeature });
  const featurePath = change.kind === "configure-tests"
    ? proposal.clientTesting!.root
    : capability?.id === "global-styles" ? `${paths?.source ?? "src"}/shared/ui/styles` : repositoryScope ? `${paths?.source ?? "src"}/app` : after.nodes.find((node) => node.role === "feature" && !node.template)!.path;
  const stateOwner = repositoryScope || applicationScope ? "repository" : change.feature;
  if (["configure-library", "configure-state"].includes(change.kind)) {
    const examples = proposal.contract.scaffolding?.selection?.examples;
    if (Array.isArray(examples)) {
      const retiredExamples = new Set(Object.values(libraryIntegrationCatalog.integrations).filter((integration) =>
        integration.seed?.example && before.decisionRecord.some((record) => record.id === integration.decision &&
          record.active && record.value === integration.value) && !after.decisionRecord.some((record) => record.id === integration.decision &&
          record.active && record.value === integration.value)).map((integration) => integration.seed!.example));
      if (retiredExamples.size) {
        proposal.contract.scaffolding!.selection!.examples = examples.filter((entry: { owner: string; id: string }) =>
          entry.owner !== stateOwner || !retiredExamples.has(entry.id));
      }
    }
  }
  if (change.kind === "organize-api" && !after.extensionRecord.some((entry) => entry.id === "backend-integration" && entry.enabled)) {
    throw new TypeError("organize-api requires backend-integration to be enabled for the selected feature.");
  }
  const activeIntegrations = Object.values(libraryIntegrationCatalog.integrations).filter((integration) =>
    after.decisionRecord.some((entry) => entry.id === integration.decision && entry.active && entry.value === integration.value));
  if (change.kind === "configure-library" && activeIntegrations.length) {
    for (const id of activeIntegrations.flatMap((integration) => integrationPrerequisiteExtensions(integration))) {
      if (!after.extensionRecord.some((entry) => entry.id === id && entry.enabled)) {
        throw new TypeError(`configure-library with ${activeIntegrations.map((entry) => entry.label).join(", ")} requires ${id} to be enabled for the selected feature.`);
      }
    }
  }
  const baseline = change.kind === "add-feature" ? [] : before.nodes;
  const boundaries = recordChanges(structure(baseline, featurePath), structure(after.nodes, featurePath), "path");
  const scaffolding = proposal.contract.scaffolding ?? contract.scaffolding;
  const selection = normalizeScaffolding(scaffolding ?? (change.kind === "add-feature"
    ? { version: 1, selection: { starters: false } }
    : undefined)).selection;
  const portTransition: ArchitecturePortTransitionPreview | null = capability?.id === "ports-and-adapters" ? (() => {
    const enabled = (reference: ReferenceArchitecture) => reference.extensionRecord.some((entry) =>
      entry.id === "ports-and-adapters" && entry.owner === change.feature && entry.enabled);
    const beforeEnabled = enabled(before);
    const afterEnabled = enabled(after);
    const portsNode = (reference: ReferenceArchitecture) => reference.nodes.find((node) =>
      node.owner === change.feature && node.nodeId === "feature.ports-dir");
    const adaptersNode = (reference: ReferenceArchitecture) => reference.nodes.find((node) =>
      node.owner === change.feature && node.nodeId === "feature.adapters-dir");
    const layout = (reference: ReferenceArchitecture) => reference.decisionRecord.find((entry) =>
      entry.id === "ports-and-adapters-layout" && entry.owner === change.feature && entry.active)?.value ?? "flat";
    const beforeLayout = layout(before);
    const afterLayout = layout(after);
    const direction = beforeEnabled !== afterEnabled ? afterEnabled ? "off-to-on" : "on-to-off"
      : beforeLayout !== afterLayout ? afterLayout === "directional" ? "flat-to-directional" : "directional-to-flat"
        : "unchanged";
    return {
      apiVersion: "monoatlas.ports-and-adapters-transition-preview/v1",
      direction,
      targetEnabled: afterEnabled,
      targetContract: {
        extension: { id: "ports-and-adapters", enabled: afterEnabled },
        layout: afterEnabled ? afterLayout as "flat" | "directional" : null,
        portsDirectory: afterEnabled ? portsNode(after)?.path ?? null : null,
        adaptersDirectory: afterEnabled ? adaptersNode(after)?.path ?? null : null,
      },
      boundaryChanges: boundaries.filter((entry) => entry.before?.module === "ports-and-adapters" || entry.after?.module === "ports-and-adapters"),
      policyChanges: recordChanges(before.policyBindings, after.policyBindings),
      observation: { before: { files: [], imports: [] }, after: { files: [], imports: [] }, afterBasis: "current-filesystem-under-target-contract" },
      relations: {
        before: getDeclaredPortAdapterRelations(before, { examples: selection.examples.filter((entry: { owner: string; id: string }) => entry.owner === change.feature) }),
        targetAssessment: getDeclaredPortAdapterRelations(after, { examples: selection.examples.filter((entry: { owner: string; id: string }) => entry.owner === change.feature) }),
      },
      preservedFiles: [],
    };
  })() : null;
  // Scaffolding preferences for inactive variants remain persisted; they do not
  // introduce paths into a migration or require a configuration write in advance.
  const localSelection = selectActiveSeedSelection(after, selection);
  if (["organize-api", "configure-state"].includes(change.kind)) localSelection.examples = [];
  const integrationModules = new Set(activeIntegrations.flatMap((integration) => [
    integration.module,
    ...integrationPrerequisiteExtensions(integration).map((id) => architectureDecisionCatalog.extensions[id]?.module).filter(Boolean),
  ]));
  const integrationRoles = new Set<string>();
  for (const integration of activeIntegrations) {
    const decision = after.decisionRecord.find((entry) => entry.id === integration.decision && entry.active && entry.value === integration.value);
    const option = architectureDecisionCatalog.decisions[integration.decision]?.options[decision!.value];
    for (const module of option?.affects ?? []) integrationModules.add(module);
    for (const role of option?.requiresLayers ?? []) integrationRoles.add(role);
  }
  for (const [id, enabled] of Object.entries(change.extensions ?? {})) {
    if (enabled && architectureDecisionCatalog.extensions[id]?.module) integrationModules.add(architectureDecisionCatalog.extensions[id].module);
  }
  const requirements = getArchitectureSeedPlan(after, {
    includeRoots: (["packages", "tests"] as const).filter((role) => paths?.[role]), selection: localSelection,
  }).entries.filter((entry) => (change.kind !== "configure-state" ||
    (repositoryScope ? entry.owner === "repository" : entry.owner === change.feature)) &&
    (change.kind === "add-feature" || (entry.required && (
    (capability && entry.module === capability.module && entry.owner === (repositoryScope ? "repository" : change.feature)) ||
    (change.kind === "organize-api" && entry.module === "backend-integration") ||
    (change.kind === "configure-state" && (architectureDecisionCatalog.modules[entry.module!]?.state || entry.module === "ui" || repositoryScope && entry.module === "global-state")) ||
    (change.kind === "configure-library" && (integrationModules.has(entry.module!) || integrationRoles.has(entry.role) ||
      !before.nodes.some((node) => node.nodeId === entry.nodeId && node.owner === entry.owner && node.required)))
  ))));
  const libraryDecision = change.kind === "configure-library" ? Object.keys(change.decisions ?? {})[0] : null;
  const stateInventory = (reference: ReferenceArchitecture) => reference.nodes.filter((node) => node.statePolicy && !["starter", "example"].includes(node.contentKind) &&
      (repositoryScope ? node.owner === "repository" && node.module === "global-state" : node.owner === change.feature))
    .map(({ nodeId, path, kind, role, statePolicy }) => ({ nodeId, path, kind, role, ...statePolicy! }));
  const stateChange: Comparison["stateChange"] | null = change.kind === "configure-state" || change.kind === "configure-library" && architectureDecisionCatalog.modules[architectureDecisionCatalog.decisions[libraryDecision!].module]?.state || change.kind === "add-feature" && stateInventory(after).length > 0
    ? { apiVersion: "monoatlas.state-change/v1", before: change.kind === "add-feature" ? [] : stateInventory(before), after: stateInventory(after) } : null;
  if (stateChange && proposal.contract.scaffolding?.selection?.examples) {
    proposal.contract.scaffolding.selection.examples = proposal.contract.scaffolding.selection.examples.filter((entry: { owner: string; id: string }) =>
      entry.owner !== stateOwner || !architectureDecisionCatalog.examples[entry.id]?.requiresDecisions ||
      Object.entries(architectureDecisionCatalog.examples[entry.id].requiresDecisions!).every(([id, values]) => after.decisionRecord.some((choice) => choice.id === id && choice.active && values.includes(choice.value))));
  }
  const transitionLocations = (reference: ReferenceArchitecture) => reference.nodes.filter((node) => capability?.affectedModules.includes(node.module!) &&
    node.owner === (repositoryScope ? "repository" : change.feature) && node.contentKind !== "example" && node.presence !== "illustrative")
    .map(({ nodeId, path, kind, role, module, responsibility, presence }) => ({ nodeId, path, kind, role, module: module!, responsibility: responsibility ?? null, presence: presence }));
  const result: Comparison<C> = {
    apiVersion: "monoatlas.architecture-change/v3",
    comparison: compareArchitectureContracts({ before: contract, after: proposal.contract, paths,
      ...(repositoryOwner ? { repositoryModels: { before: repositoryOwner.model, after: { ...repositoryOwner.model, applications: repositoryOwner.model.applications.map((app) => app.id === repositoryOwner.applicationId ? { ...app, architecture: proposal.contract.architecture as typeof app.architecture, rules: proposal.contract.rules ?? app.rules } : app) } } } : {}),
      beforeFeatureNames: [...featureNames, ...(change.kind === "add-feature" ? [] : change.feature ? [change.feature] : [])],
      afterFeatureNames: [...featureNames, ...(change.feature ? [change.feature] : [])],
      configurationChanges: compareConfigurationChanges(contract, proposal.contract, undefined, new Map(), []).map((entry) => {
        const ownerPath = repositoryScope ? "architecture" : `architecture.features.${change.feature}`;
        const requestedPaths = [
          ...(["decisions", "extensions", "presets"] as const).flatMap((field) => Object.keys(change[field] ?? {}).map((id) => `${ownerPath}.${field}.${id}`)),
          ...Object.keys(change.policy ?? {}).map((field) => field),
          ...(change.testing ? [`applications.${applicationScope!.application}.testing`] : []),
        ];
        const requested = requestedPaths.some((path) => entry.path === path || entry.path.startsWith(`${path}.`));
        return { ...entry, requested, reason: requested ? "Requested configuration change."
          : "Materialized or reconciled configuration required by the requested architecture change." };
      }),
    }),
    supported: proposal.supported,
    ...(capability ? { contractTransition: { apiVersion: "monoatlas.contract-transition/v1", id: capability.id,
      before: transitionLocations(before), after: transitionLocations(after), tasks: [], preservedFiles: [], imports: [], analysis: "not-run" } } : {}),
    ...(portTransition ? { portTransition } : {}),
    ...(stateChange ? { stateChange } : {}),
    change: structuredClone(change),
    scope: { kind: applicationScope ? "application" : repositoryScope ? "repository" : "feature",
      ...(applicationScope ? { application: applicationScope.application } : repositoryScope ? {} : { feature: change.feature }),
      path: featurePath, module: capability?.module ?? (change.kind === "configure-tests" ? "tests" : repositoryScope ? "global-state" : change.kind === "organize-api" ? "backend-integration" : change.kind === "configure-library" ? architectureDecisionCatalog.decisions[libraryDecision!].module : "feature") },
    targetContract: proposal.contract,
    choices: {
      explicit: differences(repositoryScope ? { decisions: contract.architecture.decisions, extensions: contract.architecture.extensions } : contract.architecture.features?.[change.feature!] ?? {},
        repositoryScope ? { decisions: proposal.contract.architecture.decisions, extensions: proposal.contract.architecture.extensions } : proposal.contract.architecture.features?.[change.feature!] ?? {},
        repositoryScope ? "architecture" : `architecture.features.${change.feature}`),
      effective: recordChanges(before.decisionRecord, after.decisionRecord),
      extensions: recordChanges(before.extensionRecord, after.extensionRecord),
      presets: recordChanges(before.presetRecord, after.presetRecord, "module"),
    },
    boundaries,
    moduleBoundaries: { before: structure(before.nodes, featurePath).filter((node) => node.module === "backend-integration"),
      after: structure(after.nodes, featurePath).filter((node) => node.module === "backend-integration") },
    policies: { bindings: recordChanges(before.policyBindings, after.policyBindings), analysis: "not-run" },
    repositoryRequirements: requirements.filter((entry) => entry.owner === "repository" && entry.required &&
      !before.nodes.some((node) => node.nodeId === entry.nodeId && node.owner === entry.owner && node.required)),
    requirements,
    observation: structuredClone(observation) as Comparison["observation"],
  };
  return recordContractTransitionObservation(recordPortTransitionObservation(result));
}

/** Project supported change guidance for a design edit; no filesystem observation or execution. */
export function compareArchitectureTransitions<C extends DomainArchitectureContractComparison>({ before, after, paths, featureNames = [] }: ComparisonOptions & { before: Contract; after: Contract }, operations: Services<C>): Comparison<C>[] {
  const owners = [...new Set([...featureNames, ...Object.keys(before.architecture.features ?? {}), ...Object.keys(after.architecture.features ?? {})])];
  const requests = architectureTransitionRequests(before, after, owners, (contract, owner) => createReferenceArchitecture({
    architecture: contract.architecture, paths: paths ?? contract.paths, featureName: owner === "repository" ? owners[0] ?? "monoatlas" : owner,
  }));
  return requests.map((change) => compareArchitectureChange({ contract: before, change, paths, featureNames: owners }, operations));
}
