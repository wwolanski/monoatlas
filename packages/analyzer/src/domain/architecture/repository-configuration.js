import catalog from "#src/domain/architecture/repository-config-catalog.json" with { type: "json" };
import { normalizeApplications, resolveClientApplication } from "#src/domain/architecture/applications.js";
import { normalizePackageTesting } from "#src/domain/architecture/client-testing.js";
import { materializeArchitecture } from "#src/domain/architecture/explicit-architecture.js";

export const repositoryConfigurationCatalog = catalog;
const clone = (value) => structuredClone(value);

/** Authoring operation: propose a complete, reviewable document. Never called by the config reader. */
export function materializeRepositoryConfig(input = {}, { featureNames = [] } = {}) {
  const defaults = clone(catalog.defaults);
  const applications = input.applications == null ? null : normalizeApplications(input.applications);
  if (applications) for (const app of Object.values(applications)) app.testing ??= null;
  const paths = { ...defaults.paths, ...input.paths };
  if (applications) {
    for (const key of ["source", "features", "tests"]) delete paths[key];
  }
  const resolvedPaths = applications ? { ...paths, ...resolveClientApplication(applications).paths } : paths;
  const projects = input.typescript?.projects ?? [paths.tsconfig].filter(Boolean);
  const typescript = { ...defaults.typescript,
    manifest: [...new Set([resolvedPaths.source, resolvedPaths.features, resolvedPaths.packages, resolvedPaths.tests].filter(Boolean))]
      .flatMap((scope) => ["ts", "tsx", "mts", "cts"].map((ext) => `${scope}/**/*.${ext}`)),
    projects, lintProject: projects[0] ?? null, ...input.typescript };
  const tools = { ...input.tools, ...Object.fromEntries(Object.entries(defaults.tools).map(([name, value]) => [name, { ...value, ...input.tools?.[name] }])) };
  tools.typecheck.projects = input.tools?.typecheck?.projects ??
    (Object.hasOwn(input.tools?.typecheck ?? {}, "project") ? [input.tools.typecheck.project].filter(Boolean) : projects);
  delete tools.typecheck.project;
  tools.knip.project = Object.hasOwn(input.tools?.knip ?? {}, "project") ? input.tools.knip.project : paths.packages ? "auto" : paths.tsconfig;
  const packagePolicy = { ...defaults.packagePolicy, ...input.packagePolicy };
  packagePolicy.packages = Object.fromEntries(Object.entries(packagePolicy.packages).map(([key, entry]) => [key, {
    enabled: true, layout: packagePolicy.defaultLayout, enforcePublicImports: true,
    typeLocality: packagePolicy.typeLocality, sourceEntrypoints: [], allowedDependencies: null,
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
  return { ...defaults, ...input, configVersion: catalog.version, applications, paths, typescript, tools, packagePolicy, testing,
    typeLocality: { ...defaults.typeLocality, ...input.typeLocality }, rules, scaffolding,
    architecture: materializeArchitecture(input.architecture ?? null, { featureNames }),
  };
}
