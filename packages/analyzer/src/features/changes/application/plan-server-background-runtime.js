import { canonicalJson } from "#src/features/architecture/domain/canonical-json.js";

function architectureWithoutManagedSettings(architecture) {
  const result = structuredClone(architecture);
  const publicationRoute = result?.fastify?.options?.openapiPublication?.route;
  if (result?.fastify) {
    delete result.fastify.options;
    if (publicationRoute && Array.isArray(result.fastify.routes)) {
      result.fastify.routes = result.fastify.routes.filter((route) =>
        !(route.kind === "technical" && route.method === "GET" && route.url === publicationRoute));
    }
  }
  if (result?.schedule) delete result.schedule.jobs;
  if (result?.workers) {
    delete result.workers.queues;
    delete result.workers.consumers;
  }
  return result;
}

function architectureWithoutBackgroundSettings(architecture) {
  const result = architectureWithoutManagedSettings(architecture);
  if (result?.schedule) delete result.schedule;
  if (result?.workers) delete result.workers;
  return result;
}

function scheduleWithoutJobs(schedule) {
  if (!schedule) return schedule;
  const result = structuredClone(schedule);
  delete result.jobs;
  return result;
}

function workersWithoutDeclarations(workers) {
  if (!workers) return workers;
  const result = structuredClone(workers);
  delete result.queues;
  delete result.consumers;
  return result;
}

function registrationChange(before, after, key, workspace, context, previousArchitecture, nextArchitecture) {
  const previous = before[key];
  const next = after[key];
  const changed = canonicalJson(previous) !== canonicalJson(next);
  if (!changed) return { changed: false, managed: true };

  if (canonicalJson(key === "schedule" ? scheduleWithoutJobs(previous) : workersWithoutDeclarations(previous)) !==
      canonicalJson(key === "schedule" ? scheduleWithoutJobs(next) : workersWithoutDeclarations(next))) {
    return { changed: true, managed: false, path: workspace?.root };
  }
  if (!previous || !next) return { changed: true, managed: false, path: workspace?.root };

  const declarationField = key === "schedule" ? "jobs" : "consumers";
  if (canonicalJson(previous[declarationField]) === canonicalJson(next[declarationField]) &&
      key === "workers" && canonicalJson(previous.queues) !== canonicalJson(next.queues)) {
    return { changed: true, managed: true, path: workspace?.root };
  }

  const previousEntry = context.adapter.projectServerRuntimeRegistration(key, workspace?.root, previous, previousArchitecture);
  const nextEntry = context.adapter.projectServerRuntimeRegistration(key, workspace?.root, next, nextArchitecture);
  if (!previousEntry || !nextEntry || previousEntry.path !== nextEntry.path || typeof previousEntry.content !== "string" ||
      typeof nextEntry.content !== "string" || !workspace || context.observe(previousEntry.path).kind !== "file" ||
      context.read(previousEntry.path) !== previousEntry.content) {
    return { changed: true, managed: false, path: previousEntry?.path ?? workspace?.root };
  }
  return { changed: true, managed: true, path: previousEntry.path, contents: nextEntry.content };
}

/** Correct generated schedule and worker registration entries for declaration changes. */
export function planServerBackgroundRuntime(context, { applicationId, workspace, previousArchitecture, nextArchitecture }) {
  const before = { schedule: previousArchitecture?.schedule ?? null, workers: previousArchitecture?.workers ?? null };
  const after = { schedule: nextArchitecture?.schedule ?? null, workers: nextArchitecture?.workers ?? null };
  if (canonicalJson(before) === canonicalJson(after)) return { changed: false };

  const onlyRuntimeSettingsChanged = canonicalJson(architectureWithoutBackgroundSettings(previousArchitecture)) ===
    canonicalJson(architectureWithoutBackgroundSettings(nextArchitecture));
  if (!onlyRuntimeSettingsChanged) return { changed: true, handled: false };

  const plans = [
    registrationChange(before, after, "schedule", workspace, context, previousArchitecture, nextArchitecture),
    registrationChange(before, after, "workers", workspace, context, previousArchitecture, nextArchitecture),
  ];
  const changed = plans.filter((plan) => plan.changed);
  const unrecognized = changed.find((plan) => !plan.managed);
  if (unrecognized) {
    context.task("configure-server-background-runtime", unrecognized.path,
      `Update the schedule or worker registration for application "${applicationId}". The current source does not match the generated entry for its declared bootstrap and adapter.`);
    return { changed: true, handled: true };
  }

  for (const plan of changed) {
    if (plan.contents !== undefined) context.update(plan.path, plan.contents, "server-background-registration");
  }
  context.task("verify-server-background-runtime", workspace?.root,
    `Run the declared schedule and worker runtime checks for application "${applicationId}".`);
  return { changed: true, handled: true };
}

/** True when all architecture differences are confined to supported runtime declarations. */
export function isServerRuntimeSettingsChange(previousArchitecture, nextArchitecture) {
  return canonicalJson(architectureWithoutManagedSettings(previousArchitecture)) ===
    canonicalJson(architectureWithoutManagedSettings(nextArchitecture));
}
