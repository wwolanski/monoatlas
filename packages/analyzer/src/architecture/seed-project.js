import runtimeCatalog from "#src/architecture/seed-runtime-catalog.json" with { type: "json" };
import testingCatalog from "#src/architecture/client-testing-catalog.json" with { type: "json" };
import { normalizeClientTesting } from "#src/architecture/client-testing.js";
import { applicationCatalog, normalizeApplications, resolveApplicationPaths } from "#src/architecture/applications.js";
import { libraryIntegrationCatalog, resolveLibraryIntegrations } from "#src/architecture/library-integrations.js";
import { createSeedRuntime, normalizeSeedRuntime } from "#src/architecture/seed-runtime.js";
import catalog from "#src/architecture/decision-catalog.json" with { type: "json" };
import skeleton from "#src/architecture/decision-skeleton.json" with { type: "json" };
import templates from "#src/architecture/seed-templates.json" with { type: "json" };
import { createReferenceArchitecture, normalizeArchitecture } from "#src/architecture/reference.js";
import { getArchitectureSeedPlan } from "#src/architecture/seed-plan.js";
import { getSeedExclusionReason, getSeedExampleAvailability, selectActiveSeedSelection } from "#src/architecture/seed-selection.js";
import { seedContentFingerprint, seedDataFingerprint } from "#src/architecture/seed-fingerprint.js";
import { createSeedTooling } from "#src/architecture/seed-tooling.js";
import { canonicalJson } from "#src/architecture/canonical-json.js";
import { assertFeatureName } from "#src/architecture/feature-name.js";

const lexical = (left, right) => left < right ? -1 : left > right ? 1 : 0;

function mapping(value, field, keys) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError(`${field} must be a mapping.`);
  for (const key of Object.keys(value)) if (!keys.includes(key)) throw new TypeError(`${field} has unknown field "${key}".`);
}

function featureName(value, field) {
  return assertFeatureName(value, `${field} must be a single feature name; reserved names are not allowed.`);
}

function authoredNodes() {
  return [...skeleton, ...Object.values(catalog.sharedNodes ?? {}), ...Object.values(catalog.extensions).flatMap((entry) => entry.nodes),
    ...Object.entries(catalog.decisions).flatMap(([id, entry]) => Object.values(entry.options)
      .flatMap((option) => option.nodes.map((node) => ({ ...node, provenance: [{ kind: "decision", id }] })))),
    ...Object.values(catalog.examples ?? {}).flatMap((entry) => entry.nodes)];
}

/** Validate the persisted selection without inventing filesystem or library defaults. */
export function normalizeSeedSelection(value = {}) {
  mapping(value, "selection", ["starters", "excluded", "examples"]);
  if (value.starters !== undefined && typeof value.starters !== "boolean") throw new TypeError("selection.starters must be a boolean.");
  return { starters: value.starters ?? true, ...Object.fromEntries(["excluded", "examples"].map((group) => {
    const entries = value[group] === undefined ? [] : value[group];
    if (!Array.isArray(entries)) throw new TypeError(`selection.${group} must be an array.`);
    const seen = new Set();
    const idKey = group === "excluded" ? "nodeId" : "id";
    return [group, entries.map((entry) => {
      mapping(entry, `selection.${group}[]`, [idKey, "owner"]);
      if (typeof entry[idKey] !== "string" || !/^[a-z][a-z0-9.-]*$/.test(entry[idKey])) throw new TypeError(`selection.${group} requires a catalog ${idKey}.`);
      if (entry.owner !== "repository") featureName(entry.owner, `selection.${group}.owner`);
      if (group === "examples" && entry.owner === "repository") throw new TypeError("Examples need a feature owner.");
      if (group === "excluded") {
        const nodes = authoredNodes().filter((node) => node.nodeId === entry.nodeId);
        if (!nodes.length) throw new TypeError(`Unknown seed node "${entry.nodeId}".`);
        if (!nodes.some((node) => (node.owner === "repository") === (entry.owner === "repository"))) throw new TypeError(`Invalid owner for seed node "${entry.nodeId}".`);
        for (const node of nodes) {
          const reason = getSeedExclusionReason(node);
          if (reason) throw new TypeError(reason);
        }
      } else if (!Object.hasOwn(catalog.examples ?? {}, entry.id)) throw new TypeError(`Unknown seed example "${entry.id}".`);
      const key = `${entry.owner}:${entry[idKey]}`;
      if (seen.has(key)) throw new TypeError(`Duplicate selection.${group} entry: ${key}.`);
      seen.add(key);
      return { [idKey]: entry[idKey], owner: entry.owner };
    }).sort((left, right) => lexical(`${left.owner}:${left[idKey]}`, `${right.owner}:${right[idKey]}`))];
  })) };
}

export function normalizeScaffolding(value = { version: 1 }) {
  mapping(value, "scaffolding", ["version", "selection", "runtime"]);
  if (value.version !== 1) throw new TypeError("scaffolding.version must be 1.");
  return { version: 1, selection: normalizeSeedSelection(value.selection), runtime: normalizeSeedRuntime(value.runtime) };
}

function normalizePaths(value = {}, applications) {
  mapping(value, "paths", ["packages"]);
  const packages = value.packages === undefined ? null : value.packages;
  if (packages !== null && (typeof packages !== "string" || !packages || /[\\:*?{}\u005B\u005D]/.test(packages) ||
      packages.split("/").some((part) => !part || part === "." || part === ".."))) {
    throw new TypeError("paths.packages must be a normalized repository-relative path.");
  }
  return resolveApplicationPaths(applications, { packages });
}

function sourceProjection(design) {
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

export function getSeedCatalogFingerprint() {
  return seedDataFingerprint({ catalog, skeleton, templates, runtimeCatalog, libraryIntegrationCatalog, testingCatalog, applicationCatalog, toolingVersion: 10 });
}

/** A portable, closed data contract; it cannot carry code or shell commands. */
export function createSeedDesign(options = {}) {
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
  const projection = sourceProjection(design);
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

/** Render the exact filesystem projection before either previewing or writing it. */
export function createSeedProject(input) {
  mapping(input, "seed design", ["apiVersion", "catalogFingerprint", "architecture", "applications", "paths", "featureNames", "selection", "runtime"]);
  for (const key of ["apiVersion", "catalogFingerprint", "architecture", "applications", "paths", "featureNames", "selection", "runtime"]) {
    if (!Object.hasOwn(input, key)) throw new TypeError(`Seed design requires "${key}". Export the complete design again.`);
  }
  if (input.apiVersion !== "repoatlas.seed-design/v1") throw new TypeError("Expected repoatlas.seed-design/v1. Export a new seed design.");
  if (input.catalogFingerprint !== getSeedCatalogFingerprint()) throw new TypeError("Seed catalog/templates changed. Export a design using the installed RepoAtlas version.");
  const design = createSeedDesign({ architecture: input.architecture, applications: input.applications, paths: { packages: input.paths?.packages }, featureNames: input.featureNames, selection: input.selection, runtime: input.runtime });
  if (canonicalJson(input.paths) !== canonicalJson(design.paths)) throw new TypeError("Seed paths are a derived application projection. Export the design again instead of editing source, features or tests independently.");
  const source = sourceProjection(design);
  const runtime = createSeedRuntime(design, source.references, source.entries, createSeedTooling(design, source.entries));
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
  const entries = [...byPath.values()].map((entry) => entry.kind === "file"
    ? { ...entry, contentFingerprint: seedContentFingerprint(entry.content) } : entry)
    .sort((left, right) => left.path.split("/").length - right.path.split("/").length || lexical(left.path, right.path));
  return { apiVersion: "repoatlas.seed-project/v1", design, architecture: design.architecture,
    references: source.references, entries, fingerprint: seedDataFingerprint(entries) };
}
