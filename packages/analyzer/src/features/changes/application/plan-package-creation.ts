import {
  authorRepositoryConfiguration, hasAuthoredArchitecture, isArchitectureDefaultsConfig, updateArchitectureDefaultsConfiguration, renderPackageBlueprint, type RepositoryModel
} from "#src/features/architecture/index.js";
import { canonicalJson } from "#src/features/architecture/primitives.js";
import { isJsonObject, jsonObject } from "#src/features/changes/application/json-document.js";
import type { PackageRequest } from "#src/features/changes/application/plan-package-creation.types.js";
import type {
  ChangeInput, PathState, PlanningServices, RepositoryDraft,
} from "#src/features/changes/application/planning-services.types.js";
import { reviewConfigurationPatch } from "#src/features/changes/application/review-configuration-patch.js";
import { addTestingOwnerScope } from "#src/features/changes/application/testing-owner-scope.js";
import type { ChangeOperation } from "#src/features/changes/domain/change-plan-operations.types.js";
import type { ChangePlan, ChangeWork, PlanRequest } from "#src/features/changes/domain/change-plan.types.js";
import { resolveRepositoryConfig } from "#src/features/configuration/index.js";

const apiVersion = "monoatlas.change-plan/v3";
const packageCreationApiVersion = "monoatlas.package-creation/v1";
const configPath = ".monoatlas/config.yaml";
const idPattern = /^[a-z][a-z0-9-]*$/;
const namePattern = /^(?:@[a-z0-9._-]+\/)?[a-z0-9][a-z0-9._-]*$/;
const inside = (parent: string, target: string) => parent === target || target.startsWith(`${parent}/`);
const digest = (value: unknown, operations: PlanningServices) => operations.contentFingerprint(canonicalJson(value));
const hasInvalidRootCharacter = (part: string) => part.split("").some((character) => "\\:*?{}[]".includes(character));

function validateRequest(change: PlanRequest): asserts change is PackageRequest {
  const fields = ["kind", "packageId", "workspaceId", "name", "root", "blueprint", "distribution", "examples", "consumers", "policy"];
  if (!change || typeof change !== "object" || Array.isArray(change)) throw new TypeError("add-package requires an object request.");
  for (const key of Object.keys(change)) if (!fields.includes(key)) throw new TypeError(`Unknown add-package field: ${key}.`);
  for (const key of fields) if (key !== "policy" && !Object.hasOwn(change, key)) throw new TypeError(`add-package requires ${key}.`);
  if (change.kind !== "add-package") throw new TypeError('Expected change kind "add-package".');
  if (typeof change.packageId !== "string" || !idPattern.test(change.packageId) || ["__proto__", "constructor", "prototype", "repository"].includes(change.packageId)) {
    throw new TypeError("packageId must be a supported lower-case architecture ID.");
  }
  if (typeof change.workspaceId !== "string" || !idPattern.test(change.workspaceId) || ["__proto__", "constructor", "prototype", "repository"].includes(change.workspaceId)) {
    throw new TypeError("workspaceId must be a supported lower-case architecture ID.");
  }
  if (typeof change.name !== "string" || !namePattern.test(change.name)) throw new TypeError("name must be a supported npm package name.");
  if (typeof change.root !== "string" || change.root.startsWith("/") || change.root.split("/").some((part) => !part || part === "." || part === ".." || part.startsWith(".") || hasInvalidRootCharacter(part))) {
    throw new TypeError("root must be a normalized, visible, repository-relative directory.");
  }
  if (!new Set(["pure", "contracts", "browser", "node", "tooling"]).has(change.blueprint!)) throw new TypeError("blueprint must be pure, contracts, browser, node or tooling.");
  if (!new Set(["publishable", "source"]).has(change.distribution!)) throw new TypeError("distribution must be publishable or source.");
  if (typeof change.examples !== "boolean") throw new TypeError("examples must be a boolean.");
  if (!Array.isArray(change.consumers) || change.consumers.some((entry) => typeof entry !== "string" || !idPattern.test(entry)) ||
      new Set(change.consumers).size !== change.consumers.length) {
    throw new TypeError("consumers must be an array of unique workspace IDs.");
  }
}

function jsonWithDependency(source: string, packageName: string, packageVersion: string, path: string) {
  const manifest = jsonObject(source, path);
  const existing = Object.entries(manifest).filter(([key, value]) => ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"].includes(key) &&
    value && typeof value === "object" && Object.hasOwn(value, packageName));
  if (existing.length) {
    if (existing.length === 1 && existing[0][0] === "dependencies" && isJsonObject(manifest.dependencies) && manifest.dependencies[packageName] === packageVersion) return { contents: source, changed: false };
    throw new TypeError(`${path} already declares ${packageName} in a different dependency role or range.`);
  }
  manifest.dependencies ??= {};
  if (!isJsonObject(manifest.dependencies)) throw new TypeError(`${path} dependencies must be an object.`);
  manifest.dependencies[packageName] = packageVersion;
  return { contents: `${JSON.stringify(manifest, null, 2)}\n`, changed: true };
}

function addRootPackageScripts(source: string, packageName: string, packageId: string, usePnpm: boolean) {
  const manifest = jsonObject(source, "Root package.json");
  const commands = usePnpm
    ? { [`build:${packageId}`]: `pnpm --filter ${packageName} run build`, [`test:${packageId}`]: `pnpm --filter ${packageName} run test` }
    : { [`build:${packageId}`]: `npm run build --workspace ${packageName}`, [`test:${packageId}`]: `npm run test --workspace ${packageName}` };
  if (manifest.scripts === undefined) manifest.scripts = {};
  if (!isJsonObject(manifest.scripts)) {
    return { contents: source, changed: false, conflicts: Object.keys(commands) };
  }
  const conflicts = [];
  let changed = false;
  for (const [name, command] of Object.entries(commands)) {
    if (Object.hasOwn(manifest.scripts, name)) {
      if (manifest.scripts[name] !== command) conflicts.push(name);
    } else {
      manifest.scripts[name] = command;
      changed = true;
    }
  }
  return { contents: changed ? `${JSON.stringify(manifest, null, 2)}\n` : source, changed, conflicts };
}

function managedConsumer(model: RepositoryModel, workspaceId: string) {
  const application = model.applications.find((entry) => entry.workspaceId === workspaceId);
  if (application) return { kind: "application", root: application.root };
  const pkg = model.packages.find((entry) => entry.workspaceId === workspaceId);
  if (pkg) return { kind: "package", root: pkg.root };
  return null;
}

function packagePolicyChanged(parsed: unknown, target: unknown): boolean {
  return canonicalJson(parsed) !== canonicalJson(target);
}

interface IntegrationPlanningContext {
  change: PackageRequest;
  repositoryRoot: string;
  targetRoot: string;
  parsed: RepositoryDraft;
  operations: PlanningServices;
  observe: (path: string) => PathState;
  block: (code: string, path: string | undefined, message: string) => unknown;
  task: (code: string, path: string, message: string) => unknown;
  addUpdate: (relative: string, contents: string, kind: string, reasonCode: string) => void;
}

function planWorkspaceRegistration({ change, repositoryRoot, targetRoot, parsed, operations, observe, block, task, addUpdate }: IntegrationPlanningContext) {
  const pnpmPath = "pnpm-workspace.yaml";
  const pnpmState = observe(pnpmPath);
  const rootManifestPath = "package.json";
  const rootManifestState = observe(rootManifestPath);
  let rootManifest: Record<string, unknown> | undefined;
  let rootManifestContents = "";
  if (rootManifestState.kind === "file") {
    try {
      rootManifestContents = operations.readText(repositoryRoot, rootManifestPath);
      rootManifest = jsonObject(rootManifestContents, rootManifestPath);
    }
    catch (error) { block("workspace-manifest-invalid", rootManifestPath, `Root package.json cannot be safely updated: ${(error instanceof Error ? error.message : String(error))}`); }
  }
  const hasPnpm = pnpmState.kind === "file";
  const hasNpmWorkspaces = rootManifest && Object.hasOwn(rootManifest, "workspaces");
  const isPnpmRoot = typeof rootManifest?.packageManager === "string" && rootManifest.packageManager.startsWith("pnpm@");
  if (pnpmState.kind !== "missing" && pnpmState.kind !== "file") block(pnpmState.kind === "symlink" ? "symlink-target" : "workspace-config-invalid", pnpmPath,
    `pnpm workspace configuration is ${pnpmState.kind}.`);
  if (rootManifestState.kind !== "file" && !hasPnpm) block(rootManifestState.kind === "symlink" ? "symlink-target" : "workspace-config-missing", rootManifestPath,
    "Add a supported root package.json workspaces declaration or pnpm-workspace.yaml before creating the package.");
  if (isPnpmRoot && !hasPnpm) block("workspace-config-missing", pnpmPath, "The root declares pnpm but has no pnpm-workspace.yaml static package list.");
  if (!hasPnpm && !isPnpmRoot && rootManifest) {
    try {
      const update = operations.addNpmWorkspaceTarget(rootManifestContents, targetRoot);
      if (update.excluded) block("workspace-target-excluded", rootManifestPath,
        "The requested package root matches a negative workspace pattern; preserve that exclusion and choose a root included by the package manager.");
      else if (update.changed) rootManifestContents = update.contents;
    } catch (error) { block("workspace-config-unsupported", rootManifestPath, (error instanceof Error ? error.message : String(error))); }
  } else if (hasPnpm) {
    try {
      const before = operations.readText(repositoryRoot, pnpmPath);
      const update = operations.addPnpmWorkspaceTarget(before, targetRoot);
      if (update.excluded) block("workspace-target-excluded", pnpmPath,
        "The requested package root matches a negative workspace pattern; preserve that exclusion and choose a root included by the package manager.");
      else if (update.changed) addUpdate(pnpmPath, update.contents, "root-workspace-config", "package-workspace-registration");
    } catch (error) { block("workspace-config-unsupported", pnpmPath, (error instanceof Error ? error.message : String(error))); }
    if (hasNpmWorkspaces) {
      try {
        const update = operations.addNpmWorkspaceTarget(rootManifestContents, targetRoot);
        if (update.excluded) block("workspace-target-excluded", rootManifestPath,
          "The requested package root matches a negative workspace pattern; preserve that exclusion and choose a root included by the package manager.");
        else if (update.changed) rootManifestContents = update.contents;
      } catch (error) { block("workspace-config-unsupported", rootManifestPath, (error instanceof Error ? error.message : String(error))); }
    }
  }

  if (rootManifestState.kind === "file" && rootManifest) {
    try {
      const scripts = addRootPackageScripts(rootManifestContents, change.name, change.packageId, hasPnpm || isPnpmRoot);
      rootManifestContents = scripts.contents;
      for (const script of scripts.conflicts) task("add-package-root-script", rootManifestPath,
        `Preserve the conflicting root script ${script}; add the package build and test command after reviewing the existing script.`);
    } catch (error) { task("add-package-root-scripts", rootManifestPath, `Preserve the root manifest; add build:${change.packageId} and test:${change.packageId} manually (${(error instanceof Error ? error.message : String(error))}).`); }
    if (rootManifestContents !== operations.readText(repositoryRoot, rootManifestPath)) {
      addUpdate(rootManifestPath, rootManifestContents, "root-package-manifest", "package-root-manifest-integration");
    }
  } else {
    task("add-package-root-scripts", rootManifestPath, `Add root build:${change.packageId} and test:${change.packageId} scripts for ${change.name} after reviewing the package manager workspace.`);
  }

  const managerRange = hasPnpm || isPnpmRoot ? "workspace:*" : "^0.1.0";
  task("install-dependencies", rootManifestPath,
    `Run ${hasPnpm || isPnpmRoot ? "pnpm" : "npm"} install explicitly after applying the reviewed manifests to reconcile dependencies and the lockfile; apply never installs packages.`);
  if (parsed.tooling.tools.eslint.enabled && parsed.tooling.typescript.lintProject) {
    task("review-package-lint-project", parsed.tooling.typescript.lintProject,
      `Include ${targetRoot}/tsconfig.json and its source in the declared lint project where required; preserve existing owners and verify typed coverage explicitly.`);
  }
  if (parsed.tooling.tools.knip.enabled) task("configure-package-knip", parsed.tooling.tools.knip.config ?? ".monoatlas/knip.json",
    `Add or verify the ${targetRoot} Knip workspace with its public src/index.ts and test entries and source project; preserve existing workspace scopes and verify the unused-code result.`);
  return managerRange;
}

function planConsumerIntegrations(
  { change, repositoryRoot, targetRoot, operations, observe, block, task, addUpdate }: IntegrationPlanningContext,
  model: RepositoryModel, managerRange: string, operationsList: ChangeOperation[],
  externalCreates: (NonNullable<ChangePlan["packageCreation"]>["externalCreates"][number] & { workspaceId: string; ownerKind: string })[], addMissingParents: (path: string) => void,
) {
  const consumerWorkspaces = change.consumers.map((id) => model.workspaces[id] && [id, model.workspaces[id]] as const).filter(Boolean);
  for (const [consumerId, workspace] of consumerWorkspaces) {
    const owner = managedConsumer(model, consumerId);
    if (!owner) {
      block("consumer-workspace-unmanaged", consumerId, `Workspace ${consumerId} must belong to a managed application or package before it can consume this package.`);
      continue;
    }
    const relative = workspace.manifest!;
    const state = observe(relative);
    if (state.kind !== "file") {
      block(state.kind === "symlink" ? "symlink-target" : "consumer-manifest-missing", relative,
        `Consumer workspace ${consumerId} must have an existing regular package.json before its dependency can be planned.`);
      continue;
    }
    try {
      const before = operations.readText(repositoryRoot, relative);
      const update = jsonWithDependency(before, change.name, managerRange, relative);
      if (update.changed) addUpdate(relative, update.contents, "consumer-package-manifest", "package-consumer-dependency");
    } catch (error) { block("consumer-manifest-conflict", relative, (error instanceof Error ? error.message : String(error))); }
    const importerPath = owner.kind === "application"
      ? `${owner.root}/src/app/packages/${change.packageId}.ts`
      : `${owner.root}/src/packages/${change.packageId}.ts`;
    const importerContents = `export * as packageApi from ${JSON.stringify(change.name)};\n`;
    const importerState = observe(importerPath);
    if (importerState.kind === "missing") {
      addMissingParents(importerPath);
      const contentFingerprint = operations.contentFingerprint(importerContents);
      operationsList.push({ kind: "create-file", path: importerPath, contents: importerContents, automatic: true,
        contentFingerprint, reason: { code: "package-public-importer", message: "Create the reviewed public package-name importer for this managed consumer." } });
      externalCreates.push({ path: importerPath, workspaceId: consumerId, ownerKind: owner.kind,
        contentFingerprint, reasonCode: "package-public-importer" });
      task("wire-package-consumer", importerPath,
        "Wire the package's public API at a real business boundary; replace or remove this temporary importer when redundant, add behavior tests, then run the package build and test scripts separately.");
    } else if (importerState.kind === "file") {
      task("package-public-importer-collision", importerPath,
        `Preserve the existing importer and review whether it already exports ${change.name}; add or adjust the public namespace manually if needed.`);
    } else {
      block(importerState.kind === "symlink" ? "symlink-target" : "package-importer-collision", importerPath,
        `The public importer target is ${importerState.kind}; preserve it and resolve the collision before planning.`);
    }
  }

  const tsconfigPaths = new Set(["tsconfig.json", ...consumerWorkspaces.map(([, workspace]) => `${workspace.root}/tsconfig.json`)]);
  for (const relative of [...tsconfigPaths].sort()) {
    const state = observe(relative);
    if (state.kind === "missing") continue;
    if (state.kind !== "file") {
      block(state.kind === "symlink" ? "symlink-target" : "tsconfig-unavailable", relative, `TypeScript project configuration is ${state.kind}.`);
      continue;
    }
    try {
      const source = operations.readText(repositoryRoot, relative);
      const update = operations.addTypeScriptReference(source, relative, targetRoot, repositoryRoot);
      if (update.changed) addUpdate(relative, update.contents, "typescript-project-config", "package-project-reference");
    } catch (error) {
      task("add-package-project-reference", relative, `${(error instanceof Error ? error.message : String(error))} Add a project reference to ${targetRoot}/tsconfig.json after reviewing that TypeScript project.`);
    }
  }

}

function preparePackageContract(change: PackageRequest, targetContract: RepositoryDraft, parsed: RepositoryDraft,
  rendered: ReturnType<typeof renderPackageBlueprint>, repositoryRoot: string,
  block: (code: string, path: string | undefined, message: string) => unknown,
  task: (code: string, path: string, message: string) => unknown) {
  const targetRoot = change.root;
  const manifestPath = `${targetRoot}/package.json`;
  if (!Object.hasOwn(targetContract.workspaces, change.workspaceId)) {
    targetContract.workspaces[change.workspaceId] = { root: targetRoot, manifest: manifestPath };
  }
  if (!Object.hasOwn(targetContract.packages, change.packageId)) {
    targetContract.packages[change.packageId] = {
      workspaceId: change.workspaceId,
      name: change.name,
      capabilities: rendered.capabilities,
      policy: rendered.policy as RepositoryDraft["packages"][string]["policy"],
      contract: rendered.contract as RepositoryDraft["packages"][string]["contract"],
      ...(change.examples ? { scaffolding: { examples: true } } : {}),
    };
  }
  addTestingOwnerScope(targetContract, { owner: `package:${change.packageId}` });
  if (targetContract.testingSystem?.owners.some((entry) => entry.owner === `package:${change.packageId}`)) {
    task("configure-testing-owner", `packages.${change.packageId}`,
      `Declare a primary test suite for package:${change.packageId} before treating its testing as managed.`);
  }
  const tsconfigPath = `${targetRoot}/tsconfig.json`;
  const projectPaths = targetContract.tooling.typescript.projects;
  if (!projectPaths.includes(tsconfigPath)) projectPaths.push(tsconfigPath);
  const typecheckProjects = targetContract.tooling.tools.typecheck.projects;
  if (!typecheckProjects.includes(tsconfigPath)) typecheckProjects.push(tsconfigPath);
  const sourceManifestPattern = `${targetRoot}/src/**/*.ts`;
  if (!targetContract.tooling.typescript.manifest.includes(sourceManifestPattern)) {
    targetContract.tooling.typescript.manifest.push(sourceManifestPattern);
  }
  try { resolveRepositoryConfig(targetContract, repositoryRoot); }
  catch (error) { block("package-contract-invalid", "packages", (error instanceof Error ? error.message : String(error))); }

  for (const consumer of change.consumers) {
    if (!Object.hasOwn(parsed.workspaces, consumer)) block("consumer-workspace-unknown", consumer, `Workspace ${consumer} is not declared in the current repository configuration.`);
  }

}

/** Plan a new declared package and its bounded workspace integrations. */
export function planPackageCreation({ root, change }: ChangeInput, operations: PlanningServices): ChangePlan {
  validateRequest(change);
  const repositoryRoot = operations.resolveRepositoryRoot(root);
  const configState = operations.observeChangePath(repositoryRoot, configPath);
  if (configState.kind !== "file") throw new TypeError("Package creation requires .monoatlas/config.yaml as a regular file.");
  const configuration = operations.loadConfigurationFiles(repositoryRoot);
  const parsed = configuration.parsed as RepositoryDraft;
  const authoredV4 = isArchitectureDefaultsConfig(configuration.authored) ? configuration.authored : undefined;
  const canonicalOrigin = hasAuthoredArchitecture(configuration.authored ?? parsed);
  const hasOpenApiProjection = Object.values(parsed.applications ?? {}).some((application) =>
    Array.isArray((application.architecture as { fastify?: { openapiEvidence?: { importedRoutes?: unknown } } })?.fastify?.openapiEvidence?.importedRoutes));
  const patchConfigurationFiles = configuration.files.size > 1 || hasOpenApiProjection;
  const resolved = resolveRepositoryConfig(parsed, repositoryRoot);
  const rendered = renderPackageBlueprint({ ...change, architectureDefaults: authoredV4?.defaults.package });
  const targetContract = structuredClone(parsed);
  const blockers: ChangeWork["blockers"] = [];
  const tasks: ChangeWork["tasks"] = [];
  const operationsList: ChangeOperation[] = [];
  const observed = new Map<string, PathState>();
  const blockedObservations = new Map<string, PathState>();
  const block = (code: string, path: string | undefined, message: string) => blockers.push({ code, path, message });
  const observe = (relative: string) => {
    if (!observed.has(relative) && !blockedObservations.has(relative)) {
      try {
        observed.set(relative, operations.observeChangePath(repositoryRoot, relative));
      } catch (error) {
        blockedObservations.set(relative, { path: relative, kind: "blocked" });
        block("symlink-target", relative,
          `Package creation cannot inspect this path without following an ancestor symlink: ${(error instanceof Error ? error.message : String(error))}`);
      }
    }
    if (blockedObservations.has(relative)) return blockedObservations.get(relative)!;
    return observed.get(relative)!;
  };
  observed.set(configPath, configState);
  if (patchConfigurationFiles) {
    for (const file of configuration.files.keys()) {
      if (file !== configPath) observed.set(file, operations.observeChangePath(repositoryRoot, file));
    }
  }
  const task = (code: string, path: string, message: string) => tasks.push({ code, path, message, automatic: false });
  const targetRoot = change.root;

  if (Object.hasOwn(parsed.packages, change.packageId)) block("package-id-exists", `packages.${change.packageId}`, "Preserve the declared package and choose an unused package ID.");
  if (Object.hasOwn(parsed.workspaces, change.workspaceId)) block("workspace-id-exists", `workspaces.${change.workspaceId}`, "Preserve the existing workspace owner and choose an unused workspace ID.");
  for (const [id, workspace] of Object.entries(parsed.workspaces)) {
    if (workspace.root === targetRoot || inside(workspace.root, targetRoot) || inside(targetRoot, workspace.root)) {
      block("workspace-root-conflict", targetRoot, `The requested package root overlaps workspace ${id} at ${workspace.root}.`);
    }
  }
  for (const [id, pkg] of Object.entries(parsed.packages)) if (pkg.name === change.name) {
    block("package-name-exists", `packages.${id}.name`, `Package name ${change.name} is already declared.`);
  }

  preparePackageContract(change, targetContract, parsed, rendered, repositoryRoot, block, task);

  const desiredFiles = rendered.files.map(({ path, contents }) => ({ path: `${targetRoot}/${path}`, contents }));
  const directories = new Set<string>();
  const externalCreates: (NonNullable<ChangePlan["packageCreation"]>["externalCreates"][number] & { workspaceId: string; ownerKind: string })[] = [];
  const addMissingParents = (relative: string) => {
    let parent = operations.path.dirname(relative);
    while (parent !== ".") {
      const state = observe(parent);
      if (state.kind === "directory") break;
      if (state.kind !== "missing") {
        block(state.kind === "symlink" ? "symlink-target" : "package-root-collision", parent,
          `Package integration directory is ${state.kind}; preserve it and resolve the collision before planning.`);
        break;
      }
      directories.add(parent);
      parent = operations.path.dirname(parent);
    }
  };
  for (const file of desiredFiles) addMissingParents(file.path);
  for (const file of desiredFiles) {
    const state = observe(file.path);
    if (state.kind !== "missing") {
      block(state.kind === "symlink" ? "symlink-target" : "package-file-collision", file.path,
        `Generated package file target is ${state.kind}; preserve it and resolve the collision before planning.`);
      continue;
    }
    operationsList.push({ kind: "create-file", path: file.path, contents: file.contents, automatic: true,
      contentFingerprint: operations.contentFingerprint(file.contents),
      reason: { code: "package-blueprint", message: `Create the reviewed ${change.blueprint} package blueprint file.` } });
  }

  const externalUpdates: NonNullable<ChangePlan["packageCreation"]>["externalUpdates"] = [];
  const addUpdate = (relative: string, contents: string, kind: string, reasonCode: string) => {
    const state = observe(relative);
    if (state.kind !== "file") {
      block(state.kind === "symlink" ? "symlink-target" : "required-input-missing", relative,
        `The reviewed ${kind} must be an existing regular file; it is ${state.kind}.`);
      return;
    }
    const before = operations.readText(repositoryRoot, relative);
    const sourceFingerprint = state.fingerprint!;
    if (before === contents) return;
    const contentFingerprint = operations.contentFingerprint(contents);
    operationsList.push({ kind: "update-file", path: relative, contents, sourceFingerprint, contentFingerprint, automatic: true,
      reason: { code: reasonCode, message: `Apply the reviewed package integration update to the ${kind}.` } });
    externalUpdates.push({ path: relative, kind, sourceFingerprint, contentFingerprint, reasonCode });
  };

  const managerRange = planWorkspaceRegistration({ change, repositoryRoot, targetRoot, parsed, operations, observe, block, task, addUpdate });
  planConsumerIntegrations({ change, repositoryRoot, targetRoot, parsed, operations, observe, block, task, addUpdate },
    resolved.model, managerRange, operationsList, externalCreates, addMissingParents);

  for (const directory of [...directories].sort((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b))) {
    operationsList.push({ kind: "create-directory", path: directory, automatic: true,
      reason: { code: "package-creation-directory", message: "Create a reviewed directory for the package blueprint or public consumer importer." } });
  }

  try {
    operations.assertSafeWriteTargets(repositoryRoot, [...new Set([configPath, ...operationsList.map((entry) => entry.path)])], { allowMissingParents: true });
  } catch (error) {
    block("unsafe-write-target", undefined, (error instanceof Error ? error.message : String(error)));
  }

  const configurationChanged = packagePolicyChanged(parsed, targetContract);
  const targetDeclaration = authoredV4 ? updateArchitectureDefaultsConfiguration(authoredV4, targetContract, parsed)
    : canonicalOrigin ? authorRepositoryConfiguration(targetContract) : targetContract;
  if (configurationChanged) {
    const operation: ChangeOperation = { kind: "update-config", path: configPath, automatic: true,
      reason: { code: "package-model-addition", message: "Add only the explicitly requested package and workspace declarations to the repository model." } };
    if (patchConfigurationFiles) {
      try { reviewConfigurationPatch(operations, repositoryRoot, operation, configuration, targetDeclaration, observe); }
      catch (error) { block("configuration-patch", configPath, (error as Error).message); }
    }
    operationsList.push(operation);
  }
  const order: Record<string, number> = { "create-directory": 0, "create-file": 1, "update-file": 2, "update-config": 3 };
  operationsList.sort((left, right) => order[left.kind] - order[right.kind] || left.path.localeCompare(right.path));

  const generatedFiles = desiredFiles.map(({ path, contents }) => ({ path, contentFingerprint: operations.contentFingerprint(contents) })).sort((a, b) => a.path.localeCompare(b.path));
  const generatedDirectories = [...directories].sort();
  const packageCreation = {
    apiVersion: packageCreationApiVersion,
    packageId: change.packageId,
    workspaceId: change.workspaceId,
    name: change.name,
    root: targetRoot,
    blueprint: change.blueprint,
    distribution: change.distribution,
    examples: change.examples,
    consumers: [...change.consumers].sort(),
    generatedFiles,
    generatedDirectories,
    externalCreates: externalCreates.sort((a, b) => a.path.localeCompare(b.path)),
    externalUpdates: externalUpdates.sort((a, b) => a.path.localeCompare(b.path)),
    configurationPaths: [
      `packages.${change.packageId}`,
      `workspaces.${change.workspaceId}`,
      ...(targetContract.testingSystem ? [
        "testingSystem.owners",
        ...targetContract.testingSystem.gates.map((_, index) => `testingSystem.gates.${index}.scopeOwners`),
      ] : []),
      "tooling.typescript.projects",
      "tooling.typescript.manifest",
      "tooling.tools.typecheck.projects",
    ],
  };
  const observation = operations.observeMonorepoChange(repositoryRoot, parsed, {
    scope: { kind: "package", packageId: change.packageId, path: targetRoot }, change,
  });
  for (const entry of observation.entries) if (!observed.has(entry.path)) observed.set(entry.path, entry);
  const preconditions = [...observed.values()].sort((a, b) => a.path.localeCompare(b.path));
  const selectionObservation = operations.observePlanSelection(repositoryRoot, parsed, targetContract, operationsList);
  const body = {
    apiVersion,
    root: repositoryRoot,
    executable: false,
    change: structuredClone(change),
    scope: { kind: "package", packageId: change.packageId, workspaceId: change.workspaceId, module: "package", path: targetRoot },
    targetContract: targetDeclaration,
    packageCreation,
    status: blockers.length ? "blocked" : tasks.length && operationsList.length ? "requires-work" : tasks.length ? "manual" : "reviewable",
    operations: operationsList,
    tasks,
    blockers,
    choices: { effective: [] },
    boundaries: [],
    moduleBoundaries: { before: [], after: [] },
    policies: { controls: [], requiresSeparateReview: false },
    impact: { publicEntrypoints: [], imports: observation.imports, consumers: observation.consumers, analysis: "not-run" },
    limitations: observation.limitations,
    fingerprints: {
      configuration: digest(parsed, operations),
      catalog: operations.catalogFingerprint(),
      files: digest(preconditions, operations),
      selection: selectionObservation.currentDigest,
    },
    selectionEvidence: selectionObservation,
    preconditions,
  };
  return { ...body, id: digest(body, operations) };
}
