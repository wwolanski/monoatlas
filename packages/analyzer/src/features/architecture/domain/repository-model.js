import { validateDeclarations } from "#src/features/architecture/domain/declaration-validation.js";
import { validateExplicitArchitecture } from "#src/features/architecture/domain/explicit-architecture.js";
import { validateExternalPackageContracts } from "#src/features/architecture/domain/external-package-contract.js";
import { authoredConfigurationPath, hasAuthoredArchitecture, projectRepositoryArchitecture, validateAuthoredArchitecture } from "#src/features/architecture/domain/owner-architecture-config.js";
import { resolvePackageRoles } from "#src/features/architecture/domain/package-contract.js";
import { layerPathForValidation, matchPackageLayer, packageFeatureAt, packageFeatureIssue, packageFeatureRoot, packageLayersOverlap } from "#src/features/architecture/domain/package-layers.js";
import catalog from "#src/features/architecture/domain/repository-model-catalog.json" with { type: "json" };
import { repositoryModelConfigSchema } from "#src/features/architecture/domain/repository-model-schema.js";
import { validateRepositoryToolingValues } from "#src/features/architecture/domain/repository-tooling-validation.js";
import { seedDataFingerprint } from "#src/features/architecture/domain/seed-fingerprint.js";
import { validateServerArchitecture, resolveServerLocation } from "#src/features/architecture/domain/server-architecture.js";
import { validateRepositorySystemConfig } from "#src/features/architecture/domain/system-model.js";
import { validateTestingSystemConfig } from "#src/features/architecture/domain/testing-system.js";

export const repositoryModelCatalog = catalog;
const inside = (parent, child) => parent === "." || parent === child || child.startsWith(`${parent}/`);
const workspacePath = (root, relative) => root === "." ? relative : `${root}/${relative}`;
const repositoryPath = (value) => value === "." || typeof value === "string" && value.length > 0 && !/[\\:*?{}\u005B\u005D]/.test(value) && value.split("/").every((part) => part && part !== "." && part !== "..");
const normalizedPath = (value) => repositoryPath(value) && value !== "." &&
  value.split("/").every((part) => part && part !== "." && part !== ".." && !part.startsWith(".") && !["node_modules", "dist", "coverage"].includes(part));

function isRepositoryMetadataWorkspace(config, id, workspace) {
  if (workspace.root !== ".monoatlas" || workspace.manifest !== ".monoatlas/package.json") return false;
  const owners = ["applications", "packages", "technical", "unmanaged"].flatMap((kind) =>
    Object.values(config[kind] ?? {}).filter((entry) => entry.workspaceId === id).map(() => kind));
  return owners.length === 1 && owners[0] === "unmanaged";
}

export class RepositoryModelError extends TypeError {
  constructor(issues) {
    super(`Invalid repository model:\n${issues.map(({ field, message }) => `- ${field}: ${message}`).join("\n")}`);
    this.name = "RepositoryModelError";
    this.issues = issues;
  }
}

export function validateRepositoryModelConfig(config) {
  if (!hasAuthoredArchitecture(config)) return validateProfileConfig(config);
  const issues = validateAuthoredArchitecture(config);
  if (issues.length) return issues;
  return validateProfileConfig(projectRepositoryArchitecture(config)).map(({ field, relatedFields, ...issue }) => ({
    ...issue, field: authoredConfigurationPath(field.split(".")).join("."),
    ...(relatedFields === undefined ? {} : { relatedFields: relatedFields.map((related) => authoredConfigurationPath(related.split(".")).join(".")) }),
  }));
}

/** Validate public configuration before supplying its isolated profile projections to a consumer. */
export function readRepositoryConfiguration(config) {
  const issues = validateRepositoryModelConfig(config);
  if (issues.length) throw new RepositoryModelError(issues);
  return structuredClone(hasAuthoredArchitecture(config) ? projectRepositoryArchitecture(config) : config);
}

/** Pure validation. No defaults, discovery, filesystem access or writes. */
function validateProfileConfig(config) {
  const structuralIssues = validateDeclarations(repositoryModelConfigSchema, config);
  if (structuralIssues.length) return structuralIssues;
  const issues = [];
  const issue = (field, code, message, relatedFields = []) => issues.push({ field, code, message, relatedFields,
    hint: "Correct the declarations at their owning workspace/application; configuration readers never infer or rewrite them." });
  const workspaces = Object.entries(config.workspaces);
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
  const assignments = new Map();
  for (const kind of ["applications", "packages", "technical", "unmanaged"]) for (const [id, entry] of Object.entries(config[kind] ?? {})) {
    const field = `${kind}.${id}.workspaceId`;
    if (!Object.hasOwn(config.workspaces, entry.workspaceId)) issue(field, "unknown-workspace", `Unknown workspace ${entry.workspaceId}.`);
    if (assignments.has(entry.workspaceId)) issue(field, "duplicate-owner", `Workspace ${entry.workspaceId} has more than one owner.`, [assignments.get(entry.workspaceId)]);
    assignments.set(entry.workspaceId, field);
  }
  for (const [id] of workspaces) if (!assignments.has(id)) issue(`workspaces.${id}`, "unassigned-workspace", "Assign this workspace to an application, package, technical owner, or an explicit unmanaged declaration.");
  for (const [id, app] of Object.entries(config.applications)) {
    const field = `applications.${id}`;
    if (app.transport) {
      const { api, mode } = app.transport;
      const apiHttp = config.applications[api]?.architecture?.fastify;
      if (app.profile.id !== "react-client") issue(`${field}.transport`, "invalid-transport-owner", "Client transport belongs to a react-client application.");
      else if (config.applications[api]?.profile.id !== "node-server" || !apiHttp) {
        issue(`${field}.transport.api`, "transport-http-required", "Choose a node-server application with HTTP enabled.", [`applications.${api}.architecture.fastify`]);
      } else if (mode === "cors" && !apiHttp.options.cors) {
        issue(`${field}.transport.mode`, "transport-cors-required", "Enable CORS on the selected API to use direct client transport.", [`applications.${api}.architecture.fastify.options.cors`]);
      }
    }
    if (app.profile.id === "node-server") {
      issues.push(...validateServerArchitecture(app.architecture, app.units).map((entry) => ({ ...entry, field: `${field}.${entry.field}` })));
      const { fastify, logging, schedule, workers } = app.architecture ?? {};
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
        if (!app.architecture?.directories?.tests || !pattern.startsWith(`${app.architecture.directories.tests}/`) || /[\\:]/.test(pattern) ||
            pattern.split("/").some((part) => !part || part === "." || part === "..")) {
          issue(`${field}.testing.files.${index}`, "invalid-test-path", "Server test patterns must stay under the declared application test root.");
        }
      }
      if (app.scaffolding !== null) issue(`${field}.scaffolding`, "inactive-declaration", "Server generation is represented by the complete server seed design; scaffolding remains null.");
      const jwtKey = app.architecture?.fastify?.options.jwt?.secretEnv;
      const key = jwtKey && config.system?.environment.keys[jwtKey];
      if (key && key.classification !== "secret") {
        issue(`${field}.architecture.fastify.options.jwt.secretEnv`, "jwt-secret-classification",
          "Choose an environment key classified as secret.", [`system.environment.keys.${jwtKey}.classification`]);
      }
    } else {
      if (app.testing?.runner === "node-test") issue(`${field}.testing`, "incompatible-testing", "React client requires the client testing contract.");
      if (app.architecture === null) issue(`${field}.architecture`, "missing-profile", "React client must explicitly declare its complete feature-layered architecture.");
      else if (app.architecture.profile !== "feature-layered") issue(`${field}.architecture.profile`, "incompatible-profile", "React client requires the feature-layered profile.");
      else {
        issues.push(...validateExplicitArchitecture(app.architecture, { featureNames: app.units }).map((entry) => ({ ...entry, field: `${field}.${entry.field}` })));
        for (const name of Object.keys(app.architecture.features)) if (!app.units.includes(name)) issue(`${field}.architecture.features.${name}`, "unknown-unit", "Architecture choices must belong to a declared business unit in this application.");
      }
    }
  }
  const names = new Map();
  for (const [id, pkg] of Object.entries(config.packages)) {
    const field = `packages.${id}`;
    if (names.has(pkg.name)) issue(`${field}.name`, "duplicate-package-name", `Package name ${pkg.name} is already declared.`, [names.get(pkg.name)]);
    names.set(pkg.name, `${field}.name`);
    const featureIssue = packageFeatureIssue(pkg.policy);
    if (featureIssue) issue(`${field}.policy.features`, "invalid-package-features", featureIssue);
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
export function resolveRepositoryModel(declaration) {
  const issues = validateRepositoryModelConfig(declaration);
  if (issues.length) throw new RepositoryModelError(issues);
  const config = hasAuthoredArchitecture(declaration) ? projectRepositoryArchitecture(declaration) : declaration;
  const applications = Object.entries(config.applications).map(([applicationId, app]) => {
    const workspace = config.workspaces[app.workspaceId];
    const profile = catalog.profiles[app.profile.id];
    const owner = { kind: "application", applicationId, workspaceId: app.workspaceId };
    const directories = app.profile.id === "node-server" ? app.architecture.directories : profile.directories;
    const paths = Object.fromEntries(Object.entries(directories).map(([key, path]) => [key, workspacePath(workspace.root, path)]));
    return { ...structuredClone(app), id: applicationId, owner, root: workspace.root, paths,
      support: profile.support, unitKind: profile.unitKind,
      roles: structuredClone(app.architecture?.layers ?? profile.roles),
      units: app.units.map((unitId) => ({ id: unitId, kind: profile.unitKind, path: `${paths.units}/${unitId}`,
        owner: { kind: "business-unit", applicationId, unitId, workspaceId: app.workspaceId } })) };
  });
  const packages = Object.entries(config.packages).map(([packageId, pkg]) => ({ ...structuredClone(pkg), id: packageId,
    root: config.workspaces[pkg.workspaceId].root, owner: { kind: "package", packageId, workspaceId: pkg.workspaceId } }));
  const unmanaged = Object.entries(config.unmanaged).map(([id, value]) => ({ id, ...value, root: config.workspaces[value.workspaceId].root }));
  const technical = Object.entries(config.technical ?? {}).map(([id, value]) => ({ id, ...structuredClone(value),
    root: config.workspaces[value.workspaceId].root, owner: { kind: "technical", technicalId: id, workspaceId: value.workspaceId } }));
  return { apiVersion: "monoatlas.repository-model/v1", catalogVersion: catalog.version,
    fingerprint: seedDataFingerprint(config), workspaces: structuredClone(config.workspaces), applications, packages, technical, unmanaged,
    ...(config.testingSystem === undefined ? {} : { testingSystem: structuredClone(config.testingSystem) }),
    tooling: structuredClone(config.tooling), ...(config.system === undefined ? {} : { system: structuredClone(config.system) }),
    ...(config.externalPackages === undefined ? {} : { externalPackages: structuredClone(config.externalPackages) }),
    analysis: { status: "not-run" } };
}

/** A path outside declared boundaries stays unmanaged, regardless of its directory name. */
export function resolveRepositoryOwner(model, path) {
  if (model?.apiVersion !== "monoatlas.repository-model/v1") throw new RepositoryModelError([{ field: "apiVersion", code: "unsupported-version", message: "Expected monoatlas.repository-model/v1." }]);
  if (model.catalogVersion !== catalog.version) throw new RepositoryModelError([{ field: "catalogVersion", code: "unsupported-version", message: `Repository reports require catalogVersion ${catalog.version}.` }]);
  if (!repositoryPath(path)) throw new TypeError("Inspection path must be normalized and repository-relative.");
  const owningWorkspaceId = Object.entries(model.workspaces)
    .filter(([, workspace]) => inside(workspace.root, path))
    .sort(([, left], [, right]) => (right.root === "." ? 0 : right.root.length) - (left.root === "." ? 0 : left.root.length))[0]?.[0];
  for (const app of model.applications) if (app.workspaceId === owningWorkspaceId) {
    const unit = app.units.find((entry) => inside(entry.path, path));
    const role = app.profile.id === "node-server" ? resolveServerLocation(app, path).role :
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
    const scope = { kind: "package", packageId: pkg.id, ...(feature ? { feature } : {}) };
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
