import { normalizeApplications, resolveClientApplication } from "#src/features/architecture/domain/applications.js";
import { normalizePackageTesting } from "#src/features/architecture/domain/client-testing.js";
import { materializeArchitecture } from "#src/features/architecture/domain/explicit-architecture.js";
import { generatedBrowserPackageContracts, generatedServerPackageContracts } from "#src/features/architecture/domain/generated-external-packages.js";
import type { ArchitectureInput, ExplicitArchitecture, ExplicitArchitectureOptions, PackageTestingOptions } from "#src/features/architecture/domain/model.types.js";
import catalog from "#src/features/architecture/domain/repository-config-catalog.json" with { type: "json" };
import { optionalRepositoryToolingFields, repositoryToolingFields } from "#src/features/architecture/domain/repository-model-schema.js";
import type { RepositoryModelConfig, RepositoryPackage, ServerArchitectureConfig } from "#src/features/architecture/domain/repository-model.types.js";
import serverCatalog from "#src/features/architecture/domain/server-runtime-catalog.json" with { type: "json" };

interface ToolingProposal {
  applications?: unknown;
  alias?: string;
  respectGitignore?: boolean;
  ignores?: readonly string[];
  rulePolicy?: string;
  paths?: Record<string, string | null>;
  typescript?: { projects?: readonly string[]; manifest?: readonly string[]; defaultProjectFiles?: readonly string[]; lintProject?: string | null };
  tools?: Record<string, Record<string, unknown>>;
  packagePolicy?: {
    enabled?: boolean;
    defaultLayout?: string;
    packages?: Record<string, Partial<Omit<RepositoryPackage["policy"], "layout">> & { layout?: string }>;
  };
  testing?: { packages?: readonly PackageTestingOptions[] | null; roots?: readonly { path: string; ownership: string }[]; client?: object | null;
    filePatterns?: readonly string[]; externalPatterns?: readonly string[]; supportPatterns?: readonly string[] };
  rules?: Record<string, boolean | Record<string, unknown>>;
  scaffolding?: { version?: number; selection?: object; runtime?: string; [option: string]: unknown } | null;
  typeLocality?: object;
  architecture?: ArchitectureInput | ExplicitArchitecture | null;
}

type MaterializedTooling = {
  alias: string;
  respectGitignore: boolean;
  ignores: readonly string[];
  rulePolicy: string;
  applications: ReturnType<typeof normalizeApplications> | null;
  architecture: ExplicitArchitecture | null;
  paths: Record<string, string | null>;
  typescript: Required<NonNullable<ToolingProposal["typescript"]>>;
  packagePolicy: Required<NonNullable<ToolingProposal["packagePolicy"]>>;
  tools: Record<string, Record<string, unknown>>;
  testing: Required<Omit<NonNullable<ToolingProposal["testing"]>, "client">> & { client?: object | null };
  typeLocality: { ignoredPrefixes: string[] };
  rules: Record<string, { enabled: boolean; severity: string | null; options: object; exceptions: string[] }>;
  scaffolding: { version: number; runtime: string; selection: { starters: boolean; storage?: { owner: string; enabled: boolean }[]; excluded: object[]; examples: object[] } } | null;
}

export const repositoryConfigurationCatalog = catalog;
const clone = <T>(value: T) => structuredClone(value);

/** Project declared tooling fields without inventing absent optional declarations. */
export function projectRepositoryTooling(input: Record<string, unknown> = {}): Record<string, unknown> {
  return Object.fromEntries([...repositoryToolingFields, ...optionalRepositoryToolingFields]
    .filter((field) => Object.hasOwn(input, field))
    .map((field) => [field, clone(input[field])]));
}

/** Private projection used by generators that still need application-local tooling values. */
export function materializeRepositoryTooling(input: ToolingProposal = {}, { featureNames = [] }: ExplicitArchitectureOptions = {}): MaterializedTooling {
  const defaults = clone(catalog.defaults);
  const applications = input.applications == null ? null : normalizeApplications(input.applications);
  if (applications) for (const app of Object.values(applications)) if (app.testing == null) Object.assign(app, { testing: null });
  const paths: Record<string, string | null> = { ...defaults.paths, ...input.paths };
  if (applications) {
    for (const key of ["source", "features", "tests"]) delete paths[key];
  }
  const resolvedPaths: Record<string, string | null> = applications ? { ...paths, ...resolveClientApplication(applications).paths } : paths;
  const projects = input.typescript?.projects ?? [paths.tsconfig].filter((path): path is string => Boolean(path));
  const typescript = { ...defaults.typescript,
    manifest: [...new Set([resolvedPaths.source, resolvedPaths.features, resolvedPaths.packages, resolvedPaths.tests].filter(Boolean))]
      .flatMap((scope) => ["ts", "tsx", "mts", "cts"].map((ext) => `${scope}/**/*.${ext}`)),
    projects, lintProject: projects[0] ?? null, ...input.typescript };
  const tools: Record<string, Record<string, unknown>> = { ...input.tools, ...Object.fromEntries(Object.entries(defaults.tools).map(([name, value]) => [name, { ...value, ...input.tools?.[name] }])) };
  tools.typecheck.projects = input.tools?.typecheck?.projects ??
    (Object.hasOwn(input.tools?.typecheck ?? {}, "project") ? [input.tools?.typecheck?.project].filter(Boolean) : projects);
  delete tools.typecheck.project;
  tools.knip.project = Object.hasOwn(input.tools?.knip ?? {}, "project") ? input.tools?.knip?.project : paths.packages ? "auto" : paths.tsconfig;
  const packagePolicy: Required<NonNullable<ToolingProposal["packagePolicy"]>> = { ...defaults.packagePolicy, ...input.packagePolicy };
  packagePolicy.packages = Object.fromEntries(Object.entries(packagePolicy.packages).map(([key, entry]) => [key, {
    enabled: true, layout: packagePolicy.defaultLayout, enforcePublicImports: true,
    sourceEntrypoints: [], allowedDependencies: null,
    ...entry, layers: { ...catalog.packageLayers, ...entry.layers },
  }]));
  const testing = { ...defaults.testing, ...input.testing };
  if (testing.packages != null) testing.packages = testing.packages.map(normalizePackageTesting);
  const rules = Object.fromEntries(Object.entries(input.rules ?? {}).map(([id, value]) => [id, {
    enabled: typeof value === "boolean" ? value : true, severity: null, options: {}, exceptions: [],
    ...(typeof value === "boolean" ? {} : value),
  }]));
  const scaffolding = input.scaffolding == null ? null : {
    version: 1, ...input.scaffolding,
    selection: { starters: true, excluded: [], examples: [], ...input.scaffolding.selection },
    runtime: input.scaffolding.runtime ?? "react-vite",
  };
  return { ...defaults, ...input, applications, paths, typescript, tools, packagePolicy, testing,
    respectGitignore: input.respectGitignore ?? defaults.respectGitignore,
    typeLocality: { ...defaults.typeLocality, ...input.typeLocality }, rules, scaffolding,
    architecture: materializeArchitecture(input.architecture ?? null, { featureNames }),
  };
}

/** Authoring operation: propose a complete, reviewable repository ownership document. */
export function materializeRepositoryConfig(input: Partial<RepositoryModelConfig> = {}, { includeSeedPackageContracts = false } = {}): RepositoryModelConfig & Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new TypeError("repository configuration proposal must be a mapping.");
  }
  const allowed = ["catalogVersion", "workspaces", "applications", "packages", "technical", "unmanaged", "tooling", "system", "externalPackages", "testingSystem"];
  for (const key of Object.keys(input)) {
    if (!allowed.includes(key)) throw new TypeError(`repository configuration proposal has unknown field "${key}".`);
  }
  if (Object.hasOwn(input, "catalogVersion") && input.catalogVersion !== catalog.version) {
    throw new TypeError(`repository configuration proposal catalogVersion must be ${catalog.version}.`);
  }
  const toolingProjection = materializeRepositoryTooling(input.tooling ?? {});
  const tooling = projectRepositoryTooling(toolingProjection);
  let externalPackages = input.externalPackages;
  if (includeSeedPackageContracts) {
    const contracts = {};
    for (const app of Object.values(input.applications ?? {})) {
      if (app.profile.id === "react-client" && app.architecture) Object.assign(contracts, generatedBrowserPackageContracts(app.architecture));
      if (app.profile.id === "node-server") Object.assign(contracts, generatedServerPackageContracts({
        ...serverCatalog.dependencies, ...((app.architecture as ServerArchitectureConfig | null)?.fastify?.registration === "autoload" ? serverCatalog.optionalDependencies : {}),
      }));
    }
    externalPackages = { ...contracts, ...externalPackages };
  }
  return {
    catalogVersion: catalog.version as 1,
    workspaces: structuredClone(input.workspaces ?? {}),
    applications: structuredClone(input.applications ?? {}),
    packages: structuredClone(input.packages ?? {}),
    unmanaged: structuredClone(input.unmanaged ?? {}),
    ...(input.technical === undefined ? {} : { technical: structuredClone(input.technical) }),
    ...(input.testingSystem === undefined ? {} : { testingSystem: structuredClone(input.testingSystem) }),
    tooling,
    ...(input.system === undefined ? {} : { system: structuredClone(input.system) }),
    ...(externalPackages === undefined ? {} : { externalPackages: structuredClone(externalPackages) }),
  };
}
