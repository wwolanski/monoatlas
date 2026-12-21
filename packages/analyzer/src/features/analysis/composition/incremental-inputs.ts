import { createRequire } from "node:module";
import path from "node:path";
import { Worker } from "node:worker_threads";

import type { WorkspaceContext, WorkspaceOperations } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import { discoverWorkspaceProjects } from "#src/features/analysis/composition/operations/projects.js";
import type { ScheduledTask } from "#src/features/analysis/composition/provider-cache.types.js";
import { workspaceCache } from "#src/features/analysis/composition/workspace-cache.js";
import { cacheDigest } from "#src/features/repository/cache.js";
import { isIsolatedLintModule, observeProjectConsumers } from "#src/features/repository/typescript.js";

type Preparation = Parameters<NonNullable<WorkspaceOperations["prepareProviders"]>>[0];
type Cache = NonNullable<ReturnType<typeof workspaceCache>["cache"]>;
type Request = Parameters<typeof observeProjectConsumers>;
type Consumers = ReturnType<typeof observeProjectConsumers>;
const digest = (value: unknown) => cacheDigest(JSON.stringify(value));
const relative = (root: string, file: string) => path.relative(root, path.resolve(root, file)).split(path.sep).join("/");

// On a warm edit only package locality needs the refreshed cross-project
// index. Use one bounded slot while the other providers inspect the edit.
function refresh(requests: Request[], context: WorkspaceContext): Promise<Consumers[] | undefined> {
  const script = createRequire(import.meta.url).resolve("#src/features/analysis/composition/consumer-worker.js");
  const worker = new Worker(script, { workerData: requests,
    resourceLimits: { maxOldGenerationSizeMb: context.execution?.workerMemoryMb } });
  return new Promise((resolve) => {
    const stop = () => { void worker.terminate(); };
    if (context.signal?.aborted) stop();
    else context.signal?.addEventListener("abort", stop, { once: true });
    const timer = setTimeout(stop, context.execution?.timeoutMs ?? 120000);
    let result: Consumers[] | undefined;
    worker.once("message", (value: Consumers[]) => { result = value; });
    worker.once("error", () => { result = undefined; });
    worker.once("exit", (code) => {
      clearTimeout(timer);
      context.signal?.removeEventListener("abort", stop);
      resolve(code === 0 ? result : undefined);
    });
  });
}

// A type's consumers may live outside its package. Cache the compiler's
// declaration-to-consumer relation per project, together with the actual files
// loaded by that program. A new import changes an existing input or the layout.
type ProjectInputs = Pick<Preparation, "inventory" | "projects">;

function projectFacts(cache: Cache, { inventory, projects }: ProjectInputs, context: WorkspaceContext, parallel: boolean, background = false) {
  // Compiler observations do not depend on the command, pool size or timeout.
  const common = digest([cache.common, cache.layout, cache.installation, projects, inventory.files]);
  const { root, config } = context;
  const ignored = config.tooling.typeLocality?.ignoredPrefixes ?? [];
  const packages = new Set(config.model.packages.map((pkg) => pkg.workspaceId));
  const owners = new Map(inventory.files.filter((file) => packages.has(file.workspaceId))
    .map((file) => [path.resolve(root, file.path), file.workspaceId]));
  const index = new Map<string, Consumers["consumers"]>();
  const references = new Map<string, NonNullable<Consumers["local"]>>();
  const clients = new Set(config.model.applications.filter((app) => app.profile?.id === "react-client").map((app) => app.workspaceId));
  const uses = new Map<string, string[]>();
  const inputs = new Map<string, string[]>();
  const pending: { request: Request; accept: (result: Consumers) => void }[] = [];
  let warm = true;
  const fingerprint = (paths: string[]) => digest(paths.map((file) => cache.modules.get(file)));
  for (const project of projects) {
    const members = new Set(project.fileNames.map((file) => relative(root, file)));
    const files = inventory.files.filter((file) => file.workspaceId === project.workspaceId &&
      !file.toolingConfig && members.has(file.path)).map((file) => file.path);
    if (!files.length || !owners.size) continue;
    const projectKey = JSON.stringify([root, project.path, files, ignored]);
    const key = digest([common, projectKey]);
    const stored = cache.get<{ inputs: string[] }>("project-membership", key);
    if (stored) {
      inputs.set(project.path, stored.inputs);
      const consumers = cache.get<Pick<Consumers, "consumers" | "local">>("project-consumers", digest([key, stored.inputs, fingerprint(stored.inputs)]));
      if (consumers) {
        index.set(projectKey, consumers.consumers);
        if (consumers.local) references.set(path.resolve(root, project.path), consumers.local);
        continue;
      }
    } else warm = false;
    const external = new Set([...owners].filter(([, id]) => id !== project.workspaceId).map(([file]) => file));
    pending.push({ request: [root, { path: project.path, files }, ignored, external, clients.has(project.workspaceId)], accept(facts) {
      facts.inputs = facts.inputs.filter((file) => cache.modules.has(file));
      inputs.set(project.path, facts.inputs);
      index.set(projectKey, facts.consumers);
      if (facts.local) references.set(path.resolve(root, project.path), facts.local);
      if (!stored || digest(stored.inputs) !== digest(facts.inputs)) cache.put("project-membership", key, { inputs: facts.inputs });
      cache.put("project-consumers", digest([key, facts.inputs, fingerprint(facts.inputs)]), { consumers: facts.consumers, local: facts.local });
    } });
  }
  const deferred = pending.length > 0 && (background || warm && parallel && pending.length <= 3);
  const load = () => refresh(pending.map(({ request }) => request), context);
  if (!deferred) for (const item of pending) item.accept(observeProjectConsumers(...item.request));
  function summarize() {
    for (const consumersByType of index.values()) {
      for (const [declaration, consumers] of consumersByType) {
        const [filename] = JSON.parse(declaration) as [string];
        const id = owners.get(filename);
        if (!id) continue;
        const entries = uses.get(id) ?? [];
        entries.push(JSON.stringify([declaration, ...consumers]));
        uses.set(id, entries);
      }
    }
    for (const entries of uses.values()) entries.sort();
  }
  if (!deferred) summarize();
  return { index, uses, inputs, references, update: deferred ? async () => {
    const results = await load();
    if (!results || results.length !== pending.length) throw new Error("Missing consumer project observations.");
    pending.forEach((item, i) => item.accept(results[i]));
    summarize();
  } : undefined };
}

// A change to a script or module augmentation can affect every file of a
// program. Only narrow lint for ordinary modules in both generations.
function planClientLint(cache: Cache, task: ScheduledTask, root: string, common: string,
  paths: string[], outgoing: Map<string, string[]>) {
  const key = digest([common, task.context.ownerWorkspaceIds, paths.map((file) => [file, outgoing.get(file)])]);
  const stored = cache.get<{ inputs: Map<string, string>; isolated: Set<string>; lintGroups: unknown }>("client-lint-groups", key);
  const inputs = new Map<string, string>();
  const isolated = new Set<string>();
  const changed = new Set<string>();
  for (const file of paths) {
    const hash = cache.modules.get(file);
    if (!hash) continue;
    inputs.set(file, hash);
    if (stored?.inputs.get(file) === hash) {
      if (stored.isolated.has(file)) isolated.add(file);
      continue;
    }
    changed.add(file);
    if (isIsolatedLintModule(path.resolve(root, file))) isolated.add(file);
  }
  task.lintSnapshot = { key, inputs, isolated };
  task.context.collectLintGroups = true;
  if (!stored || !changed.size || inputs.size !== stored.inputs.size ||
    [...changed].some((file) => !isolated.has(file) || !stored.isolated.has(file))) return;
  const importers = new Map<string, string[]>();
  for (const [file, targets] of outgoing) for (const target of targets) {
    const sources = importers.get(target) ?? [];
    sources.push(file);
    importers.set(target, sources);
  }
  for (const file of changed) for (const importer of importers.get(file) ?? []) changed.add(importer);
  task.context.previousLint = { groups: stored.lintGroups, changed };
}

/** Select input bytes for reusable work. Execution and freshness still use
 * the complete checkout fingerprint, including files outside the selection. */
export function planIncrementalInputs(cache: Cache, input: Preparation, context: WorkspaceContext, queue: ScheduledTask[], parallel: boolean): (() => Promise<boolean>) | undefined {
  const { inventory, projects, graph, scope, toolchain } = input;
  const { root, command, config, execution, eslintArgs } = context;
  if (!input.identity || !scope.full || command !== "check" || eslintArgs?.length || context.extension?.extendConfig || Object.keys(context.extension?.rules ?? {}).length ||
    graph.errors.length || graph.prerequisites.length || inventory.issues.length) return;
  const files = new Map(inventory.files.map((file) => [file.path, file]));
  if (inventory.files.some((file) => !cache.modules.has(file.path) && !/\.d\.[cm]?ts$/i.test(file.path))) return;
  const common = digest([cache.common, cache.layout, cache.installation, config.model.fingerprint, input.semanticFingerprint, toolchain,
    execution?.timeoutMs, execution?.workerMemoryMb, scope, projects, inventory.files,
    [...cache.modules].filter(([name]) => !files.has(name) || files.get(name)?.toolingConfig)]);
  const clients = new Set(config.model.applications.filter((app) => app.profile?.id === "react-client").map((app) => app.workspaceId));
  const servers = new Set(config.model.applications.filter((app) => app.profile?.id === "node-server").map((app) => app.workspaceId));
  const lint = new Set(inventory.nodes.filter((node) => node.managed !== false && node.owner?.kind !== "package" && !clients.has(node.id)).map((node) => node.id));
  const outgoing = new Map<string, string[]>();
  for (const edge of graph.edges) {
    if (!edge.path) return;
    const targets = outgoing.get(edge.path) ?? [];
    for (const target of [edge.sourceTarget, edge.target]) if (target && cache.modules.has(target)) targets.push(target);
    outgoing.set(edge.path, targets);
  }
  const facts = projectFacts(cache, input, context, parallel);
  function closure(owners: Set<string>, projectId?: string) {
    const paths = new Set<string>();
    if (!projectId) for (const file of inventory.files) if (owners.has(file.workspaceId)) paths.add(file.path);
    const selected = new Set(projects.filter((project) => projectId ? project.path === projectId : owners.has(project.workspaceId)));
    for (const project of selected) {
      for (const file of project.fileNames) paths.add(relative(root, file));
      for (const file of facts.inputs.get(project.path) ?? []) paths.add(file);
      for (const ref of project.references ?? []) {
        const dependency = projects.find((item) => item.path === relative(root, ref));
        if (dependency) selected.add(dependency);
      }
    }
    for (const file of paths) for (const target of outgoing.get(file) ?? []) paths.add(target);
    return [...paths].sort().map((file) => [file, cache.modules.get(file)] as const);
  }
  function select(task: ScheduledTask) {
    const { ownerWorkspaceIds, toolPart, clientPart, job } = task.context;
    const owners = new Set(ownerWorkspaceIds);
    let inputs: unknown;
    if (task.id === "clients" && owners.size) {
      const selection = closure(owners);
      if (clientPart === "native") task.context.localReferences = facts.references;
      if (clientPart === "lint") planClientLint(cache, task, root, common, selection.map(([file]) => file), outgoing);
      inputs = selection;
    }
    else if (task.id === "servers") inputs = closure(servers);
    else if (task.id === "tools" && toolPart === "lint") inputs = closure(lint);
    else if (task.id === "tools" && toolPart === "packages" && owners.size) {
      task.context.consumerProjectsIndex = facts.index;
      inputs = [closure(owners), [...owners].map((owner) => facts.uses.get(owner))];
    } else if (task.id === "typecheck-project" && job && projects.some((project) => project.path === job.projectId)) {
      inputs = closure(owners, job.projectId);
    } else if (task.id === "testing-static") {
      const testing = (inventory as { testingFiles?: Map<string, { role: string }> }).testingFiles;
      if (!testing) return;
      inputs = [graph.edges, [...testing].map(([file, fact]) => [file, fact, fact.role === "production" ? null : cache.modules.get(file)])];
    } else return;
    task.cacheInput = digest([common, task.id, toolPart, clientPart, job?.projectId, ownerWorkspaceIds, inputs]);
  }
  for (const task of queue) {
    if (!facts.update || task.context.toolPart !== "packages") select(task);
  }
  const update = facts.update;
  if (!update) return;
  return async () => {
    const before = digest([...facts.inputs]);
    await update();
    for (const task of queue) if (task.context.toolPart === "packages") select(task);
    return before === digest([...facts.inputs]);
  };
}


// Called only after the lightweight index has been published. Re-open with
// installation validation and never run providers or load repository extensions.
export async function warmWorkspaceIndex(root: string, config: WorkspaceContext["config"], snapshot: string,
  signal?: AbortSignal): Promise<boolean> {
  const context: WorkspaceContext = { root, config, command: "check", signal };
  const { cache, discover, observe } = workspaceCache(context);
  if (!cache) return false;
  try {
    if (signal?.aborted || cache.inventorySnapshot !== snapshot) return false;
    const inventory = discover(context);
    const { projects, errors } = discoverWorkspaceProjects({ root, config, inventory });
    if (inventory.issues.length || errors.length) return false;
    const graph = observe({ ...context, inventory, projects, projectErrors: [] });
    if (graph.errors.length || graph.prerequisites.length) return false;
    const facts = projectFacts(cache, { inventory, projects }, context, true, true);
    await facts.update?.();
    return !signal?.aborted && cache.commit() && !cache.stats.invalid && !cache.stats.bypassed.storage;
  } finally { cache.close(); }
}
