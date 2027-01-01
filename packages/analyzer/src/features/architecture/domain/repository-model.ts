import { expandArchitectureDefaults, hasArchitectureVersion, isArchitectureDefaultsConfig } from "#src/features/architecture/domain/architecture-defaults.js";
import { validateDeclarations } from "#src/features/architecture/domain/declaration-validation.js";
import { validateExplicitArchitecture } from "#src/features/architecture/domain/explicit-architecture.js";
import { validateExternalPackageContracts } from "#src/features/architecture/domain/external-package-contract.js";
import { authoredConfigurationPath, hasAuthoredArchitecture, migrateAuthoredRepositoryConfiguration, projectRepositoryArchitecture, validateAuthoredArchitecture } from "#src/features/architecture/domain/owner-architecture-config.js";
import { resolvePackageRoles } from "#src/features/architecture/domain/package-contract.js";
import { layerPathForValidation, matchPackageLayer, packageFeatureAt, packageFeatureIssue, packageFeatureRoot, packageLayersOverlap } from "#src/features/architecture/domain/package-layers.js";
import { portableArchitectureIssue } from "#src/features/architecture/domain/portable-architecture.js";
import catalog from "#src/features/architecture/domain/repository-model-catalog.json" with { type: "json" };
import { repositoryModelConfigSchema } from "#src/features/architecture/domain/repository-model-schema.js";
import type { RepositoryLocation, RepositoryModel, RepositoryModelConfig, RepositoryModelIssue, RepositoryOwner, RepositoryScope, RepositoryWorkspace, ResolvedRepositoryApplication, ServerArchitectureConfig } from "#src/features/architecture/domain/repository-model.types.js";
import { validateRepositoryToolingValues } from "#src/features/architecture/domain/repository-tooling-validation.js";
import type { ValidatedTooling } from "#src/features/architecture/domain/repository-tooling-validation.types.js";
import { seedDataFingerprint } from "#src/features/architecture/domain/seed-fingerprint.js";
import { validateServerArchitecture, resolveServerLocation } from "#src/features/architecture/domain/server-architecture.js";
import { validateRepositorySystemConfig } from "#src/features/architecture/domain/system-model.js";
import { validateTestingSystemConfig } from "#src/features/architecture/domain/testing-system.js";
import { resolveUiPolicyDeclarations } from "#src/features/architecture/domain/ui-policy-resolution.js";

type RepositoryCatalog = { readonly version: 1; readonly profiles: Readonly<Record<string, { readonly version: 1; readonly label: string; readonly support: "architecture" | "contract-only"; readonly unitKind: "feature" | "module"; readonly directories: Readonly<Record<string, string>>; readonly roles: Readonly<Record<string, string>> }>> };
export const repositoryModelCatalog = catalog as RepositoryCatalog;
const inside = (parent: string, child: string) => parent === "." || parent === child || child.startsWith(`${parent}/`);
const workspacePath = (root: string, relative: string) => root === "." ? relative : `${root}/${relative}`;
const repositoryPath = (value: unknown): value is string => value === "." || typeof value === "string" && value.length > 0 && !/[\\:*?{}\u005B\u005D]/.test(value) && value.split("/").every((part) => part && part !== "." && part !== "..");
const normalizedPath = (value: unknown) => repositoryPath(value) && value !== "." &&
  value.split("/").every((part) => part && part !== "." && part !== ".." && !part.startsWith(".") && !["node_modules", "dist", "coverage"].includes(part));

function isRepositoryMetadataWorkspace(config: RepositoryModelConfig, id: string, workspace: RepositoryWorkspace) {
  if (workspace.root !== ".monoatlas" || workspace.manifest !== ".monoatlas/package.json") return false;
  const owners = (["applications", "packages", "technical", "unmanaged"] as const).flatMap((kind) =>
    Object.values<{ workspaceId: string }>(config[kind] ?? {}).filter((entry) => entry.workspaceId === id).map(() => kind));
  return owners.length === 1 && owners[0] === "unmanaged";
}

export class RepositoryModelError extends TypeError {
  readonly issues: readonly RepositoryModelIssue[];
  constructor(issues: readonly RepositoryModelIssue[]) {
    super(`Invalid repository model:\n${issues.map(({ field, message }) => `- ${field}: ${message}`).join("\n")}`);
    this.name = "RepositoryModelError";
    this.issues = issues;
  }
}

function missingClientProfile(field: string): RepositoryModelIssue {
  return { field, code: "missing-profile", message: "React client must explicitly declare its complete feature-layered architecture.",
    hint: "Declare the complete architecture contract for this client.", relatedFields: [] };
}

function validateAndProject(config: unknown): { issues: readonly RepositoryModelIssue[]; projected?: RepositoryModelConfig } {
  const authored = hasAuthoredArchitecture(config);
  const defaults = isArchitectureDefaultsConfig(config);
  if (!authored && !defaults && hasArchitectureVersion(config)) {
    return { issues: [{ field: "architectureVersion", code: "unsupported-version", message: "Expected architecture version 2, 3 or 4." }] };
  }
  const expanded = defaults ? expandArchitectureDefaults(config) : undefined;
  if (expanded && !expanded.expanded) return { issues: expanded.issues };
  if (authored) {
    const issues = validateAuthoredArchitecture(config);
    if (issues.length) {
      const missing = new Set(Object.entries(config.applications ?? {})
        .filter(([, app]) => app?.profile?.id === "react-client" && app.architecture === null)
        .map(([id]) => `applications.${id}.architecture`));
      return { issues: [...issues.filter(({ field }) => !missing.has(field)), ...Array.from(missing, missingClientProfile)] };
    }
  }
  const full = expanded?.expanded ?? (authored ? migrateAuthoredRepositoryConfiguration(config) : undefined);
  const projected = full ? projectRepositoryArchitecture(full) : config;
  const issues = validateProfileConfig(projected);
  if (issues.length) return { issues: full ? issues.map(({ field, relatedFields, ...issue }) => ({
    ...issue, field: authoredConfigurationPath(field.split(".")).join("."),
    ...(relatedFields === undefined ? {} : { relatedFields: relatedFields.map((related) => authoredConfigurationPath(related.split(".")).join(".")) }),
  })) : issues };
  try { resolveUiPolicyDeclarations(buildRepositoryModel(projected as RepositoryModelConfig)); }
  catch (error) { return { issues: [{ field: "architecture", code: "invalid-ui-policy", message: error instanceof Error ? error.message : String(error) }] }; }
  return { issues: [], projected: projected as RepositoryModelConfig };
}

export function validateRepositoryModelConfig(config: unknown): readonly RepositoryModelIssue[] {
  return validateAndProject(config).issues;
}

/** Validate public configuration before supplying its isolated profile projections to a consumer. */
export function readRepositoryConfiguration(config: unknown): RepositoryModelConfig {
  const { issues, projected } = validateAndProject(config);
  if (!projected) throw new RepositoryModelError(issues);
  return structuredClone(projected);
}

/** Pure validation. No defaults, discovery, filesystem access or writes. */
function validateProfileConfig(input: unknown): readonly RepositoryModelIssue[] {
  const structuralIssues = validateDeclarations(repositoryModelConfigSchema, input);
  if (structuralIssues.length) return structuralIssues;
  const config = input as RepositoryModelConfig & { tooling: ValidatedTooling };
  const issues: RepositoryModelIssue[] = [];
  const issue = (field: string, code: string, message: string, relatedFields: string[] = []) => issues.push({ field, code, message, relatedFields,
    hint: "Correct the declarations at their owning workspace/application; configuration readers never infer or rewrite them." });
  const workspaces = Object.entries(config.workspaces);
  function validateWorkspaces() {
    for (const [id, workspace] of workspaces) {
    const metadataWorkspace = isRepositoryMetadataWorkspace(config, id, workspace);
    if (workspace.root !== "." && !normalizedPath(workspace.root) && !metadataWorkspace) issue(`workspaces.${id}.root`, "invalid-path", "Use a normalized repository-relative workspace directory or . for an explicitly owned root workspace.");
    const technical = Object.values(config.technical ?? {}).some((entry) => entry.workspaceId === id);
    if (technical ? workspace.manifest !== null : (!normalizedPath(workspace.manifest) && !metadataWorkspace) || workspace.manifest !== workspacePath(workspace.root, "package.json")) {
      issue(`workspaces.${id}.manifest`, "invalid-manifest", technical
        ? "A technical owner must declare manifest: null; its native toolchain does not require an npm manifest."
        : "The workspace manifest must be package.json directly inside its declared root.");
    }
    for (const [index, entry] of (workspace.toolingEntries ?? []).entries()) {
      const field = `workspaces.${id}.toolingEntries.${index}`;
      if (!normalizedPath(entry) || !/\.(?:[cm]?[jt]s|[jt]sx)$/.test(entry) || /\.d\.[cm]?ts$/.test(entry)) {
        issue(field, "invalid-path", "Declare a concrete workspace-relative JavaScript or TypeScript tooling source file.");
        continue;
      }
      const file = workspacePath(workspace.root, entry);
      const nested = workspaces.find(([, other]) => other.root !== workspace.root &&
        inside(workspace.root, other.root) && inside(other.root, file));
      if (nested) issue(field, "tooling-entry-owner-mismatch", "Declare tooling entries in their owning workspace.", [`workspaces.${nested[0]}.root`]);
    }
    }
    for (let index = 0; index < workspaces.length; index += 1) for (const [otherId, other] of workspaces.slice(index + 1)) {
      const [id, workspace] = workspaces[index];
      if (workspace.root.toLocaleLowerCase("en-US") === other.root.toLocaleLowerCase("en-US")) issue(`workspaces.${id}.root`, "overlapping-roots", `Workspace roots conflict: ${workspace.root} and ${other.root}.`, [`workspaces.${otherId}.root`]);
      if (workspace.manifest !== null && workspace.manifest === other.manifest) issue(`workspaces.${id}.manifest`, "duplicate-manifest", `Manifest is already declared by workspace ${otherId}.`, [`workspaces.${otherId}.manifest`]);
    }
  }
  validateWorkspaces();
  const assignments = new Map<string, string>();
  for (const kind of ["applications", "packages", "technical", "unmanaged"] as const) for (const [id, entry] of Object.entries<{ workspaceId: string }>(config[kind] ?? {})) {
    const field = `${kind}.${id}.workspaceId`;
    if (!Object.hasOwn(config.workspaces, entry.workspaceId)) issue(field, "unknown-workspace", `Unknown workspace ${entry.workspaceId}.`);
    if (assignments.has(entry.workspaceId)) issue(field, "duplicate-owner", `Workspace ${entry.workspaceId} has more than one owner.`, [assignments.get(entry.workspaceId)!]);
    assignments.set(entry.workspaceId, field);
  }
  for (const [id] of workspaces) if (!assignments.has(id)) issue(`workspaces.${id}`, "unassigned-workspace", "Assign this workspace to an application, package, technical owner, or an explicit unmanaged declaration.");
  function validateApplications() {
    for (const [id, app] of Object.entries(config.applications)) {
    const field = `applications.${id}`;
    validateApplicationTransport(app, field);
    if (app.profile.id === "node-server") {
      issues.push(...validateServerArchitecture(app.architecture as ServerArchitectureConfig, app.units).map((entry) => ({ ...entry, field: `${field}.${entry.field}` })));
      const server = app.architecture as ServerArchitectureConfig | null;
      const { fastify, logging, schedule, workers } = server ?? {};
      const runtimeEntries = [fastify?.entry?.file, logging?.bootstrap, schedule?.bootstrap?.file, workers?.bootstrap?.file];
      const toolingEntries = config.workspaces[app.workspaceId]?.toolingEntries ?? [];
      for (const [index, entry] of toolingEntries.entries()) if (runtimeEntries.includes(entry)) {
        issue(`workspaces.${app.workspaceId}.toolingEntries.${index}`, "runtime-tooling-entry",
          "A runtime entry declared by the application cannot also be declared as tooling-only.");
      }
      if (app.testing !== null && (app.testing.runner !== "node-test" || app.testing.environment !== "node")) {
        issue(`${field}.testing`, "incompatible-testing", "Server testing requires an explicit node-test runner and Node environment.");
      }
      if (app.testing?.runner === "node-test") for (const [index, pattern] of app.testing.files.entries()) {
        if (!server?.directories?.tests || !pattern.startsWith(`${server.directories.tests}/`) || /[\\:]/.test(pattern) ||
            pattern.split("/").some((part) => !part || part === "." || part === "..")) {
          issue(`${field}.testing.files.${index}`, "invalid-test-path", "Server test patterns must stay under the declared application test root.");
        }
      }
      if (app.scaffolding !== null) issue(`${field}.scaffolding`, "inactive-declaration", "Server generation is represented by the complete server seed design; scaffolding remains null.");
      const jwtKey = server?.fastify?.options.jwt?.secretEnv;
      const key = jwtKey && config.system?.environment.keys[jwtKey];
      if (key && key.classification !== "secret") {
        issue(`${field}.architecture.fastify.options.jwt.secretEnv`, "jwt-secret-classification",
          "Choose an environment key classified as secret.", [`system.environment.keys.${jwtKey}.classification`]);
      }
    } else {
      if (app.testing?.runner === "node-test") issue(`${field}.testing`, "incompatible-testing", "React client requires the client testing contract.");
      if (app.architecture === null) issues.push(missingClientProfile(`${field}.architecture`));
      else if (app.architecture.profile !== "feature-layered") issue(`${field}.architecture.profile`, "incompatible-profile", "React client requires the feature-layered profile.");
      else {
        issues.push(...validateExplicitArchitecture(app.architecture, { featureNames: app.units }).map((entry) => ({ ...entry, field: `${field}.${entry.field}` })));
        for (const name of Object.keys(app.architecture.features)) if (!app.units.includes(name)) issue(`${field}.architecture.features.${name}`, "unknown-unit", "Architecture choices must belong to a declared business unit in this application.");
      }
    }
    }
  }
  function validateApplicationTransport(app: RepositoryModelConfig["applications"][string], field: string) {
    if (!app.transport) return;
    const { api, mode } = app.transport;
    const apiArchitecture = config.applications[api]?.architecture;
    const apiHttp = apiArchitecture?.profile === "module-layered" ? apiArchitecture.fastify : undefined;
    if (app.profile.id !== "react-client") issue(`${field}.transport`, "invalid-transport-owner", "Client transport belongs to a react-client application.");
    else if (config.applications[api]?.profile.id !== "node-server" || !apiHttp) {
      issue(`${field}.transport.api`, "transport-http-required", "Choose a node-server application with HTTP enabled.", [`applications.${api}.architecture.fastify`]);
    } else if (mode === "cors" && !apiHttp.options.cors) {
      issue(`${field}.transport.mode`, "transport-cors-required", "Enable CORS on the selected API to use direct client transport.", [`applications.${api}.architecture.fastify.options.cors`]);
    }
  }
  validateApplications();
  const names = new Map<string, string>();
  function validatePackages() {
    for (const [id, pkg] of Object.entries(config.packages)) {
    const field = `packages.${id}`;
    if (names.has(pkg.name)) issue(`${field}.name`, "duplicate-package-name", `Package name ${pkg.name} is already declared.`, [names.get(pkg.name)!]);
    names.set(pkg.name, `${field}.name`);
    const featureIssue = packageFeatureIssue(pkg.policy);
    if (featureIssue) issue(`${field}.policy.features`, "invalid-package-features", featureIssue);
    if (pkg.policy.portable) {
      const problem = portableArchitectureIssue(pkg.policy.portable, "package", pkg.policy.layout);
      if (problem) issue(`${field}.policy.portable`, "invalid-portable-architecture", problem);
      if (!pkg.policy.enabled) issue(`${field}.policy.portable`, "disabled-portable-scope",
        "Enable package policy before declaring portable architecture choices.");
      if (packageFeatureRoot(pkg.policy.layers)) issue(`${field}.policy.portable`, "conflicting-portable-scope",
        "Feature-layered packages must declare portable choices on each feature that owns the repeated layers.");
    }
    for (const [featureName, feature] of Object.entries(pkg.policy.features ?? {})) {
      if (!feature.portable) continue;
      if (!pkg.policy.enabled) issue(`${field}.policy.features.${featureName}.portable`, "disabled-portable-scope",
        "Enable package policy before declaring portable architecture choices.");
      if (!packageFeatureRoot(pkg.policy.layers)) issue(`${field}.policy.features.${featureName}.portable`, "conflicting-portable-scope",
        "Declare portable choices at package scope when the package has one shared layer set.");
      const problem = portableArchitectureIssue(feature.portable, "package", "feature-layered");
      if (problem) issue(`${field}.policy.features.${featureName}.portable`, "invalid-portable-architecture", problem);
    }
    const sharedLayers = pkg.policy.sharedLayers;
    if (sharedLayers) {
      const entries = Object.entries(sharedLayers).filter((entry): entry is [string, string] => typeof entry[1] === "string");
      for (const [role, path] of entries) {
        if (!normalizedPath(path)) issue(`${field}.policy.sharedLayers.${role}`, "invalid-path", "Shared layer paths must remain inside their package workspace.");
        for (const [otherRole, layerPath] of Object.entries(pkg.policy.layers)) {
          if (packageLayersOverlap(path, layerPath)) issue(`${field}.policy.sharedLayers.${role}`, "overlapping-roles",
            `Shared role ${role} overlaps package role ${otherRole}.`, [`${field}.policy.layers.${otherRole}`]);
        }
      }
      for (let index = 0; index < entries.length; index += 1) for (const [otherRole, otherPath] of entries.slice(index + 1)) {
        const [role, path] = entries[index];
        if (packageLayersOverlap(path, otherPath)) issue(`${field}.policy.sharedLayers.${role}`, "overlapping-roles",
          `Shared roles ${role} and ${otherRole} overlap.`, [`${field}.policy.sharedLayers.${otherRole}`]);
      }
    }
    const layers = Object.entries(pkg.policy.layers);
    for (const [role, path] of layers) if (!normalizedPath(layerPathForValidation(path, pkg.policy.layout))) issue(`${field}.policy.layers.${role}`, "invalid-path", "Layer paths must remain inside their package workspace.");
    for (let index = 0; index < layers.length; index += 1) for (const [otherRole, otherPath] of layers.slice(index + 1)) {
      const [role, path] = layers[index];
      if (packageLayersOverlap(path, otherPath)) issue(`${field}.policy.layers.${role}`, "overlapping-roles", `Package roles ${role} and ${otherRole} overlap.`, [`${field}.policy.layers.${otherRole}`]);
    }
    for (const [index, path] of pkg.policy.sourceEntrypoints.entries()) if (!normalizedPath(path)) issue(`${field}.policy.sourceEntrypoints.${index}`, "invalid-path", "Source entrypoints must remain inside their package workspace.");
    if (pkg.contract) {
      for (const [subpath, entry] of Object.entries(pkg.contract.entries)) {
        const entryField = `${field}.contract.entries.${subpath}`;
        if (subpath !== "." && (!subpath.startsWith("./") || !repositoryPath(subpath.slice(2)))) {
          issue(entryField, "invalid-subpath", "Use an exact public subpath such as . or ./browser, without traversal or wildcard segments.");
        }
        if (!normalizedPath(entry.source)) issue(`${entryField}.source`, "invalid-path", "Entry sources must stay inside their package workspace.");
        if (entry.capabilities.some((capability) => !pkg.capabilities.includes(capability))) {
          issue(`${entryField}.capabilities`, "undeclared-capability", "Entry capabilities must be included in the package capabilities.");
        }
        if (["contracts", "pure"].includes(pkg.contract.kind) && entry.kind === "runtime" &&
            (!entry.capabilities.includes("browser") || !entry.capabilities.includes("node"))) {
          issue(`${entryField}.capabilities`, "portable-entry-required", "Pure and contracts runtime entries must declare both browser and node hosts.");
        }
        if (entry.kind === "tooling" && !entry.capabilities.includes("tooling")) {
          issue(`${entryField}.capabilities`, "tooling-capability-required", "A tooling entry must explicitly declare the tooling capability.");
        }
        if (entry.kind === "runtime" && !entry.capabilities.some((capability) => ["browser", "node"].includes(capability))) {
          issue(`${entryField}.capabilities`, "runtime-host-required", "A runtime entry must declare browser or node; use the tooling entry kind for build-time code.");
        }
        if (entry.kind === "runtime" && config.workspaces[pkg.workspaceId]?.toolingEntries?.includes(entry.source)) {
          issue(`${entryField}.source`, "runtime-tooling-entry", "A public runtime entry cannot also be declared as tooling-only.");
        }
      }
    }
    }
  }
  validatePackages();
  if (!["text", "json"].includes(config.tooling.tools.output.format)) issue("tooling.tools.output.format", "invalid-format", "Choose text or json.");
  for (const [field, value] of Object.entries(config.tooling.paths)) {
    if (value !== null && !repositoryPath(value)) issue(`tooling.paths.${field}`, "invalid-path", "Tool paths must stay inside the repository.");
  }
  const toolPaths = [
    ...config.tooling.typescript.projects.map((value, index) => [`typescript.projects.${index}`, value]),
    ["typescript.lintProject", config.tooling.typescript.lintProject],
    ...config.tooling.tools.typecheck.projects.map((value, index) => [`tools.typecheck.projects.${index}`, value]),
    ["tools.knip.config", config.tooling.tools.knip.config],
    ["tools.knip.directory", config.tooling.tools.knip.directory],
  ];
  for (const [field, value] of toolPaths) {
    if (value !== null && !repositoryPath(value)) issue(`tooling.${field}`, "invalid-path", "Executor inputs must be normalized paths inside this repository.");
  }
  issues.push(...validateExternalPackageContracts(config));
  issues.push(...validateRepositorySystemConfig(config));
  issues.push(...validateRepositoryToolingValues(config));
  if (config.testingSystem !== undefined) issues.push(...validateTestingSystemConfig(config.testingSystem, config));
  return issues;
}

/** Identity is independent of root; catalog module is never a business unit ID. */
export function resolveRepositoryModel(declaration: unknown): RepositoryModel {
  return buildRepositoryModel(readRepositoryConfiguration(declaration));
}

function buildRepositoryModel(input: RepositoryModelConfig): RepositoryModel {
  // Preserve the effective source-lint choice and model fingerprint through a
  // legacy profile → authored configuration → resolved model round trip.
  const config = { ...input, packages: Object.fromEntries(Object.entries(input.packages).map(([id, pkg]) => [
    id, { ...pkg, policy: { ...pkg.policy, sourceLint: pkg.policy.sourceLint ?? pkg.policy.enabled } },
  ])) };
  const applications = Object.entries(config.applications).map(([applicationId, app]) => {
    const workspace = config.workspaces[app.workspaceId];
    const profile = repositoryModelCatalog.profiles[app.profile.id];
    const owner: RepositoryOwner = { kind: "application", applicationId, workspaceId: app.workspaceId };
    const directories = app.profile.id === "node-server" ? (app.architecture as ServerArchitectureConfig).directories : profile.directories;
    const paths = Object.fromEntries(Object.entries(directories).map(([key, path]) => [key, workspacePath(workspace.root, path)])) as ResolvedRepositoryApplication["paths"];
    return { ...structuredClone(app), id: applicationId, owner, root: workspace.root, paths,
      support: profile.support, unitKind: profile.unitKind,
      roles: structuredClone(app.architecture?.layers ?? profile.roles),
      units: app.units.map((unitId) => ({ id: unitId, kind: profile.unitKind, path: `${paths.units}/${unitId}`,
        owner: { kind: "business-unit" as const, applicationId, unitId, workspaceId: app.workspaceId } })) };
  });
  const packages = Object.entries(config.packages).map(([packageId, pkg]) => ({ ...structuredClone(pkg), id: packageId,
    root: config.workspaces[pkg.workspaceId].root, owner: { kind: "package" as const, packageId, workspaceId: pkg.workspaceId } }));
  const unmanaged = Object.entries(config.unmanaged).map(([id, value]) => ({ id, ...value, root: config.workspaces[value.workspaceId].root }));
  const technical = Object.entries(config.technical ?? {}).map(([id, value]) => ({ id, ...structuredClone(value),
    root: config.workspaces[value.workspaceId].root, owner: { kind: "technical" as const, technicalId: id, workspaceId: value.workspaceId } }));
  return { apiVersion: "monoatlas.repository-model/v1", catalogVersion: repositoryModelCatalog.version,
    fingerprint: seedDataFingerprint(config), workspaces: structuredClone(config.workspaces), applications, packages, technical, unmanaged,
    ...(config.testingSystem === undefined ? {} : { testingSystem: structuredClone(config.testingSystem) }),
    tooling: structuredClone(config.tooling), ...(config.system === undefined ? {} : { system: structuredClone(config.system) }),
    ...(config.externalPackages === undefined ? {} : { externalPackages: structuredClone(config.externalPackages) }),
    analysis: { status: "not-run" } };
}

/** A path outside declared boundaries stays unmanaged, regardless of its directory name. */
export function resolveRepositoryOwner(model: RepositoryModel, path: string): RepositoryLocation {
  if (model?.apiVersion !== "monoatlas.repository-model/v1") throw new RepositoryModelError([{ field: "apiVersion", code: "unsupported-version", message: "Expected monoatlas.repository-model/v1." }]);
  if (model.catalogVersion !== catalog.version) throw new RepositoryModelError([{ field: "catalogVersion", code: "unsupported-version", message: `Repository reports require catalogVersion ${catalog.version}.` }]);
  if (!repositoryPath(path)) throw new TypeError("Inspection path must be normalized and repository-relative.");
  const owningWorkspaceId = Object.entries(model.workspaces)
    .filter(([, workspace]) => inside(workspace.root, path))
    .sort(([, left], [, right]) => (right.root === "." ? 0 : right.root.length) - (left.root === "." ? 0 : left.root.length))[0]?.[0];
  for (const app of model.applications) if (app.workspaceId === owningWorkspaceId) {
    const unit = app.units.find((entry) => inside(entry.path, path));
    const role = app.profile.id === "node-server" ? resolveServerLocation(app as ResolvedRepositoryApplication & { architecture: ServerArchitectureConfig }, path).role :
      unit ? Object.entries(app.roles).find(([, directory]) => inside(`${unit.path}/${directory}`, path))?.[0] ?? null : null;
    return { status: app.support === "contract-only" ? "contract-only" : "declared", owner: unit?.owner ?? app.owner,
      scope: unit ? { kind: "business-unit", applicationId: app.id, unitId: unit.id } : { kind: "application", applicationId: app.id },
      applicationId: app.id, packageId: null, unitId: unit?.id ?? null, role, path: unit?.path ?? app.root };
  }
  for (const pkg of model.packages) if (pkg.workspaceId === owningWorkspaceId) {
    // auto requires observed directories in R2/R3; a file's name cannot establish a role.
    const relative = pkg.root === "." ? path : path.slice(pkg.root.length + 1);
    const role = matchPackageLayer(Object.entries(pkg.observedRoles ?? resolvePackageRoles(pkg)), relative)?.role ?? null;
    const feature = packageFeatureAt(pkg.policy, relative);
    const scope: RepositoryScope = { kind: "package", packageId: pkg.id, ...(feature ? { feature } : {}) };
    return { status: "declared", owner: pkg.owner, scope, applicationId: null, packageId: pkg.id, unitId: null, role,
      path: feature ? workspacePath(pkg.root, `${packageFeatureRoot(pkg.policy.layers)}/${feature}`) : pkg.root };
  }
  for (const entry of model.technical ?? []) if (entry.workspaceId === owningWorkspaceId) {
    return { status: "declared", owner: entry.owner, scope: { kind: "technical", technicalId: entry.id },
      applicationId: null, packageId: null, technicalId: entry.id, unitId: null, role: null, path: entry.root };
  }
  const unmanaged = model.unmanaged.find((entry) => entry.workspaceId === owningWorkspaceId);
  return { status: path === "." ? "repository" : "unmanaged", owner: path === "." ? { kind: "repository" } : null,
    scope: { kind: "repository" }, applicationId: null, packageId: null, unitId: null, role: null, path: unmanaged?.root ?? path,
    ...(unmanaged ? { workspaceId: unmanaged.workspaceId, reason: unmanaged.reason } : {}) };
}
