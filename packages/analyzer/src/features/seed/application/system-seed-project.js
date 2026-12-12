import { authorRepositoryConfiguration } from "#src/features/architecture/domain/owner-architecture-config.js";
import { seedContentFingerprint, seedDataFingerprint } from "#src/features/architecture/domain/seed-fingerprint.js";
import { serverModuleBoundaryPaths } from "#src/features/architecture/domain/server-architecture.js";
import { normalizeSystemSeedDesign, projectSystemSeedDesign } from "#src/features/architecture/domain/system-seed.js";

const lexical = (left, right) => left < right ? -1 : left > right ? 1 : 0;

/** One projection is used by browser preview, CLI dry-run and the workspace writer. */
export function createSystemSeedProject(input, { createSystemRuntime, createServerArchitecture }) {
  const publicDesign = normalizeSystemSeedDesign(input);
  const design = projectSystemSeedDesign(publicDesign);
  const architecture = createServerArchitecture({ units: Object.keys(design.modules ?? { notes: {} }), modules: design.modules });
  const runtime = createSystemRuntime(design, design.apiArchitecture ?? architecture, design.clientArchitecture,
    { fastifyModules: design.apiArchitecture?.fastify?.modules, schedule: design.apiArchitecture?.schedule, workers: design.apiArchitecture?.workers });
  const byPath = new Map();
  for (const entry of runtime.entries) {
    if (entry.kind !== "file" || typeof entry.content !== "string" || typeof entry.path !== "string" ||
        entry.path.startsWith("/") || /[\\:]/.test(entry.path) || entry.path.split("/").some((part) => !part || part === "." || part === "..")) {
      throw new TypeError("System runtime must return normalized relative file paths and string content.");
    }
    if (byPath.has(entry.path)) throw new TypeError(`Duplicate system runtime path ${entry.path}.`);
    byPath.set(entry.path, { ...entry, technical: true, contentFingerprint: seedContentFingerprint(entry.content),
      reason: { code: "system-seed", message: `Generated system project file ${entry.path}.` } });
  }
  for (const entry of [...byPath.values()]) {
    const segments = entry.path.split("/");
    for (let index = 1; index < segments.length; index += 1) {
      const parent = segments.slice(0, index).join("/");
      if (byPath.get(parent)?.kind === "file") throw new TypeError(`System path is both a file and directory: ${parent}.`);
      if (!byPath.has(parent)) byPath.set(parent, { path: parent, kind: "directory", technical: true,
        reason: { code: "system-seed", message: `Parent directory for ${entry.path}.` } });
    }
  }
  const api = runtime.config.applications.api;
  const root = runtime.config.workspaces[api.workspaceId].root;
  for (const id of api.units) {
    for (const path of Object.values(serverModuleBoundaryPaths(architecture, id, `${root}/${architecture.directories.units}/${id}`)).filter(Boolean)) {
      if (!byPath.has(path)) byPath.set(path, { kind: "directory", path, technical: true,
        reason: { code: "system-seed", message: `Declared module boundary for ${id}.` } });
    }
  }
  const entries = [...byPath.values()].sort((left, right) => left.path.split("/").length - right.path.split("/").length || lexical(left.path, right.path));
  const config = authorRepositoryConfiguration(runtime.config);
  return { apiVersion: "monoatlas.seed-project/v1", design: publicDesign, architecture: { profile: "full-system", version: 1 },
    config, entries, fingerprint: seedDataFingerprint(entries) };
}

/** Reviewable proposal only; environment tasks and installation are never executed. */
export function createSystemIntegrationPlan(before, after, operations) {
  const previous = createSystemSeedProject(before, operations);
  const candidate = createSystemSeedProject(after, operations);
  const oldFiles = new Map(previous.entries.filter(({ kind }) => kind === "file").map((entry) => [entry.path, entry]));
  const newFiles = new Map(candidate.entries.filter(({ kind }) => kind === "file").map((entry) => [entry.path, entry]));
  const changes = [...new Set([...oldFiles.keys(), ...newFiles.keys()])].sort(lexical).flatMap((path) => {
    const oldFile = oldFiles.get(path), newFile = newFiles.get(path);
    if (oldFile?.content === newFile?.content) return [];
    return [{ kind: !oldFile ? "create" : !newFile ? "delete" : "update", path,
      beforeFingerprint: oldFile?.contentFingerprint ?? null, afterFingerprint: newFile?.contentFingerprint ?? null,
      ...(newFile ? { content: newFile.content } : {}) }];
  });
  const tasks = changes.length ? ["Review each proposed file against existing consumer edits.", "Install the reviewed dependency changes explicitly.",
    "Build, run contract tests and verify the enabled integrations in the deployment environment."] : [];
  const beforeDesign = projectSystemSeedDesign(previous.design);
  const afterDesign = projectSystemSeedDesign(candidate.design);
  const beforeJwt = beforeDesign.applications.api.architecture.fastify.options.jwt;
  const afterJwt = afterDesign.applications.api.architecture.fastify.options.jwt;
  if (afterJwt && !beforeJwt) tasks.push(`Provision ${afterJwt.secretEnv} and issue tenant-scoped credentials outside the plan.`);
  if (afterDesign.modules.notes.storage === "postgres" && beforeDesign.modules.notes.storage !== "postgres") {
    tasks.push("Provision DATABASE_URL and run the explicit database migration as a deployment task.");
  }
  return { apiVersion: "monoatlas.system-integration-plan/v1", beforeFingerprint: previous.fingerprint, afterFingerprint: candidate.fingerprint,
    status: changes.length ? "requires-work" : "unchanged", operations: changes, tasks,
    execution: "not-run", limitations: ["Template comparison does not read a consumer filesystem; reconcile user edits before applying changes.",
      "Repository-wide adoption, journaled apply and recovery belong to the monorepo change workflow."] };
}
