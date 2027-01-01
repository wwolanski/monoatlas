import fs from "node:fs";
import path from "node:path";

import { readRepositoryConfiguration, testingSystemConfigSchema } from "@monoatlas/analyzer/architecture";
import { readRepositoryConfig } from "@monoatlas/analyzer/config";
import { formatDiagnostic } from "@monoatlas/analyzer/core";

import type { CliResult } from "#cli/cli-contract.types.js";
import { commandError } from "#cli/command-error.js";
import { createTestingExampleConfiguration, testingExamples } from "#cli/commands/testing-examples.js";
import { displayValue, testingInspectionOverview } from "#cli/presentation/discovery-overview.js";
import { isRecord } from "#cli/presentation/json-view.js";
import { writeJson } from "#cli/presentation/write-json.js";

import type { TestingInputChanges, TestingOperationOptions } from "@monoatlas/analyzer/testing";

interface Options {
  file?: string;
  suite?: string;
  variant?: string;
  gate?: string;
  force?: boolean;
  profile?: string;
  evidence?: string;
}
interface Progress {
  status?: string;
  phase?: string;
  gateId?: string;
  suiteId?: string;
  variantId?: string;
  shard?: number | string;
}
interface Reason {
  stage?: string; phase?: string; code?: string; path?: string; source?: string;
  capability?: string; reason?: string; message?: string;
}
interface Capability { id: string; status: string; reasons?: Reason[] }
interface TestReport {
  status?: string;
  exitCode?: number;
  ok?: boolean;
  gateId?: string;
  suiteId?: string;
  variantId?: string;
  freshness?: { status: string };
  provenance?: { trust: string };
  evidencePath?: string;
  inputChanges?: TestingInputChanges;
  runs?: readonly {
    scope?: { suiteId?: string };
    capabilities?: Capability[];
    errors?: Reason[];
    inputChanges?: TestingInputChanges;
    runnerInputChanges?: TestingInputChanges;
    verificationInputChanges?: TestingInputChanges;
  }[];
  vitestExecutionPolicy?: { status?: string; findings?: readonly {
    ruleId: string; suiteId: string; variantId: string; shard: string; status: string; enabled?: boolean;
    expected: unknown; observed?: unknown; reason?: string; controlPath?: string;
  }[] };
  diagnostics?: readonly { message?: string; severity?: string; code?: string; ruleId?: string }[];
  findings?: readonly Readonly<Record<string, unknown>>[];
  errors?: readonly Reason[];
  reasons?: readonly (Reason | string)[];
  limitations?: readonly unknown[];
  files?: readonly unknown[];
  selectedPath?: string;
  suitePlans?: readonly {
    suiteId: string; environment: string; matchedPatterns: readonly string[]; gates: readonly string[];
    prerequisites?: readonly { cwd: string; argv: readonly string[] }[];
    recordedBudgets?: readonly { runId?: string; decision: { maxWorkers: number | null } }[];
    repairCommands: readonly string[]; missingEvidence: readonly {ruleId: string; reason?: string}[];
    budgetPreview?: {maxWorkers: number | null; sources: readonly string[]; warnings: readonly string[]} | null;
    slowestModules: readonly {moduleId: string; durationMs: number; wallMs: number | null}[];
  }[];
  results?: readonly { selectedFiles?: string[] }[];
  selectedFiles?: string[];
  suites?: readonly { suiteId?: string; variantId?: string; status?: string; reasons?: (string | Reason)[] }[];
  static?: {
    capabilitiesBySuite?: Record<string, { inventory?: Capability }>;
    diagnostics?: Parameters<typeof formatDiagnostic>[0][];
    limitations?: (Reason | string)[];
  };
  report?: unknown;
  evidence?: unknown;
}
type Append = <T>(entries: readonly T[], label: string, format: (entry: T) => string, limit?: number) => void;

type TestInput = Omit<TestingOperationOptions, "config" | "onProgress"> & { onProgress?: (event: Progress) => void };
type Invoke<Config> = (options: TestInput & { config: Config }) => Promise<TestReport>;
type Config = NonNullable<TestingOperationOptions["config"]>;

type OperationName = "inspectTestingSystem" | "discoverTestingSystem" | "runTestingSystem" | "verifyTestingEvidence" | "importTestingEvidence";
function bindOperations<T>(registry: Partial<Record<OperationName, Invoke<T>>>, config: T) {
  return (name: string, operation: string, options: TestInput) => {
    const invoke = registry[name as OperationName] ?? (registry as Record<string, Invoke<T>>)[operation];
    if (typeof invoke !== "function") throw new Error(`Testing operation "${operation}" is unavailable in this MonoAtlas installation.`);
    return invoke({ ...options, config });
  };
}
type TestingCommand = {
  repositoryRoot: string;
  forwarded: string[];
  format?: "text" | "json";
  full?: boolean;
  write: (message: string) => void;
  signal?: AbortSignal;
  stderr?: (message: string) => void;
} & (
  | { api: Record<string, Invoke<unknown>>; loadConfig?: (root: string) => { parsed?: unknown } }
  | { api?: undefined; loadConfig?: (root: string) => { parsed?: Config } }
);

const operationOptions: Record<string, string[]> = {
  inspect: ["file"],
  discover: ["suite", "variant"],
  run: ["suite", "variant", "gate", "force"],
  verify: ["gate", "evidence"],
  import: ["evidence"],
  schema: [],
  example: ["profile"],
};

const operationExitCode = (result: TestReport) => {
  if (result.exitCode !== undefined && [0, 1, 2, 3].includes(result.exitCode)) return result.exitCode;
  if (["configuration-error", "execution-error", "error", "failed-to-execute"].includes(result.status ?? "")) return 2;
  if (["insufficient", "stale", "partial", "unknown", "not-declared", "not-run", "unavailable"].includes(result.status ?? "")) return 3;
  if (["violations", "failed", "failure", "failed-policy"].includes(result.status ?? "")) return 1;
  if (result.ok === true || ["passed", "ready", "discovered", "recorded"].includes(result.status ?? "")) return 0;
  return 3;
};

export function parseTestingArguments(forwarded: string[]): { operation: string; options: Options } {
  const [operation, ...args] = forwarded;
  if (!Object.hasOwn(operationOptions, operation)) {
    throw new Error("Choose a testing operation. See matlas help tests.");
  }
  const options: Options = {};
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === "--force") {
      if (Object.hasOwn(options, "force")) throw new Error("--force may only be specified once.");
      options.force = true;
      continue;
    }
    const [flag, inline] = argument.split(/=(.*)/s);
    const key = flag.slice(2);
    if (!flag.startsWith("--") || (key !== "suite" && key !== "variant" && key !== "gate" && key !== "evidence" && key !== "profile" && key !== "file")) {
      throw new Error(`Unknown matlas tests ${operation} option: ${argument}`);
    }
    if (Object.hasOwn(options, key)) throw new Error(`${flag} may only be specified once.`);
    const value = inline ?? args[++index];
    if (!value || value.startsWith("-")) throw new Error(`${flag} requires a value.`);
    options[key] = value;
  }
  if (options.force && (operation !== "run" || !options.gate)) throw new Error("--force is only supported with matlas tests run --gate ID.");
  for (const key of Object.keys(options)) {
    if (!operationOptions[operation].includes(key)) throw new Error(`matlas tests ${operation} does not accept --${key}. See matlas help tests ${operation}.`);
  }
  if (operation === "discover" && !options.suite) throw new Error("matlas tests discover requires --suite ID.");
  if (operation === "run" && !options.suite && !options.gate) throw new Error("matlas tests run requires --suite ID or --gate ID.");
  if (operation === "run" && options.suite && options.gate) throw new Error("matlas tests run accepts either --suite ID or --gate ID, not both.");
  if (operation === "verify" && !options.gate) throw new Error("matlas tests verify requires --gate ID.");
  if (operation === "import" && !options.evidence) throw new Error("matlas tests import requires --evidence FILE.");
  if (operation === "example" && options.profile && !Object.hasOwn(testingExamples, options.profile)) {
    throw new Error(`Unknown testing example profile "${options.profile}". Choose: ${Object.keys(testingExamples).join(", ")}.`);
  }
  if (options.variant && !options.suite) throw new Error("--variant requires --suite ID.");
  return { operation, options };
}

function loadEvidence(repositoryRoot: string, input: string): unknown {
  const evidencePath = path.resolve(repositoryRoot, input);
  let text;
  try {
    text = fs.readFileSync(evidencePath, "utf8");
  } catch (error) {
    throw Object.assign(new Error(`Could not read evidence file "${input}": ${error instanceof Error ? error.message : String(error)}`), { stage: "configuration" });
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    throw Object.assign(new Error(`Evidence file "${input}" is not valid JSON: ${error instanceof Error ? error.message : String(error)}`), { stage: "configuration" });
  }
}

function inventoryReasonLines(result: TestReport) {
  const observations = [
    ...Object.entries(result.static?.capabilitiesBySuite ?? {}).map(([id, capabilities]) => [id, capabilities.inventory] as const),
    ...(result.runs ?? []).map((run) => [run.scope?.suiteId, run.capabilities?.find(({ id }) => id === "inventory")] as const),
  ];
  return [...new Set(observations.flatMap(([suite, inventory]) => {
    if (inventory?.status !== "unavailable") return [];
    return (inventory.reasons ?? []).map(({ code, path, source, message }) =>
      `Inventory unavailable for ${suite}: ${code}${path ? ` at ${path}` : ""}${source ? ` (${source})` : ""}${message ? ` — ${message}` : ""}`);
  }))];
}

function inputChangeLines(result: TestReport) {
  const diffs = [result.inputChanges, ...(result.runs ?? []).flatMap(({ inputChanges, runnerInputChanges, verificationInputChanges }) =>
    [inputChanges, runnerInputChanges, verificationInputChanges])];
  const lines = new Set<string>();
  for (const diff of diffs) {
    if (!diff || diff.before === diff.after) continue;
    for (const [kind, paths] of [["Added", diff.added], ["Removed", diff.removed], ["Modified", diff.modified]] as const) {
      for (const filename of paths) lines.add(`${kind} test input: ${filename}`);
    }
    if (diff.metadataChanged) lines.add(diff.metadataFields?.length
      ? `Test execution metadata changed: ${diff.metadataFields.join(", ")}.` : "Test execution metadata changed.");
    if (!diff.metadataChanged && !diff.added.length && !diff.removed.length && !diff.modified.length) {
      lines.add("Test input fingerprint changed without an identified path.");
    }
  }
  return lines;
}

function formatTestingInspection(lines: string[], result: TestReport, full: boolean, append: Append) {
  const { scope, inventory, staticAnalysis, execution, suites, gates, suiteCount, gateCount, vitestPolicy, vitestExecutionPolicy, policyVersion } = testingInspectionOverview({ ...result }, full);
  lines.push(`Scope: ${displayValue(scope)}`,
    `Inventory: ${inventory.files} files, ${inventory.executable} executable tests, ${suiteCount} suites`,
    `Test execution: ${displayValue(execution)}`,
    `Static analysis: ${displayValue(staticAnalysis.status ?? "unavailable")}, ${staticAnalysis.diagnostics} diagnostics, ${staticAnalysis.unknown} unknown observations, ${staticAnalysis.limitations} limitations`);
  if (vitestPolicy === null) lines.push(`Vitest policy: explicitly disabled (${policyVersion})`);
  if (isRecord(vitestPolicy)) {
    lines.push(`Vitest policy: ${displayValue(vitestPolicy.scope)} (${policyVersion})`,
      `Required settings: ${displayValue(vitestPolicy.execution)}`,
      `Nested analysis: ${displayValue(vitestPolicy.nestedAnalysis)}`);
    const status = isRecord(vitestExecutionPolicy) ? vitestExecutionPolicy.status : undefined;
    lines.push(`Vitest execution evidence: ${displayValue(status ?? "unavailable")}`);
    if (full && vitestExecutionPolicy) lines.push(displayValue(vitestExecutionPolicy));
  }
  for (const { id, owner, runner, variants } of suites) {
    lines.push(`Suite ${displayValue(id)}: ${displayValue(owner)}, ${displayValue(runner)}${variants.length ? ` (${variants.join(", ")})` : ""}`);
  }
  if (suiteCount > suites.length) lines.push(`${suiteCount - suites.length} more suites. Use --full to see all suite names.`);
  if (gates.length) lines.push(`Gates: ${gates.join(", ")}${gateCount > gates.length ? ` (${gateCount} total)` : ""}`);
  if (result.selectedPath) lines.push(`File ${result.selectedPath} matches ${result.suitePlans?.length ?? 0} suites.`);
  for (const plan of result.suitePlans ?? []) {
    if (result.selectedPath || full) lines.push(`${plan.suiteId} (${plan.environment}) matches ${plan.matchedPatterns.join(", ")}. Gates: ${plan.gates.join(", ") || "none"}`);
    if (full || result.selectedPath) {
      for (const step of plan.prerequisites ?? []) lines.push(`  Prerequisite in ${step.cwd}: ${JSON.stringify(step.argv)}`);
      for (const entry of plan.recordedBudgets ?? []) lines.push(`  Recorded allocation (${entry.runId}): ${entry.decision.maxWorkers ?? "runner default"} workers`);
    }
    const budget = plan.budgetPreview;
    if (budget) {
      lines.push(`${plan.suiteId} host preview: ${budget.maxWorkers ?? "no allocation"} workers (${budget.sources.join(", ") || "runner default"})`);
      lines.push(...budget.warnings);
    }
    if (plan.missingEvidence.length) lines.push(`${plan.suiteId} missing evidence: ${[...new Set(plan.missingEvidence.map(({ ruleId }) => ruleId))].join(", ")}`);
    if (full || result.selectedPath || plan.missingEvidence.length) lines.push(...plan.repairCommands.map((command) => "  " + command));
    if (full || result.selectedPath) for (const entry of plan.slowestModules) {
      lines.push(`  ${entry.moduleId} took ${entry.durationMs} ms (shard wall time ${entry.wallMs ?? "unknown"} ms, modules can overlap)`);
    }
  }
  append(result.static?.diagnostics ?? [], "static diagnostics", formatDiagnostic);
  append(result.static?.limitations ?? [], "static limitations", (entry) => {
    const scope = typeof entry === "string" ? "" : [entry.capability, entry.path].filter(Boolean).join(" at ");
    return `LIMITATION${scope ? ` ${displayValue(scope)}` : ""}: ${reasonText(entry)}`;
  }, 3);
}

function reasonText(entry: unknown) {
  if (typeof entry === "string") return entry;
  return isRecord(entry) ? displayValue(entry.message ?? entry.reason ?? entry.code ?? "No detail reported.") : "No detail reported.";
}

function appendTestingFindings(result: TestReport, append: Append) {
  const coverageGaps = result.findings?.filter((entry) => entry.ruleId === "TEST-032" && entry.enabled !== false &&
    !entry.excepted && entry.status !== "observed" && typeof entry.message === "string" &&
    !result.diagnostics?.some((diagnostic) => diagnostic.ruleId === entry.ruleId && diagnostic.message === entry.message));
  append(coverageGaps ?? [], "coverage gaps", (entry) => {
    const scope = [entry.suiteId, entry.variantId].filter((value) => typeof value === "string").join("/");
    return `TEST-032${scope ? ` ${scope}` : ""}${typeof entry.status === "string" ? ` ${entry.status}` : ""}: ${typeof entry.message === "string" ? entry.message : "Coverage evidence is unavailable."}`;
  });
  append(result.diagnostics ?? [], "diagnostics", (entry) => `${entry.severity ?? "error"} ${entry.ruleId ?? entry.code ?? "TEST"}: ${entry.message || "No detail reported."}`);
}

function formatTestingResult(operation: string, result: TestReport, options: Options, full: boolean) {
  const lines = [`MonoAtlas tests ${operation}: ${result.status ?? (result.ok ? "passed" : "insufficient")}`];
  const append: Append = (entries, label, format, limit = 8) => {
    const visible = full ? entries : entries.slice(0, limit);
    for (const entry of visible) lines.push(format(entry));
    if (entries.length > visible.length) lines.push(`${entries.length - visible.length} more ${label}. Use --full for complete text details.`);
  };
  const runs = result.runs ?? [];
  const gateId = result.gateId ?? options.gate;
  const suiteId = result.suiteId ?? options.suite;
  const variantId = result.variantId ?? options.variant;
  if (gateId) lines.push(`Gate: ${gateId}`);
  if (suiteId) lines.push(`Suite: ${suiteId}${variantId ? ` (variant ${variantId})` : ""}`);
  if (result.freshness?.status) lines.push(`Evidence freshness: ${result.freshness.status}`);
  if (result.provenance?.trust) lines.push(`Evidence trust: ${result.provenance.trust}`);
  if (result.evidencePath) lines.push(`Stored evidence: ${result.evidencePath}`);
  if (operation === "import" && result.status === "configuration-error" && !result.errors?.length) {
    lines.push("Expected a monoatlas.test-run/v1 evidence receipt.");
  }
  const errors = [...(result.errors ?? []), ...runs.flatMap((run) => run.errors ?? [])];
  append(errors, "errors", (entry) => `ERROR ${entry.stage ?? entry.phase ?? "testing"}${entry.code ? ` ${entry.code}` : ""}: ${reasonText(entry)}`);
  append(result.reasons ?? [], "reasons", (entry) => `Reason: ${reasonText(entry)}`);
  appendTestingFindings(result, append);
  const gaps = result.vitestExecutionPolicy?.findings?.filter((item) =>
    item.enabled !== false && ["stale", "unavailable", "execution-error"].includes(item.status)) ?? [];
  append(gaps, "execution evidence gaps", (item) =>
    `${item.ruleId} ${item.suiteId}/${item.variantId} shard ${item.shard} at ${item.controlPath ?? ".monoatlas/config.yaml"}: ${item.reason ?? item.status}. Expected ${displayValue(item.expected)}, observed ${displayValue(item.observed ?? "unknown")}.`);
  if (gateId && (result.exitCode === 3 || gaps.length)) {
    lines.push(`Run matlas tests run --gate ${gateId} and then matlas tests verify --gate ${gateId}.`);
  }
  append(result.limitations ?? [], "limitations", (entry) => `LIMITATION: ${reasonText(entry)}`);
  if (operation === "inspect" && result.files) formatTestingInspection(lines, result, full, append);
  if (operation === "discover") {
    const paths = result.selectedFiles ?? [...new Set((result.results ?? []).flatMap((entry) => entry.selectedFiles ?? []))];
    if (runs.length || paths.length) {
      lines.push(`Discovered files: ${paths.length}`);
      append(paths, "discovered files", (filename) => `  ${filename}`);
    }
  }
  if (runs.length) lines.push(`Runner evidence: ${runs.length} shard receipts`);
  append((result.suites ?? []).filter((suite) => suite.suiteId && suite.status), "suite results", (suite) => {
    const reasons = suite.reasons?.slice(0, full ? Infinity : 4).map(reasonText);
    return `Suite ${suite.suiteId}${suite.variantId ? `/${suite.variantId}` : ""}: ${suite.status}${reasons?.length ? ` (${reasons.join(", ")})` : ""}`;
  });
  const inventoryReasons = ["inspect", "run"].includes(operation) ? inventoryReasonLines(result) : [];
  const inputChanges = ["discover", "run", "verify"].includes(operation) ? [...inputChangeLines(result)] : [];
  append(inventoryReasons, "inventory reasons", (entry) => entry);
  append(inputChanges, "input changes", (entry) => entry);
  appendCompleteReport(lines, operation, result, full, inventoryReasons, inputChanges);
  return lines.join("\n");
}

function appendCompleteReport(lines: string[], operation: string, result: TestReport, full: boolean,
  inventoryReasons: readonly string[], inputChanges: readonly string[]): void {
  if (!full || operation === "inspect" || result.errors?.length || result.diagnostics?.length ||
      result.limitations?.length || inventoryReasons.length || inputChanges.length) return;
  lines.push(JSON.stringify(result.report ?? result.evidence ?? result));
}

/** Inspect runs static analysis. Only discover and run invoke a test runner. */
export async function runTestingCommand({ repositoryRoot, forwarded, format = "json", full = false, write, signal,
  api, loadConfig, stderr = (message) => process.stderr.write(`${message}\n`) }: TestingCommand): Promise<CliResult & { exitCode: number } & Record<string, unknown>> {
  const { operation, options } = parseTestingArguments(forwarded);
  const writeResult = <T extends TestReport | { configField: string }>(value: T) => {
    if (format !== "text") writeJson(write, value);
    else if (operation === "schema" || operation === "example") write(JSON.stringify(value, null, 2));
    else if (!("configField" in value)) write(formatTestingResult(operation, value, options, full));
  };
  if (operation === "schema") {
    const result = { apiVersion: "monoatlas.testing-schema/v1", configField: "testingSystem", schema: testingSystemConfigSchema };
    writeResult(result);
    return { ...result, command: "tests", operation, exitCode: 0, ok: true, diagnostics: [], errors: [] };
  }
  if (operation === "example") {
    const selected = Object.fromEntries(Object.entries(testingExamples).filter(([name]) => !options.profile || options.profile === name));
    const profiles = Object.fromEntries(await Promise.all(Object.entries(selected).map(async ([name, example]) =>
      [name, { description: example.description, configuration: await createTestingExampleConfiguration(example) }] as const)));
    const result = { apiVersion: "monoatlas.testing-example/v1", configField: "testingSystem", profiles,
      scenarioTargets: [
        { target: "repository", meaning: "Repository-wide target; repository targets cannot include #unit or #responsibility." },
        { target: "application:client", meaning: "Typed owner without optional unit/responsibility qualifiers." },
        { target: "package:analyzer#responsibility:src/commands", meaning: "Typed owner with an optional owner-relative responsibility." },
      ],
      notes: ["Each profile contains a full canonical repository configuration that can be saved as .monoatlas/config.yaml or used as a template after matlas init.",
        "Keep tooling.testing present and complete for static testing discovery; tooling.testing is executor input, while testingSystem is the authoritative owner/suite model.",
        "Scenario targets accept repository by itself; #unit and #responsibility are not valid on repository. Typed application/package/technical owners may omit those qualifiers or add supported owner-relative qualifiers.",
        "These are reviewed examples, not implicit analysis defaults. Replace paths, commands, versions, and owner references with the consumer's explicit facts."] };
    writeResult(result);
    return { ...result, command: "tests", operation, exitCode: 0, ok: true, diagnostics: [], errors: [] };
  }
  let lastProgress: string | undefined;
  let lastProgressAt = performance.now();
  const onProgress = (event: Progress = {}) => {
    // The analyzer reports measurement boundaries in addition to operation phases.
    if (event.status === "completed" || event.status === "started" &&
      !["inventory", "static-analysis", "runner", "evidence", "reuse", "verify"].includes(event.phase ?? "")) return;
    const details = [event.phase, event.gateId ?? event.suiteId, event.variantId, event.shard]
      .filter((value) => value !== undefined && value !== null && value !== "")
      .join(" ") || "running";
    if (details === lastProgress) return;
    lastProgress = details;
    lastProgressAt = performance.now();
    stderr(`MonoAtlas tests run: ${details}`);
  };
  const isRun = operation === "run";
  if (isRun) onProgress({ phase: "starting", gateId: options.gate, suiteId: options.suite });

  let config: Config | undefined;
  let injected: ReturnType<typeof bindOperations> | undefined;
  try {
    if (api) {
      const loaded: { parsed?: unknown } = (loadConfig ?? readRepositoryConfig)(repositoryRoot);
      if (loaded.parsed) injected = bindOperations(api, loaded.parsed);
    } else {
      const { parsed } = (loadConfig ?? readRepositoryConfig)(repositoryRoot);
      config = parsed === undefined ? undefined : readRepositoryConfiguration(parsed);
    }
    if (!config && !injected) throw new Error("The complete repository configuration could not be loaded.");
  } catch (error) {
    const issue = commandError(error, "CONFIGURATION_ERROR");
    if (!loadConfig && !issue.message.includes(".monoatlas/config.yaml")) {
      issue.message = `.monoatlas/config.yaml — ${issue.message}`;
    }
    const result = { apiVersion: "monoatlas.test-operation/v1", command: "tests", operation, status: "configuration-error",
      ok: false, errors: [{ stage: "configuration", ...issue }] };
    writeResult(result);
    return { ...result, exitCode: 2, diagnostics: [] };
  }

  try {
    const invoke = injected ?? (config && bindOperations<Config>(await import("@monoatlas/analyzer/testing"), config));
    const apiName = { inspect: "inspectTestingSystem", discover: "discoverTestingSystem", run: "runTestingSystem",
      verify: "verifyTestingEvidence", import: "importTestingEvidence" }[operation];
    if (!apiName || !invoke) throw new Error(`Testing operation "${operation}" is unavailable in this MonoAtlas installation.`);
    const evidence = options.evidence ? loadEvidence(repositoryRoot, options.evidence) : undefined;
    const heartbeat = isRun ? setInterval(() => {
      if (performance.now() - lastProgressAt >= 5000) stderr(`MonoAtlas tests run: still running (${lastProgress})`);
    }, 5000) : null;
    heartbeat?.unref?.();
    let result;
    try {
      result = await invoke(apiName, operation, {
        root: repositoryRoot,
        ...(options.file ? { filename: options.file } : {}),
        ...(options.suite ? { suite: options.suite } : {}),
        ...(options.variant ? { variant: options.variant } : {}),
        ...(options.gate ? { gate: options.gate } : {}),
        ...(options.force ? { force: true } : {}),
        ...(isRun ? { onProgress } : {}),
        ...(evidence === undefined ? {} : { evidence }),
        ...(signal ? { signal } : {}),
      });
    } finally {
      if (heartbeat) clearInterval(heartbeat);
    }
    const normalized = { apiVersion: "monoatlas.test-operation/v1", command: "tests", operation, ...result };
    const exitCode = operationExitCode(normalized);
    writeResult(normalized);
    return { ...normalized, exitCode, ok: exitCode === 0, diagnostics: normalized.diagnostics ?? [], errors: normalized.errors ?? [] };
  } catch (error) {
    const issue = commandError(error, "TEST_OPERATION_ERROR");
    const configError = isRecord(error) && error.stage === "configuration" || issue.code.includes("CONFIG");
    const result = { apiVersion: "monoatlas.test-operation/v1", command: "tests", operation,
      status: configError ? "configuration-error" : "execution-error", ok: false,
      errors: [{ stage: configError ? "configuration" : "execution", ...issue }] };
    writeResult(result);
    return { ...result, exitCode: 2, diagnostics: [] };
  }
}
