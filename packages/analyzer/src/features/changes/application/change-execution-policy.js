import { canonicalJson } from "#src/features/architecture/domain/canonical-json.js";
import { resolveClientTesting } from "#src/features/architecture/domain/client-testing.js";
import { eligibleMonorepoPlan } from "#src/features/changes/application/monorepo-execution-policy.js";
import { CONFIG_FILE_NAME as configPath, isConfigFragmentPath } from "#src/features/configuration/domain/repository-config.js";
import { resolveRepositoryConfig } from "#src/features/configuration/domain/resolve-config.js";

const inside = (parent, target) => target === parent || target.startsWith(`${parent}/`);
const issue = (code, message) => ({ code, message });

function packageConfigurationPaths(plan) {
  const paths = [`packages.${plan.change.packageId}`, `workspaces.${plan.change.workspaceId}`];
  const testingSystem = plan.targetContract?.testingSystem;
  if (testingSystem !== undefined) {
    if (!testingSystem || !Array.isArray(testingSystem.gates)) return null;
    paths.push("testingSystem.owners", ...testingSystem.gates.map((_, index) => `testingSystem.gates.${index}.scopeOwners`));
  }
  paths.push("tooling.typescript.projects", "tooling.typescript.manifest", "tooling.tools.typecheck.projects");
  return paths;
}

export function eligible(plan, contentFingerprint) {
  const { id, ...body } = plan ?? {};
  if (plan?.apiVersion !== "monoatlas.change-plan/v3") return [issue("unsupported-plan-version", "Expected monoatlas.change-plan/v3; recompute and review the plan.")];
  if (id !== contentFingerprint(canonicalJson(body))) return [issue("plan-modified", "Plan contents differ from its identifier; recompute and review the plan.")];
  if (plan.monorepoChange) return eligibleMonorepoPlan(plan, contentFingerprint);
  if (!["add-feature", "add-package", "organize-api", "configure-library", "configure-state", "configure-tests", "configure-ports-and-adapters", "configure-architecture"].includes(plan.change?.kind)) return [issue("unsupported-application", "This executor supports reviewed feature, package, API organization, state, library, and client testing plans.")];
  const packageCreation = plan.change.kind === "add-package" ? plan.packageCreation : null;
  if (plan.change.kind === "add-package" && (packageCreation?.apiVersion !== "monoatlas.package-creation/v1" ||
      packageCreation.packageId !== plan.change.packageId || packageCreation.workspaceId !== plan.change.workspaceId ||
      packageCreation.name !== plan.change.name || packageCreation.blueprint !== plan.change.blueprint ||
      packageCreation.distribution !== plan.change.distribution || packageCreation.examples !== plan.change.examples ||
      packageCreation.root !== plan.scope?.path || plan.scope?.kind !== "package" || plan.scope.packageId !== plan.change.packageId ||
      !Array.isArray(packageCreation.consumers) || !Array.isArray(packageCreation.generatedFiles) ||
      !Array.isArray(packageCreation.generatedDirectories) || !Array.isArray(packageCreation.externalCreates) || !Array.isArray(packageCreation.externalUpdates) ||
      !Array.isArray(packageCreation.configurationPaths) ||
      canonicalJson(packageCreation.configurationPaths) !== canonicalJson(packageConfigurationPaths(plan)))) {
    return [issue("unsupported-operation", "Package creation operations require complete reviewed blueprint and update metadata.")];
  }
  if (plan.change.kind === "organize-api" && !plan.operations?.some((op) => op.kind === "move-file")) {
    return [issue("unsupported-application", "This API organization plan has no explicit file moves. Review and resolve its manual tasks before applying it.")];
  }
  if (plan.policies?.controls?.length || plan.policies?.requiresSeparateReview || Object.keys(plan.change.policy ?? {}).length) {
    return [issue("policy-review-required", "Apply does not change rule or provider controls. Review policy changes separately with the repository owner.")];
  }
  const requiresWork = plan.status === "requires-work" && (
    plan.packageCreation?.apiVersion === "monoatlas.package-creation/v1" && plan.change.kind === "add-package" ||
    plan.libraryIntegration?.apiVersion === "monoatlas.library-change/v1" && ["configure-library", "add-feature"].includes(plan.change.kind) ||
    plan.stateChange?.apiVersion === "monoatlas.state-change/v1" && ["configure-state", "add-feature"].includes(plan.change.kind) ||
    plan.change.kind === "configure-tests" && Boolean(plan.clientTesting) ||
    plan.contractTransition?.apiVersion === "monoatlas.contract-transition/v1" && ["configure-architecture", "configure-ports-and-adapters"].includes(plan.change.kind));
  if ((!requiresWork && (plan.status !== "reviewable" || plan.tasks?.length)) || plan.blockers?.length) {
    return [issue("plan-not-automatic", "Resolve the plan's blockers and manual tasks, then recompute and review it.")];
  }
  if (!Array.isArray(plan.operations) || !plan.operations.length) return [issue("unsupported-operation", "The plan must contain explicit automatic operations.")];

  const migration = plan.change.kind === "organize-api";
  const libraryChange = requiresWork && Boolean(plan.libraryIntegration);
  const preconditions = new Map((Array.isArray(plan.preconditions) ? plan.preconditions : [])
    .filter((entry) => entry && typeof entry.path === "string").map((entry) => [entry.path, entry]));
  const outputs = new Set();
  const sources = new Set();
  const directories = new Set();
  const configurationOutputs = new Set();
  let configurationUpdates = 0;
  let clientTesting = null;
  if (plan.change.kind === "configure-tests") {
    try {
      const config = resolveRepositoryConfig(plan.targetContract, plan.root);
      const application = config.model.applications.find((entry) => entry.id === plan.change.scope.applicationId);
      if (!application || application.profile?.id !== "react-client") throw new TypeError("The selected application is not a React client.");
      clientTesting = resolveClientTesting({ source: application.paths.source, features: application.paths.units, tests: application.paths.tests }, application.testing);
      if (plan.scope.kind !== "application" || plan.scope.application !== application.id ||
          plan.scope.module !== "tests" || plan.scope.path !== clientTesting.root) {
        return [issue("unsupported-operation", "Client testing operations must stay within the selected application's resolved test root.")];
      }
    } catch (error) {
      return [issue("unsupported-operation", `The client testing target is invalid: ${error.message}`)];
    }
  }
  for (const op of plan.operations) {
    if (op.automatic !== true) return [issue("unsupported-operation", "Every operation must be explicitly marked automatic before it can be applied.")];
    const activatedRepositoryRequirement = ["add-feature", "configure-library"].includes(plan.change.kind) &&
      op.reason?.code === "activated-repository-requirement" && plan.repositoryRequirements?.some((entry) =>
        entry.owner === "repository" && entry.required && entry.path === op.path &&
        (op.kind === "create-directory" ? entry.kind === "directory" :
          op.kind === "create-file" && entry.kind === "file" && entry.content === op.contents));
    if (op.kind === "update-config") {
      if (op.path !== configPath || packageCreation &&
          (op.reason?.code !== "package-model-addition" || ++configurationUpdates > 1 ||
           !packageCreation.configurationPaths.includes(`packages.${plan.change.packageId}`) ||
           !packageCreation.configurationPaths.includes(`workspaces.${plan.change.workspaceId}`))) {
        return [issue("unsupported-operation", "Configuration operations may only update the exact reviewed configuration paths.")];
      }
      if (op.configurationFiles !== undefined) {
        if (!packageCreation || !Array.isArray(op.configurationFiles) || op.configurationFiles.length === 0) {
          return [issue("unsupported-operation", "Only package creation may update reviewed configuration fragments.")];
        }
        for (const file of op.configurationFiles) {
          const safePath = file?.path === configPath || isConfigFragmentPath(file?.path);
          const baseline = preconditions.get(file?.path);
          if (!safePath || configurationOutputs.has(file.path.toLowerCase()) || baseline?.kind !== "file" ||
              !/^sha256:[a-f0-9]{64}$/.test(file.sourceFingerprint ?? "") || baseline.fingerprint !== file.sourceFingerprint) {
            return [issue("unsupported-operation", "Configuration fragments require unique existing files with matching reviewed preconditions.")];
          }
          configurationOutputs.add(file.path.toLowerCase());
        }
      }
      continue;
    }
    if (op.kind === "create-directory") {
      if (clientTesting && op.path !== clientTesting.root) return [issue("unsupported-operation", "Client testing may create only its resolved test root directory.")];
      const integrationStructure = libraryChange && op.reason?.code === "library-integration-structure" &&
        plan.libraryIntegration.requiredStructures.after.some((entry) => entry.nodeId === op.libraryIntegrationNodeId && inside(op.path, entry.path));
      const styleParent = plan.contractTransition?.id === "global-styles" && plan.scope.kind === "repository" &&
        inside(op.path, plan.scope.path) && inside(plan.scope.path.slice(0, -"/shared/ui/styles".length), op.path) &&
        op.path !== plan.scope.path.slice(0, -"/shared/ui/styles".length) && op.reason?.code === "required-parent";
      const packageDirectory = packageCreation?.generatedDirectories.includes(op.path) && op.reason?.code === "package-creation-directory" &&
        preconditions.get(op.path)?.kind === "missing";
      if (packageCreation ? !packageDirectory :
          !inside(plan.scope.path, op.path) && !integrationStructure && !activatedRepositoryRequirement && !styleParent) {
        return [issue("unsupported-operation", "Created directories must stay inside the planned feature, package, or an explicitly reviewed package parent.")];
      }
      if (directories.has(op.path)) return [issue("unsupported-operation", "The plan contains duplicate directory operations.")];
      directories.add(op.path);
      continue;
    }
    if (!migration && op.kind === "create-file") {
      const allowedClientTestingFile = clientTesting && (op.path === "vitest.config.js" || op.path === clientTesting.setupFile);
      const generatedPackageFile = packageCreation?.generatedFiles.find((entry) => entry.path === op.path &&
        entry.contentFingerprint === op.contentFingerprint) && op.reason?.code === "package-blueprint" && inside(plan.scope.path, op.path);
      const generatedConsumerImporter = packageCreation?.externalCreates.find((entry) => entry.path === op.path &&
        entry.contentFingerprint === op.contentFingerprint && entry.reasonCode === op.reason?.code) && op.reason?.code === "package-public-importer";
      if (clientTesting && (!allowedClientTestingFile || op.reason?.code !== "client-testing-seed")) {
        return [issue("unsupported-operation", "Client testing may create only its reviewed Vitest configuration and setup files.")];
      }
      if ((!inside(plan.scope.path, op.path) && !allowedClientTestingFile && !activatedRepositoryRequirement && !generatedPackageFile && !generatedConsumerImporter) ||
          packageCreation && !(generatedPackageFile || generatedConsumerImporter) ||
          packageCreation && preconditions.get(op.path)?.kind !== "missing" ||
          typeof op.contents !== "string" || op.contentFingerprint !== contentFingerprint(op.contents)) {
        return [issue("unsupported-operation", "Created files must match their reviewed contents and stay inside the planned feature boundary.")];
      }
      if (outputs.has(op.path)) return [issue("unsupported-operation", "The plan contains conflicting writes to one path.")];
      outputs.add(op.path);
      continue;
    }
    if (migration && op.kind === "move-file") {
      const source = op.path;
      const destination = op.to;
      const precondition = preconditions.get(source);
      if (!inside(plan.scope.path, source) || !inside(plan.scope.path, destination) || source === destination ||
          typeof op.contents !== "string" || op.contentFingerprint !== contentFingerprint(op.contents) ||
          !/^sha256:[a-f0-9]{64}$/.test(op.sourceFingerprint ?? "") ||
          precondition?.kind !== "file" || precondition.fingerprint !== op.sourceFingerprint) {
        return [issue("unsupported-operation", "API moves must stay inside the planned boundary and include matching source and destination contents fingerprints.")];
      }
      if (outputs.has(destination) || sources.has(source)) return [issue("unsupported-operation", "The plan contains conflicting file moves or writes.")];
      outputs.add(destination);
      sources.add(source);
      continue;
    }
    if (migration && op.kind === "update-file") {
      const precondition = preconditions.get(op.path);
      if (op.path === configPath || typeof op.contents !== "string" || op.contentFingerprint !== contentFingerprint(op.contents) ||
          !/^sha256:[a-f0-9]{64}$/.test(op.sourceFingerprint ?? "") ||
          precondition?.kind !== "file" || precondition.fingerprint !== op.sourceFingerprint) {
        return [issue("unsupported-operation", "Importer updates must include contents and a matching fingerprint for the existing file.")];
      }
      if (outputs.has(op.path) || sources.has(op.path)) return [issue("unsupported-operation", "The plan contains conflicting file updates or moves.")];
      outputs.add(op.path);
      continue;
    }
    if (libraryChange && op.kind === "update-file") {
      const precondition = preconditions.get(op.path);
      const manifest = plan.libraryIntegration.manifests?.find((entry) => entry.path === op.path && entry.update);
      if (!manifest || !op.path.endsWith("package.json") || op.reason?.code !== "library-package-declarations" ||
          typeof op.contents !== "string" || op.contentFingerprint !== contentFingerprint(op.contents) ||
          !/^sha256:[a-f0-9]{64}$/.test(op.sourceFingerprint ?? "") ||
          precondition?.kind !== "file" || precondition.fingerprint !== op.sourceFingerprint) {
        return [issue("unsupported-operation", "Library manifest updates must be catalog-planned package.json declarations with matching contents and source fingerprints.")];
      }
      if (outputs.has(op.path) || sources.has(op.path)) return [issue("unsupported-operation", "The plan contains conflicting file updates or moves.")];
      outputs.add(op.path);
      continue;
    }
    if (packageCreation && op.kind === "update-file") {
      const precondition = preconditions.get(op.path);
      const update = packageCreation.externalUpdates.find((entry) => entry.path === op.path &&
        entry.sourceFingerprint === op.sourceFingerprint && entry.contentFingerprint === op.contentFingerprint &&
        entry.reasonCode === op.reason?.code);
      if (!update || typeof op.contents !== "string" || op.contentFingerprint !== contentFingerprint(op.contents) ||
          !/^sha256:[a-f0-9]{64}$/.test(op.sourceFingerprint ?? "") || precondition?.kind !== "file" ||
          precondition.fingerprint !== op.sourceFingerprint || !["root-package-manifest", "root-workspace-config", "consumer-package-manifest", "typescript-project-config"].includes(update.kind)) {
        return [issue("unsupported-operation", "Package manifest and project-config updates must match their reviewed path, role and source/content fingerprints.")];
      }
      if (outputs.has(op.path) || sources.has(op.path)) return [issue("unsupported-operation", "The plan contains conflicting package integration updates.")];
      outputs.add(op.path);
      continue;
    }
    return [issue("unsupported-operation", "This plan contains an operation the reviewed executor does not support.")];
  }
  if (migration && [...outputs].some((target) => sources.has(target))) {
    return [issue("unsupported-operation", "A moved file cannot also be a destination or importer update in the same plan.")];
  }
  if ([...outputs, ...sources].some((file) => configurationOutputs.has(file.toLowerCase()))) {
    return [issue("unsupported-operation", "Configuration fragment files cannot overlap other planned source or destination paths.")];
  }
  if (packageCreation && configurationUpdates !== 1) {
    return [issue("unsupported-operation", "Package creation must include exactly one reviewed package/workspace configuration update.")];
  }
  return [];
}

export function expandOperations(plan) {
  const directories = [];
  const writes = [];
  const removals = [];
  const configurations = [];
  for (const op of plan.operations) {
    if (op.kind === "create-directory") directories.push({ kind: op.kind, path: op.path, before: null, after: null });
    else if (op.kind === "create-file") writes.push({ kind: op.kind, path: op.path, before: null, after: op.contents });
    else if (op.kind === "update-file") writes.push({ kind: op.kind, path: op.path, beforePath: op.path, after: op.contents, sourceFingerprint: op.sourceFingerprint });
    else if (op.kind === "move-file") {
      writes.push({ kind: "create-file", path: op.to, before: null, after: op.contents, beforePath: op.path,
        sourceFingerprint: op.sourceFingerprint, moveSource: op.path });
      removals.push({ kind: "remove-file", path: op.path, beforePath: op.path, after: null, sourceFingerprint: op.sourceFingerprint });
    } else if (op.kind === "update-config") {
      const files = op.configurationFiles;
      if (Array.isArray(files) && files.length) {
        configurations.push(...files.map(({ path, sourceFingerprint }) => ({
          kind: op.kind,
          path,
          logicalPath: op.path,
          sourceFingerprint,
        })));
      } else configurations.push({ kind: op.kind, path: op.path });
    }
  }
  directories.sort((a, b) => a.path.split("/").length - b.path.split("/").length || a.path.localeCompare(b.path));
  return [...directories, ...writes, ...removals, ...configurations];
}
