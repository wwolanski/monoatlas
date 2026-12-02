import { applicationCatalog, normalizeApplications, resolveApplicationPaths } from "#src/domain/architecture/applications.js";
import { canonicalJson } from "#src/domain/architecture/canonical-json.js";
import { normalizeClientTesting } from "#src/domain/architecture/client-testing.js";
import { resolveLibraryIntegrations } from "#src/domain/architecture/library-integrations.js";
import { createReferenceArchitecture, normalizeArchitecture } from "#src/domain/architecture/reference.js";
import { normalizeSeedSelection, mapping, featureName } from "#src/domain/architecture/scaffolding.js";
import { seedContentFingerprint, seedDataFingerprint } from "#src/domain/architecture/seed-fingerprint.js";
import { normalizeSeedRuntime } from "#src/domain/architecture/seed-runtime.js";
import { getSeedExampleAvailability, selectActiveSeedSelection } from "#src/domain/architecture/seed-selection.js";

/**
 * @typedef {object} SeedOperations
 * @property {function(): string} getSeedCatalogFingerprint Fingerprint of the shipped catalogs and templates.
 * @property {function(object, object): object} getArchitectureSeedPlan Render a resolved feature plan.
 * @property {function(object, object[]): object} createSeedTooling Render technical files from the design.
 * @property {function(object, object[], object[], object): object} createSeedRuntime Render the selected React integrations.
 * @property {function(object, object[]): object} composeRepositorySeed Compose the owner into the repository projection.
 */

const lexical = (left, right) => left < right ? -1 : left > right ? 1 : 0;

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
  for (const name of Object.keys(options.architecture?.features ?? {})) featureName(name, "architecture.features key");
  const featureNames = options.featureNames === undefined ? ["example"] : options.featureNames;
  if (!Array.isArray(featureNames) || featureNames.length === 0) throw new TypeError("featureNames must contain at least one feature.");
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
    apiVersion: "repoatlas.seed-design/v1", catalogFingerprint: getSeedCatalogFingerprint(),
    architecture: JSON.parse(canonicalJson(normalizeArchitecture(options.architecture === undefined ? {} : options.architecture))), applications, paths: normalizePaths(options.paths, applications),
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
  return design;
}

/**
 * Render the exact filesystem projection before either previewing or writing it.
 * @param {object} input
 * @param {SeedOperations} operations
 */
export function createSeedProject(input, operations, { compose = true, connectedInventory = false } = {}) {
  const { getSeedCatalogFingerprint, createSeedRuntime, createSeedTooling, composeRepositorySeed } = operations;
  mapping(input, "seed design", ["apiVersion", "catalogFingerprint", "architecture", "applications", "paths", "featureNames", "selection", "runtime"]);
  for (const key of ["apiVersion", "catalogFingerprint", "architecture", "applications", "paths", "featureNames", "selection", "runtime"]) {
    if (!Object.hasOwn(input, key)) throw new TypeError(`Seed design requires "${key}". Export the complete design again.`);
  }
  if (input.apiVersion !== "repoatlas.seed-design/v1") throw new TypeError("Expected repoatlas.seed-design/v1. Export a new seed design.");
  if (input.catalogFingerprint !== getSeedCatalogFingerprint()) throw new TypeError("Seed catalog/templates changed. Export a design using the installed RepoAtlas version.");
  const design = createSeedDesign({ architecture: input.architecture, applications: input.applications, paths: { packages: input.paths?.packages }, featureNames: input.featureNames, selection: input.selection, runtime: input.runtime }, operations);
  if (canonicalJson(input.paths) !== canonicalJson(design.paths)) throw new TypeError("Seed paths are a derived application projection. Export the design again instead of editing source, features or tests independently.");
  const source = sourceProjection(design, operations);
  const seedTooling = createSeedTooling(design, source.entries);
  const runtime = createSeedRuntime(design, source.references, source.entries, seedTooling, connectedInventory);
  const byPath = new Map([...source.entries, ...runtime.entries].map((entry) => [entry.path, entry]));
  const declared = new Map(source.references.flatMap((reference) => reference.nodes).map((node) => [node.path, node]));
  const technicalNode = (name, kind) => ({
    path: name, nodeId: `tooling.${name}`, owner: "repository", kind, contentKind: "structural",
    technical: true, role: "tooling", description: "RepoAtlas configuration or tooling for this project.",
    presence: "optional", required: false, open: false, allowFiles: false, coverage: "guidance",
    rules: [], provenance: [], reason: { code: "tooling", message: "RepoAtlas configuration or analysis tooling for the new repository." },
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
  if (!compose) return { apiVersion: "repoatlas.seed-project/v1", design, architecture: design.architecture,
    references: source.references, entries: ownerEntries, fingerprint: seedDataFingerprint(ownerEntries) };
  if (typeof composeRepositorySeed !== "function") throw new TypeError("Seed project operations require composeRepositorySeed.");
  const configuration = JSON.parse(runtime.tooling[".repoatlas/config.yaml"]);
  const [[id, application]] = Object.entries(design.applications);
  const projection = composeRepositorySeed({ config: configuration, owners: [{ kind: "application", id, workspaceId: id,
    root: application.root, profile: "react-client", entries: ownerEntries }] });
  return { apiVersion: "repoatlas.seed-project/v1", design, architecture: design.architecture,
    references: source.references, entries: projection.entries, fingerprint: projection.fingerprint };
}
