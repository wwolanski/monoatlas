import fs from "node:fs";
import path from "node:path";

import { type AnalysisOptions, analyzeRepository } from "@monoatlas/analyzer";
import { readRepositoryConfig } from "@monoatlas/analyzer/config";

import type { parseArguments } from "#cli/arguments.js";
import type { CliOptions, CliResult } from "#cli/cli-contract.types.js";
import { clipAnalysisText, writeAnalysisRows } from "#cli/presentation/analysis-preview.js";
import { configurationFailure, outputDiagnosticSummary, outputDiagnostics, outputStyleObservations } from "#cli/presentation/diagnostics.js";
import { isExecutionRecord, isWorkspace, outputAnalysisExecution, outputExecutionSummary, outputOtherExecutionOutcomes } from "#cli/presentation/execution.js";
import { isRecord } from "#cli/presentation/json-view.js";
import { writeJson } from "#cli/presentation/write-json.js";
import type { RunObservation } from "#cli/run-observation.types.js";

type Parsed = Extract<ReturnType<typeof parseArguments>, { output: object }>;
type AnalysisInput = Pick<Parsed, "command" | "detailed" | "forwarded" | "scope" | "gitBase" | "execution" | "cacheDirectory"> & {
  repositoryRoot: string;
  requestedFormat?: "text" | "json";
  full?: boolean;
  write: (message: string) => void;
  writeOutput?: CliOptions["writeOutput"];
  signal?: AbortSignal;
  observation?: RunObservation;
};

type Resources = Parameters<NonNullable<AnalysisOptions["onCheckResources"]>>[0];

type AnalysisResult = Awaited<ReturnType<typeof analyzeRepository>>;
type AnalysisScope = NonNullable<AnalysisResult["scope"]>;

type ProviderOutput = { events: { message: string; stream?: "stdout" | "stderr" }[]; budget: number; clipped: boolean };

function prepareConfiguration(repositoryRoot: string, command: string) {
  const configPath = path.join(repositoryRoot, ".monoatlas/config.yaml");
  try {
    if (fs.statSync(configPath).isFile()) return undefined;
    return { field: ".monoatlas/config.yaml", message: `Configuration path "${configPath}" must be a regular file.` };
  } catch (error) {
    const missing = error instanceof Error && "code" in error && error.code === "ENOENT";
    return {
      field: ".monoatlas/config.yaml",
      message: missing
        ? `Configuration file "${configPath}" is missing.`
        : `Configuration file "${configPath}" could not be accessed: ${error instanceof Error ? error.message : String(error)}`,
      ...(missing ? { hint: `Run \`matlas init\` from \`${repositoryRoot}\` to prepare the repository, then rerun \`matlas ${command}\`.` } : {}),
    };
  }
}

function captureProviderText(output: ProviderOutput, command: string, full: boolean, message: string, stream?: "stdout" | "stderr") {
  const text = String(message);
  if ((command === "check" || !full) && !stream && /^\s*=== [^\n]+ ===\s*$/.test(text)) return;
  const preview = output.budget > 0 ? clipAnalysisText(text, output.budget) : "";
  if (preview) output.events.push({ message: preview, stream });
  output.clipped ||= text !== preview;
  output.budget -= text.length + 1;
}

function installAbortHandlers(abortController: AbortController | null) {
  const abortOnSignal = (name: NodeJS.Signals) => {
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
  return () => {
    if (!abortController) return;
    process.removeListener("SIGINT", onSigint);
    process.removeListener("SIGTERM", onSigterm);
  };
}

function outputAnalysisText(options: { result: AnalysisResult; command: string; detailed: boolean; showDetails: boolean; unlimited: boolean;
  write: AnalysisInput["write"]; writeOutput?: AnalysisInput["writeOutput"]; providerOutput: ProviderOutput }) {
  const { result, command, detailed, showDetails, unlimited, write, writeOutput, providerOutput } = options;
  const resources = result.performance?.resources;
  if (resources && detailed) write(`Scheduled ${resources.scheduled} of ${resources.tasks} tasks after cache lookup.`);
  const detailLimit = unlimited ? Infinity : 4;
  const records = result.execution.records;
  if (!records.every(isExecutionRecord)) throw new Error("Cannot display malformed analysis execution records.");
  const validRecords = records as Parameters<typeof outputExecutionSummary>[0]["records"];
  const unknownExecutionRecords = validRecords.filter((record) => record.status === "unknown").length;
  write(`MonoAtlas workspace analysis — ${result.status}`);
  if (showDetails) write(`Repository root: ${result.root}`);
  outputDiagnosticSummary({ diagnostics: result.diagnostics, summary: result.summary, write });
  write(`Analysis errors: ${result.errors.length}.`);
  outputFreshness(result, write);
  outputWorkspaceSelection(result, write);
  outputUnknownSummary(result, unknownExecutionRecords, write);
  outputExecutionSummary({ records: validRecords, write });
  outputStyleObservations({ styles: result.styles, styleEvidence: result.styleEvidence, limit: detailLimit, write });
  if (command === "check" && detailed) {
    outputAnalysisExecution({ records: validRecords, workspace: isWorkspace(result.workspace) ? result.workspace : undefined, limit: detailLimit, write });
  }
  writeAnalysisRows<{ stage: string; field?: string; project?: string; message: string; hint?: string }>({ items: result.errors.filter(({ code }) => code !== "stale-inputs" || !result.freshness?.causes?.length), limit: detailLimit, label: "analysis errors", pointer: "/errors",
    render: ({ stage, field, project, message, hint }) =>
      `ERROR ${[stage, field ?? project].filter(Boolean).join(" ")}\n${message}${hint ? `\nHint: ${hint}` : ""}`, write });
  outputDiagnostics({ diagnostics: result.diagnostics, limit: unlimited ? Infinity : 10, write });
  outputScope(result.scope, detailLimit, write);
  outputExecutionOutcomes(result, validRecords, showDetails, detailLimit, unknownExecutionRecords, write);
  writeProviderEvents(providerOutput, write, writeOutput);
}

function outputFreshness(result: AnalysisResult, write: AnalysisInput["write"]) {
  if (!result.freshness?.causes?.length) return;
  write(`Input freshness: ${result.freshness.status} (${result.freshness.causes.map(({ kind }) => kind).join(", ")}). Paths unavailable. Retry with stable inputs.`);
  const freshness = result.freshness;
  if (!freshness.causes?.some(({ kind }) => kind === "toolchain") ||
      !("toolchainFingerprint" in freshness) || !("observedToolchainFingerprint" in freshness)) return;
  const { toolchainFingerprint: before, observedToolchainFingerprint: after } = freshness;
  if (typeof before === "string" && typeof after === "string" && before && after && before !== after) {
    write(`Toolchain fingerprint changed from ${before} to ${after}.`);
  }
}

function outputWorkspaceSelection(result: AnalysisResult, write: AnalysisInput["write"]) {
  if (!result.workspace?.selection) return;
  const ignored = result.workspace.excluded?.filter((entry) => isRecord(entry) && entry.reason === "gitignore").length ?? 0;
  write(`Repository file selection: ${result.workspace.selection.status}; ${ignored} Git-excluded paths or directory trees. See --select /workspace/excluded or inspect PATH for reasons.`);
}

function outputUnknownSummary(result: AnalysisResult, unknownExecutionRecords: number, write: AnalysisInput["write"]) {
  write(`Unknown facts: ${result.unknown.length}; unknown execution records: ${unknownExecutionRecords}. Coverage applies to selected executors and owners.`);
  const reviewedUnknowns = result.unknown.filter(isRecord).filter((fact) => fact.dynamicLoadReview);
  if (!reviewedUnknowns.length) return;
  const sites = new Set(reviewedUnknowns.map(({ path, line, column }) => JSON.stringify([path, line, column])));
  write(`Reviewed dynamic load facts: ${reviewedUnknowns.length} across ${sites.size} call site${sites.size === 1 ? "" : "s"}. See --select /unknown for review reasons.`);
}

function outputExecutionOutcomes(result: AnalysisResult, records: Parameters<typeof outputExecutionSummary>[0]["records"], showDetails: boolean,
  detailLimit: number, unknownExecutionRecords: number, write: AnalysisInput["write"]) {
  if (showDetails) {
    outputOtherExecutionOutcomes({ records, limit: detailLimit, write });
    writeAnalysisRows({ items: result.limitations, limit: detailLimit, label: "analysis limitations",
      pointer: "/limitations", render: fallbackMessage, write });
  } else if (result.limitations.length || unknownExecutionRecords) {
    write("Inspect coverage with --select /execution/records or --select /limitations.");
  }
}

function writeProviderEvents(providerOutput: ProviderOutput, write: AnalysisInput["write"], writeOutput?: AnalysisInput["writeOutput"]) {
  const outputWriter = writeOutput ?? ((message: string) => process.stdout.write(message));
  for (const event of providerOutput.events) {
    if (event.stream) outputWriter(event.message, event.stream);
    else write(event.message);
  }
  if (providerOutput.clipped) write("Provider output was shortened. Use --full to show all provider output.");
}

function fallbackMessage(reason: unknown): string {
  if (typeof reason === "string") return reason;
  if (!isRecord(reason)) return JSON.stringify(reason);
  if (typeof reason.message === "string") return reason.message;
  const details = [reason.code, reason.ruleId, reason.reason].filter((part): part is string => typeof part === "string");
  return details.length ? details.join(": ") : JSON.stringify(reason);
}

function outputScope(analysisScope: AnalysisScope | null | undefined, limit: number, write: AnalysisInput["write"]) {
  if (!analysisScope) write("Analysis scope could not be resolved.");
  else if (analysisScope.mode === "full" && analysisScope.requested == null) {
    write("Analysis scope: full (scope omitted)");
  } else {
    const selected = analysisScope.selectedWorkspaceIds;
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
  observation,
}: AnalysisInput): Promise<CliResult> {
  if (command !== "check" && command !== "lint" && command !== "repo" && command !== "typecheck" && command !== "dead-code") {
    throw new Error(`Unknown analysis command: ${command}`);
  }
  const runOptions = await observation?.start(repositoryRoot);
  const preparationIssue = prepareConfiguration(repositoryRoot, command);
  if (preparationIssue) {
    return configurationFailure({
      command,
      root: repositoryRoot,
      format: requestedFormat,
      issues: [preparationIssue],
      write,
    });
  }

  if (gitBase && scope?.mode === "affected" && scope.paths.length === 0) {
    const skipped = { apiVersion: "monoatlas.analysis-skip/v1", command, status: "not-run", reason: "no-changed-paths",
      baseRevision: gitBase, paths: [], ok: true, diagnostics: [], errors: [] };
    const parsed = requestedFormat ? undefined : readRepositoryConfig(repositoryRoot).parsed;
    const tools = isRecord(parsed) && isRecord(parsed.tooling) ? parsed.tooling.tools : undefined;
    const format = requestedFormat ?? (isRecord(tools) && isRecord(tools.output) ? tools.output.format : undefined);
    if (format === "json") writeJson(write, skipped);
    else write(`No changed paths since ${gitBase}. Analysis skipped.`);
    return skipped;
  }

  let redirectedBanner: string | undefined;
  function onCheckResources(resources: Resources, configuredFormat?: string) {
    if ((requestedFormat ?? configuredFormat) === "json") return;
    const source = (key: string) => resources.automatic.includes(key) ? "auto" : "manual";
    const settings = [
      `--workers ${resources.concurrency} (${source("concurrency")})`,
      `--memory-budget ${resources.memoryBudgetMb} MiB (${source("memoryBudgetMb")})`,
      `--worker-memory ${resources.workerMemoryMb} MiB (${source("workerMemoryMb")})`,
    ];
    if (execution?.timeoutMs) settings.push(`--timeout ${execution.timeoutMs} ms (manual)`);
    if (resources.capacity < resources.concurrency) settings.push(`effective worker limit ${resources.capacity}`);
    const banner = `Running check | ${settings.join(" | ")}`;
    // A shell redirect into the checkout truncates the report before launch.
    // Keep that empty input stable until the cache freshness check has finished.
    try {
      if (fs.fstatSync(process.stdout.fd).isFile()) {
        redirectedBanner = banner;
        return;
      }
    } catch { /* An embedded caller may supply its own writer without stdout. */ }
    write(banner);
  }

  const showDetails = command !== "check" || detailed || full;
  const unlimited = command === "check" || full;
  const providerOutput: ProviderOutput = { events: [], budget: unlimited ? Infinity : 1200, clipped: false };
  const collect = (message: string, stream?: "stdout" | "stderr") => captureProviderText(providerOutput, command, full, message, stream);
  // Preserve provider stream order for detailed text output.
  const collectProviderOutput = showDetails && requestedFormat !== "json";
  const abortController = (command === "check" || execution) && !signal && !runOptions?.signal ? new AbortController() : null;
  const removeAbortHandlers = installAbortHandlers(abortController);
  let result;
  try {
    result = await analyzeRepository({
      root: repositoryRoot,
      command,
      eslintArgs: forwarded,
      onCheckResources,
      ...(scope ? { scope: gitBase && scope.mode === "affected" ? { ...scope, baseRevision: gitBase } : scope } : {}),
      ...(execution ? { execution } : {}),
      ...(cacheDirectory ? { cacheDirectory } : {}),
      ...(signal || abortController ? { signal: signal ?? abortController?.signal } : {}),
      write: collectProviderOutput ? (message: string) => collect(message) : () => {},
      writeOutput: collectProviderOutput ? (message: string, stream?: "stdout" | "stderr") => collect(message, stream ?? "stdout") : () => {},
      ...runOptions,
    });
  } finally {
    removeAbortHandlers();
  }
  if (redirectedBanner) write(redirectedBanner);
  const format = requestedFormat ?? result.format;
  if (format === "json") {
    writeJson(write, result);
    return result;
  }

  outputAnalysisText({ result, command, detailed, showDetails, unlimited, write, writeOutput, providerOutput });
  return result;
}
