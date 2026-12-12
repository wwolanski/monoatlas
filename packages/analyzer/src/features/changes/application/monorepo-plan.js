import { canonicalJson } from "#src/features/architecture/domain/canonical-json.js";
import { authoredConfigurationPath, authorRepositoryConfiguration, hasAuthoredArchitecture } from "#src/features/architecture/domain/owner-architecture-config.js";
import { resolveRepositoryConfig } from "#src/features/configuration/domain/resolve-config.js";

export const monorepoChangeKinds = ["add-server", "add-module", "add-feature", "rename-owner", "extract-package", "add-subpath", "configure-package", "configure-server", "configure-tests", "configure-testing-system", "configure-fastify-routes", "configure-state", "configure-architecture", "configure-library", "organize-api", "configure-ports-and-adapters"];
export const inside = (parent, target) => target === parent || target.startsWith(`${parent}/`);

export function assertChangeFields(change, fields, required = fields) {
  if (!change || typeof change !== "object" || Array.isArray(change)) throw new TypeError("A change must be an object.");
  for (const key of Object.keys(change)) if (!fields.includes(key)) throw new TypeError(`Unknown ${change.kind} field: ${key}.`);
  for (const key of required) if (!Object.hasOwn(change, key)) throw new TypeError(`${change.kind} requires ${key}.`);
}

export function assertRepositoryPath(value) {
  if (typeof value !== "string" || !value.split("/").every((part, index, parts) =>
    (/^[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(part) || index === 0 && part === ".monoatlas" ||
      index === parts.length - 1 && [".env.example", ".node-version", ".gitkeep"].includes(part)) &&
      !["node_modules", "dist", "coverage"].includes(part))) throw new TypeError("Use a normalized repository-relative path without traversal or unsupported hidden files.");
}

/** One observation/write vocabulary shared by bounded changes. No writes occur here. */
export function createMonorepoPlanContext({ root }, adapter) {
  const repositoryRoot = adapter.resolveRepositoryRoot(root);
  if (adapter.observeChangePath(repositoryRoot, ".monoatlas/config.yaml").kind !== "file") throw new TypeError("Planning requires a regular .monoatlas/config.yaml.");
  const configuration = adapter.loadConfigurationFiles(repositoryRoot);
  const parsed = configuration.parsed;
  const config = resolveRepositoryConfig(parsed, repositoryRoot);
  const observed = new Map();
  const context = { root: repositoryRoot, parsed, configuration, config, target: structuredClone(parsed), operations: [], tasks: [], blockers: [], observed, adapter };
  context.block = (code, path, message) => context.blockers.push({ code, ...(path ? { path } : {}), message });
  context.task = (code, path, message) => context.tasks.push({ code, ...(path ? { path } : {}), message, automatic: false });
  context.observe = (relative) => {
    if (!observed.has(relative)) {
      try { observed.set(relative, adapter.observeChangePath(repositoryRoot, relative)); }
      catch (error) {
        observed.set(relative, { path: relative, kind: "blocked" });
        context.block("unsafe-input", relative, error.message);
      }
    }
    return observed.get(relative);
  };
  context.read = (relative) => {
    if (context.observe(relative).kind !== "file") throw new TypeError(`Required input must be a regular file: ${relative}.`);
    return adapter.readText(repositoryRoot, relative);
  };
  context.mkdir = (relative) => {
    if (relative === ".") return;
    assertRepositoryPath(relative);
    const state = context.observe(relative);
    if (state.kind === "directory") return;
    if (state.kind !== "missing") { context.block("directory-collision", relative, `Preserve the existing ${state.kind} and resolve this directory collision.`); return; }
    context.mkdir(adapter.path.dirname(relative));
    if (!context.operations.some((op) => op.path === relative)) context.operations.push({ kind: "create-directory", path: relative, automatic: true, reason: { code: "monorepo-directory" } });
  };
  context.create = (relative, contents, reasonCode = "monorepo-file") => {
    assertRepositoryPath(relative);
    const state = context.observe(relative);
    if (state.kind !== "missing") { context.block("file-collision", relative, `Preserve the existing ${state.kind}; generated files never overwrite source.`); return; }
    context.mkdir(adapter.path.dirname(relative));
    context.operations.push({ kind: "create-file", path: relative, contents, contentFingerprint: adapter.contentFingerprint(contents), automatic: true, reason: { code: reasonCode } });
  };
  context.update = (relative, contents, reasonCode = "monorepo-update") => {
    const state = context.observe(relative);
    if (state.kind !== "file") { context.block("input-unavailable", relative, "The reviewed update requires an existing regular file."); return; }
    if (context.read(relative) === contents) return;
    context.operations.push({ kind: "update-file", path: relative, contents, sourceFingerprint: state.fingerprint,
      contentFingerprint: adapter.contentFingerprint(contents), automatic: true, reason: { code: reasonCode } });
  };
  return context;
}

/** YAML updates target changed leaves; arrays are one explicit reviewed field. */
function configurationChanges(before, after, prefix = []) {
  if (canonicalJson(before) === canonicalJson(after)) return [];
  const record = (value) => value && typeof value === "object" && !Array.isArray(value);
  if (!record(before) || !record(after)) return [prefix];
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].sort().flatMap((key) =>
    !Object.hasOwn(before, key) || !Object.hasOwn(after, key) ? [[...prefix, key]] : configurationChanges(before[key], after[key], [...prefix, key]));
}

function needsInstallation(context, operation) {
  if (operation.path === "pnpm-workspace.yaml") return true;
  if (!/(?:^|\/)package\.json$/.test(operation.path)) return false;
  if (operation.kind === "create-file" || operation.kind === "move-file") return true;
  if (operation.kind !== "update-file") return false;
  try {
    const before = JSON.parse(context.read(operation.path));
    const after = JSON.parse(operation.contents);
    return ["name", "version", "dependencies", "devDependencies", "peerDependencies", "optionalDependencies", "workspaces", "packageManager"].some((key) => canonicalJson(before[key]) !== canonicalJson(after[key]));
  } catch { return true; }
}

function authoredApplicationReview(review, application) {
  const ownerPath = (field) => {
    const parts = field.split(".");
    if (parts[0] === "applications") return authoredConfigurationPath(parts).join(".");
    if (!["architecture", "rules", "scaffolding", "testing", "transport"].includes(parts[0])) return field;
    return authoredConfigurationPath(["applications", application, ...parts]).slice(2).join(".");
  };
  return { ...review,
    choices: { ...review.choices, explicit: review.choices.explicit.map((choice) => ({ ...choice, field: ownerPath(choice.field) })) },
    comparison: { ...review.comparison, configurationChanges: review.comparison.configurationChanges
      .map((change) => ({ ...change, path: ownerPath(change.path) })) },
  };
}

export function finishMonorepoPlan(context, { change, scope, summary = {}, impact, limitations = [], verification = {},
  observation: observedChange, architectureReview, clientTesting, policies, configurationAutomatic = true, limitationsRequireReview = true,
  configurationFirst = false, forceConfigurationFilePatch = false }) {
  if (!change || typeof change !== "object" || !monorepoChangeKinds.includes(change.kind)) throw new TypeError("A monorepo plan must retain its complete change request.");
  const { adapter, parsed, configuration, target, root, operations, tasks, blockers, observed } = context;
  const canonicalOrigin = hasAuthoredArchitecture(configuration.authored ?? parsed);
  const hasOpenApiProjection = Object.values(parsed.applications ?? {}).some((application) =>
    Array.isArray(application.architecture?.fastify?.openapiEvidence?.importedRoutes));
  const patchConfigurationFiles = configuration.files.size > 1 || hasOpenApiProjection || forceConfigurationFilePatch;
  if (patchConfigurationFiles) {
    for (const file of configuration.files.keys()) {
      if (!observed.has(file)) observed.set(file, adapter.observeChangePath(root, file));
    }
  }
  try { resolveRepositoryConfig(target, root); }
  catch (error) { context.block("target-contract-invalid", ".monoatlas/config.yaml", error.message); }
  const targetContract = canonicalOrigin ? authorRepositoryConfiguration(target) : target;
  const review = canonicalOrigin && architectureReview ? authoredApplicationReview(architectureReview, scope.application) : architectureReview;
  const configurationPaths = canonicalOrigin
    ? configurationChanges(configuration.authored, targetContract)
    : configurationChanges(parsed, target);
  if (configurationPaths.length) {
    const operation = { kind: "update-config", path: ".monoatlas/config.yaml",
      automatic: configurationAutomatic, reason: { code: "monorepo-contract" } };
    if (patchConfigurationFiles) operation.configurationFiles = adapter.patchConfigurationFiles(configuration, target).map(({ path, expected }) => ({
      path,
      sourceFingerprint: adapter.contentFingerprint(expected),
    }));
    operations.push(operation);
  }
  const observation = observedChange ?? adapter.observeMonorepoChange(root, parsed, { scope, change });
  const consumers = [...new Set([...observation.consumers, ...(impact?.consumers ?? [])])].sort();
  for (const entry of observation.entries) if (!observed.has(entry.path)) observed.set(entry.path, entry);
  const allLimitations = [...limitations, ...observation.limitations];
  if (limitationsRequireReview) for (const limitation of allLimitations) context.task(limitation.code, limitation.path,
    limitation.message ?? "Review this unrecognized reference and verify behavior before completing the migration.");
  if (operations.some((op) => needsInstallation(context, op))) {
    const manager = observation.manager ?? (context.read("package.json").includes('"pnpm@') ? "pnpm" : "npm");
    context.task("install-dependencies", "package.json", `Run ${manager} install explicitly to reconcile dependencies and the lockfile; apply never installs packages.`);
  }
  try { adapter.assertSafeWriteTargets(root, [...new Set(operations.flatMap((op) => [op.path, ...(op.to ? [op.to] : [])]))], { allowMissingParents: true }); }
  catch (error) { context.block("unsafe-write-target", undefined, error.message); }
  const order = { "create-directory": 0, "create-file": 1, "move-file": 2, "update-file": 3, "update-config": 4 };
  operations.sort((a, b) => (configurationFirst ? Number(b.kind === "update-config") - Number(a.kind === "update-config") : 0) ||
    order[a.kind] - order[b.kind] || a.path.localeCompare(b.path));
  const preconditions = [...observed.values()].sort((a, b) => a.path.localeCompare(b.path));
  const digest = (value) => adapter.contentFingerprint(canonicalJson(value));
  const body = {
    apiVersion: "monoatlas.change-plan/v3", root, executable: false, change: structuredClone(change), scope, targetContract,
    monorepoChange: { ...summary, apiVersion: "monoatlas.monorepo-change/v1", kind: change.kind, configurationPaths,
      consumers, verification: { commands: [...new Set([...(observation.verification?.commands ?? []), ...(verification.commands ?? [])])] } },
    status: blockers.length ? "blocked" : operations.some((operation) => operation.automatic !== true) ? "manual"
      : tasks.length ? operations.length ? "requires-work" : "manual" : "reviewable",
    operations, tasks, blockers,
    choices: review?.choices ?? { effective: [] },
    boundaries: review?.boundaries ?? [],
    moduleBoundaries: review?.moduleBoundaries ?? { before: [], after: [] },
    ...(review?.comparison ? { comparison: review.comparison } : {}),
    ...(review?.stateChange ? { stateChange: review.stateChange } : {}),
    ...(review?.contractTransition ? { contractTransition: review.contractTransition } : {}),
    ...(review?.portTransition ? { portTransition: review.portTransition } : {}),
    ...(review?.libraryIntegration ? { libraryIntegration: review.libraryIntegration } : {}),
    ...(review ? { architectureReview: review } : {}),
    ...(clientTesting ? { clientTesting } : {}),
    policies: policies ?? { controls: [], requiresSeparateReview: false },
    impact: { ...impact, publicEntrypoints: impact?.publicEntrypoints ?? [], imports: observation.imports, consumers, analysis: "not-run" },
    limitations: allLimitations,
    fingerprints: { configuration: digest(parsed), catalog: adapter.catalogFingerprint(), files: digest(preconditions) }, preconditions,
  };
  return { ...body, id: digest(body) };
}
