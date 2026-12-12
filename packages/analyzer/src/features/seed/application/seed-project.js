import { applicationCatalog, normalizeApplications, resolveApplicationPaths } from "#src/features/architecture/domain/applications.js";
import { canonicalJson } from "#src/features/architecture/domain/canonical-json.js";
import { normalizeClientTesting } from "#src/features/architecture/domain/client-testing.js";
import { validateDeclarations } from "#src/features/architecture/domain/declaration-validation.js";
import { materializeArchitecture } from "#src/features/architecture/domain/explicit-architecture.js";
import { resolveLibraryIntegrations } from "#src/features/architecture/domain/library-integrations.js";
import { authorOwnerArchitecture, ownerArchitectureSchemas, projectOwnerArchitecture, projectRepositoryArchitecture } from "#src/features/architecture/domain/owner-architecture-config.js";
import { createReferenceArchitecture, normalizeArchitecture } from "#src/features/architecture/domain/reference.js";
import { normalizeSeedSelection, mapping, featureName } from "#src/features/architecture/domain/scaffolding.js";
import { seedContentFingerprint, seedDataFingerprint } from "#src/features/architecture/domain/seed-fingerprint.js";
import { normalizeSeedRuntime } from "#src/features/architecture/domain/seed-runtime.js";
import { getSeedExampleAvailability, selectActiveSeedSelection } from "#src/features/architecture/domain/seed-selection.js";

/**
 * @typedef {object} SeedOperations
 * @property {function(): string} getSeedCatalogFingerprint Fingerprint of the shipped catalogs and templates.
 * @property {function(object, object): object} getArchitectureSeedPlan Render a resolved feature plan.
 * @property {function(object, object[]): object} createSeedTooling Render technical files from the design.
 * @property {function(object, object[], object[], object): object} createSeedRuntime Render the selected React integrations.
 * @property {function(object, object[]): object} composeRepositorySeed Compose the owner into the repository projection.
 */

const lexical = (left, right) => left < right ? -1 : left > right ? 1 : 0;
const seedDesignVersion = "monoatlas.seed-design/v2";
const historicalSeedDesignVersion = "monoatlas.seed-design/v1";
const isAuthoredReactArchitecture = (value) => value !== null && typeof value === "object" && !Array.isArray(value) &&
  value.profile === "feature-layered" && Object.hasOwn(value, "version") && Object.hasOwn(value, "blueprint") &&
  Object.hasOwn(value, "layers") && Object.hasOwn(value, "extensions") && Object.hasOwn(value, "decisions") &&
  Object.hasOwn(value, "features");

function normalizePaths(value = {}, applications) {
  mapping(value, "paths", ["packages"]);
  const packages = value.packages === undefined ? null : value.packages;
  if (packages !== null && (typeof packages !== "string" || !packages || /[\\:*?{}\u005B\u005D]/.test(packages) ||
      packages.split("/").some((part) => !part || part === "." || part === ".."))) {
    throw new TypeError("paths.packages must be a normalized repository-relative path.");
  }
  return resolveApplicationPaths(applications, { packages });
}

function sourceProjection(design, { getArchitectureSeedPlan }) {
  const references = design.featureNames.map((name) => createReferenceArchitecture({
    architecture: design.architecture, paths: design.paths, featureName: name,
  }));
  const entries = new Map();
  for (const reference of references) {
    const selection = selectActiveSeedSelection(reference, design.selection);
    const plan = getArchitectureSeedPlan(reference, {
      includeRoots: ["packages", "tests"].filter((role) => design.paths[role] !== null), selection,
    });
    for (const entry of plan.entries) {
      const previous = entries.get(entry.path);
      if (previous && (previous.kind !== entry.kind || previous.content !== entry.content)) throw new TypeError(`Feature projections conflict at "${entry.path}".`);
      if (!previous) entries.set(entry.path, { ...entry, technical: false });
      else if (entry.required && !previous.required) entries.set(entry.path, { ...previous, required: true, presence: "required",
        provenance: [...previous.provenance, ...entry.provenance] });
    }
  }
  return { references, entries: [...entries.values()] };
}

/**
 * A portable, closed data contract; it cannot carry code or shell commands.
 * @param {object} [options]
 * @param {SeedOperations} operations
 */
export function createSeedDesign(options = {}, operations) {
  const { getSeedCatalogFingerprint } = operations;
  mapping(options, "seed design options", ["architecture", "applications", "paths", "featureNames", "selection", "runtime"]);
  const canonicalOwner = isAuthoredReactArchitecture(options.architecture)
    ? projectOwnerArchitecture("react-client", options.architecture) : null;
  const architectureInput = canonicalOwner?.architecture ?? options.architecture;
  const transport = canonicalOwner?.transport;
  const featureNames = options.featureNames === undefined
    ? architectureInput?.features ? Object.keys(architectureInput.features) : ["example"] : options.featureNames;
  if (!Array.isArray(featureNames)) throw new TypeError("featureNames must be an array of feature identifiers.");
  const names = featureNames.map((name) => featureName(name, "featureNames[]")).sort(lexical);
  if (new Set(names).size !== names.length) throw new TypeError("featureNames contains duplicate instances.");
  const selection = normalizeSeedSelection(options.selection);
  for (const selected of [...selection.excluded, ...selection.examples]) {
    if (selected.owner !== "repository" && !names.includes(selected.owner)) throw new TypeError(`Selection owner "${selected.owner}" is not a selected feature.`);
  }
  const declared = normalizeApplications(options.applications ?? {
    [applicationCatalog.defaultId]: { kind: "react-client", root: applicationCatalog.defaultRoot },
  });
  const applications = Object.fromEntries(Object.entries(declared).map(([id, entry]) =>
    [id, { ...entry, testing: entry.testing === null ? null : normalizeClientTesting(entry.testing) }]));
  const design = {
    apiVersion: historicalSeedDesignVersion, catalogFingerprint: getSeedCatalogFingerprint(),
    architecture: JSON.parse(canonicalJson(normalizeArchitecture(architectureInput === undefined ? {} : architectureInput))), applications, paths: normalizePaths(options.paths, applications),
    featureNames: names, selection, runtime: normalizeSeedRuntime(options.runtime),
  };
  if (!design.architecture) throw new TypeError("A seed design requires a feature-layered architecture mapping.");
  const projection = sourceProjection(design, operations);
  for (const reference of projection.references) {
    resolveLibraryIntegrations(reference);
    const owner = reference.nodes.find((node) => node.role === "feature")?.owner;
    for (const example of selection.examples.filter((entry) => entry.owner === owner)) {
      const availability = getSeedExampleAvailability(example.id, reference);
      if (!availability.available) throw new TypeError(availability.reasons.join(" "));
    }
  }
  const nodes = projection.references.flatMap((reference) => reference.nodes);
  const excludedNodes = selection.excluded.map((entry) => nodes.find((node) => node.nodeId === entry.nodeId && node.owner === entry.owner));
  design.selection = { ...selection, excluded: selection.excluded.filter((entry, index) =>
    !excludedNodes.some((parent, parentIndex) => parentIndex !== index && parent?.owner === entry.owner &&
      excludedNodes[index]?.path.startsWith(`${parent.path}/`))) };
  return { apiVersion: seedDesignVersion, catalogFingerprint: design.catalogFingerprint,
    architecture: authorOwnerArchitecture("react-client", materializeArchitecture(design.architecture, { featureNames: design.featureNames }), transport), applications: design.applications,
    paths: design.paths, selection: design.selection };
}

function seedOptions(input, getSeedCatalogFingerprint) {
  const required = ["apiVersion", "catalogFingerprint", "architecture", "applications", "paths", "selection"];
  if (input?.apiVersion === historicalSeedDesignVersion) required.push("featureNames", "runtime");
  mapping(input, "seed design", required);
  for (const key of required) {
    if (!Object.hasOwn(input, key)) throw new TypeError(`Seed design requires "${key}". Export the complete design again.`);
  }
  if (input.apiVersion === historicalSeedDesignVersion) {
    return { architecture: input.architecture, applications: input.applications, paths: { packages: input.paths?.packages },
      featureNames: input.featureNames, selection: input.selection, runtime: input.runtime };
  }
  if (input.apiVersion !== seedDesignVersion) throw new TypeError(`Expected ${seedDesignVersion}. Export a new seed design.`);
  if (input.catalogFingerprint !== getSeedCatalogFingerprint()) throw new TypeError("Seed catalog/templates changed. Export a design using the installed MonoAtlas version.");
  const issues = validateDeclarations(ownerArchitectureSchemas["react-client"], input.architecture);
  if (issues.length) throw new TypeError(`Invalid seed architecture ${issues[0].field}: ${issues[0].message}`);
  return { architecture: input.architecture, applications: input.applications, paths: { packages: input.paths?.packages },
    featureNames: Object.keys(input.architecture.features), selection: input.selection, runtime: "react-vite" };
}

/**
 * Render the exact filesystem projection before either previewing or writing it.
 * @param {object} input
 * @param {SeedOperations} operations
 */
export function createSeedProject(input, operations, { compose = true, connectedInventory = false, allowEmptyFeatures = false } = {}) {
  const { getSeedCatalogFingerprint, createSeedRuntime, createSeedTooling, composeRepositorySeed } = operations;
  const options = seedOptions(input, getSeedCatalogFingerprint);
  if (input.catalogFingerprint !== getSeedCatalogFingerprint()) throw new TypeError("Seed catalog/templates changed. Export a design using the installed MonoAtlas version.");
  const design = createSeedDesign(options, operations);
  if (design.architecture.decisions.transport) {
    throw new TypeError("The standalone React seed renderer does not implement application transport. Use a repository or system design with an API owner.");
  }
  if (!allowEmptyFeatures && design.architecture.features && Object.keys(design.architecture.features).length === 0) {
    throw new TypeError("A rendered React seed project requires at least one declared feature.");
  }
  if (canonicalJson(input.paths) !== canonicalJson(design.paths)) throw new TypeError("Seed paths are a derived application projection. Export the design again instead of editing source, features or tests independently.");
  const profileDesign = { ...design, architecture: projectOwnerArchitecture("react-client", design.architecture).architecture,
    featureNames: Object.keys(design.architecture.features), runtime: "react-vite" };
  const source = sourceProjection(profileDesign, operations);
  const seedTooling = createSeedTooling(profileDesign, source.entries);
  const runtime = createSeedRuntime(profileDesign, source.references, source.entries, seedTooling, connectedInventory);
  const byPath = new Map([...source.entries, ...runtime.entries].map((entry) => [entry.path, entry]));
  const declared = new Map(source.references.flatMap((reference) => reference.nodes).map((node) => [node.path, node]));
  const technicalNode = (name, kind) => ({
    path: name, nodeId: `tooling.${name}`, owner: "repository", kind, contentKind: "structural",
    technical: true, role: "tooling", description: "MonoAtlas configuration or tooling for this project.",
    presence: "optional", required: false, open: false, allowFiles: false, coverage: "guidance",
    rules: [], provenance: [], reason: { code: "tooling", message: "MonoAtlas configuration or analysis tooling for the new repository." },
  });
  for (const [name, content] of Object.entries(runtime.tooling)) {
    if (byPath.has(name)) throw new TypeError(`Seed tooling conflicts with a source path: ${name}.`);
    byPath.set(name, { ...technicalNode(name, "file"), templateId: "seed.tooling", templateVersion: 1,
      ...runtime.toolingMetadata?.[name], content });
  }
  for (const entry of [...byPath.values()]) {
    const parts = entry.path.split("/");
    for (let index = 1; index < parts.length; index += 1) {
      const parent = parts.slice(0, index).join("/");
      if (byPath.get(parent)?.kind === "file") throw new TypeError(`Seed path is both a file and a directory: ${parent}.`);
      if (!byPath.has(parent)) byPath.set(parent, { ...technicalNode(parent, "directory"), role: "directory", ...declared.get(parent),
        contentKind: "structural", technical: entry.technical,
        ...(!entry.technical && !declared.has(parent) ? { description: "Parent directory for the selected project paths.",
          reason: { code: "parent-directory", message: "Parent directory for the selected project paths." } } : {}),
      });
    }
  }
  for (const entry of byPath.values()) {
    if (entry.path.endsWith("/.gitkeep") && [...byPath.keys()].some((name) =>
      name !== entry.path && name.startsWith(entry.path.slice(0, -".gitkeep".length)))) byPath.delete(entry.path);
  }
  const ownerEntries = [...byPath.values()].map((entry) => entry.kind === "file"
    ? { ...entry, contentFingerprint: seedContentFingerprint(entry.content) } : entry)
    .sort((left, right) => left.path.split("/").length - right.path.split("/").length || lexical(left.path, right.path));
  if (!compose) return { apiVersion: "monoatlas.seed-project/v1", design, architecture: design.architecture,
    references: source.references, entries: ownerEntries, fingerprint: seedDataFingerprint(ownerEntries) };
  if (typeof composeRepositorySeed !== "function") throw new TypeError("Seed project operations require composeRepositorySeed.");
  const configuration = projectRepositoryArchitecture(JSON.parse(runtime.tooling[".monoatlas/config.yaml"]));
  const [[id, application]] = Object.entries(design.applications);
  const projection = composeRepositorySeed({ config: configuration, owners: [{ kind: "application", id, workspaceId: id,
    root: application.root, profile: "react-client", entries: ownerEntries }] });
  return { apiVersion: "monoatlas.seed-project/v1", design, architecture: design.architecture,
    references: source.references, entries: projection.entries, fingerprint: projection.fingerprint };
}
