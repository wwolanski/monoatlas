import semver from "semver";

import {
  type ArchitectureInput, type ArchitectureReferenceNode, createReferenceArchitecture,
  generatedBrowserPackageContracts, libraryIntegrationCatalog, type LibraryIntegrationDefinition,
  type LibraryIntegrationPackage, type ReferenceArchitecture, type ReferenceArchitecturePaths,
  resolveLibraryIntegrationNode, resolveLibraryIntegrations,
} from "#src/features/architecture/index.js";
import type { Comparison } from "#src/features/changes/application/change-comparison.types.js";
import type { PlanContext } from "#src/features/changes/application/monorepo-plan.types.js";
import type { PlanningServices } from "#src/features/changes/application/planning-services.types.js";
import type {
  ChangeIssue, ChangeTask, ChangeWork, LibraryIntegrationPlan, PackageDeclaration,
} from "#src/features/changes/domain/change-plan.types.js";

type Integration = LibraryIntegrationDefinition & { id: string };
type LibraryContext = { architecture: ArchitectureInput; paths: ReferenceArchitecturePaths & { features: string }; testing?: { roots?: { path: string }[] };
  respectGitignore?: boolean; ignores?: readonly string[] };
type DependencyManifest = Record<string, Record<string, string>>;
interface Requirement {
  name: string; version: string; supportedMajor: number; fields: readonly string[];
  requiredBy: Set<string>; action: string; declarations: unknown[];
}
interface ManifestPlan { path: string; source: string; manifest: DependencyManifest; packages: Map<string, Requirement> }

const omittedDirectories = new Set(["node_modules", ".git", "dist", "coverage", ".monoatlas"]);
const sourceFile = /\.[cm]?[jt]sx?$/i;

function manifestAt(root: string, pathName: string, operations: PlanningServices) {
  const source = operations.readText(root, pathName);
  let value: DependencyManifest;
  try {
    value = JSON.parse(source) as DependencyManifest;
  } catch (error) {
    throw new TypeError(`Package manifest "${pathName}" contains invalid JSON: ${(error instanceof Error ? error.message : String(error))}`, { cause: error });
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(`Package manifest "${pathName}" must contain a JSON object.`);
  }
  return { value, source };
}

function declarationRanges(manifest: DependencyManifest, definition: { name: string; manifestFields?: readonly string[]; fields?: readonly string[] }) {
  const records: PackageDeclaration[] = [];
  for (const field of definition.manifestFields ?? definition.fields!) {
    const declarations = manifest[field];
    if (declarations && typeof declarations === "object" && Object.hasOwn(declarations, definition.name)) {
      const range = declarations[definition.name];
      records.push({ field, range, malformed: typeof range !== "string" });
    }
  }
  const developmentDeclarations = manifest.devDependencies;
  if (developmentDeclarations && typeof developmentDeclarations === "object" && Object.hasOwn(developmentDeclarations, definition.name)) {
    const range = developmentDeclarations[definition.name];
    records.push({ field: "devDependencies", range, malformed: typeof range !== "string", unsupportedField: true });
  }
  return records;
}

function supportsMajor(range: string, major: number) {
  if (semver.validRange(range) === null) return false;
  return semver.subset(range, `>=${major}.0.0 <${major + 1}.0.0`, { includePrerelease: false });
}

function packageApplies(definition: LibraryIntegrationPackage, nodes: readonly ArchitectureReferenceNode[]) {
  return nodes.some((node) => definition.featureRoles.some((role) => role === node.role) &&
    (!definition.featureModuleRoles?.[node.role] || definition.featureModuleRoles[node.role].includes(node.module!)));
}

function repositoryPackageNodes(definition: LibraryIntegrationPackage, nodes: readonly ArchitectureReferenceNode[]) {
  return nodes.filter((node) => node.owner === "repository" &&
    definition.repositoryNodes.includes(node.nodeId) && definition.repositoryRoles.some((role) => role === node.role));
}

function packageManifestDirectories(definition: LibraryIntegrationPackage, nodes: readonly ArchitectureReferenceNode[], featureRoot: string, feature: string | null | undefined, operations: PlanningServices) {
  const directories = [];
  if (packageApplies(definition, nodes)) directories.push(operations.path.join(featureRoot, feature!));
  for (const node of repositoryPackageNodes(definition, nodes)) {
    directories.push(node.kind === "file" ? operations.path.dirname(node.path) : node.path);
  }
  return [...new Set(directories)];
}

function referenceFor(architecture: ArchitectureInput, paths: ReferenceArchitecturePaths, feature: string | null | undefined) {
  return createReferenceArchitecture({ architecture, paths, featureName: feature! });
}

function scanImports(root: string, config: LibraryContext, integration: Integration, observation: Comparison["observation"], operations: PlanningServices) {
  const entries = new Map<string, Comparison["observation"]["entries"][number]>(observation.entries.map((entry) => [entry.path, entry]));
  const imports: { path: string; specifier: string; package: string; sourceKind?: string; ownerFeature: string | null }[] = [];
  const unknown: ChangeIssue[] = [];
  const packageNames = new Set(integration.packages.map((entry) => entry.name));
  const sourceRoots = [...new Set([
    config.paths.source,
    config.paths.packages,
    config.paths.tests,
    ...(config.testing?.roots ?? []).map((entry) => entry.path),
  ].filter(Boolean))].sort();

  const walk = (relative: string) => {
    const state = operations.observeChangePath(root, relative);
    entries.set(relative, state as Comparison["observation"]["entries"][number]);
    if (["symlink", "blocked"].includes(state.kind)) {
      unknown.push({ code: "symlink-not-scanned", path: relative, message: "Library import inventory does not follow symbolic links or blocked paths." });
      return;
    }
    if (state.kind === "file") {
      if (!sourceFile.test(relative)) return;
      const contents = operations.readText(root, relative);
      const parsed = operations.dependencyLiterals(relative, contents);
      for (const dependency of parsed.dependencies) {
        const packageName = [...packageNames].find((name) => dependency.specifier === name || dependency.specifier.startsWith(`${name}/`));
        if (!packageName) continue;
        const ownerRelative = relative.startsWith(`${config.paths.features}/`) ? relative.slice(config.paths.features.length + 1) : null;
        const ownerFeature = ownerRelative?.split("/")[0] ?? null;
        imports.push({ path: relative, specifier: dependency.specifier, package: packageName, sourceKind: dependency.sourceKind, ownerFeature });
      }
      if (parsed.unknown.length && integration.packages.some((entry) => contents.includes(entry.name))) {
        unknown.push(...parsed.unknown.map((entry) => ({ ...entry, message: "A computed dependency may reference this integration; review it before removing its packages or wiring." })));
      }
      return;
    }
    if (state.kind !== "directory") return;
    for (const item of operations.listDirectory(root, relative).sort((left, right) => left.name.localeCompare(right.name))) {
      if (omittedDirectories.has(item.name)) continue;
      const child = `${relative}/${item.name}`;
      if (item.isSymbolicLink()) {
        entries.set(child, operations.observeChangePath(root, child) as Comparison["observation"]["entries"][number]);
        unknown.push({ code: "symlink-not-scanned", path: child, message: "Library import inventory does not follow symbolic links." });
        continue;
      }
      walk(child);
    }
  };
  for (const rootPath of sourceRoots) walk(rootPath!);
  observation.entries = [...entries.values()].sort((left, right) => left.path.localeCompare(right.path));
  observation.limitations.push(...unknown);
  return imports.sort((left, right) => left.path.localeCompare(right.path) || left.specifier.localeCompare(right.specifier));
}

function integrationNodes(integration: Integration, reference: ReferenceArchitecture) {
  return (integration.seed?.requiredNodes ?? []).map((nodeId) => {
    const node = reference.nodes.find((entry) => entry.nodeId === nodeId);
    return node ? {
      nodeId,
      owner: node.owner,
      path: node.path,
      kind: node.kind,
      role: node.role,
      module: node.module ?? null,
      presence: node.presence,
      integration: integration.id,
    } : { nodeId, owner: null, path: null, kind: null, role: null, module: null, presence: "missing", integration: integration.id };
  });
}

function addStructureOperations(root: string, structures: ReturnType<typeof integrationNodes>, plannedOperations: ChangeWork["operations"], blockers: ChangeIssue[], observation: Comparison["observation"], operations: PlanningServices) {
  const scheduled = new Set(plannedOperations.filter((entry) => entry.kind === "create-directory").map((entry) => entry.path));
  for (const structure of structures) {
    if (structure.owner === null) {
      blockers.push({ code: "integration-structure-unknown", path: structure.nodeId,
        message: `The catalog structure "${structure.nodeId}" is not present in the resolved architecture. Update the catalog mapping before applying this integration.` });
      continue;
    }
    if (structure.kind !== "directory") continue;
    const missing = [];
    let current = "";
    let blocked = false;
    for (const part of structure.path.split("/")) {
      current = current ? `${current}/${part}` : part;
      const state = operations.observeChangePath(root, current);
      observation.entries.push(state as Comparison["observation"]["entries"][number]);
      if (state.kind === "directory") continue;
      if (state.kind === "missing" || (state.kind === "blocked" && missing.length > 0)) {
        missing.push(current);
        continue;
      }
      blockers.push({ code: "path-collision", path: current, expected: "directory", actual: state.kind,
        message: "Preserve the existing path and resolve this structure conflict before applying the library integration." });
      blocked = true;
      break;
    }
    if (blocked) continue;
    for (const directory of missing.reverse()) {
      if (scheduled.has(directory)) continue;
      scheduled.add(directory);
      plannedOperations.push({ kind: "create-directory", path: directory, automatic: true, libraryIntegrationNodeId: structure.nodeId,
        reason: { code: "library-integration-structure", message: `Create the required ${structure.role} boundary for ${structure.integration}.` } });
    }
  }
}

/** Add only exact generated package contracts supported by the reviewed manifest plan. */
export function authorApplicationExternalPackageContracts(context: PlanContext, comparison: Comparison): void {
  const libraryPlan = comparison.libraryIntegration;
  const transitions = libraryPlan?.transitions;
  if (!libraryPlan || !Array.isArray(transitions)) return;
  const selected = new Set(transitions.filter((entry) => entry.after).flatMap(({ id }) =>
    (libraryIntegrationCatalog.integrations[id]?.packages ?? [])
      .filter((entry) => entry.manifestFields.includes("dependencies")).map((entry) => entry.name)));
  if (!selected.size) return;

  const generated = generatedBrowserPackageContracts(comparison.targetContract.architecture);
  const packagePlans = (libraryPlan.manifests ?? []).flatMap((manifest) => manifest.packages ?? []);
  const declarations = new Map<string, Set<string | null | undefined>>();
  for (const entry of packagePlans) {
    const range = entry.action === "add" ? entry.declaration?.range
      : entry.action === "preserve" && entry.declarations?.length === 1 ? entry.declarations[0].range : null;
    const versions = declarations.get(entry.name) ?? new Set<string | null | undefined>();
    versions.add(range);
    declarations.set(entry.name, versions);
  }
  const target = context.target;
  let externalPackages = target.externalPackages;
  for (const name of selected) {
    const desired = generated[name];
    if (!desired) continue;
    const plannedVersions = [...(declarations.get(name) ?? [])];
    const plannedVersion = plannedVersions.length === 1 ? plannedVersions[0] : null;
    if (plannedVersion !== desired.version) {
      context.task("external-package-version-review", `externalPackages.${name}`,
        `The selected integration plans ${JSON.stringify(plannedVersion ?? "no exact version")} for ${name}; review its installed version before declaring generated browser capabilities for ${desired.version}.`);
      continue;
    }

    externalPackages ??= {};
    const current = externalPackages[name];
    if (!current) {
      externalPackages[name] = structuredClone(desired) as typeof current;
      continue;
    }
    if (current.version !== desired.version) {
      context.task("external-package-contract-review", `externalPackages.${name}`,
        `The existing ${name} capability declaration uses version ${current.version}, while the reviewed package plan requires ${desired.version}; preserve the authored declaration and reconcile it with the installed package.`);
      continue;
    }
    for (const [entryPath, entry] of Object.entries(desired.entries)) {
      const authored = current.entries[entryPath];
      if (!authored) current.entries[entryPath] = structuredClone(entry) as typeof authored;
      else if (authored.kind !== entry.kind || JSON.stringify(authored.capabilities) !== JSON.stringify(entry.capabilities)) {
        const entryField = entryPath === "."
          ? `externalPackages.${name}.entries["."]`
          : `externalPackages.${name}.entries.${entryPath}`;
        context.task("external-package-contract-review", entryField,
          `The existing ${name} entry ${entryPath} declares different capabilities; preserve it and review the installed entry contract.`);
      }
    }
  }
  if (externalPackages && externalPackages !== target.externalPackages) target.externalPackages = externalPackages;
}

/** Plan package declarations and import evidence for the selected architectural scope. */
function planManifests(manifests: Map<string, ManifestPlan>, work: ChangeWork, operations: PlanningServices,
libraryBlocker: (code: string, pathName: string | null | undefined, message: string, fields?: object) => unknown) {
  const manifestPlans = [];
  for (const item of [...manifests.values()].sort((left, right) => left.path.localeCompare(right.path))) {
    const next = structuredClone(item.manifest);
    const packagePlans: LibraryIntegrationPlan["manifests"][number]["packages"] = [];
    let changed = false;
    for (const requirement of [...item.packages.values()].sort((left, right) => left.name.localeCompare(right.name))) {
      const declarations = declarationRanges(item.manifest, requirement);
      const invalid = declarations.filter((entry) => entry.unsupportedField || entry.malformed || !supportsMajor(entry.range, requirement.supportedMajor));
      if (invalid.length || declarations.length > 1) {
        const detail = invalid.length
          ? invalid.map((entry) => `${entry.field} has ${JSON.stringify(entry.range)}`).join(", ")
          : declarations.map((entry) => `${entry.field} has ${JSON.stringify(entry.range)}`).join(", ");
        libraryBlocker("dependency-declaration-conflict", item.path,
          `Resolve the existing ${requirement.name} declarations (${detail}) to one runtime declaration restricted to v${requirement.supportedMajor}; the planner will not replace or merge them.`, { package: requirement.name });
        packagePlans.push({ name: requirement.name, requiredBy: [...requirement.requiredBy].sort(), action: "blocked", declarations });
        continue;
      }
      if (declarations.length === 1) {
        packagePlans.push({ name: requirement.name, requiredBy: [...requirement.requiredBy].sort(), action: "preserve", declarations });
        continue;
      }
      const field = requirement.fields.includes("dependencies") ? "dependencies" : requirement.fields[0];
      if (next[field] === undefined) next[field] = {};
      if (!next[field] || typeof next[field] !== "object" || Array.isArray(next[field])) {
        libraryBlocker("dependency-field-conflict", item.path,
          `Set package.json.${field} to an object before adding ${requirement.name}; existing manifest fields are preserved.`, { package: requirement.name });
        packagePlans.push({ name: requirement.name, requiredBy: [...requirement.requiredBy].sort(), action: "blocked", declarations: [] });
        continue;
      }
      next[field][requirement.name] = requirement.version;
      changed = true;
      packagePlans.push({ name: requirement.name, requiredBy: [...requirement.requiredBy].sort(), action: "add",
        declaration: { field, range: requirement.version } });
    }
    if (changed) {
      const contents = `${JSON.stringify(next, null, 2)}\n`;
      work.operations.push({ kind: "update-file", path: item.path, contents, automatic: true,
        sourceFingerprint: operations.contentFingerprint(item.source), contentFingerprint: operations.contentFingerprint(contents),
        reason: { code: "library-package-declarations", message: "Add only missing, catalog-supported runtime package declarations; preserve compatible ranges and all other manifest fields." } });
    }
    manifestPlans.push({ path: item.path, packages: packagePlans, update: changed });
  }
  return manifestPlans;
}

function ensureManifest(root: string, observation: Comparison["observation"], operations: PlanningServices, manifests: Map<string, ManifestPlan>,
  libraryBlocker: (code: string, pathName: string | null | undefined, message: string, fields?: object) => unknown,
  feature: string | null, packageDefinition: LibraryIntegrationPackage, fromDirectory: string, action: string) {
    let located;
    try {
      located = operations.findNearestPackageManifest(root, fromDirectory);
    } catch (error) {
      libraryBlocker("unsafe-package-manifest", fromDirectory, (error instanceof Error ? error.message : String(error)));
      return null;
    }
    for (const candidate of located.candidates) observation.entries.push(candidate as Comparison["observation"]["entries"][number]);
    if (!located.path) {
      libraryBlocker("package-manifest-missing", fromDirectory,
        `Create a valid package.json in the integration scope before adding ${packageDefinition.name}; planning will preserve the remaining application fields.`);
      return null;
    }
    let current;
    try {
      current = manifestAt(root, located.path, operations);
    } catch (error) {
      libraryBlocker("package-manifest-invalid", located.path, (error instanceof Error ? error.message : String(error)));
      return null;
    }
    const item = manifests.get(located.path) ?? { path: located.path, source: current.source, manifest: current.value, packages: new Map<string, Requirement>() };
    const requirement = item.packages.get(packageDefinition.name) ?? {
      name: packageDefinition.name,
      version: packageDefinition.version,
      supportedMajor: packageDefinition.supportedMajor,
      requiredBy: new Set<string>(),
      fields: packageDefinition.manifestFields,
      action,
      declarations: [],
    };
    requirement.requiredBy.add(feature ?? "repository");
    item.packages.set(packageDefinition.name, requirement);
    manifests.set(located.path, item);
    return { item, requirement };
  }

export function planLibraryIntegration({ root, config, proposed, comparison, work, operations }: { root: string; config: LibraryContext; proposed: LibraryContext; comparison: Comparison; work: ChangeWork; operations: PlanningServices }): LibraryIntegrationPlan | null {
  const { change, observation } = comparison;
  // Library lifecycle work belongs to an explicit library selection or a new
  // feature that selects an integration. Ordinary API/layout changes must not
  // re-open setup tasks for an integration that was already part of the seed.
  if (!new Set(["configure-library", "configure-state", "add-feature"]).has(change.kind)) return null;
  const beforeReference = referenceFor(config.architecture, config.paths, change.feature);
  const afterReference = referenceFor(proposed.architecture, proposed.paths, change.feature);
  const selectedScope = change.scope?.kind === "repository" ? "repository" : "feature";
  // A feature being added has no pre-existing integration wiring, even when
  // its choices inherit an active template selection.
  const beforeIntegrations = change.kind === "add-feature"
    ? []
    : resolveLibraryIntegrations(beforeReference).filter((entry) => entry.scope === selectedScope);
  const afterIntegrations = resolveLibraryIntegrations(afterReference).filter((entry) => entry.scope === selectedScope);
  const integrationIds = new Set([...beforeIntegrations, ...afterIntegrations].map((entry) => entry.id));
  const relevant = [...integrationIds].map((id) => libraryIntegrationCatalog.integrations[id] ? { ...libraryIntegrationCatalog.integrations[id], id } : null)
    .filter((entry): entry is Integration => !!entry && (change.kind !== "configure-state" || ["client-state", "ui-state", "workflow-state", "global-state"].includes(entry.module)));
  if (!relevant.length) return null;
  const relevantPackages = new Set(relevant.flatMap((entry) => entry.packages.map((item) => item.name)));

  const beforeNames = beforeIntegrations.map((entry) => entry.id).sort();
  const afterNames = afterIntegrations.map((entry) => entry.id).sort();
  const transitions = relevant.map((definition) => ({ id: definition.id, decision: definition.decision, value: definition.value,
    before: beforeIntegrations.some((entry) => entry.id === definition.id), after: afterIntegrations.some((entry) => entry.id === definition.id) }));
  const beforeStructures = relevant.filter((entry) => beforeNames.includes(entry.id)).flatMap((entry) => integrationNodes(entry, beforeReference));
  const afterStructures = relevant.filter((entry) => afterNames.includes(entry.id)).flatMap((entry) => integrationNodes(entry, afterReference));
  addStructureOperations(root, afterStructures, work.operations, work.blockers, observation, operations);

  // The new feature may inherit every choice and therefore have no explicit
  // architecture.features entry yet. Include its proposed reference in the
  // same inventory used for existing features and runtime checks.
  const inventoryArchitecture = change.kind === "add-feature"
    ? { ...proposed.architecture, features: { ...proposed.architecture.features, [change.feature!]: proposed.architecture.features?.[change.feature!] ?? {} } }
    : proposed.architecture;
  const integrationInventory = operations.repositoryLibraryIntegrations({ root, architecture: inventoryArchitecture, paths: proposed.paths,
    respectGitignore: proposed.respectGitignore, ignores: proposed.ignores });
  const featureNamesAfter = [...new Set(integrationInventory.flatMap((entry) => entry.activeFeatures))].sort();
  const activeById = new Map<string, { feature: string | null; reference: ReferenceArchitecture; integration: Integration }[]>();
  for (const name of featureNamesAfter) {
    const reference = referenceFor(proposed.architecture, proposed.paths, name);
    for (const integration of resolveLibraryIntegrations(reference)) {
      if (integration.scope !== "feature") continue;
      if (!integration.packages.some((entry) => relevantPackages.has(entry.name))) continue;
      const entries = activeById.get(integration.id) ?? [];
      entries.push({ feature: name, reference, integration });
      activeById.set(integration.id, entries);
    }
  }
  for (const state of integrationInventory.filter((entry) => entry.repositoryActive)) {
    const integration = state.integration;
    if (!integration.packages.some((entry) => relevantPackages.has(entry.name))) continue;
    activeById.set(integration.id, [{ feature: null, reference: afterReference, integration }]);
  }

  const manifests = new Map<string, ManifestPlan>();
  const libraryBlocker = (code: string, pathName: string | null | undefined, message: string, fields: object = {}) => work.blockers.push({ code, path: pathName!, message, ...fields });


  for (const [integrationId, active] of activeById) {
    const definition = libraryIntegrationCatalog.integrations[integrationId];
    for (const { feature, reference, integration } of active) {
      for (const packageDefinition of definition.packages) {
        const repositoryNodes = repositoryPackageNodes(packageDefinition, reference.nodes);
        if (packageDefinition.repositoryNodes.length && repositoryNodes.length === 0) {
          libraryBlocker("integration-manifest-scope-missing", feature,
            `The ${integration.id} catalog package ${packageDefinition.name} requires a declared repository node and role for its package manifest scope.`,
            { package: packageDefinition.name, nodes: packageDefinition.repositoryNodes });
        }
        for (const fromDirectory of packageManifestDirectories(packageDefinition, reference.nodes, proposed.paths.features, feature, operations)) {
          ensureManifest(root, observation, operations, manifests, libraryBlocker, feature, packageDefinition, fromDirectory, "required");
        }
      }
    }
  }

  const manifestPlans = planManifests(manifests, work, operations, libraryBlocker);

  const imports = [];
  const addTask = <T extends ChangeTask>(task: T) => {
    work.tasks.push(task);
    work.requiresWork = true;
  };
  for (const integration of relevant) {
    const integrationId = integration.id;
    const integrationImports = scanImports(root, config, integration, observation, operations)
      .map((entry) => ({ ...entry, integration: integrationId }));
    imports.push(...integrationImports);
    const beforeActive = beforeNames.includes(integrationId);
    const afterActive = afterNames.includes(integrationId);
    const newlyActive = afterActive && !beforeActive;
    if (newlyActive) {
      const providerNodes = afterStructures.filter((entry) => entry.integration === integrationId && entry.owner === "repository");
      for (const node of providerNodes) {
        addTask({ code: "wire-library-provider", path: node.path!, nodeId: node.nodeId, integration: integrationId, automatic: false,
          message: `Connect ${integration.label} to the existing application composition at ${node.path}; preserve its current order and lifecycle, then verify it serves the intended modules.` });
      }
      for (const node of afterStructures.filter((entry) => entry.integration === integrationId && entry.kind === "file" && entry.presence === "required")) {
        const state = operations.observeChangePath(root, node.path!);
        observation.entries.push(state as Comparison["observation"]["entries"][number]);
        if (state.kind === "missing") addTask({ code: "create-library-source", path: node.path!, nodeId: node.nodeId, integration: integrationId, automatic: false,
          message: `Implement the required ${integration.label} source at ${node.path} according to the existing contracts; preserve runtime behavior and import direction.` });
      }
      for (const review of integration.review ?? []) addTask({ code: "review-library-semantics", automatic: false,
        integration: integrationId, message: review });
      addTask({ code: "verify-library-runtime", integration: integrationId, automatic: false,
        message: `Add behavioral coverage for ${integration.label} that addresses the lifecycle and guarantees listed in its catalog review.` });
    }
    if (beforeActive && !afterActive) {
      const remaining = new Set([...activeById.values()].flat().filter((entry) =>
        entry.integration.packages.some((item) => integration.packages.some((own) => own.name === item.name))).map((entry) => entry.feature ?? "repository"));
      const affectedImports = integrationImports.filter((reference) => {
        if (reference.ownerFeature && reference.ownerFeature !== change.feature && remaining.has(reference.ownerFeature)) return false;
        // One package can implement multiple independent state owners. Imports
        // within a retained owner's resolved boundary are not removal work.
        const retained = [...activeById.values()].flat().some((entry) => {
          if (entry.feature !== reference.ownerFeature || entry.integration.id === integrationId ||
              !entry.integration.packages.some((item) => item.name === reference.package)) return false;
          const node = resolveLibraryIntegrationNode(entry.reference.nodes, reference.path);
          return node?.module === entry.integration.module;
        });
        return !retained;
      });
      for (const reference of affectedImports) {
        addTask({ code: "migrate-library-import", path: reference.path, specifier: reference.specifier, package: reference.package,
          feature: reference.ownerFeature, integration: integrationId, automatic: false,
          message: `Migrate this ${integration.label} import as part of the library change. Follow its catalog review items and verify the behavior affected by this file.` });
      }
      if (!affectedImports.length) addTask({ code: "review-library-removal", integration: integrationId, automatic: false,
        message: `Review application wiring and behavior described by the ${integration.label} catalog before completing its removal; source files and package declarations are retained.` });
      if (remaining.size) {
        addTask({ code: "retain-shared-library-dependencies", integration: integrationId, automatic: false,
          features: [...remaining].sort(), message: `Keep ${integration.label} package declarations required by the remaining active owners: ${[...remaining].sort().join(", ")}.` });
      } else {
        addTask({ code: "review-library-dependencies", integration: integrationId, automatic: false,
          message: `Review the ${integration.label} package declarations after all imports and application wiring are migrated. They remain in place until an owner confirms no source still uses them.` });
      }
      for (const boundary of comparison.boundaries.filter((entry) => entry.before && !entry.after && entry.before.module === integration.module)) {
        const node = boundary.before!;
        const state = operations.observeChangePath(root, node.path);
        observation.entries.push(state as Comparison["observation"]["entries"][number]);
        if (state.kind !== "missing") addTask({ code: "retire-library-structure", path: node.path, nodeId: node.nodeId, integration: integrationId, automatic: false,
          message: `Move or remove owned ${integration.label} code from ${node.path} after its callers are migrated; existing files are preserved.` });
      }
    }
  }

  const existingRequirements = [];
  const requirementKeys = new Set<string>();
  for (const integration of relevant.filter((entry) => beforeNames.includes(entry.id) && !afterNames.includes(entry.id))) {
    for (const packageDefinition of integration.packages) {
      const directories = packageManifestDirectories(packageDefinition, beforeReference.nodes, config.paths.features, change.feature, operations);
      for (const fromDirectory of directories) {
        let lookup;
        try { lookup = operations.findNearestPackageManifest(root, fromDirectory); }
        catch (error) {
          libraryBlocker("unsafe-package-manifest", fromDirectory, (error instanceof Error ? error.message : String(error)));
          continue;
        }
        for (const candidate of lookup.candidates) observation.entries.push(candidate as Comparison["observation"]["entries"][number]);
        if (!lookup.path) continue;
        try {
          const { value } = manifestAt(root, lookup.path, operations);
          const declarations = declarationRanges(value, packageDefinition);
          const key = `${lookup.path}:${packageDefinition.name}`;
          if (!declarations.length || requirementKeys.has(key)) continue;
          requirementKeys.add(key);
          const requiredBy = [...new Set([...activeById.values()].flat().filter(({ feature, reference, integration: active }) => {
            const activePackage = active.packages.find((entry) => entry.name === packageDefinition.name);
            return activePackage && packageManifestDirectories(activePackage, reference.nodes, proposed.paths.features, feature, operations).some((directory) => {
              try { return operations.findNearestPackageManifest(root, directory).path === lookup.path; }
              catch { return false; }
            });
          }).map(({ feature }) => feature ?? "repository"))].sort();
          existingRequirements.push({ path: lookup.path, name: packageDefinition.name, declarations, requiredBy });
        } catch (error) {
          libraryBlocker("package-manifest-invalid", lookup.path, (error instanceof Error ? error.message : String(error)));
        }
      }
    }
  }

  observation.entries = [...new Map<string, Comparison["observation"]["entries"][number]>(observation.entries.map((entry) => [entry.path, entry])).values()].sort((left, right) => left.path.localeCompare(right.path));
  observation.limitations = [...new Map(observation.limitations.map((entry) => [JSON.stringify(entry), entry])).values()];
  return {
    apiVersion: "monoatlas.library-change/v1",
    transitions,
    before: beforeNames,
    after: afterNames,
    requiredStructures: { before: beforeStructures, after: afterStructures },
    manifests: manifestPlans,
    existingRequirements,
    imports,
  };
}
