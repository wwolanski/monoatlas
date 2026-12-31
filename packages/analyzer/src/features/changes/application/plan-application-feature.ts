import type { ResolvedRepositoryApplication } from "#src/features/architecture/index.js";
import { assertFeatureName } from "#src/features/architecture/primitives.js";
import { compareArchitectureChange } from "#src/features/changes/application/change-comparison.js";
import type { Comparison } from "#src/features/changes/application/change-comparison.types.js";
import { createMonorepoPlanContext, finishMonorepoPlan } from "#src/features/changes/application/monorepo-plan.js";
import type { PlanContext } from "#src/features/changes/application/monorepo-plan.types.js";
import { planFeatureOperations } from "#src/features/changes/application/plan-feature-operations.js";
import {
  authorApplicationExternalPackageContracts, planLibraryIntegration,
} from "#src/features/changes/application/plan-library-integration.js";
import type { ChangeInput, PlanningServices } from "#src/features/changes/application/planning-services.types.js";
import type { ChangeRequest } from "#src/features/changes/domain/change-capabilities.types.js";
import type { Contract } from "#src/features/changes/domain/change-comparison.types.js";
import type { ChangePlan, PlanRequest } from "#src/features/changes/domain/change-plan.types.js";
import { comparePolicyControls } from "#src/features/rules/validation.js";

type ApplicationChange = Omit<ChangeRequest, "scope"> & { scope: { kind: "application"; applicationId: string } };
type ClientContract = Contract & Parameters<typeof comparePolicyControls>[0] & { paths: { source: string; features: string }; alias?: string;
  respectGitignore?: boolean; ignores?: readonly string[] };

const applicationIdPattern = /^[a-z][a-z0-9-]*$/;
const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);

function validateRequest(change: PlanRequest, applications: readonly ResolvedRepositoryApplication[]): asserts change is ApplicationChange & { feature: string } {
  const fields = ["kind", "feature", "scope", "decisions", "extensions", "presets", "policy"];
  if (!isRecord(change)) throw new TypeError("An add-feature change request is required.");
  for (const key of Object.keys(change)) if (!fields.includes(key)) throw new TypeError(`Unknown add-feature field: ${key}.`);
  if (change.kind !== "add-feature") throw new TypeError("add-feature is the only supported application feature change.");
  if (typeof change.feature !== "string" || !change.feature) throw new TypeError("add-feature requires a feature directory name.");
  assertFeatureName(change.feature, "feature must be a single feature directory name (letters, digits, hyphens or underscores); reserved names are not allowed.");

  if (change.scope === undefined) {
    const candidates = applications.filter((entry) => entry.profile?.id === "react-client").map((entry) => entry.id).sort();
    const selection = candidates.length > 1
      ? `Choose one explicitly from: ${candidates.join(", ")}.`
      : candidates.length === 1
        ? `The only declared React application is "${candidates[0]}", and still must be selected explicitly.`
        : "Declare a React application before adding an application feature.";
    throw new TypeError(`add-feature requires scope: { kind: "application", applicationId: "<id>" }. ${selection}`);
  }

  if (!isRecord(change.scope) || Object.keys(change.scope).some((key) => !["kind", "applicationId"].includes(key)) ||
      change.scope.kind !== "application" || typeof change.scope.applicationId !== "string" ||
      !applicationIdPattern.test(change.scope.applicationId)) {
    throw new TypeError('add-feature scope must be { kind: "application", applicationId: "<normalized application id>" }.');
  }

  if (change.policy !== undefined) {
    if (!isRecord(change.policy)) throw new TypeError("add-feature policy must be an object.");
    const unknown = Object.keys(change.policy).find((key) => !["rules", "ignores", "tools"].includes(key));
    if (unknown) throw new TypeError(`Unknown add-feature policy field: ${unknown}.`);
    if (change.policy.ignores !== undefined || change.policy.tools !== undefined) {
      throw new TypeError("Application-scoped add-feature can change policy.rules for its selected application; repository-wide ignores and tools require a repository-level policy change.");
    }
  }
}

function unsupportedApplicationPlan(context: PlanContext, change: ApplicationChange, application: ResolvedRepositoryApplication, message: string) {
  const path = application.paths?.units ?? application.root;
  context.block("unsupported-application-profile", `applications.${application.id}.profile`, message);
  return finishMonorepoPlan(context, {
    change,
    scope: { kind: "application", application: application.id, module: "feature", feature: change.feature, path },
    summary: { kind: "add-feature", application: application.id, feature: change.feature },
    impact: { owners: [application.id] },
  });
}

/** Plan one new React feature through the repository change lifecycle. */
export function planApplicationFeature(input: ChangeInput, operations: PlanningServices): ChangePlan {
  const context = createMonorepoPlanContext(input, operations);
  const applications = context.config.model.applications;
  validateRequest(input.change, applications);
  const applicationId = input.change.scope.applicationId;
  const application = applications.find((entry) => entry.id === applicationId);
  if (!application) {
    context.block("application-unknown", `applications.${applicationId}`,
      "Choose an application declared in the explicit repository configuration.");
    return finishMonorepoPlan(context, {
      change: input.change,
      scope: { kind: "application", application: applicationId, module: "feature", feature: input.change.feature, path: "" },
      summary: { kind: "add-feature", application: applicationId, feature: input.change.feature },
      impact: { owners: [applicationId] },
    });
  }
  if (application.profile?.id !== "react-client" || application.support !== "architecture" ||
      application.unitKind !== "feature" || application.architecture?.profile !== "feature-layered") {
    return unsupportedApplicationPlan(context, input.change, application,
      `add-feature requires a React application with feature-layered architecture; ${applicationId} declares ${application.profile?.id ?? "an unsupported profile"}.`);
  }

  const existingUnits = application.units.map((unit) => unit.id);
  if (existingUnits.includes(input.change.feature)) {
    context.block("feature-already-configured", `applications.${applicationId}.units`,
      `Feature "${input.change.feature}" is already declared for application "${applicationId}". Choose a new feature name.`);
    return finishMonorepoPlan(context, {
      change: input.change,
      scope: { kind: "application", application: applicationId, module: "feature", feature: input.change.feature,
        path: `${application.paths.units}/${input.change.feature}` },
      summary: { kind: "add-feature", application: applicationId, feature: input.change.feature },
      impact: { owners: [applicationId] },
    });
  }

  const paths = { source: application.paths.source, features: application.paths.units, tests: application.paths.tests, packages: null };
  const tooling = context.parsed.tooling;
  const featureContract = {
    architecture: application.architecture,
    paths,
    respectGitignore: tooling.respectGitignore,
    scaffolding: application.scaffolding,
    rules: application.rules,
    ignores: tooling.ignores,
    tools: tooling.tools,
  } as ClientContract;
  const featureChange = Object.fromEntries(Object.entries(input.change)
    .filter(([key]) => key !== "scope")) as ChangeRequest;
  const comparison = compareArchitectureChange({ contract: featureContract, change: featureChange,
    paths, featureNames: existingUnits }, {
    getArchitectureSeedPlan: operations.getArchitectureSeedPlan,
    compareArchitectureContracts: operations.compareArchitectureContracts,
  });
  const scope = { kind: "application", application: applicationId, module: "feature", feature: input.change.feature,
    path: comparison.scope.path };
  const repositoryObservation = operations.observeMonorepoChange(context.root, context.parsed, {
    scope, change: input.change,
  });
  const architectureObservation = operations.observeArchitectureChange(context.root, featureContract, comparison, comparison.targetContract);
  const entries = new Map<string, Comparison["observation"]["entries"][number]>(architectureObservation.entries.map((entry) => [entry.path, entry]));
  for (const entry of repositoryObservation.entries) if (!entries.has(entry.path)) entries.set(entry.path, entry as Comparison["observation"]["entries"][number]);
  const imports = new Map<string, Comparison["observation"]["imports"][number] & { line?: number }>();
  for (const entry of [...architectureObservation.imports, ...repositoryObservation.imports]) {
    imports.set(`${entry.path}\0${"line" in entry ? entry.line ?? "" : ""}\0${entry.specifier ?? ""}\0${entry.target ?? ""}`, entry as Comparison["observation"]["imports"][number]);
  }
  const limitations = new Map<string, Comparison["observation"]["limitations"][number]>();
  for (const entry of [...architectureObservation.limitations, ...repositoryObservation.limitations]) {
    limitations.set(`${entry.code}\0${entry.path ?? ""}\0${entry.message ?? ""}`, entry as Comparison["observation"]["limitations"][number]);
  }
  comparison.observation = {
    ...repositoryObservation,
    ...architectureObservation,
    entries: [...entries.values()].sort((left, right) => left.path.localeCompare(right.path)),
    imports: [...imports.values()].sort((left, right) => left.path.localeCompare(right.path) ||
      (left.line ?? 0) - (right.line ?? 0) || (left.specifier ?? "").localeCompare(right.specifier ?? "")),
    limitations: [...limitations.values()].sort((left, right) => left.code.localeCompare(right.code) ||
      (left.path ?? "").localeCompare(right.path ?? "")),
  };

  const work = planFeatureOperations(comparison, operations);
  const proposed = comparison.targetContract as ClientContract;
  const libraryIntegration = planLibraryIntegration({ root: context.root, config: featureContract, proposed, comparison, work, operations });
  if (libraryIntegration) comparison.libraryIntegration = libraryIntegration;
  authorApplicationExternalPackageContracts(context, comparison);

  const controls = comparePolicyControls(featureContract, proposed);
  for (const control of controls) context.task("policy-change", `applications.${applicationId}.${control.field}`,
    "Review this application policy change separately from feature creation. The plan does not authorize weakening enforcement.");

  const targetApplication = context.target.applications[applicationId];
  targetApplication.architecture = proposed.architecture as typeof targetApplication.architecture;
  targetApplication.units = Object.keys(proposed.architecture.features ?? {}).sort();
  targetApplication.rules = proposed.rules!;

  const afterConfig = context.target;
  const obligations = operations.resolveConfigurationChoices(afterConfig, {
    owner: { kind: "application", id: applicationId },
    unit: { kind: "feature", id: input.change.feature },
  }).obligations;
  for (const entry of obligations) {
    if (!entry.active || entry.blockedBy.length || entry.obligation.kind !== "implementation") continue;
    const rules = [entry.obligation.definitionRule, entry.obligation.useRule, entry.obligation.bindingRule]
      .filter((rule): rule is string => rule !== undefined);
    work.tasks.push({
      code: "realize-extension",
      path: `${application.paths.units}/${input.change.feature}`,
      automatic: false,
      message: `Implement the active ${entry.extension} responsibility for this feature. ${entry.obligation.evidence} MonoAtlas checks ${rules.join(", ")}. ${entry.obligation.limits}`,
    });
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
  const policies = { controls, requiresSeparateReview: controls.length > 0 };
  return finishMonorepoPlan(context, {
    change: input.change,
    scope,
    summary: { kind: "add-feature", application: applicationId, feature: input.change.feature },
    impact: { owners: [applicationId] },
    limitations: comparison.observation.limitations,
    observation: comparison.observation,
    architectureReview,
    policies,
    configurationAutomatic: controls.length === 0,
    limitationsRequireReview: false,
    configurationFirst: true,
  });
}
