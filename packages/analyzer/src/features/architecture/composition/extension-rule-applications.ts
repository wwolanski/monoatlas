import type { projectOwnerArchitectureChoices } from "#src/features/architecture/composition/owner-architecture-choices.js";
import { extensionObligations } from "#src/features/architecture/domain/extension-obligations.js";
import type { ArchitectureInput, ReferenceArchitecture } from "#src/features/architecture/domain/model.types.js";
import { packagePortReferences } from "#src/features/architecture/domain/package-ports.js";
import { portableScopes } from "#src/features/architecture/domain/portable-architecture.js";
import type { PortableArchitecture } from "#src/features/architecture/domain/portable-architecture.types.js";
import { createReferenceArchitecture } from "#src/features/architecture/domain/reference.js";
import type { OwnerArchitectureChoice, RepositoryModel, RepositoryOwner, RepositoryScope } from "#src/features/architecture/domain/repository-model.types.js";
import { getRuleControl } from "#src/features/rules/controls.js";
import { architectureMessages, composeRuleApplications, type RuleApplication } from "#src/features/rules/index.js";

type ChoiceProjection = ReturnType<typeof projectOwnerArchitectureChoices>;
type Owner = Extract<RepositoryOwner, { kind: "package" | "application" | "business-unit" }>;
type Controls = Parameters<typeof getRuleControl>[0];

interface ExtensionRuleApplication extends RuleApplication {
  readonly repositoryOwner: Owner;
  readonly repositoryScope: RepositoryScope;
  readonly phase: "definition" | "use" | "binding";
  readonly extension: string;
  readonly mechanism: string | null;
  readonly definitionPaths: readonly string[];
  readonly requiredPaths: readonly string[];
  readonly sourceRoots: readonly string[];
  readonly expectedPath: string;
  readonly backendPaths: readonly string[];
  readonly transportPath?: string;
}

interface RealizationScope {
  owner: Owner;
  root: string;
  sourceRoots: readonly string[];
  reference: ReferenceArchitecture | null;
  portable?: PortableArchitecture;
  portableUi?: string;
  port?: { readonly path: string; readonly layout: "flat" | "directional" };
  selections: readonly OwnerArchitectureChoice[];
  controls: Controls;
}

const definitions = new Map(Object.values(architectureMessages)
  .filter(({ executors }) => executors.some(({ rule }) => rule === "extension-realization" || rule === "port-realization"))
  .map((definition) => [definition.code, definition]));
export const extensionRealizationRuleIds = new Set(definitions.keys());

const mechanismDecisions: Readonly<Record<string, string>> = {
  "client-state": "state-engine",
  "ui-state": "ui-state-engine",
  "global-state": "global-state-engine",
  "workflow-state": "workflow-engine",
  "backend-integration": "http-client",
  "server-cache": "server-cache-library",
  "ports-and-adapters": "ports-and-adapters-layout",
};

function isScopeChoice(choice: OwnerArchitectureChoice, owner: Owner): boolean {
  if (owner.kind === "package") return choice.owner.kind === "package" && choice.owner.feature === owner.feature;
  if (owner.kind === "business-unit") return choice.owner.kind === "business-unit" && choice.owner.unitId === owner.unitId;
  return choice.owner.kind === owner.kind;
}

function scopeOwner(owner: Owner): RepositoryScope {
  if (owner.kind === "package") return { kind: owner.kind, packageId: owner.packageId, ...(owner.feature ? { feature: owner.feature } : {}) };
  if (owner.kind === "business-unit") return { kind: owner.kind, applicationId: owner.applicationId, unitId: owner.unitId };
  return { kind: owner.kind, applicationId: owner.applicationId };
}

function definitionBoundaries(scope: RealizationScope, extension: string) {
  if (extension === "ui") return { paths: scope.portableUi ? [scope.portableUi] : [], required: [] };
  if (extension === "react") return { paths: scope.portableUi ? [scope.portableUi] : scope.sourceRoots, required: [] };
  if (extension === "ports-and-adapters") {
    const portNode = scope.reference?.nodes.find(({ nodeId }) => nodeId === "feature.ports-dir");
    const path = scope.port?.path ?? portNode?.path;
    return { paths: path ? [path] : [], required: [] };
  }
  const ownerName = scope.owner.kind === "application" ? "repository"
    : scope.owner.kind === "business-unit" ? scope.owner.unitId : scope.owner.feature ?? scope.owner.packageId;
  const nodes = scope.reference?.nodes.filter((node) => node.owner === ownerName && node.kind === "directory" &&
    node.module === extension && (["client-state", "ui-state", "global-state"].includes(extension) ? node.stateRole === "store"
      : extension === "workflow-state" ? node.stateRole === "workflow" : node.role === "infrastructure")) ?? [];
  // Flat portable workflow scopes assign the configured source roots directly.
  const paths = nodes.length ? nodes.map(({ path }) => path) : scope.sourceRoots;
  return { paths, required: nodes.filter(({ required }) => required).map(({ path }) => path) };
}

function scopeApplications(scope: RealizationScope): ExtensionRuleApplication[] {
  const { owner, reference, portable, root, sourceRoots, controls, selections } = scope;
  const resolvedExtensions = portable
    ? Object.entries(portable.extensions).map(([id, enabled]) => ({ id, enabled }))
    : (reference?.extensionRecord ?? []).filter(({ scope }) => scope === (owner.kind === "application" ? "repository" : "feature"));
  const extensionRecords = scope.port ? [{ id: "ports-and-adapters", enabled: true }] : resolvedExtensions;
  return extensionRecords.flatMap(({ id: extension, enabled }) => {
    const obligation = extensionObligations[extension];
    if (obligation?.kind !== "implementation") return [];
    if (!enabled && !(extension === "ui" && scope.portableUi)) return [];
    const rules = [["definition", obligation.definitionRule], ["use", obligation.useRule], ["binding", obligation.bindingRule]] as const;
    const decisionId = mechanismDecisions[extension];
    const mechanism = scope.port?.layout ?? (portable ? portable.decisions[decisionId] : reference?.decisionRecord
      .find(({ id, active }) => id === decisionId && active)?.value) ?? null;
    const originChoice = scope.selections.find((choice) => isScopeChoice(choice, owner) &&
      (portable ? choice.kind === "decision" && choice.id === "portable" : choice.kind === "extension" && choice.id === extension))
      ?? selections.find((choice) => !portable && choice.owner.kind === "application" && choice.kind === "extension" && choice.id === extension);
    const origin = originChoice && (portable ? { ...originChoice.source, path: `${originChoice.source.path}.extensions.${extension}`,
      ...(originChoice.source.keys ? { keys: [...originChoice.source.keys, "extensions", extension] } : {}) } : originChoice.source);
    const { paths: definitionPaths, required: requiredPaths } = definitionBoundaries(scope, extension);
    const backendPaths = extension === "server-cache" ? definitionBoundaries(scope, "backend-integration").paths : [];
    const transportPath = extension === "backend-integration" || extension === "server-cache"
      ? reference?.nodes.find(({ nodeId }) => nodeId === "transport.shared-http-client" || nodeId === "feature.http-client")?.path
      : undefined;
    const expectedPath = definitionPaths[0] ?? root;
    const repositoryScope = scopeOwner(owner);
    const unit = owner.kind === "business-unit" ? owner.unitId : owner.kind === "package" ? owner.feature : undefined;
    const ownerId = owner.kind === "package" ? owner.packageId : owner.applicationId;
    return rules.flatMap(([phase, ruleId]) => {
      const definition = ruleId ? definitions.get(ruleId) : undefined;
      if (!ruleId || !definition) return [];
      const [application] = composeRuleApplications({
        definitions: [definition],
        sources: [{
          ruleId, scope: unit ? "feature" : "repository", owner: unit ?? "repository",
          target: { id: JSON.stringify([repositoryScope, extension, phase]), owner: ownerId, module: extension,
            paths: phase === "definition" ? definitionPaths : [...new Set([expectedPath, ...sourceRoots])] },
          applicability: enabled ? "applicable" : "out-of-scope",
          parameters: extension === "ui" ? { extension } : { extension, mechanism },
          origins: origin ? [origin] : [],
          conditions: [obligation.evidence],
        }],
        rules: { [ruleId]: getRuleControl(controls, ruleId) },
      }).applications;
      return [{ ...application, repositoryOwner: owner, repositoryScope, extension, mechanism, phase,
        definitionPaths, requiredPaths, sourceRoots, expectedPath, backendPaths, ...(transportPath ? { transportPath } : {}) }];
    });
  });
}

function applicationScopes(app: RepositoryModel["applications"][number], model: RepositoryModel,
  selections: readonly OwnerArchitectureChoice[]): RealizationScope[] {
  const controls = { ...model.tooling.rules as Record<string, unknown>, ...app.rules };
  if (app.profile.id === "node-server") {
    const scopes = portableScopes({ application: app });
    const portable = scopes.flatMap((scope) => {
      const unit = app.units.find(({ id }) => id === scope.name);
      if (unit?.owner.kind !== "business-unit" || !scope.portable) return [];
      return [{ owner: unit.owner, root: scope.root, sourceRoots: [scope.root], reference: scope.reference,
        portable: scope.portable, selections, controls }];
    });
    const architecture = app.architecture;
    if (!architecture || !("modules" in architecture)) return portable;
    const ports = app.units.flatMap((unit) => {
      const contract = architecture.modules[unit.id];
      if (unit.owner.kind !== "business-unit" || !contract?.portsAndAdapters) return [];
      return [{ owner: unit.owner, root: unit.path, sourceRoots: [unit.path], reference: null, selections, controls,
        port: { path: `${unit.path}/${architecture.layers.application}/ports`, layout: contract.portsAndAdaptersLayout ?? "flat" } }];
    });
    return [...portable, ...ports];
  }
  if (app.profile.id !== "react-client" || app.support !== "architecture" || app.owner.kind !== "application") return [];
  const paths = { source: app.paths.source, features: app.paths.units, tests: app.paths.tests, packages: null, tsconfig: null };
  const architecture = app.architecture as ArchitectureInput;
  const references = app.units.map((unit) => createReferenceArchitecture({ architecture, paths, featureName: unit.id }));
  const scopes: RealizationScope[] = [{
    owner: app.owner, root: app.paths.source, sourceRoots: [app.paths.source],
    reference: references[0] ?? createReferenceArchitecture({ architecture, paths }), selections, controls,
  }];
  for (const [index, unit] of app.units.entries()) {
    if (unit.owner.kind !== "business-unit") continue;
    scopes.push({ owner: unit.owner, root: unit.path, sourceRoots: [unit.path], reference: references[index], selections, controls });
  }
  return scopes;
}

function packageScopes(pkg: RepositoryModel["packages"][number], controls: Controls,
  selections: readonly OwnerArchitectureChoice[]): RealizationScope[] {
  const owner = pkg.owner;
  if (owner.kind !== "package") return [];
  const portable = [...Map.groupBy(portableScopes({ pkg }).filter(({ portable }) => portable !== null), ({ name }) => name).values()].map((scopes) => {
    const scope = scopes[0];
    const feature = pkg.policy.layout === "feature-layered" ? scope.name : undefined;
    const flat = pkg.policy.layout === "flat" || pkg.policy.layout === "auto";
    return { owner: feature ? { ...owner, feature } : owner, root: scope.root,
      sourceRoots: flat ? scopes.map(({ root }) => root) : [scope.root],
      reference: scope.reference, portable: scope.portable!, portableUi: scope.layers.ui, selections, controls };
  });
  const ports = packagePortReferences(pkg).flatMap((reference) => {
    const port = reference.nodes.find(({ nodeId }) => nodeId === "feature.ports-dir");
    if (!port) return [];
    const { feature } = reference.repositoryScope;
    const policy = feature ? pkg.policy.features?.[feature] : pkg.policy;
    const sourceRoots = reference.nodes.filter(({ nodeId }) => [
      "feature.application", "feature.infrastructure", "feature.composition", "feature.ui", "feature.public-entry",
    ].includes(nodeId)).map(({ path }) => path);
    return [{ owner: feature ? { ...owner, feature } : owner, root: pkg.root, sourceRoots, reference: null, selections, controls,
      port: { path: port.path, layout: policy?.portsAndAdaptersLayout ?? "flat" } }];
  });
  return [...portable, ...ports];
}

/** Project native existence requirements onto declared roles, including absent paths. */
export function extensionRuleApplications(model: RepositoryModel, choices: ChoiceProjection): ExtensionRuleApplication[] {
  return [
    ...model.applications.flatMap((app, index) => applicationScopes(app, model, choices.applications[index]?.choices ?? [])),
    ...model.packages.flatMap((pkg, index) => packageScopes(pkg, model.tooling.rules, choices.packages[index]?.choices ?? [])),
  ].flatMap(scopeApplications);
}
