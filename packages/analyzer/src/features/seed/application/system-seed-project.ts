import {
  authorRepositoryConfiguration, normalizeSystemSeedDesign, portableSeedDirectories, portableServerScopes, projectSystemSeedDesign,
  serverModuleBoundaryPaths,
} from "#src/features/architecture/index.js";
import { seedContentFingerprint, seedDataFingerprint } from "#src/features/architecture/primitives.js";
import type { SystemSeedOperations } from "#src/features/seed/application/ports/out/types/runtime-operations-port.js";

interface SystemProject {
  apiVersion: "monoatlas.seed-project/v1";
  design: ReturnType<typeof normalizeSystemSeedDesign>;
  architecture: { profile: "full-system"; version: 1 };
  config: ReturnType<typeof authorRepositoryConfiguration>;
  entries: ProjectEntry[];
  fingerprint: string;
}
interface IntegrationPlan {
  apiVersion: "monoatlas.system-integration-plan/v1";
  beforeFingerprint: string;
  afterFingerprint: string;
  status: "requires-work" | "unchanged";
  operations: { kind: "create" | "delete" | "update"; path: string; beforeFingerprint: string | null; afterFingerprint: string | null; content?: string }[];
  tasks: string[];
  execution: "not-run";
  limitations: readonly string[];
}

type SystemInput = Parameters<typeof normalizeSystemSeedDesign>[0];
interface ProjectEntry {
  path: string;
  kind: "file" | "directory";
  technical: true;
  content?: string;
  contentFingerprint?: string;
  reason: { code: string; message: string };
}

const lexical = (left: string, right: string) => left < right ? -1 : left > right ? 1 : 0;

/** One projection is used by browser preview, CLI dry-run and the workspace writer. */
export function createSystemSeedProject(input: SystemInput, { createSystemRuntime, createServerArchitecture }: SystemSeedOperations): SystemProject {
  const publicDesign = normalizeSystemSeedDesign(input);
  const design = projectSystemSeedDesign(publicDesign);
  const architecture = createServerArchitecture({ units: Object.keys(design.modules ?? { notes: {} }), modules: design.modules });
  const runtime = createSystemRuntime(design, design.apiArchitecture ?? architecture, design.clientArchitecture,
    { fastifyModules: design.apiArchitecture?.fastify?.modules, schedule: design.apiArchitecture?.schedule, workers: design.apiArchitecture?.workers });
  const byPath = new Map<string, ProjectEntry>();
  for (const entry of runtime.entries) {
    if (entry.kind !== "file" || typeof entry.content !== "string" || typeof entry.path !== "string" ||
        entry.path.startsWith("/") || /[\\:]/.test(entry.path) || entry.path.split("/").some((part): boolean => !part || part === "." || part === "..")) {
      throw new TypeError("System runtime must return normalized relative file paths and string content.");
    }
    if (byPath.has(entry.path)) throw new TypeError(`Duplicate system runtime path ${entry.path}.`);
    byPath.set(entry.path, { ...entry, kind: "file", technical: true, contentFingerprint: seedContentFingerprint(entry.content),
      reason: { code: "system-seed", message: `Generated system project file ${entry.path}.` } });
  }
  const api = runtime.config.applications.api;
  const root = runtime.config.workspaces[api.workspaceId].root;
  for (const path of portableSeedDirectories(portableServerScopes(design.apiArchitecture ?? architecture, root))) {
    if (!byPath.has(path)) byPath.set(path, { kind: "directory", path, technical: true,
      reason: { code: "system-seed", message: "Required by the selected server module." } });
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
  for (const id of api.units) {
    for (const path of Object.values(serverModuleBoundaryPaths(architecture, id, `${root}/${architecture.directories.units}/${id}`)).filter((part): part is string => !!part)) {
      if (!byPath.has(path)) byPath.set(path, { kind: "directory", path, technical: true,
        reason: { code: "system-seed", message: `Declared module boundary for ${id}.` } });
    }
  }
  const entries = [...byPath.values()].sort((left, right) => left.path.split("/").length - right.path.split("/").length || lexical(left.path, right.path));
  const config = authorRepositoryConfiguration(runtime.config);
  return { apiVersion: "monoatlas.seed-project/v1" as const, design: publicDesign, architecture: { profile: "full-system", version: 1 } as const,
    config, entries, fingerprint: seedDataFingerprint(entries) };
}

/** Reviewable proposal only; environment tasks and installation are never executed. */
export function createSystemIntegrationPlan(before: SystemInput, after: SystemInput, operations: SystemSeedOperations,
  renderProject: typeof createSystemSeedProject = createSystemSeedProject): IntegrationPlan {
  const previous = renderProject(before, operations);
  const candidate = renderProject(after, operations);
  const oldFiles = new Map(previous.entries.filter(({ kind }) => kind === "file").map((entry) => [entry.path, entry]));
  const newFiles = new Map(candidate.entries.filter(({ kind }) => kind === "file").map((entry) => [entry.path, entry]));
  const changes = [...new Set([...oldFiles.keys(), ...newFiles.keys()])].sort(lexical).flatMap((path) => {
    const oldFile = oldFiles.get(path), newFile = newFiles.get(path);
    if (oldFile?.content === newFile?.content) return [];
    const kind = !oldFile ? "create" : !newFile ? "delete" : "update";
    return [{ kind, path,
      beforeFingerprint: oldFile?.contentFingerprint ?? null, afterFingerprint: newFile?.contentFingerprint ?? null,
      ...(newFile ? { content: newFile.content } : {}) } as const];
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
      "Repository-wide adoption, journaled apply and recovery belong to the monorepo change workflow."] } as const;
}
