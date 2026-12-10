import { canonicalJson } from "#src/domain/architecture/canonical-json.js";
import { compareFastifyRoutes } from "#src/domain/architecture/fastify-route-inspection.js";
import { serverPathInside } from "#src/domain/architecture/server-architecture.js";
import { resolveTestingSystem } from "#src/domain/architecture/testing-system.js";
import { resolveRepositoryConfig } from "#src/domain/configuration/resolve-config.js";
import { loadConfigurationFiles } from "#src/infrastructure/configuration/configuration-files.js";
import { contentFingerprint, observeChangePath } from "#src/infrastructure/repository/change-observation.js";
import { collectFastifyFacts } from "#src/infrastructure/repository/fastify-facts.js";
import { resolveRepositoryRoot } from "#src/infrastructure/repository/repository-root.js";
import { createResolverContext } from "#src/infrastructure/repository/resolver-context.js";
import { selectServerSourceFiles } from "#src/infrastructure/repository/server-source-files.js";
import { observeWorkspaceImports } from "#src/infrastructure/repository/workspace-imports.js";
import { discoverWorkspaceInventory } from "#src/infrastructure/repository/workspace-inventory.js";
import { discoverWorkspaceProjects } from "#src/infrastructure/typescript/workspace-projects.js";

const ordered = (entries) => [...entries].sort((a, b) => canonicalJson(a).localeCompare(canonicalJson(b)));
const join = (root, file) => root === "." ? file : `${root}/${file}`;

/** Observe local Fastify sources using the native check's resolver; no application or extension code is executed. */
export function inspectFastifyRoutes({ root = process.cwd(), applicationId } = {}) {
  const directory = resolveRepositoryRoot(root);
  const { parsed, files: configurationFiles } = loadConfigurationFiles(directory);
  const config = resolveRepositoryConfig(parsed, directory);
  const app = config.model?.applications.find(({ id }) => id === applicationId);
  if (!app || app.profile.id !== "node-server" || !app.architecture.fastify) {
    throw new TypeError(`Application "${applicationId ?? ""}" must declare a node-server Fastify configuration.`);
  }
  const inventory = discoverWorkspaceInventory({ root: directory, config });
  const testingDeclaration = config.testingSystem ?? config.model.testingSystem;
  const testingSystem = testingDeclaration ? resolveTestingSystem(config.model, testingDeclaration) : null;
  const { productionFiles } = selectServerSourceFiles({ root: directory, app, inventory, tooling: config.tooling, testingSystem });
  const projectResult = discoverWorkspaceProjects({ root: directory, config, inventory });
  const resolverContext = createResolverContext();
  const graph = observeWorkspaceImports({ root: directory, config, inventory, projects: projectResult.projects,
    projectErrors: projectResult.errors, resolverContext });
  const eligible = new Set(productionFiles);
  const contract = app.architecture.fastify;
  const facts = collectFastifyFacts({ root: directory, files: productionFiles, application: app, graph,
    settings: { ...config.tooling, root: directory, resolverContext }, includeInputs: true });
  const routes = compareFastifyRoutes(app, facts, eligible);
  const coverageFiles = (contract.routeCoverage?.paths ?? []).map((file) => join(app.root, file));
  const unknown = ordered([
    ...facts.unknown.filter((entry) => entry.reachable !== false),
    ...(facts.entryObserved ? [] : [{ path: join(app.root, contract.entry.file), reason: "The configured factory was not observed." }]),
    ...coverageFiles.filter((file) => !productionFiles.some((candidate) => serverPathInside(file, candidate)))
      .map((file) => ({ path: file, reason: "No eligible source files were found in this coverage scope." })),
    ...(contract.openapiEvidence?.limitations ?? []),
  ]);
  const openapiInput = contract.openapi ? observeChangePath(directory, join(app.root, contract.openapi.file)) : null;
  const errors = ordered([
    ...facts.errors,
    ...graph.errors.filter(({ field }) => eligible.has(field) && !facts.errors.some(({ path }) => path === field)),
    ...inventory.issues.filter(({ field, code }) => /(?:read|walk|stat|symlink)/i.test(code) && serverPathInside(app.root, field)),
    ...(openapiInput && openapiInput.fingerprint !== contract.openapiEvidence?.fingerprint
      ? [{ path: openapiInput.path, message: "OpenAPI input changed during route inspection. Inspect again against stable input." }]
      : []),
  ]);
  const inputs = [
    ...(facts.inputs ?? []).filter(({ fingerprint }) => fingerprint),
    ...(openapiInput?.fingerprint ? [{ path: openapiInput.path, fingerprint: openapiInput.fingerprint }] : []),
  ].sort((a, b) => a.path.localeCompare(b.path));
  const evidence = {
    apiVersion: "repoatlas.fastify-route-inspection/v1",
    applicationId: app.id, routes, unknown, errors, coveragePaths: coverageFiles, inputs,
  };
  const configurationInputs = [...configurationFiles].map(([file, { source }]) => [file, contentFingerprint(source)]);
  const analyzedFiles = new Set([...eligible, ...inputs.map(({ path }) => path)]);
  const fingerprint = contentFingerprint(canonicalJson({
    evidence, configurationInputs,
    resolution: ordered(graph.edges.filter(({ path }) => analyzedFiles.has(path)).map(({ path, specifier, status, sourceTarget, toWorkspaceId }) =>
      ({ path, specifier, status, sourceTarget, toWorkspaceId }))),
  }));
  return { ...evidence, fingerprint };
}
