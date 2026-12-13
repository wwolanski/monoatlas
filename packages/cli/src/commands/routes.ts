import { type FastifyRouteInspection, type FastifyRoutePolicy, type FastifyRouteObservation, inspectFastifyRoutes } from "@monoatlas/analyzer/http";
import { planRepositoryChange, saveRepositoryChangePlan } from "@monoatlas/analyzer/workspace";

import type { CliResult, CommandOptions } from "#cli/cli-contract.types.js";
import { commandError } from "#cli/command-error.js";
import { writeJson } from "#cli/presentation/write-json.js";

function parseArguments(forwarded: string[]) {
  let applicationId;
  const adopted = [];
  const adoptedWeaker = [];
  let expectedFingerprint;
  let save;
  for (let index = 0; index < forwarded.length; index += 1) {
    const argument = forwarded[index];
    if (!argument.startsWith("-")) {
      if (applicationId !== undefined) throw new Error("routes accepts one application ID.");
      applicationId = argument;
      continue;
    }
    const [flag, inline] = argument.split(/=(.*)/s);
    if (["--adopt", "--adopt-weaker", "--expected-fingerprint", "--save"].includes(flag)) {
      const value = inline ?? forwarded[++index];
      if (!value || value.startsWith("-")) throw new Error(`${flag} requires a value.`);
      if (flag === "--adopt") adopted.push(value);
      else if (flag === "--adopt-weaker") adoptedWeaker.push(value);
      else if (flag === "--expected-fingerprint") {
        if (expectedFingerprint !== undefined) throw new Error("--expected-fingerprint can only be supplied once.");
        expectedFingerprint = value;
      } else {
        if (save !== undefined) throw new Error("--save can only be supplied once.");
        save = value;
      }
      continue;
    }
    throw new Error(`Unknown routes option ${flag}.`);
  }
  if (!applicationId) throw new Error("routes requires one application ID.");
  return { applicationId, adopted, adoptedWeaker, expectedFingerprint, save };
}

function parseRouteSelector(value: string) {
  const separator = value.indexOf(" ");
  if (separator <= 0 || !value.slice(separator + 1).startsWith("/")) {
    throw new Error(`Invalid --adopt value ${JSON.stringify(value)}. Use METHOD /path.`);
  }
  return { method: value.slice(0, separator).toUpperCase(), url: value.slice(separator + 1) };
}

function responseSummary(responses: FastifyRoutePolicy["success"] = []) {
  return responses.length ? responses.map(({ status, contentType }) => `${status} ${contentType ?? "(no content)"}`).join(", ") : "none";
}

function contractSummary(contract: FastifyRoutePolicy | null) {
  if (!contract) return "not declared";
  return `${contract.kind} · ${contract.file} · body schema ${contract.body ? "yes" : "no"} · query schema ${contract.query ? "yes" : "no"} · success: ${responseSummary(contract.success)} · errors: ${responseSummary(contract.errors)}`;
}

function ownerSummary(owner: FastifyRouteObservation["owner"]) {
  if (!owner || typeof owner !== "object") return "owner unresolved";
  if (owner.kind === "business-unit") return `unit ${owner.unitId}`;
  if (owner.kind === "application") return `application ${owner.applicationId}`;
  if (owner.kind === "package") return `package ${owner.packageId}`;
  if (owner.kind === "technical") return `technical ${owner.technicalId}`;
  return owner.kind === "repository" ? "repository" : "owner unresolved";
}

function routeText(inspection: FastifyRouteInspection, plan?: { status: string; operations?: { kind: string; path?: string }[] }, saved?: { path: string } | null) {
  const lines = [`Fastify routes for ${inspection.applicationId} — fingerprint ${inspection.fingerprint}`];
  for (const route of inspection.routes) {
    lines.push(`${route.status.padEnd(12)} ${route.method} ${route.url} (${route.source ?? "unclassified"})`);
    if (route.weakens) lines.push("  Review decision required: proposed contract weakens existing requirements.");
    for (const observation of route.observed ?? []) {
      lines.push(`  Observed: ${observation.file ?? "unknown file"}${observation.line ? `:${observation.line}` : ""} · ${ownerSummary(observation.owner)}${observation.reachable === false ? " · unreachable" : ""}`);
    }
    if (route.declaration || route.proposal) {
      lines.push(`  Before: ${contractSummary(route.declaration)}`);
      lines.push(`  After:  ${route.proposal ? contractSummary(route.proposal) : `no complete proposal (${route.status})`}`);
    }
    for (const issue of route.issues ?? []) lines.push(`  Review issue: ${issue}`);
  }
  for (const item of inspection.unknown ?? []) lines.push(`Unknown: ${("message" in item && typeof item.message === "string" ? item.message : undefined) ?? item.reason ?? JSON.stringify(item)}`);
  for (const item of inspection.errors ?? []) lines.push(`Error: ${item.message ?? JSON.stringify(item)}`);
  if (plan) {
    lines.push(`Plan: ${plan.status}`);
    for (const operation of plan.operations ?? []) lines.push(`Operation: ${operation.kind} ${operation.path ?? "configuration"}`);
    if (saved) lines.push(`Saved: ${saved.path}`);
    lines.push("Configuration is unchanged until the saved plan is explicitly applied.");
  }
  return lines.join("\n");
}

export function runRoutesCommand({ root, forwarded, format = "json", write }: CommandOptions): CliResult & Record<string, unknown> {
  let args;
  try {
    args = parseArguments(forwarded);
    const inspection = inspectFastifyRoutes({ root, applicationId: args.applicationId });
    if (args.expectedFingerprint && args.expectedFingerprint !== inspection.fingerprint) {
      throw Object.assign(new Error("The inspected route inventory changed. Inspect the routes again before creating a plan."), { code: "ROUTE_INVENTORY_CHANGED" });
    }
    if (!args.adopted.length && !args.adoptedWeaker.length) {
      if (args.save) throw new Error("--save requires at least one --adopt route.");
      if (args.expectedFingerprint) throw new Error("--expected-fingerprint requires at least one --adopt route.");
      if (format === "json") writeJson(write, inspection);
      else write(routeText(inspection));
      return { ...inspection, command: "routes", ok: inspection.errors.length === 0, diagnostics: [], errors: inspection.errors };
    }

    const routes = [
      ...args.adopted.map((value) => ({ ...parseRouteSelector(value), explicitWeakening: false })),
      ...args.adoptedWeaker.map((value) => ({ ...parseRouteSelector(value), explicitWeakening: true })),
    ];
    const keys = new Set<string>();
    for (const selected of routes) {
      const key = `${selected.method} ${selected.url}`;
      if (keys.has(key)) throw new Error(`Route selected more than once: ${key}.`);
      keys.add(key);
      const candidate = inspection.routes.find((route) => route.method === selected.method && route.url === selected.url);
      if (!candidate) throw new Error(`The route was not found in the inspection: ${key}.`);
      if (candidate.source === "openapi") {
        throw new Error(`The route is owned by an OpenAPI declaration and must be changed through that specification: ${key}.`);
      }
      if (candidate.weakens && !selected.explicitWeakening) {
        throw new Error(`The route proposal weakens existing requirements. Select it with --adopt-weaker to acknowledge that change: ${key}.`);
      }
      if (!candidate.weakens && selected.explicitWeakening) {
        throw new Error(`--adopt-weaker applies only to proposals that weaken existing requirements: ${key}.`);
      }
      if (!["new", "changed"].includes(candidate.status) || !candidate.proposal) {
        throw new Error(`The route has no complete adoptable proposal: ${key} (${candidate.status}).`);
      }
    }
    const plan = planRepositoryChange({ root, change: {
      kind: "configure-fastify-routes",
      scope: { kind: "application", applicationId: args.applicationId },
      routes: routes.map(({ method, url, explicitWeakening }) => ({ method, url, ...(explicitWeakening ? { allowWeakening: true } : {}) })),
      expectedFingerprint: inspection.fingerprint,
    } });
    const saved = args.save && plan.status === "reviewable" ? saveRepositoryChangePlan({ root, plan, target: args.save }) : null;
    const result = { ...inspection, plan, saved };
    if (format === "json") writeJson(write, result);
    else write(routeText(inspection, plan, saved));
    return { ...result, command: "routes", ok: plan.status !== "blocked", diagnostics: [], errors: [] };
  } catch (error) {
    const errors = [commandError(error, "ROUTES_COMMAND_ERROR")];
    const result = { apiVersion: "monoatlas.fastify-route-command/v1", command: "routes", applicationId: args?.applicationId ?? null,
      errors, diagnostics: [] };
    if (format === "json") writeJson(write, result);
    else write(`ERROR ${errors[0].code}\n${errors[0].message}`);
    return { ...result, ok: false };
  }
}
