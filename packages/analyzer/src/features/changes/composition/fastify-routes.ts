import { discoverWorkspaceProjects } from "#src/features/analysis/projects.js";
import { resolveTestingSystem, serverPathInside } from "#src/features/architecture/index.js";
import { canonicalJson } from "#src/features/architecture/primitives.js";
import { compareFastifyRoutes } from "#src/features/changes/domain/fastify-route-inspection.js";
import type { FastifyApp } from "#src/features/changes/domain/fastify-route-inspection.types.js";
import type { FastifyRouteInspection } from "#src/features/changes/domain/http-public-contract.types.js";
import {
  contentFingerprint, observeChangePath,
} from "#src/features/changes/infrastructure/repository/change-observation.js";
import { resolveRepositoryConfig } from "#src/features/configuration/index.js";
import { loadConfigurationFiles } from "#src/features/configuration/node.js";
import { resolveRepositoryRoot } from "#src/features/repository/index.js";
import { selectServerSourceFiles } from "#src/features/repository/observations.js";
import { createResolverContext } from "#src/features/repository/resolver.js";
import { collectFastifyFacts } from "#src/features/repository/typescript.js";
import { discoverWorkspaceInventory, observeWorkspaceImports } from "#src/features/repository/workspace.js";

const ordered = <T>(entries: readonly T[]) => [...entries].sort((a, b) => canonicalJson(a).localeCompare(canonicalJson(b)));
const join = (root: string, file: string) => root === "." ? file : `${root}/${file}`;

/** Observe local Fastify sources using the native check's resolver; no application or extension code is executed.
 * @param {{ root?: string, applicationId: string }} [options]
 */
export function inspectFastifyRoutes({ root = process.cwd(), applicationId }: { root?: string; applicationId?: string } = {}): FastifyRouteInspection {
  const directory = resolveRepositoryRoot(root);
  const { parsed, files: configurationFiles } = loadConfigurationFiles(directory);
  type InventoryConfig = Parameters<typeof discoverWorkspaceInventory>[0]["config"];
  type Imports = Parameters<typeof observeWorkspaceImports>[0];
  const config = resolveRepositoryConfig(parsed, directory) as ReturnType<typeof resolveRepositoryConfig> & InventoryConfig & Imports["config"];
  const app = config.model?.applications.find(({ id }: { id: string }) => id === applicationId) as FastifyApp | undefined;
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
  ]) as FastifyRouteInspection["errors"];
  const inputs = [
    ...(facts.inputs ?? []).filter((input): input is { path: string; fingerprint: string } => !!input.fingerprint),
    ...(openapiInput?.fingerprint ? [{ path: openapiInput.path, fingerprint: openapiInput.fingerprint }] : []),
  ].sort((a, b) => a.path.localeCompare(b.path));
  const evidence = {
    apiVersion: "monoatlas.fastify-route-inspection/v1" as const,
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
