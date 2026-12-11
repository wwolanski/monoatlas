import fs from "node:fs";
import path from "node:path";

import { analyzeRepository } from "@monoatlas/analyzer";
import { readRepositoryConfig } from "@monoatlas/analyzer/config";

import { clipAnalysisText, writeAnalysisRows } from "#cli/presentation/analysis-preview.js";
import { configurationFailure, outputDiagnosticSummary, outputDiagnostics } from "#cli/presentation/diagnostics.js";
import { outputAnalysisExecution, outputExecutionSummary, outputOtherExecutionOutcomes } from "#cli/presentation/execution.js";
import { writeJson } from "#cli/presentation/write-json.js";

function fallbackMessage(reason) {
  return typeof reason === "string" ? reason : reason.message ?? JSON.stringify(reason);
}

function outputScope(analysisScope, limit, write) {
  if (!analysisScope) write("Analysis scope could not be resolved.");
  else if (analysisScope.mode === "full" && analysisScope.requested == null) {
    write("Analysis scope: full (scope omitted)");
  } else {
    const selected = analysisScope.selectedWorkspaceIds ?? analysisScope.selected ?? [];
    const owners = selected.slice(0, limit).join(", ");
    const selection = owners ? `; selected owners: ${owners}` : "";
    const scope = `Analysis scope: ${analysisScope.mode ?? "unknown"}${selection}`;
    const preview = limit === Infinity ? scope : clipAnalysisText(scope);
    write(preview);
    if (selected.length > limit || preview !== scope) {
      write(`Selected ${selected.length} owners. Use --select /scope/selectedWorkspaceIds to page through the list.`);
    }
  }
  writeAnalysisRows({ items: analysisScope?.fallbackReasons ?? [], limit, label: "scope fallback reasons",
    pointer: "/scope/fallbackReasons", render: (reason) => `Scope fallback: ${fallbackMessage(reason)}`, write });
  writeAnalysisRows({ items: analysisScope?.fallbackFacts ?? [], limit, label: "scope fallback facts",
    pointer: "/scope/fallbackFacts",
    render: (fact) => `  ${[fact.path, fact.specifier, fact.reason].filter(Boolean).join(" — ")}`, write });
}

export async function runAnalysisCommand({
  command,
  repositoryRoot,
  requestedFormat,
  detailed,
  full = false,
  forwarded,
  scope,
  gitBase,
  execution,
  cacheDirectory,
  write,
  writeOutput,
  signal,
}) {
  const configPath = path.join(repositoryRoot, ".monoatlas/config.yaml");
  let preparationIssue;
  try {
    if (!fs.statSync(configPath).isFile()) {
      preparationIssue = {
        field: ".monoatlas/config.yaml",
        message: `Configuration path "${configPath}" must be a regular file.`,
      };
    }
  } catch (error) {
    preparationIssue = {
      field: ".monoatlas/config.yaml",
      message: error.code === "ENOENT"
        ? `Configuration file "${configPath}" is missing.`
        : `Configuration file "${configPath}" could not be accessed: ${error.message}`,
      ...(error.code === "ENOENT" ? {
        hint: `Run \`matlas init\` from \`${repositoryRoot}\` to prepare the repository, then rerun \`matlas ${command}\`.`,
      } : {}),
    };
  }
  if (preparationIssue) {
    return configurationFailure({
      command,
      root: repositoryRoot,
      format: requestedFormat,
      issues: [preparationIssue],
      write,
    });
  }

  if (gitBase && scope.paths.length === 0) {
    const skipped = { apiVersion: "monoatlas.analysis-skip/v1", command, status: "not-run", reason: "no-changed-paths",
      baseRevision: gitBase, paths: [], ok: true, diagnostics: [], errors: [] };
    const format = requestedFormat ?? readRepositoryConfig(repositoryRoot).parsed?.tooling?.tools?.output?.format;
    if (format === "json") writeJson(write, skipped);
    else write(`No changed paths since ${gitBase}. Analysis skipped.`);
    return skipped;
  }

  function onCheckResources(resources, configuredFormat) {
    if ((requestedFormat ?? configuredFormat) === "json") return;
    const source = (key) => resources.automatic.includes(key) ? "auto" : "manual";
    const settings = [
      `--workers ${resources.concurrency} (${source("concurrency")})`,
      `--memory-budget ${resources.memoryBudgetMb} MiB (${source("memoryBudgetMb")})`,
      `--worker-memory ${resources.workerMemoryMb} MiB (${source("workerMemoryMb")})`,
    ];
    if (execution?.timeoutMs) settings.push(`--timeout ${execution.timeoutMs} ms (manual)`);
    if (resources.capacity < resources.concurrency) settings.push(`effective worker limit ${resources.capacity}`);
    write(`Running check | ${settings.join(" | ")}`);
  }

  const showDetails = command !== "check" || detailed || full;
  const unlimited = command === "check" || full;
  const events = [];
  let providerBudget = unlimited ? Infinity : 1200;
  let providerOutputClipped = false;
  const collect = (message, stream) => {
    const text = String(message);
    if ((command === "check" || !full) && !stream && /^\s*=== [^\n]+ ===\s*$/.test(text)) return;
    const preview = providerBudget > 0 ? clipAnalysisText(text, providerBudget) : "";
    if (preview) events.push({ message: preview, stream });
    providerOutputClipped ||= text !== preview;
    providerBudget -= text.length + 1;
  };
  // Preserve provider stream order for detailed text output.
  const collectProviderOutput = showDetails && requestedFormat !== "json";
  const abortController = (command === "check" || execution) && !signal ? new AbortController() : null;
  const abortOnSignal = (name) => {
    const reason = new Error(`Received ${name}`);
    reason.name = "AbortError";
    abortController?.abort(reason);
  };
  const onSigint = () => abortOnSignal("SIGINT");
  const onSigterm = () => abortOnSignal("SIGTERM");
  if (abortController) {
    process.on("SIGINT", onSigint);
    process.on("SIGTERM", onSigterm);
  }
  let result;
  try {
    result = await analyzeRepository({
      root: repositoryRoot,
      command,
      eslintArgs: forwarded,
      onCheckResources,
      ...(scope ? { scope: gitBase ? { ...scope, baseRevision: gitBase } : scope } : {}),
      ...(execution ? { execution } : {}),
      ...(cacheDirectory ? { cacheDirectory } : {}),
      ...(signal || abortController ? { signal: signal ?? abortController.signal } : {}),
      write: collectProviderOutput ? (message) => collect(message) : () => {},
      writeOutput: collectProviderOutput ? (message, stream) => collect(message, stream ?? "stdout") : () => {},
    });
  } finally {
    if (abortController) {
      process.removeListener("SIGINT", onSigint);
      process.removeListener("SIGTERM", onSigterm);
    }
  }
  const format = requestedFormat ?? result.format;
  if (format === "json") {
    writeJson(write, result);
    return result;
  }

  const resources = result.performance?.resources;
  if (resources && detailed) {
    write(`Scheduled ${resources.scheduled} of ${resources.tasks} tasks after cache lookup.`);
  }
  const detailLimit = unlimited ? Infinity : 4;
  const records = result.execution.records;
  const unknownExecutionRecords = records.filter((record) => record.status === "unknown").length;
  write(`MonoAtlas workspace analysis — ${result.status}`);
  if (showDetails) write(`Repository root: ${result.root}`);
  outputDiagnosticSummary({ diagnostics: result.diagnostics, summary: result.summary, write });
  write(`Analysis errors: ${result.errors.length}.`);
  write(`Unknown facts: ${result.unknown.length}; unknown execution records: ${unknownExecutionRecords}. Coverage applies to selected executors and owners.`);
  const reviewedUnknowns = result.unknown.filter((fact) => fact.dynamicLoadReview);
  if (reviewedUnknowns.length) {
    const sites = new Set(reviewedUnknowns.map(({ path, line, column }) => JSON.stringify([path, line, column])));
    write(`Reviewed dynamic load facts: ${reviewedUnknowns.length} across ${sites.size} call site${sites.size === 1 ? "" : "s"}. See --select /unknown for review reasons.`);
  }
  outputExecutionSummary({ records, write });
  if (command === "check" && detailed) {
    outputAnalysisExecution({ records, workspace: result.workspace, limit: detailLimit, write });
  }
  writeAnalysisRows({ items: result.errors, limit: detailLimit, label: "analysis errors", pointer: "/errors",
    render: ({ stage, field, project, message, hint }) =>
      `ERROR ${[stage, field ?? project].filter(Boolean).join(" ")}\n${message}${hint ? `\nHint: ${hint}` : ""}`, write });
  outputDiagnostics({ diagnostics: result.diagnostics, limit: unlimited ? Infinity : 10, write });
  outputScope(result.scope, detailLimit, write);
  if (showDetails) {
    outputOtherExecutionOutcomes({ records, limit: detailLimit, write });
    writeAnalysisRows({ items: result.limitations, limit: detailLimit, label: "analysis limitations",
      pointer: "/limitations", render: fallbackMessage, write });
  } else if (result.limitations.length || unknownExecutionRecords) {
    write("Inspect coverage with --select /execution/records or --select /limitations.");
  }
  const outputWriter = writeOutput ?? ((message) => process.stdout.write(message));
  for (const event of events) {
    if (event.stream) outputWriter(event.message, event.stream);
    else write(event.message);
  }
  if (providerOutputClipped) write("Provider output was shortened. Use --full to show all provider output.");
  return result;
}
