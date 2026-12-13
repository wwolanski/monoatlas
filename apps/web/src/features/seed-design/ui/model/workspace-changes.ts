import { getHttpRuntimeOptionsDefinition } from "@monoatlas/analyzer/architecture";

import { packageEnvironments, packageResponsibilities, serverSettings } from "@web/shared/ui/architecture/model/workspace-presentation.js";

import type { FastifyRuntimeOptions, RepositoryModelConfig, ServerArchitectureConfig } from "@monoatlas/analyzer/architecture";

interface Setting {
  id: string;
  owner: string;
  label: string;
  value: string;
}

const httpOptions = getHttpRuntimeOptionsDefinition().options;
const list = (items: readonly string[]) => items.join(", ") || "None";
const toggle = (enabled: boolean) => enabled ? "On" : "Off";

function httpSettings({ cors, helmet, rateLimit, multipart, jwt, openapiExport, openapiPublication }: FastifyRuntimeOptions) {
  const values: Record<string, [string, string]> = {};
  if (rateLimit) values["http/rateLimit"] = [httpOptions.rateLimit.label, rateLimit.max + " requests per " + rateLimit.timeWindowMs + " ms"];
  if (cors) {
    values["http/cors"] = [httpOptions.cors.label, "value" in cors.origin ? cors.origin.value : "From " + cors.origin.env];
    values["http/credentials"] = ["CORS · Allow credentials", toggle(cors.credentials)];
    values["http/reject"] = ["CORS · Reject invalid origins", toggle(cors.rejectInvalidOrigin)];
  }
  if (helmet) values["http/helmet"] = [httpOptions.helmet.label, "On"];
  if (multipart) {
    values["http/multipart"] = [httpOptions.multipart.label, multipart.files + " files · " + multipart.fileSize + " bytes each"];
    values["http/fields"] = ["Form limits", multipart.fields + " fields · " + multipart.fieldSize + " bytes each · " + multipart.fieldNameSize + " bytes per name · " + multipart.parts + " parts"];
    values["http/tooLarge"] = ["Reject oversized files", toggle(multipart.throwFileSizeLimit)];
  }
  if (jwt) values["http/jwt"] = [httpOptions.jwt.label, "Key from " + jwt.secretEnv];
  if (openapiExport) values["http/export"] = [httpOptions.openapiExport.label, openapiExport.artifact];
  if (openapiPublication) values["http/publication"] = [httpOptions.openapiPublication.label, openapiPublication.route];
  return values;
}

function serverSettingsFor(server: ServerArchitectureConfig) {
  const values: Record<string, [string, string]> = {};
  const { fastify, schedule, workers, logging } = server;
  for (const id of ["fastify", "schedule", "workers"] as const) {
    values[id] = [serverSettings[id], toggle(Boolean(server[id]))];
  }
  for (const [id, module] of Object.entries(server.modules)) {
    values["ports/" + id] = [id + " · Ports and adapters", !module.portsAndAdapters ? "Off" :
      module.portsAndAdaptersLayout === "directional" ? "In and out" : "Flat"];
    values["storage/" + id] = [id + " · Storage", module.storage === "postgres" ? "PostgreSQL" : module.storage === "memory" ? "Memory" : "Not declared"];
  }
  if (fastify) {
    values.routes = ["Modules exposing routes", list(Object.keys(fastify.modules))];
    values.logging = ["Request logging", toggle(Boolean(logging?.requests))];
    if (logging?.requests) values.redact = ["Hidden fields", list(logging.redact)];
    Object.assign(values, httpSettings(fastify.options));
  }
  for (const job of schedule?.jobs ?? []) {
    const when = "everyMs" in job.schedule ? "Every " + job.schedule.everyMs + " ms" : job.schedule.time + " " + job.schedule.timeZone;
    values["job/" + job.id] = ["Job · " + job.id, when + " → " + job.handler.module + "." + job.handler.export];
  }
  if (workers) {
    values.queues = ["Queues", list(workers.queues)];
    values.adapter = ["Queue adapter", workers.adapter.kind === "memory" ? "Memory" : workers.adapter.file];
    for (const consumer of workers.consumers) {
      values["consumer/" + consumer.id] = ["Consumer · " + consumer.id, consumer.queue + " → " + consumer.handler.module + "." + consumer.handler.export];
    }
  }
  return values;
}

function workspaceSettings(config: RepositoryModelConfig) {
  const settings = new Map<string, Setting>();
  for (const [owner, app] of Object.entries(config.applications)) {
    if (app.architecture?.profile !== "module-layered") continue;
    for (const [id, [label, value]] of Object.entries(serverSettingsFor(app.architecture))) {
      settings.set("server/" + owner + "/" + id, { id: id.split("/")[0], owner, label, value });
    }
  }
  for (const [owner, pkg] of Object.entries(config.packages)) {
    const add = (label: string, value: string) => settings.set("package/" + owner + "/" + label, { id: "package", owner, label, value });
    add("Package name", pkg.name);
    add("Responsibility", pkg.contract ? packageResponsibilities[pkg.contract.kind].label : "Not declared");
    if (pkg.contract) add("Distribution", pkg.contract.distribution === "source" ? "Private source" : "Built package");
    add("Supported runtimes", list(pkg.capabilities.map((id) => packageEnvironments[id])));
    add("Allowed dependencies", pkg.policy.allowedDependencies ? list(pkg.policy.allowedDependencies) : "Any");
    add("Package layout", pkg.policy.layout === "feature-layered" ? "Feature layered" : pkg.policy.layout);
    for (const [feature, item] of Object.entries(pkg.policy.features ?? {})) {
      add(`${feature} · Ports and adapters`, item.portsAndAdaptersLayout ?? "Off");
      if (item.publicEntries?.length) add(`${feature} · Additional entries`, list(item.publicEntries));
    }
    add("Ports and adapters", pkg.policy.portsAndAdapters ? (pkg.policy.portsAndAdaptersLayout ?? "flat") : "Off");
  }
  return settings;
}

export function workspaceChanges(before: RepositoryModelConfig, after: RepositoryModelConfig): Array<Setting & { key: string; from: string; to: string }> {
  const left = workspaceSettings(before);
  const right = workspaceSettings(after);
  return [...new Set([...left.keys(), ...right.keys()])].flatMap((key) => {
    const previous = left.get(key);
    const current = right.get(key);
    const item = current ?? previous;
    if (!item || current?.value === previous?.value) return [];
    return [{ key, ...item, from: previous?.value ?? "Inactive", to: current?.value ?? "Inactive" }];
  });
}
