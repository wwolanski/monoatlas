import { resolveClientTesting } from "#src/features/architecture/index.js";
import { canonicalJson } from "#src/features/architecture/primitives.js";
import { configurationPatchIssue } from "#src/features/changes/application/configuration-execution-policy.js";
import { eligibleMonorepoPlan } from "#src/features/changes/application/monorepo-execution-policy.js";
import type { ChangePlan } from "#src/features/changes/domain/change-plan.types.js";
import { CONFIG_FILE_NAME, resolveRepositoryConfig } from "#src/features/configuration/index.js";

const inside = (parent: string, target: string) => target === parent || target.startsWith(`${parent}/`);
const issue = (code: string, message: string) => ({ code, message });

function packageConfigurationPaths(plan: ChangePlan) {
  const paths = [`packages.${plan.change.packageId}`, `workspaces.${plan.change.workspaceId}`];
  const testingSystem = plan.targetContract?.testingSystem;
  if (testingSystem !== undefined) {
    if (!testingSystem || !Array.isArray(testingSystem.gates)) return null;
    paths.push("testingSystem.owners", ...testingSystem.gates.map((_, index) => `testingSystem.gates.${index}.scopeOwners`));
  }
  paths.push("tooling.typescript.projects", "tooling.typescript.manifest", "tooling.tools.typecheck.projects");
  return paths;
}

type Operation = ChangePlan["operations"][number];
type Preconditions = Map<string, NonNullable<ChangePlan["preconditions"]>[number]>;
type PackageCreation = ChangePlan["packageCreation"] | null;
type ClientTesting = ReturnType<typeof resolveClientTesting> | null;
interface OperationContext {
  plan: ChangePlan; packageCreation: PackageCreation; migration: boolean; libraryChange: boolean; clientTesting: ClientTesting;
  preconditions: Preconditions; outputs: Set<string>; sources: Set<string>; directories: Set<string>;
  configurationOutputs: Set<string>; fingerprint: (text: string) => string; configurationUpdates: number;
}
type Problem = { code: string; message: string } | null;
const unsupported = (message: string): Problem => issue("unsupported-operation", message);

function configurationOperationIssue(op: Operation, state: OperationContext): Problem {
  const { plan, packageCreation, preconditions, configurationOutputs } = state;
  if (op.path !== CONFIG_FILE_NAME || packageCreation &&
      (op.reason?.code !== "package-model-addition" || ++state.configurationUpdates > 1 ||
       !packageCreation.configurationPaths.includes(`packages.${plan.change.packageId}`) ||
       !packageCreation.configurationPaths.includes(`workspaces.${plan.change.workspaceId}`))) {
    return unsupported("Configuration operations may only update the exact reviewed configuration paths.");
  }
  if (op.configurationFiles !== undefined && !packageCreation) return unsupported("Only package creation may update reviewed configuration fragments.");
  const invalid = configurationPatchIssue(plan, op, preconditions, configurationOutputs);
  return invalid ? unsupported(invalid) : null;
}

function directoryOperationIssue(op: Operation, state: OperationContext, activatedRequirement: boolean): Problem {
  const { plan, packageCreation, libraryChange, clientTesting, preconditions, directories } = state;
  if (clientTesting && op.path !== clientTesting.root) return unsupported("Client testing may create only its resolved test root directory.");
  const integrationStructure = libraryChange && op.reason?.code === "library-integration-structure" &&
    plan.libraryIntegration!.requiredStructures.after.some((entry) => entry.nodeId === op.libraryIntegrationNodeId && entry.path !== null && inside(op.path, entry.path));
  const styleParent = plan.contractTransition?.id === "global-styles" && plan.scope.kind === "repository" &&
    inside(op.path, plan.scope.path) && inside(plan.scope.path.slice(0, -"/shared/ui/styles".length), op.path) &&
    op.path !== plan.scope.path.slice(0, -"/shared/ui/styles".length) && op.reason?.code === "required-parent";
  const packageDirectory = packageCreation?.generatedDirectories.includes(op.path) && op.reason?.code === "package-creation-directory" && preconditions.get(op.path)?.kind === "missing";
  if (packageCreation ? !packageDirectory : !inside(plan.scope.path, op.path) && !integrationStructure && !activatedRequirement && !styleParent) {
    return unsupported("Created directories must stay inside the planned feature, package, or an explicitly reviewed package parent.");
  }
  if (directories.has(op.path)) return unsupported("The plan contains duplicate directory operations.");
  directories.add(op.path);
  return null;
}

function createFileIssue(op: Operation, state: OperationContext, activatedRequirement: boolean): Problem {
  const { plan, packageCreation, clientTesting, preconditions, outputs, fingerprint } = state;
  const allowedClientFile = clientTesting && (op.path === "vitest.config.js" || op.path === clientTesting.setupFile);
  const generatedPackageFile = packageCreation?.generatedFiles.find((entry) => entry.path === op.path && entry.contentFingerprint === op.contentFingerprint) &&
    op.reason?.code === "package-blueprint" && inside(plan.scope.path, op.path);
  const generatedConsumerImporter = packageCreation?.externalCreates.find((entry) => entry.path === op.path &&
    entry.contentFingerprint === op.contentFingerprint && entry.reasonCode === op.reason?.code) && op.reason?.code === "package-public-importer";
  if (clientTesting && (!allowedClientFile || op.reason?.code !== "client-testing-seed")) {
    return unsupported("Client testing may create only its reviewed Vitest configuration and setup files.");
  }
  if ((!inside(plan.scope.path, op.path) && !allowedClientFile && !activatedRequirement && !generatedPackageFile && !generatedConsumerImporter) ||
      packageCreation && !(generatedPackageFile || generatedConsumerImporter) || packageCreation && preconditions.get(op.path)?.kind !== "missing" ||
      typeof op.contents !== "string" || op.contentFingerprint !== fingerprint(op.contents)) {
    return unsupported("Created files must match their reviewed contents and stay inside the planned feature boundary.");
  }
  if (outputs.has(op.path)) return unsupported("The plan contains conflicting writes to one path.");
  outputs.add(op.path);
  return null;
}

function moveFileIssue(op: Operation, state: OperationContext): Problem {
  const { plan, preconditions, outputs, sources, fingerprint } = state;
  const source = op.path;
  const destination = op.to!;
  const precondition = preconditions.get(source);
  if (!inside(plan.scope.path, source) || !inside(plan.scope.path, destination) || source === destination ||
      typeof op.contents !== "string" || op.contentFingerprint !== fingerprint(op.contents) ||
      !/^sha256:[a-f0-9]{64}$/.test(op.sourceFingerprint ?? "") || precondition?.kind !== "file" || precondition.fingerprint !== op.sourceFingerprint) {
    return unsupported("API moves must stay inside the planned boundary and include matching source and destination contents fingerprints.");
  }
  if (outputs.has(destination) || sources.has(source)) return unsupported("The plan contains conflicting file moves or writes.");
  outputs.add(destination);
  sources.add(source);
  return null;
}

function updateFileIssue(op: Operation, state: OperationContext): Problem {
  const { plan, packageCreation, migration, libraryChange, preconditions, outputs, sources, fingerprint } = state;
  const precondition = preconditions.get(op.path);
  if (migration) {
    if (op.path === CONFIG_FILE_NAME || typeof op.contents !== "string" || op.contentFingerprint !== fingerprint(op.contents) ||
        !/^sha256:[a-f0-9]{64}$/.test(op.sourceFingerprint ?? "") || precondition?.kind !== "file" || precondition.fingerprint !== op.sourceFingerprint) {
      return unsupported("Importer updates must include contents and a matching fingerprint for the existing file.");
    }
    if (outputs.has(op.path) || sources.has(op.path)) return unsupported("The plan contains conflicting file updates or moves.");
    outputs.add(op.path);
    return null;
  }
  if (libraryChange) {
    const manifest = plan.libraryIntegration!.manifests?.find((entry) => entry.path === op.path && entry.update);
    if (!manifest || !op.path.endsWith("package.json") || op.reason?.code !== "library-package-declarations" ||
        typeof op.contents !== "string" || op.contentFingerprint !== fingerprint(op.contents) ||
        !/^sha256:[a-f0-9]{64}$/.test(op.sourceFingerprint ?? "") || precondition?.kind !== "file" || precondition.fingerprint !== op.sourceFingerprint) {
      return unsupported("Library manifest updates must be catalog-planned package.json declarations with matching contents and source fingerprints.");
    }
    if (outputs.has(op.path) || sources.has(op.path)) return unsupported("The plan contains conflicting file updates or moves.");
    outputs.add(op.path);
    return null;
  }
  if (packageCreation) {
    const update = packageCreation.externalUpdates.find((entry) => entry.path === op.path && entry.sourceFingerprint === op.sourceFingerprint &&
      entry.contentFingerprint === op.contentFingerprint && entry.reasonCode === op.reason?.code);
    if (!update || typeof op.contents !== "string" || op.contentFingerprint !== fingerprint(op.contents) ||
        !/^sha256:[a-f0-9]{64}$/.test(op.sourceFingerprint ?? "") || precondition?.kind !== "file" || precondition.fingerprint !== op.sourceFingerprint ||
        !["root-package-manifest", "root-workspace-config", "consumer-package-manifest", "typescript-project-config"].includes(update.kind)) {
      return unsupported("Package manifest and project-config updates must match their reviewed path, role and source/content fingerprints.");
    }
    if (outputs.has(op.path) || sources.has(op.path)) return unsupported("The plan contains conflicting package integration updates.");
    outputs.add(op.path);
    return null;
  }
  return unsupported("This plan contains an operation the reviewed executor does not support.");
}

function activatedRepositoryRequirement(plan: ChangePlan, operation: Operation) {
  return ["add-feature", "configure-library"].includes(plan.change.kind) && operation.reason?.code === "activated-repository-requirement" &&
    plan.repositoryRequirements?.some((entry) => entry.owner === "repository" && entry.required && entry.path === operation.path &&
      (operation.kind === "create-directory" ? entry.kind === "directory" : operation.kind === "create-file" && entry.kind === "file" && entry.content === operation.contents)) || false;
}

function operationIssue(operation: Operation, state: OperationContext): Problem {
  if (operation.automatic !== true) return unsupported("Every operation must be explicitly marked automatic before it can be applied.");
  const activated = activatedRepositoryRequirement(state.plan, operation);
  if (operation.kind === "update-config") return configurationOperationIssue(operation, state);
  if (operation.kind === "create-directory") return directoryOperationIssue(operation, state, activated);
  if (!state.migration && operation.kind === "create-file") return createFileIssue(operation, state, activated);
  if (state.migration && operation.kind === "move-file") return moveFileIssue(operation, state);
  if (operation.kind === "update-file") return updateFileIssue(operation, state);
  return unsupported("This plan contains an operation the reviewed executor does not support.");
}

function invalidPackageCreation(plan: ChangePlan, packageCreation: PackageCreation) {
  return plan.change.kind === "add-package" && (packageCreation?.apiVersion !== "monoatlas.package-creation/v1" ||
      packageCreation.packageId !== plan.change.packageId || packageCreation.workspaceId !== plan.change.workspaceId ||
      packageCreation.name !== plan.change.name || packageCreation.blueprint !== plan.change.blueprint ||
      packageCreation.distribution !== plan.change.distribution || packageCreation.examples !== plan.change.examples ||
      packageCreation.root !== plan.scope?.path || plan.scope?.kind !== "package" || plan.scope.packageId !== plan.change.packageId ||
      !Array.isArray(packageCreation.consumers) || !Array.isArray(packageCreation.generatedFiles) ||
      !Array.isArray(packageCreation.generatedDirectories) || !Array.isArray(packageCreation.externalCreates) || !Array.isArray(packageCreation.externalUpdates) ||
      !Array.isArray(packageCreation.configurationPaths) ||
      canonicalJson(packageCreation.configurationPaths) !== canonicalJson(packageConfigurationPaths(plan)));
}

function allowsRequiredWork(plan: ChangePlan) {
  return plan.status === "requires-work" && (
    plan.packageCreation?.apiVersion === "monoatlas.package-creation/v1" && plan.change.kind === "add-package" ||
    plan.libraryIntegration?.apiVersion === "monoatlas.library-change/v1" && ["configure-library", "add-feature"].includes(plan.change.kind) ||
    plan.stateChange?.apiVersion === "monoatlas.state-change/v1" && ["configure-state", "add-feature"].includes(plan.change.kind) ||
    plan.change.kind === "configure-tests" && Boolean(plan.clientTesting) ||
    plan.contractTransition?.apiVersion === "monoatlas.contract-transition/v1" && ["configure-architecture", "configure-ports-and-adapters"].includes(plan.change.kind));
}

export function eligible(plan: ChangePlan | undefined, contentFingerprint: (text: string) => string): { code: string; message: string; }[] {
  const { id, ...body } = plan ?? {};
  if (plan?.apiVersion !== "monoatlas.change-plan/v3") return [issue("unsupported-plan-version", "Expected monoatlas.change-plan/v3; recompute and review the plan.")];
  if (id !== contentFingerprint(canonicalJson(body))) return [issue("plan-modified", "Plan contents differ from its identifier; recompute and review the plan.")];
  if (plan.monorepoChange) return eligibleMonorepoPlan(plan, contentFingerprint);
  if (!["add-feature", "add-package", "organize-api", "configure-library", "configure-state", "configure-tests", "configure-ports-and-adapters", "configure-architecture"].includes(plan.change?.kind)) return [issue("unsupported-application", "This executor supports reviewed feature, package, API organization, state, library, and client testing plans.")];
  const packageCreation = plan.change.kind === "add-package" ? plan.packageCreation : null;
  if (invalidPackageCreation(plan, packageCreation)) {
    return [issue("unsupported-operation", "Package creation operations require complete reviewed blueprint and update metadata.")];
  }
  if (plan.change.kind === "organize-api" && !plan.operations?.some((op) => op.kind === "move-file")) {
    return [issue("unsupported-application", "This API organization plan has no explicit file moves. Review and resolve its manual tasks before applying it.")];
  }
  const separatePolicyReview = plan.change.kind !== "add-package" && Object.keys(plan.change.policy ?? {}).length > 0;
  if (plan.policies?.controls?.length || plan.policies?.requiresSeparateReview || separatePolicyReview) {
    return [issue("policy-review-required", "Apply does not change rule or provider controls. Review policy changes separately with the repository owner.")];
  }
  const requiresWork = allowsRequiredWork(plan);
  if ((!requiresWork && (plan.status !== "reviewable" || plan.tasks?.length)) || plan.blockers?.length) {
    return [issue("plan-not-automatic", "Resolve the plan's blockers and manual tasks, then recompute and review it.")];
  }
  if (!Array.isArray(plan.operations) || !plan.operations.length) return [issue("unsupported-operation", "The plan must contain explicit automatic operations.")];

  const migration = plan.change.kind === "organize-api";
  const libraryChange = requiresWork && Boolean(plan.libraryIntegration);
  const preconditions = new Map((Array.isArray(plan.preconditions) ? plan.preconditions : [])
    .filter((entry) => entry && typeof entry.path === "string").map((entry) => [entry.path, entry]));
  const outputs = new Set<string>();
  const sources = new Set<string>();
  const directories = new Set<string>();
  const configurationOutputs = new Set<string>();
  let clientTesting = null;
  if (plan.change.kind === "configure-tests") {
    try {
      const config = resolveRepositoryConfig(plan.targetContract, plan.root);
      const application = config.model.applications.find((entry) => entry.id === plan.change.scope!.applicationId);
      if (!application || application.profile?.id !== "react-client") throw new TypeError("The selected application is not a React client.");
      clientTesting = resolveClientTesting({ source: application.paths.source, features: application.paths.units, tests: application.paths.tests }, application.testing);
      if (plan.scope.kind !== "application" || plan.scope.application !== application.id ||
          plan.scope.module !== "tests" || plan.scope.path !== clientTesting.root) {
        return [issue("unsupported-operation", "Client testing operations must stay within the selected application's resolved test root.")];
      }
    } catch (error) {
      return [issue("unsupported-operation", `The client testing target is invalid: ${(error instanceof Error ? error.message : String(error))}`)];
    }
  }
  const state: OperationContext = { plan, packageCreation, migration, libraryChange, clientTesting,
    preconditions, outputs, sources, directories, configurationOutputs, fingerprint: contentFingerprint, configurationUpdates: 0 };
  for (const op of plan.operations) {
    const problem = operationIssue(op, state);
    if (problem) return [problem];
  }
  if (migration && [...outputs].some((target) => sources.has(target))) {
    return [issue("unsupported-operation", "A moved file cannot also be a destination or importer update in the same plan.")];
  }
  if ([...outputs, ...sources].some((file) => configurationOutputs.has(file.toLowerCase()))) {
    return [issue("unsupported-operation", "Configuration fragment files cannot overlap other planned source or destination paths.")];
  }
  if (packageCreation && state.configurationUpdates !== 1) {
    return [issue("unsupported-operation", "Package creation must include exactly one reviewed package/workspace configuration update.")];
  }
  return [];
}
