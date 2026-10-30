import { resolveApplicationPaths } from "#src/domain/architecture/applications.js";
import { repositoryConfigSchema } from "#src/domain/architecture/repository-config-schema.js";
import { validateExplicitArchitecture } from "#src/domain/architecture/explicit-architecture.js";
import { validateDeclarations } from "#src/domain/architecture/declaration-validation.js";
import { resolveRepositoryModel, RepositoryModelError } from "#src/domain/architecture/repository-model.js";
import { repositoryToolingFields } from "#src/domain/architecture/repository-model-schema.js";

/** Explicit proposal only. Missing workspace/package facts remain review tasks. */
export function proposeRepositoryModelConversion(source) {
  const issues = validateDeclarations(repositoryConfigSchema, source);
  if (issues.length) throw new RepositoryModelError(issues);
  const architectureIssues = validateExplicitArchitecture(source.architecture, { featureNames: Object.keys(source.architecture?.features ?? {}) });
  if (architectureIssues.length) throw new RepositoryModelError(architectureIssues);
  const paths = source.applications ? resolveApplicationPaths(source.applications, source.paths) : source.paths;
  const tasks = [];
  if (!source.applications || !source.architecture) tasks.push({ field: "applications", message: "Declare the application workspace and complete architecture explicitly; source paths alone do not establish an application." });
  if (source.paths.packages || Object.keys(source.packagePolicy.packages).length) tasks.push({ field: "packages", message: "Declare stable package/workspace IDs, manifests, npm names, capabilities and the existing package policies. Package identity is not inferred from a directory.", sourcePolicy: structuredClone(source.packagePolicy) });
  const [[id, app] = []] = Object.entries(source.applications ?? {});
  const candidate = tasks.length ? null : {
    configVersion: 2, catalogVersion: 1,
    workspaces: { [id]: { root: app.root, manifest: `${app.root}/package.json` } },
    applications: { [id]: { workspaceId: id, profile: { id: "react-client", version: 1 },
      units: Object.keys(source.architecture.features), architecture: structuredClone(source.architecture),
      testing: structuredClone(app.testing), scaffolding: structuredClone(source.scaffolding), rules: {} } },
    packages: {}, unmanaged: {},
    tooling: Object.fromEntries(repositoryToolingFields.map((key) => [key, structuredClone(key === "paths" ? paths : source[key])])),
  };
  if (candidate) resolveRepositoryModel(candidate);
  return { apiVersion: "repoatlas.repository-conversion/v1", status: tasks.length ? "requires-work" : "proposed", candidate, tasks,
    source: structuredClone(source), notes: ["Review workspace manifests and declare any additional unmanaged workspaces; no filesystem was observed and nothing was written.", "V2 execution and generation are not implemented by R1; preserve v1 for existing analysis and seed workflows."] };
}
