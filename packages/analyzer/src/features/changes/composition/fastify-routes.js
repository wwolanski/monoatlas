import { discoverWorkspaceProjects } from "#src/features/analysis/infrastructure/adapters/out/typescript/workspace-projects.js";
import { canonicalJson } from "#src/features/architecture/domain/canonical-json.js";
import { serverPathInside } from "#src/features/architecture/domain/server-architecture.js";
import { resolveTestingSystem } from "#src/features/architecture/domain/testing-system.js";
import { compareFastifyRoutes } from "#src/features/changes/domain/fastify-route-inspection.js";
import { contentFingerprint, observeChangePath } from "#src/features/changes/infrastructure/adapters/out/repository/change-observation.js";
import { resolveRepositoryConfig } from "#src/features/configuration/domain/resolve-config.js";
import { loadConfigurationFiles } from "#src/features/configuration/infrastructure/adapters/out/configuration-files.js";
import { collectFastifyFacts } from "#src/features/repository/infrastructure/adapters/out/fastify-facts.js";
import { resolveRepositoryRoot } from "#src/features/repository/infrastructure/adapters/out/repository-root.js";
import { createResolverContext } from "#src/features/repository/infrastructure/adapters/out/resolver-context.js";
import { selectServerSourceFiles } from "#src/features/repository/infrastructure/adapters/out/server-source-files.js";
import { observeWorkspaceImports } from "#src/features/repository/infrastructure/adapters/out/workspace-imports.js";
import { discoverWorkspaceInventory } from "#src/features/repository/infrastructure/adapters/out/workspace-inventory.js";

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
    apiVersion: "monoatlas.fastify-route-inspection/v1",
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
