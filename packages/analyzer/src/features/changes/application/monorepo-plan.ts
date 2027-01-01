import {
  type AuthoredRepositoryConfigV4, authoredConfigurationPath, authorRepositoryConfiguration, hasAuthoredArchitecture, isArchitectureDefaultsConfig, updateArchitectureDefaultsConfiguration,
} from "#src/features/architecture/index.js";
import { canonicalJson } from "#src/features/architecture/primitives.js";
import type { Comparison } from "#src/features/changes/application/change-comparison.types.js";
import { jsonObject } from "#src/features/changes/application/json-document.js";
import type { PlanContext } from "#src/features/changes/application/monorepo-plan.types.js";
import type {
  Observation, PathState, PlanningServices, RepositoryDraft,
} from "#src/features/changes/application/planning-services.types.js";
import { reviewConfigurationPatch } from "#src/features/changes/application/review-configuration-patch.js";
import type { ChangeOperation } from "#src/features/changes/domain/change-plan-operations.types.js";
import type { ChangePlan, ChangeWork, MonorepoPlan, PlanRequest } from "#src/features/changes/domain/change-plan.types.js";
import { resolveRepositoryConfig } from "#src/features/configuration/index.js";
type Review = Pick<Comparison, "choices" | "comparison" | "boundaries" | "moduleBoundaries" | "stateChange" | "contractTransition" | "portTransition" | "libraryIntegration">;
interface PlanDetails<S extends object> {
  change: PlanRequest;
  scope: { kind: string; application?: string; path: string; module?: string | null; [key: string]: unknown };
  summary: S;
  impact?: { owners?: string[]; consumers?: string[]; publicEntrypoints?: readonly string[] };
  limitations?: (Observation["limitations"][number] | { path?: string; reason?: string; message?: string })[];
  verification?: { commands?: string[] };
  observation?: Observation;
  architectureReview?: Review;
  clientTesting?: ChangePlan["clientTesting"] | null;
  policies?: ChangePlan["policies"];
  configurationAutomatic?: boolean;
  limitationsRequireReview?: boolean;
  configurationFirst?: boolean;
  forceConfigurationFilePatch?: boolean;
  targetDeclaration?: AuthoredRepositoryConfigV4;
}

export const monorepoChangeKinds = ["add-server", "add-module", "add-feature", "rename-owner", "extract-package", "add-subpath", "configure-package", "configure-server", "configure-tests", "configure-testing-system", "migrate-testing-system", "configure-fastify-routes", "configure-state", "configure-architecture", "configure-library", "organize-api", "configure-ports-and-adapters", "edit-architecture-choice"];
export const inside = (parent: string, target: string): boolean => target === parent || target.startsWith(`${parent}/`);

export function assertChangeFields(change: unknown, fields: string[], required = fields): void {
  if (!change || typeof change !== "object" || Array.isArray(change)) throw new TypeError("A change must be an object.");
  for (const key of Object.keys(change)) if (!fields.includes(key)) throw new TypeError(`Unknown ${(change as PlanRequest).kind} field: ${key}.`);
  for (const key of required) if (!Object.hasOwn(change, key)) throw new TypeError(`${(change as PlanRequest).kind} requires ${key}.`);
}

export function assertRepositoryPath(value: unknown): asserts value is string {
  if (typeof value !== "string" || !value.split("/").every((part, index, parts) =>
    (/^[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(part) || index === 0 && part === ".monoatlas" ||
      index === parts.length - 1 && [".env.example", ".node-version", ".gitkeep"].includes(part)) &&
      !["node_modules", "dist", "coverage"].includes(part))) throw new TypeError("Use a normalized repository-relative path without traversal or unsupported hidden files.");
}

/** One observation/write vocabulary shared by bounded changes. No writes occur here. */
export function createMonorepoPlanContext({ root }: { root?: string; change?: object }, adapter: PlanningServices): PlanContext {
  const repositoryRoot = adapter.resolveRepositoryRoot(root);
  if (adapter.observeChangePath(repositoryRoot, ".monoatlas/config.yaml").kind !== "file") throw new TypeError("Planning requires a regular .monoatlas/config.yaml.");
  const configuration = adapter.loadConfigurationFiles(repositoryRoot);
  const parsed = configuration.parsed as RepositoryDraft;
  const config = resolveRepositoryConfig(parsed, repositoryRoot);
  const observed = new Map<string, PathState>();
  const context = { root: repositoryRoot, parsed, configuration, config, target: structuredClone(parsed), operations: [] as ChangeOperation[], tasks: [] as ChangeWork["tasks"], blockers: [] as ChangeWork["blockers"], observed, adapter } as PlanContext;
  context.block = (code, path, message) => context.blockers.push({ code, ...(path ? { path } : {}), message });
  context.task = (code, path, message) => context.tasks.push({ code, ...(path ? { path } : {}), message, automatic: false });
  context.observe = (relative) => {
    if (!observed.has(relative)) {
      try { observed.set(relative, adapter.observeChangePath(repositoryRoot, relative)); }
      catch (error) {
        observed.set(relative, { path: relative, kind: "blocked" });
        context.block("unsafe-input", relative, (error instanceof Error ? error.message : String(error)));
      }
    }
    return observed.get(relative)!;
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
function configurationChanges(before: unknown, after: unknown, prefix: string[] = []): string[][] {
  if (canonicalJson(before) === canonicalJson(after)) return [];
  const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
  if (!record(before) || !record(after)) return [prefix];
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].sort().flatMap((key) =>
    !Object.hasOwn(before, key) || !Object.hasOwn(after, key) ? [[...prefix, key]] : configurationChanges(before[key], after[key], [...prefix, key]));
}

function needsInstallation(context: PlanContext, operation: ChangeOperation) {
  if (operation.path === "pnpm-workspace.yaml") return true;
  if (!/(?:^|\/)package\.json$/.test(operation.path)) return false;
  if (operation.kind === "create-file" || operation.kind === "move-file") return true;
  if (operation.kind !== "update-file") return false;
  try {
    const before = jsonObject(context.read(operation.path), operation.path);
    const after = jsonObject(operation.contents!, operation.path);
    return ["name", "version", "dependencies", "devDependencies", "peerDependencies", "optionalDependencies", "workspaces", "packageManager"].some((key) => canonicalJson(before[key]) !== canonicalJson(after[key]));
  } catch { return true; }
}

function authoredApplicationReview(review: Review, application: string) {
  const ownerPath = (field: string) => {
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

function reviewFields(review: Review | undefined, clientTesting: ChangePlan["clientTesting"] | null | undefined) {
  return {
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
  };
}

export function finishMonorepoPlan<S extends object>(context: PlanContext, { change, scope, summary, impact, limitations = [], verification = {},
  observation: observedChange, architectureReview, clientTesting, policies, configurationAutomatic = true, limitationsRequireReview = true,
  configurationFirst = false, forceConfigurationFilePatch = false, targetDeclaration }: PlanDetails<S>): MonorepoPlan<S> {
  if (!change || typeof change !== "object" || !monorepoChangeKinds.includes(change.kind)) throw new TypeError("A monorepo plan must retain its complete change request.");
  const { adapter, parsed, configuration, target, root, operations, tasks, blockers, observed } = context;
  function prepareTargetContract() {
    const authoredV4 = isArchitectureDefaultsConfig(configuration.authored) ? configuration.authored : undefined;
    const canonicalOrigin = authoredV4 !== undefined || hasAuthoredArchitecture(configuration.authored ?? parsed);
    const hasOpenApiProjection = Object.values(parsed.applications ?? {}).some((application) =>
      Array.isArray((application.architecture as { fastify?: { openapiEvidence?: { importedRoutes?: unknown } } })?.fastify?.openapiEvidence?.importedRoutes));
    const patchConfigurationFiles = configuration.files.size > 1 || hasOpenApiProjection || forceConfigurationFilePatch;
    if (patchConfigurationFiles) {
      for (const file of configuration.files.keys()) {
        if (!observed.has(file)) observed.set(file, adapter.observeChangePath(root, file));
      }
    }
    try { resolveRepositoryConfig(target, root); }
    catch (error) { context.block("target-contract-invalid", ".monoatlas/config.yaml", (error instanceof Error ? error.message : String(error))); }
    // Legacy architecture is projected for validation, but migrating tests must preserve its authored form.
    const testingMigration = change.kind === "migrate-testing-system";
    const targetContract = targetDeclaration ?? (authoredV4
      ? updateArchitectureDefaultsConfiguration(authoredV4, target, parsed)
      : testingMigration && hasAuthoredArchitecture(configuration.authored)
        ? { ...configuration.authored, testingSystem: target.testingSystem }
        : canonicalOrigin ? authorRepositoryConfiguration(target) : target);
    return { targetContract, canonicalOrigin, patchConfigurationFiles, testingMigration };
  }
  const { targetContract, canonicalOrigin, patchConfigurationFiles, testingMigration } = prepareTargetContract();
  const review = canonicalOrigin && architectureReview ? authoredApplicationReview(architectureReview, scope.application!) : architectureReview;
  const configurationPaths = canonicalOrigin
    ? configurationChanges(configuration.authored, targetContract)
    : configurationChanges(parsed, target);
  if (configurationPaths.length) {
    const operation: ChangeOperation = { kind: "update-config", path: ".monoatlas/config.yaml",
      automatic: configurationAutomatic, reason: { code: "monorepo-contract" } };
    if (patchConfigurationFiles) {
      try {
        reviewConfigurationPatch(adapter, root, operation, configuration, targetContract, (file) => {
          if (!observed.has(file)) observed.set(file, adapter.observeChangePath(root, file));
          return observed.get(file)!;
        }, testingMigration ? "testingSystem" : undefined);
      } catch (error) {
        context.block("configuration-patch", operation.path, (error as Error).message);
      }
    }
    operations.push(operation);
  }
  const observation = observedChange ?? adapter.observeMonorepoChange(root, parsed, { scope, change });
  const consumers = [...new Set([...(observation.consumers ?? []), ...(impact?.consumers ?? [])])].sort();
  for (const entry of observation.entries) if (!observed.has(entry.path)) observed.set(entry.path, entry);
  const allLimitations = [...limitations, ...observation.limitations];
  if (limitationsRequireReview) for (const limitation of allLimitations) context.task("code" in limitation ? limitation.code : "review-observation", limitation.path,
    limitation.message ?? "Review this unrecognized reference and verify behavior before completing the migration.");
  if (operations.some((op) => needsInstallation(context, op))) {
    const manager = observation.manager ?? (context.read("package.json").includes('"pnpm@') ? "pnpm" : "npm");
    context.task("install-dependencies", "package.json", `Run ${manager} install explicitly to reconcile dependencies and the lockfile; apply never installs packages.`);
  }
  try { adapter.assertSafeWriteTargets(root, [...new Set(operations.flatMap((op) => [op.path, ...(op.to ? [op.to] : [])]))], { allowMissingParents: true }); }
  catch (error) { context.block("unsafe-write-target", undefined, (error instanceof Error ? error.message : String(error))); }
  const order: Record<string, number> = { "create-directory": 0, "create-file": 1, "move-file": 2, "update-file": 3, "update-config": 4 };
  operations.sort((a, b) => (configurationFirst ? Number(b.kind === "update-config") - Number(a.kind === "update-config") : 0) ||
    order[a.kind] - order[b.kind] || a.path.localeCompare(b.path));
  const preconditions = [...observed.values()].sort((a, b) => a.path.localeCompare(b.path));
  const selectionObservation = adapter.observePlanSelection(root, parsed, target, operations);
  const digest = (value: unknown) => adapter.contentFingerprint(canonicalJson(value));
  const body = {
    apiVersion: "monoatlas.change-plan/v3", root, executable: false, change: structuredClone(change), scope, targetContract,
    monorepoChange: { ...summary, apiVersion: "monoatlas.monorepo-change/v1", kind: change.kind, configurationPaths,
      consumers, verification: { commands: [...new Set([...(observation.verification?.commands ?? []), ...(verification.commands ?? [])])] } },
    status: blockers.length ? "blocked" : operations.some((operation) => operation.automatic !== true) ? "manual"
      : tasks.length ? operations.length ? "requires-work" : "manual" : "reviewable",
    operations, tasks, blockers,
    ...reviewFields(review, clientTesting),
    policies: policies ?? { controls: [], requiresSeparateReview: false },
    impact: { ...impact, publicEntrypoints: impact?.publicEntrypoints ?? [], imports: observation.imports, consumers, analysis: "not-run" },
    limitations: allLimitations,
    fingerprints: { configuration: digest(parsed), catalog: adapter.catalogFingerprint(), files: digest(preconditions), selection: selectionObservation.currentDigest },
    selectionEvidence: selectionObservation, preconditions,
  };
  return { ...body, id: digest(body) };
}
