import {
  applicationCatalog, authorOwnerArchitecture, createReferenceArchitecture, featureName,
  getSeedExampleAvailability, mapping, materializeArchitecture, normalizeApplications,
  normalizeArchitecture, normalizeClientTesting, normalizeSeedRuntime, normalizeSeedSelection,
  ownerArchitectureSchemas, projectOwnerArchitecture, projectRepositoryArchitecture,
  resolveApplicationPaths, resolveLibraryIntegrations, selectActiveSeedSelection, validateDeclarations,
} from "#src/features/architecture/index.js";
import type {
  Applications, ArchitectureInput, ArchitectureReferenceNode, ArchitectureSeedEntry,
  AuthoredClientArchitecture, AuthoredRepositoryConfig, ExplicitArchitecture,
  NormalizedDecisionArchitecture, SeedDesign, SeedDesignOptions, SeedPaths, SeedProject,
  SeedProjectEntry, SeedRuntime, SeedSelection, UiArchitectureInput,
} from "#src/features/architecture/index.js";
import { canonicalJson, seedContentFingerprint, seedDataFingerprint } from "#src/features/architecture/primitives.js";
import type { SeedProjectOperations, SeedProjectRenderDesign } from "#src/features/seed/application/ports/out/types/seed-project-operations-port.js";

const lexical = (left: string, right: string): number => left < right ? -1 : left > right ? 1 : 0;
const seedDesignVersion = "monoatlas.seed-design/v2";
const historicalSeedDesignVersion = "monoatlas.seed-design/v1";

interface HistoricalSeedDesign {
  readonly apiVersion: typeof historicalSeedDesignVersion;
  readonly catalogFingerprint: string;
  readonly architecture: ArchitectureInput | AuthoredClientArchitecture;
  readonly applications: Applications;
  readonly paths: { readonly packages?: string | null };
  readonly featureNames: readonly string[];
  readonly selection: SeedSelection;
  readonly runtime: SeedRuntime;
}

type SeedProjectInput = SeedDesign | HistoricalSeedDesign;

interface SeedDesignDraft {
  apiVersion: typeof historicalSeedDesignVersion;
  catalogFingerprint: string;
  architecture: NormalizedDecisionArchitecture;
  applications: Applications;
  paths: SeedPaths;
  featureNames: string[];
  selection: SeedSelection;
  runtime: SeedRuntime;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isAuthoredReactArchitecture(value: unknown): value is AuthoredClientArchitecture {
  return isRecord(value) && value.profile === "feature-layered" &&
    Object.hasOwn(value, "version") && Object.hasOwn(value, "blueprint") &&
    Object.hasOwn(value, "layers") && Object.hasOwn(value, "extensions") &&
    Object.hasOwn(value, "decisions") && Object.hasOwn(value, "features");
}

function normalizePaths(value: SeedDesignOptions["paths"] = {}, applications: Applications): SeedPaths {
  mapping(value, "paths", ["packages"]);
  const packages = value.packages === undefined ? null : value.packages;
  if (packages !== null && (typeof packages !== "string" || !packages || /[\\:*?{}\u005B\u005D]/.test(packages) ||
      packages.split("/").some((part) => !part || part === "." || part === ".."))) {
    throw new TypeError("paths.packages must be a normalized repository-relative path.");
  }
  return { ...resolveApplicationPaths(applications, { packages }), packages };
}

interface SeedPlanDesign {
  readonly architecture: SeedProjectRenderDesign["architecture"] | NormalizedDecisionArchitecture;
  readonly paths: SeedPaths;
  readonly featureNames: readonly string[];
  readonly selection: SeedSelection;
}

function sourceProjection(design: SeedPlanDesign, { getArchitectureSeedPlan }: Pick<SeedProjectOperations, "getArchitectureSeedPlan">) {
  const references = design.featureNames.map((name) => createReferenceArchitecture({
    architecture: design.architecture, paths: design.paths, featureName: name,
  }));
  const entries = new Map<string, ArchitectureSeedEntry & { readonly technical: boolean }>();
  for (const reference of references) {
    const selection = selectActiveSeedSelection(reference, design.selection);
    const plan = getArchitectureSeedPlan(reference, {
      includeRoots: (["packages", "tests"] as const).filter((role) => design.paths[role] !== null), selection,
    });
    for (const entry of plan.entries) {
      const previous = entries.get(entry.path);
      if (previous && (previous.kind !== entry.kind || previous.content !== entry.content)) {
        throw new TypeError(`Feature projections conflict at "${entry.path}".`);
      }
      if (!previous) entries.set(entry.path, { ...entry, technical: false });
      else if (entry.required && !previous.required) {
        entries.set(entry.path, { ...previous, required: true, presence: "required",
          provenance: [...previous.provenance, ...entry.provenance] });
      }
    }
  }
  return { references, entries: [...entries.values()] };
}

function jsonClone<T>(value: T): T {
  return JSON.parse(canonicalJson(value)) as T;
}

/**
 * Create the portable, closed seed design. It contains declarations only and cannot carry code or shell commands.
 */
export function createSeedDesign(options: SeedDesignOptions = {}, operations: Pick<SeedProjectOperations, "getSeedCatalogFingerprint" | "getArchitectureSeedPlan">): SeedDesign {
  const { getSeedCatalogFingerprint } = operations;
  const rawOptions: unknown = options;
  mapping(rawOptions, "seed design options", ["architecture", "applications", "paths", "featureNames", "selection", "runtime"]);

  let transport: { readonly api: string; readonly mode: "proxy" | "cors" } | undefined;
  let architectureInput: ArchitectureInput | UiArchitectureInput | ExplicitArchitecture | undefined;
  if (isAuthoredReactArchitecture(options.architecture)) {
    const canonicalOwner = projectOwnerArchitecture("react-client", options.architecture);
    architectureInput = canonicalOwner.architecture;
    transport = canonicalOwner.transport;
  } else {
    architectureInput = options.architecture;
  }
  const featureNames = options.featureNames === undefined
    ? architectureInput?.features ? Object.keys(architectureInput.features) : ["example"]
    : options.featureNames;
  if (!Array.isArray(featureNames)) throw new TypeError("featureNames must be an array of feature identifiers.");
  const names = featureNames.map((name) => featureName(name, "featureNames[]")).sort(lexical);
  if (new Set(names).size !== names.length) throw new TypeError("featureNames contains duplicate instances.");
  const selection = normalizeSeedSelection({ ...options.selection, starters: options.selection?.starters ?? false });
  for (const selected of [...selection.excluded, ...selection.examples, ...(selection.storage ?? [])]) {
    if (selected.owner !== "repository" && !names.includes(selected.owner)) {
      throw new TypeError(`Selection owner "${selected.owner}" is not a selected feature.`);
    }
  }

  const declared = normalizeApplications(options.applications ?? {
    [applicationCatalog.defaultId]: { kind: "react-client", root: applicationCatalog.defaultRoot },
  });
  const applications: Applications = Object.fromEntries(Object.entries(declared).map(([id, entry]) => [
    id, { ...entry, testing: entry.testing === null ? null : normalizeClientTesting(entry.testing) },
  ]));
  const normalized = normalizeArchitecture(architectureInput === undefined ? {} : architectureInput);
  if (!normalized) throw new TypeError("A seed design requires a feature-layered architecture mapping.");
  const design: SeedDesignDraft = {
    apiVersion: historicalSeedDesignVersion,
    catalogFingerprint: getSeedCatalogFingerprint(),
    architecture: jsonClone(normalized),
    applications,
    paths: normalizePaths(options.paths, applications),
    featureNames: names,
    selection,
    runtime: normalizeSeedRuntime(options.runtime),
  };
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
  design.selection = {
    ...selection,
    excluded: selection.excluded.filter((entry, index) => !excludedNodes.some((parent, parentIndex) =>
      parentIndex !== index && parent?.owner === entry.owner && excludedNodes[index]?.path.startsWith(`${parent.path}/`))),
  };
  const architecture = materializeArchitecture(design.architecture, { featureNames: design.featureNames });
  if (!architecture) throw new TypeError("A seed design requires a feature-layered architecture mapping.");
  return {
    apiVersion: seedDesignVersion,
    catalogFingerprint: design.catalogFingerprint,
    architecture: authorOwnerArchitecture("react-client", architecture, transport),
    applications: design.applications,
    paths: design.paths,
    selection: design.selection,
  };
}

function seedOptions(input: SeedProjectInput, getSeedCatalogFingerprint: () => string): SeedDesignOptions {
  const legacySelection = (selection: SeedSelection): SeedSelection => ({
    ...selection,
    starters: selection.starters ?? true,
  });
  const required = ["apiVersion", "catalogFingerprint", "architecture", "applications", "paths", "selection"];
  if (input.apiVersion === historicalSeedDesignVersion) required.push("featureNames", "runtime");
  mapping(input, "seed design", required);
  for (const key of required) {
    if (!Object.hasOwn(input, key)) throw new TypeError(`Seed design requires "${key}". Export the complete design again.`);
  }
  if (input.apiVersion === historicalSeedDesignVersion) {
    return {
      architecture: input.architecture,
      applications: input.applications,
      paths: { packages: input.paths?.packages },
      featureNames: input.featureNames,
      // v1 designs treated an omitted starter choice as enabled. Preserve that
      // persisted choice while new designs write their minimal choice explicitly.
      selection: legacySelection(input.selection),
      runtime: input.runtime,
    };
  }
  if (String(input.apiVersion) !== seedDesignVersion) throw new TypeError(`Expected ${seedDesignVersion}. Export a new seed design.`);
  if (input.catalogFingerprint !== getSeedCatalogFingerprint()) {
    throw new TypeError("Seed catalog/templates changed. Export a design using the installed MonoAtlas version.");
  }
  const issues = validateDeclarations(ownerArchitectureSchemas["react-client"], input.architecture);
  if (issues.length) throw new TypeError(`Invalid seed architecture ${issues[0].field}: ${issues[0].message}`);
  return {
    architecture: input.architecture,
    applications: input.applications,
    paths: { packages: input.paths?.packages },
    featureNames: Object.keys(input.architecture.features),
    // Older v2 documents also treated omission as the starter-inclusive choice.
    // New v2 designs serialize false, so their minimal choice remains stable.
    selection: legacySelection(input.selection),
    runtime: "react-vite",
  };
}

function technicalNode(path: string, kind: SeedProjectEntry["kind"]): SeedProjectEntry {
  return {
    path,
    nodeId: `tooling.${path}`,
    owner: "repository",
    kind,
    contentKind: "structural",
    technical: true,
    role: "tooling",
    description: "MonoAtlas configuration or tooling for this project.",
    presence: "optional",
    required: false,
    open: false,
    allowFiles: false,
    coverage: "guidance",
    rules: [],
    provenance: [],
    reason: { code: "tooling", message: "MonoAtlas configuration or analysis tooling for the new repository." },
  };
}

/** Render the exact filesystem projection before either previewing or writing it. */
export function createSeedProject(
  input: SeedProjectInput,
  operations: SeedProjectOperations,
  { compose = true, connectedInventory = false, allowEmptyFeatures = false }: {
    readonly compose?: boolean;
    readonly connectedInventory?: boolean;
    readonly allowEmptyFeatures?: boolean;
  } = {},
): SeedProject {
  const { getSeedCatalogFingerprint, createSeedRuntime, createSeedTooling, composeRepositorySeed } = operations;
  const options = seedOptions(input, getSeedCatalogFingerprint);
  if (input.catalogFingerprint !== getSeedCatalogFingerprint()) {
    throw new TypeError("Seed catalog/templates changed. Export a design using the installed MonoAtlas version.");
  }
  const design = createSeedDesign(options, operations);
  if (design.architecture.decisions.transport) {
    throw new TypeError("The standalone React seed renderer does not implement application transport. Use a repository or system design with an API owner.");
  }
  if (!allowEmptyFeatures && design.architecture.features && Object.keys(design.architecture.features).length === 0) {
    throw new TypeError("A rendered React seed project requires at least one declared feature.");
  }
  if (canonicalJson(input.paths) !== canonicalJson(design.paths)) {
    throw new TypeError("Seed paths are a derived application projection. Export the design again instead of editing source, features or tests independently.");
  }
  const profileDesign: SeedProjectRenderDesign = {
    ...design,
    architecture: projectOwnerArchitecture("react-client", design.architecture).architecture,
    featureNames: Object.keys(design.architecture.features),
    runtime: "react-vite",
  };
  const source = sourceProjection(profileDesign, operations);
  const seedTooling = createSeedTooling(profileDesign, source.entries);
  const runtime = createSeedRuntime(profileDesign, source.references, source.entries, seedTooling, connectedInventory);
  const byPath = new Map<string, SeedProjectEntry>([...source.entries, ...runtime.entries].map((entry) => [
    entry.path, { ...entry, technical: entry.technical ?? true },
  ]));
  const declared = new Map(source.references.flatMap((reference) => reference.nodes).map((node) => [node.path, node]));
  for (const [path, content] of Object.entries(runtime.tooling)) {
    if (byPath.has(path)) throw new TypeError(`Seed tooling conflicts with a source path: ${path}.`);
    byPath.set(path, {
      ...technicalNode(path, "file"),
      templateId: "seed.tooling",
      templateVersion: 1,
      ...runtime.toolingMetadata?.[path],
      content,
    });
  }
  for (const entry of [...byPath.values()]) {
    const parts = entry.path.split("/");
    for (let index = 1; index < parts.length; index += 1) {
      const parent = parts.slice(0, index).join("/");
      if (byPath.get(parent)?.kind === "file") throw new TypeError(`Seed path is both a file and a directory: ${parent}.`);
      if (!byPath.has(parent)) {
        const declaration: ArchitectureReferenceNode | undefined = declared.get(parent);
        byPath.set(parent, {
          ...technicalNode(parent, "directory"),
          role: "directory",
          ...declaration,
          path: parent,
          kind: "directory",
          contentKind: "structural",
          technical: entry.technical,
          ...(!entry.technical && !declaration ? {
            description: "Parent directory for the selected project paths.",
            reason: { code: "parent-directory", message: "Parent directory for the selected project paths." },
          } : {}),
        });
      }
    }
  }
  for (const entry of byPath.values()) {
    if (entry.path.endsWith("/.gitkeep") && [...byPath.keys()].some((path) =>
      path !== entry.path && path.startsWith(entry.path.slice(0, -".gitkeep".length)))) byPath.delete(entry.path);
  }
  const ownerEntries = [...byPath.values()].map((entry) => entry.kind === "file"
    ? { ...entry, contentFingerprint: seedContentFingerprint(entry.content ?? "") }
    : entry).sort((left, right) => left.path.split("/").length - right.path.split("/").length || lexical(left.path, right.path));
  if (!compose) {
    return {
      apiVersion: "monoatlas.seed-project/v1",
      design,
      architecture: design.architecture,
      references: source.references,
      entries: ownerEntries,
      fingerprint: seedDataFingerprint(ownerEntries),
    };
  }
  const configuration = projectRepositoryArchitecture(JSON.parse(runtime.tooling[".monoatlas/config.yaml"] ?? "{}") as AuthoredRepositoryConfig);
  const [[id, application]] = Object.entries(design.applications);
  const projection = composeRepositorySeed({
    config: configuration,
    owners: [{ kind: "application", id, workspaceId: id, root: application.root, profile: "react-client", entries: ownerEntries }],
  });
  return {
    apiVersion: "monoatlas.seed-project/v1",
    design,
    architecture: design.architecture,
    references: source.references,
    entries: projection.entries,
    fingerprint: projection.fingerprint,
  };
}
