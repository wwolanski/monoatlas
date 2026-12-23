import type { ResolvedRepositoryApplication } from "#src/features/architecture/index.js";
import { compareArchitectureChange, recordPortTransitionObservation } from "#src/features/changes/application/change-comparison.js";
import type { Comparison } from "#src/features/changes/application/change-comparison.types.js";
import { recordContractTransitionObservation } from "#src/features/changes/application/contract-transition.js";
import { createMonorepoPlanContext, finishMonorepoPlan } from "#src/features/changes/application/monorepo-plan.js";
import type { PlanContext } from "#src/features/changes/application/monorepo-plan.types.js";
import { planApiMigration } from "#src/features/changes/application/plan-api-migration.js";
import {
  authorApplicationExternalPackageContracts, planLibraryIntegration,
} from "#src/features/changes/application/plan-library-integration.js";
import type {
  ChangeInput, Observation, PlanningServices, RepositoryDraft,
} from "#src/features/changes/application/planning-services.types.js";
import type { ChangeRequest } from "#src/features/changes/domain/change-capabilities.types.js";
import type { Contract } from "#src/features/changes/domain/change-comparison.types.js";
import type { ChangePlan, ChangeWork, PlanRequest } from "#src/features/changes/domain/change-plan.types.js";
import { createClientAnalysisContext } from "#src/features/configuration/index.js";
import { comparePolicyControls } from "#src/features/rules/validation.js";

type ApplicationChange = Omit<ChangeRequest, "scope"> & { scope: { kind: "application"; applicationId: string } };
type ClientContract = Contract & Parameters<typeof comparePolicyControls>[0] & { paths: { source: string; features: string }; alias?: string;
  respectGitignore?: boolean; ignores?: readonly string[] };

const supportedKinds = new Set(["configure-state", "configure-architecture", "configure-library", "organize-api", "configure-ports-and-adapters"]);
const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);

function validateRequest(change: PlanRequest): asserts change is ApplicationChange {
  if (!isRecord(change) || !supportedKinds.has(change.kind)) throw new TypeError("An application architecture change request is required.");
  if (!isRecord(change.scope) || change.scope.kind !== "application" ||
      typeof change.scope.applicationId !== "string" ||
      Object.keys(change.scope).some((key) => !["kind", "applicationId"].includes(key))) {
    throw new TypeError('Application architecture changes require scope: { kind: "application", applicationId: "<id>" }.');
  }
  if (change.feature !== undefined && (typeof change.feature !== "string" || !change.feature)) {
    throw new TypeError("feature must be a non-empty business-unit identity.");
  }
  if (["configure-library", "organize-api", "configure-ports-and-adapters"].includes(change.kind) && !change.feature) {
    throw new TypeError(`${change.kind} requires feature to select a business unit within the application.`);
  }
}

function clientContext(context: PlanContext, application: ResolvedRepositoryApplication) {
  const tooling = context.config.model.tooling as RepositoryDraft["tooling"];
  const inheritedTesting = tooling.testing?.client;
  return createClientAnalysisContext({
    architecture: application.architecture,
    paths: {
      source: application.paths.source,
      features: application.paths.units,
      packages: tooling.paths.packages,
      tests: application.paths.tests,
      tsconfig: tooling.typescript.lintProject ?? tooling.typescript.projects[0] ?? `${application.root}/tsconfig.json`,
    },
    alias: tooling.alias,
    respectGitignore: tooling.respectGitignore,
    ignores: tooling.ignores,
    typescript: tooling.typescript,
    typeLocality: tooling.typeLocality,
    testing: (application.testing ?? inheritedTesting) as object,
    tools: tooling.tools,
    rules: { ...tooling.rules, ...application.rules },
    scaffolding: application.scaffolding as { version: number } | null ?? { version: 1 },
  }, context.root) as ClientContract;
}

function clientObservationContext(context: PlanContext, application: ResolvedRepositoryApplication, client: Contract) {
  return {
    ...client,
    model: {
      applications: [{ ...application, architecture: client.architecture }],
      tooling: context.config.model.tooling,
    },
  };
}

function combineObservations(repository: Observation, architecture: Observation): Observation {
  const entries = new Map(architecture.entries.map((entry) => [entry.path, entry]));
  for (const entry of repository.entries) if (!entries.has(entry.path)) entries.set(entry.path, entry);
  const imports = new Map<string, Observation["imports"][number]>();
  const importKey = (entry: Observation["imports"][number]) => `${entry.path}\0${entry.line ?? ""}\0${entry.specifier ?? ""}\0${entry.target ?? ""}`;
  for (const entry of architecture.imports) imports.set(importKey(entry), entry);
  for (const entry of repository.imports) {
    const key = importKey(entry);
    imports.set(key, { ...entry, ...(imports.get(key) ?? {}) });
  }
  const limitations = new Map<string, Observation["limitations"][number]>();
  for (const entry of [...architecture.limitations, ...repository.limitations]) {
    limitations.set(`${entry.code}\0${entry.path ?? ""}\0${entry.message ?? ""}`, entry);
  }
  return {
    ...repository,
    ...architecture,
    entries: [...entries.values()].sort((left, right) => left.path.localeCompare(right.path)),
    imports: [...imports.values()].sort((left, right) => left.path.localeCompare(right.path) ||
      (left.line ?? 0) - (right.line ?? 0) || (left.specifier ?? "").localeCompare(right.specifier ?? "")),
    limitations: [...limitations.values()].sort((left, right) => left.code.localeCompare(right.code) ||
      (left.path ?? "").localeCompare(right.path ?? "")),
  };
}

function normalizedReferenceTarget(importer: string, specifier: unknown, config: ClientContract) {
  if (typeof specifier !== "string") return null;
  let target;
  if (specifier.startsWith(".")) {
    const parts = importer.split("/");
    parts.pop();
    target = [...parts, ...specifier.split("/")];
  } else if (config.alias && (specifier === config.alias || specifier.startsWith(`${config.alias}/`))) {
    target = [...config.paths.source.split("/"), ...specifier.slice(config.alias.length).replace(/^\//, "").split("/")];
  } else return null;
  const normalized = [];
  for (const part of target.flatMap((value) => value.split("/"))) {
    if (!part || part === ".") continue;
    if (part === "..") normalized.pop();
    else normalized.push(part);
  }
  return normalized.join("/").replace(/\.(?:[cm]?[jt]sx?)$/i, "");
}

function limitFeatureObservation(observation: Observation, comparison: Comparison, config: ClientContract) {
  if (comparison.scope.kind !== "feature") return observation;
  const roots = [comparison.scope.path, ...comparison.requirements.map((entry) => entry.path),
    ...comparison.boundaries.flatMap((entry) => [entry.path, entry.before?.path, entry.after?.path]),
    ...(observation.publicEntrypoints ?? [])].filter((path): path is string => !!path);
  const relevant = (candidate: string) => roots.some((root) => candidate === root || candidate.startsWith(`${root}/`) || root.startsWith(`${candidate}/`));
  const targetsFeature = (entry: Observation["imports"][number]) => {
    const normalized = normalizedReferenceTarget(entry.path, entry.specifier, config);
    const target = normalized ?? entry.target ?? entry.sourceTarget;
    return typeof target === "string" && (target === comparison.scope.path || target.startsWith(`${comparison.scope.path}/`));
  };
  const incoming = observation.imports.filter((entry) => !relevant(entry.path) && targetsFeature(entry));
  const incomingImporters = new Set(incoming.map((entry) => entry.path));
  const entries = observation.entries.filter((entry) => relevant(entry.path) || incomingImporters.has(entry.path));
  const imports = observation.imports.filter((entry) => {
    return relevant(entry.path) || targetsFeature(entry);
  });
  const limitations = observation.limitations.filter((entry) => !entry.path || relevant(entry.path) ||
    entry.code === "unresolved-dependency" && (() => {
      const target = normalizedReferenceTarget(entry.path, entry.specifier, config);
      return target && (target === comparison.scope.path || target.startsWith(`${comparison.scope.path}/`));
    })());
  return { ...observation, entries, imports, limitations };
}

function blocked(context: PlanContext, change: ApplicationChange, applicationId: string, code: string, field: string, message: string) {
  context.block(code, field, message);
  return finishMonorepoPlan(context, {
    change,
    scope: { kind: "application", application: applicationId, path: "" },
    summary: { kind: change.kind, application: applicationId, ...(change.feature ? { feature: change.feature } : {}) },
    impact: { owners: [applicationId] },
  });
}

/** Plan an existing architecture change against one explicit canonical application. */
export function planApplicationArchitectureChange(input: ChangeInput, operations: PlanningServices, planOperations: (comparison: Comparison, services: PlanningServices) => ChangeWork): ChangePlan {
  validateRequest(input.change);
  const context = createMonorepoPlanContext(input, operations);
  const change = input.change;
  const applicationId = change.scope.applicationId;
  const application = context.config.model.applications.find((entry) => entry.id === applicationId);
  if (!application) return blocked(context, change, applicationId, "application-unknown", `applications.${applicationId}`,
    "Choose an application declared in the repository configuration.");
  if (application.profile?.id !== "react-client" || application.support !== "architecture" ||
      application.unitKind !== "feature" || application.architecture?.profile !== "feature-layered") {
    return blocked(context, change, applicationId, "unsupported-application-profile", `applications.${applicationId}.profile`,
      `${change.kind} requires a React application with feature-layered architecture; ${application.profile?.id ?? "an unsupported profile"} is declared.`);
  }

  const feature = change.feature;
  if (feature && !application.units.some((unit) => unit.id === feature)) {
    return blocked(context, change, applicationId, "business-unit-unknown", `applications.${applicationId}.units`,
      `Feature "${feature}" is not declared for application "${applicationId}".`);
  }
  const config = clientContext(context, application);
  const internalChange: { -readonly [K in keyof ChangeRequest]: ChangeRequest[K] } = { ...change, scope: undefined };
  delete internalChange.scope;
  if (feature) internalChange.feature = feature;
  else {
    delete internalChange.feature;
    // The catalog comparator's repository owner is the application-wide owner
    // when its contract is projected to this one application's architecture.
    internalChange.scope = { kind: "repository" };
  }
  const comparison = compareArchitectureChange({ contract: config, change: internalChange,
    paths: config.paths, featureNames: application.units.map((unit) => unit.id), repositoryOwner: { model: context.config.model, applicationId } }, {
    getArchitectureSeedPlan: operations.getArchitectureSeedPlan,
    compareArchitectureContracts: operations.compareArchitectureContracts,
  });
  const scope = {
    kind: "application",
    application: applicationId,
    module: feature ? "feature" : "application",
    ...(feature ? { feature } : {}),
    path: comparison.scope.path,
  };
  const repositoryObservation = operations.observeMonorepoChange(context.root, context.parsed, { scope, change });
  const observationConfig = clientObservationContext(context, application, config);
  const proposedObservationConfig = clientObservationContext(context, application, comparison.targetContract);
  const architectureObservation = limitFeatureObservation(
    operations.observeArchitectureChange(context.root, observationConfig, comparison, proposedObservationConfig), comparison, config);
  comparison.observation = limitFeatureObservation(
    combineObservations(repositoryObservation, architectureObservation), comparison, config) as Comparison["observation"];
  recordPortTransitionObservation(comparison);
  recordContractTransitionObservation(comparison);

  const work = planOperations(comparison, operations);
  if (change.kind === "organize-api" && change.moves !== undefined) {
    planApiMigration(context.root, config, comparison, work, operations);
  }
  const libraryIntegration = planLibraryIntegration({ root: context.root, config,
    proposed: comparison.targetContract as ClientContract, comparison, work, operations });
  if (libraryIntegration) comparison.libraryIntegration = libraryIntegration;
  authorApplicationExternalPackageContracts(context, comparison);
  const controls = comparePolicyControls(config, comparison.targetContract as ClientContract);
  for (const control of controls) context.task("policy-change", `applications.${applicationId}.${control.field}`,
    "Review this application policy change separately from code repair. The plan does not authorize weakening enforcement.");

  // Commit the projected architecture to only the selected owner. All other
  // applications, packages, and repository tooling remain byte-for-byte cloned.
  context.target.applications[applicationId].architecture = comparison.targetContract.architecture as RepositoryDraft["applications"][string]["architecture"];
  const currentOverrides = { ...(application.rules ?? {}) };
  const nextOverrides = { ...currentOverrides };
  const inheritedRules = context.parsed.tooling.rules;
  for (const rule of new Set([...Object.keys(config.rules ?? {}), ...Object.keys(comparison.targetContract.rules ?? {})])) {
    const before = config.rules?.[rule];
    const after = comparison.targetContract.rules?.[rule];
    if (JSON.stringify(before) === JSON.stringify(after)) continue;
    if (JSON.stringify(after) === JSON.stringify(inheritedRules[rule]) || after === undefined) delete nextOverrides[rule];
    else nextOverrides[rule] = after;
  }
  if (JSON.stringify(nextOverrides) !== JSON.stringify(currentOverrides)) {
    context.target.applications[applicationId].rules = nextOverrides;
  }
  if (JSON.stringify(config.scaffolding) !== JSON.stringify(comparison.targetContract.scaffolding)) {
    context.target.applications[applicationId].scaffolding = comparison.targetContract.scaffolding!;
  }
  context.operations.push(...work.operations);
  context.tasks.push(...work.tasks);
  context.blockers.push(...work.blockers);
  for (const entry of comparison.observation.entries) context.observed.set(entry.path, entry);

  const architectureReview = {
    comparison: comparison.comparison,
    choices: comparison.choices,
    boundaries: comparison.boundaries,
    moduleBoundaries: comparison.moduleBoundaries,
    ...(comparison.stateChange ? { stateChange: comparison.stateChange } : {}),
    ...(comparison.contractTransition ? { contractTransition: comparison.contractTransition } : {}),
    ...(comparison.portTransition ? { portTransition: comparison.portTransition } : {}),
    ...(comparison.libraryIntegration ? { libraryIntegration: comparison.libraryIntegration } : {}),
  };
  return finishMonorepoPlan(context, {
    change,
    scope,
    summary: { kind: change.kind, application: applicationId, ...(feature ? { feature } : {}) },
    impact: { owners: [applicationId], publicEntrypoints: comparison.observation.publicEntrypoints ?? [] },
    observation: comparison.observation,
    architectureReview,
    policies: { controls, requiresSeparateReview: controls.length > 0 },
    configurationAutomatic: controls.length === 0,
    // Architecture inspection limitations remain visible in the plan. Concrete
    // migration work is surfaced by planOperations and planApiMigration; a
    // generic inventory limitation alone does not turn a previously reviewable
    // owner change into mandatory manual work.
    limitationsRequireReview: false,
  });
}
