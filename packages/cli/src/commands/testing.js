import fs from "node:fs";
import path from "node:path";

import { readRepositoryConfig } from "@repoatlas/analyzer/config";
import { testingSystemConfigSchema } from "@repoatlas/analyzer/architecture";
import { formatDiagnostic } from "@repoatlas/analyzer/core";
import { createTestingExampleConfiguration, testingExamples } from "#cli/commands/testing-examples.js";
import { testingInspectionOverview } from "#cli/presentation/discovery-overview.js";
import { writeJson } from "#cli/presentation/write-json.js";

const operationOptions = {
  inspect: [],
  discover: ["suite", "variant"],
  run: ["suite", "variant", "gate", "force"],
  verify: ["gate", "evidence"],
  import: ["evidence"],
  schema: [],
  example: ["profile"],
};
const testingApiSpecifier = "@repoatlas/analyzer/testing";

const operationExitCode = (result = {}) => {
  if ([0, 1, 2, 3].includes(result.exitCode)) return result.exitCode;
  if (["configuration-error", "execution-error", "error", "failed-to-execute"].includes(result.status)) return 2;
  if (["insufficient", "stale", "partial", "unknown", "not-declared", "not-run", "unavailable"].includes(result.status)) return 3;
  if (["violations", "failed", "failure", "failed-policy"].includes(result.status)) return 1;
  if (result.ok === true || ["passed", "ready", "discovered", "recorded"].includes(result.status)) return 0;
  return 3;
};

export function parseTestingArguments(forwarded) {
  const [operation, ...args] = forwarded;
  if (!Object.hasOwn(operationOptions, operation)) {
    throw new Error("Choose a testing operation. See repoatlas help tests.");
  }
  const options = {};
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === "--force") {
      if (Object.hasOwn(options, "force")) throw new Error("--force may only be specified once.");
      options.force = true;
      continue;
    }
    const [flag, inline] = argument.split(/=(.*)/s);
    const key = flag.slice(2);
    if (!["--suite", "--variant", "--gate", "--evidence", "--profile"].includes(flag)) {
      throw new Error(`Unknown repoatlas tests ${operation} option: ${argument}`);
    }
    if (Object.hasOwn(options, key)) throw new Error(`${flag} may only be specified once.`);
    const value = inline ?? args[++index];
    if (!value || value.startsWith("-")) throw new Error(`${flag} requires a value.`);
    options[key] = value;
  }
  if (options.force && (operation !== "run" || !options.gate)) throw new Error("--force is only supported with repoatlas tests run --gate ID.");
  for (const key of Object.keys(options)) {
    if (!operationOptions[operation].includes(key)) throw new Error(`repoatlas tests ${operation} does not accept --${key}. See repoatlas help tests ${operation}.`);
  }
  if (operation === "discover" && !options.suite) throw new Error("repoatlas tests discover requires --suite ID.");
  if (operation === "run" && !options.suite && !options.gate) throw new Error("repoatlas tests run requires --suite ID or --gate ID.");
  if (operation === "run" && options.suite && options.gate) throw new Error("repoatlas tests run accepts either --suite ID or --gate ID, not both.");
  if (operation === "verify" && !options.gate) throw new Error("repoatlas tests verify requires --gate ID.");
  if (operation === "import" && !options.evidence) throw new Error("repoatlas tests import requires --evidence FILE.");
  if (operation === "example" && options.profile && !Object.hasOwn(testingExamples, options.profile)) {
    throw new Error(`Unknown testing example profile "${options.profile}". Choose: ${Object.keys(testingExamples).join(", ")}.`);
  }
  if (options.variant && !options.suite) throw new Error("--variant requires --suite ID.");
  return { operation, options };
}

function loadEvidence(repositoryRoot, input) {
  const evidencePath = path.resolve(repositoryRoot, input);
  let text;
  try {
    text = fs.readFileSync(evidencePath, "utf8");
  } catch (error) {
    throw Object.assign(new Error(`Could not read evidence file "${input}": ${error.message}`), { stage: "configuration" });
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    throw Object.assign(new Error(`Evidence file "${input}" is not valid JSON: ${error.message}`), { stage: "configuration" });
  }
}

function inventoryReasonLines(result) {
  const observations = [
    ...Object.entries(result.static?.capabilitiesBySuite ?? {}).map(([id, capabilities]) => [id, capabilities.inventory]),
    ...(result.runs ?? []).map((run) => [run.scope?.suiteId, run.capabilities?.find(({ id }) => id === "inventory")]),
  ];
  return [...new Set(observations.flatMap(([suite, inventory]) => {
    if (inventory?.status !== "unavailable") return [];
    return (inventory.reasons ?? []).map(({ code, path, source, message }) =>
      `Inventory unavailable for ${suite}: ${code}${path ? ` at ${path}` : ""}${source ? ` (${source})` : ""}${message ? ` — ${message}` : ""}`);
  }))];
}

function inputChangeLines(result) {
  const diffs = [result.inputChanges, ...(result.runs ?? []).flatMap(({ inputChanges, runnerInputChanges }) => [inputChanges, runnerInputChanges])];
  const lines = new Set();
  for (const diff of diffs) {
    if (!diff || diff.before === diff.after) continue;
    for (const [kind, paths] of [["Added", diff.added], ["Removed", diff.removed], ["Modified", diff.modified]]) {
      for (const filename of paths) lines.add(`${kind} test input: ${filename}`);
    }
    if (diff.metadataChanged) lines.add("Test execution metadata changed.");
    if (!diff.metadataChanged && !diff.added.length && !diff.removed.length && !diff.modified.length) {
      lines.add("Test input fingerprint changed without an identified path.");
    }
  }
  return lines;
}

function formatTestingInspection(lines, result, full, append) {
  const { scope, inventory, staticAnalysis, execution, suites, gates, suiteCount, gateCount } = testingInspectionOverview(result, full);
  lines.push(`Scope: ${scope}`,
    `Inventory: ${inventory.files} files, ${inventory.executable} executable tests, ${suiteCount} suites`,
    `Test execution: ${execution}`,
    `Static analysis: ${staticAnalysis.status ?? "unavailable"}, ${staticAnalysis.diagnostics} diagnostics, ${staticAnalysis.unknown} unknown observations, ${staticAnalysis.limitations} limitations`);
  for (const { id, owner, runner, variants } of suites) {
    lines.push(`Suite ${id}: ${owner}, ${runner}${variants.length ? ` (${variants.join(", ")})` : ""}`);
  }
  if (suiteCount > suites.length) lines.push(`${suiteCount - suites.length} more suites. Use --full to see all suite names.`);
  if (gates.length) lines.push(`Gates: ${gates.join(", ")}${gateCount > gates.length ? ` (${gateCount} total)` : ""}`);
  append(result.static?.diagnostics ?? [], "static diagnostics", formatDiagnostic);
  append(result.static?.limitations ?? [], "static limitations", (entry) => {
    const scope = [entry.capability, entry.path].filter(Boolean).join(" at ");
    return `LIMITATION${scope ? ` ${scope}` : ""}: ${reasonText(entry)}`;
  }, 3);
}

function reasonText(entry) {
  return typeof entry === "string" ? entry : entry.message ?? entry.reason ?? entry.code ?? "No detail reported.";
}

function formatTestingResult(operation, result, options, full) {
  const lines = [`RepoAtlas tests ${operation}: ${result.status ?? (result.ok ? "passed" : "insufficient")}`];
  const append = (entries, label, format, limit = 8) => {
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
    lines.push("Expected a repoatlas.test-run/v1 evidence receipt.");
  }
  const errors = [...(result.errors ?? []), ...runs.flatMap((run) => run.errors ?? [])];
  append(errors, "errors", (entry) => `ERROR ${entry.stage ?? entry.phase ?? "testing"}${entry.code ? ` ${entry.code}` : ""}: ${reasonText(entry)}`);
  append(result.reasons ?? [], "reasons", (entry) => `Reason: ${reasonText(entry)}`);
  append(result.diagnostics ?? [], "diagnostics", (entry) => `${entry.severity ?? "error"} ${entry.ruleId ?? entry.code ?? "TEST"}: ${entry.message}`);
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
  if (full && operation !== "inspect" && !result.errors?.length && !result.diagnostics?.length &&
      !result.limitations?.length && !inventoryReasons.length && !inputChanges.length) {
    lines.push(JSON.stringify(result.report ?? result.evidence ?? result));
  }
  return lines.join("\n");
}

/** Inspect runs static analysis. Only discover and run invoke a test runner. */
export async function runTestingCommand({ repositoryRoot, forwarded, format = "json", full = false, write, signal,
  api, loadConfig = readRepositoryConfig, stderr = (message) => process.stderr.write(`${message}\n`) }) {
  const { operation, options } = parseTestingArguments(forwarded);
  const writeResult = (value) => {
    if (format !== "text") writeJson(write, value);
    else if (operation === "schema" || operation === "example") write(JSON.stringify(value, null, 2));
    else write(formatTestingResult(operation, value, options, full));
  };
  if (operation === "schema") {
    const result = { apiVersion: "repoatlas.testing-schema/v1", configField: "testingSystem", schema: testingSystemConfigSchema };
    writeResult(result);
    return { ...result, command: "tests", operation, exitCode: 0, ok: true, diagnostics: [], errors: [] };
  }
  if (operation === "example") {
    const selected = options.profile ? { [options.profile]: testingExamples[options.profile] } : testingExamples;
    const profiles = Object.fromEntries(await Promise.all(Object.entries(selected).map(async ([name, example]) =>
      [name, { description: example.description, configuration: await createTestingExampleConfiguration(example) }])));
    const result = { apiVersion: "repoatlas.testing-example/v1", configField: "testingSystem", profiles,
      scenarioTargets: [
        { target: "repository", meaning: "Repository-wide target; repository targets cannot include #unit or #responsibility." },
        { target: "application:client", meaning: "Typed owner without optional unit/responsibility qualifiers." },
        { target: "package:analyzer#responsibility:src/commands", meaning: "Typed owner with an optional owner-relative responsibility." },
      ],
      notes: ["Each profile contains a full canonical repository configuration that can be saved as .repoatlas/config.yaml or used as a template after repoatlas init.",
        "Keep tooling.testing present and complete for static testing discovery; tooling.testing is executor input, while testingSystem is the authoritative owner/suite model.",
        "Scenario targets accept repository by itself; #unit and #responsibility are not valid on repository. Typed application/package/technical owners may omit those qualifiers or add supported owner-relative qualifiers.",
        "These are reviewed examples, not implicit analysis defaults. Replace paths, commands, versions, and owner references with the consumer's explicit facts."] };
    writeResult(result);
    return { ...result, command: "tests", operation, exitCode: 0, ok: true, diagnostics: [], errors: [] };
  }
  let lastProgress;
  let lastProgressAt;
  const onProgress = (event = {}) => {
    // The analyzer reports measurement boundaries in addition to operation phases.
    if (event.status === "started" || event.status === "completed") return;
    const details = [event.phase, event.gateId ?? event.suiteId, event.variantId, event.shard]
      .filter((value) => value !== undefined && value !== null && value !== "")
      .join(" ") || "running";
    if (details === lastProgress) return;
    lastProgress = details;
    lastProgressAt = performance.now();
    stderr(`RepoAtlas tests run: ${details}`);
  };
  const isRun = operation === "run";
  if (isRun) onProgress({ phase: "starting", gateId: options.gate, suiteId: options.suite });

  let config;
  try {
    const loaded = loadConfig(repositoryRoot);
    config = loaded.parsed;
    if (!config) throw new Error("The complete repository configuration could not be loaded.");
  } catch (error) {
    const result = { apiVersion: "repoatlas.test-operation/v1", command: "tests", operation, status: "configuration-error",
      ok: false, errors: [{ stage: "configuration", code: error.code ?? "CONFIGURATION_ERROR", message: error.message }] };
    writeResult(result);
    return { ...result, exitCode: 2, diagnostics: [] };
  }

  try {
    const testingApi = api ?? await import(testingApiSpecifier);
    const apiName = { inspect: "inspectTestingSystem", discover: "discoverTestingSystem", run: "runTestingSystem",
      verify: "verifyTestingEvidence", import: "importTestingEvidence" }[operation];
    const invoke = testingApi[apiName] ?? testingApi[operation];
    if (typeof invoke !== "function") throw new Error(`Testing operation "${operation}" is unavailable in this RepoAtlas installation.`);
    const evidence = options.evidence ? loadEvidence(repositoryRoot, options.evidence) : undefined;
    const heartbeat = isRun ? setInterval(() => {
      if (performance.now() - lastProgressAt >= 5000) stderr(`RepoAtlas tests run: still running (${lastProgress})`);
    }, 5000) : null;
    heartbeat?.unref?.();
    let result;
    try {
      result = await invoke({
        root: repositoryRoot,
        config,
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
    const normalized = { apiVersion: "repoatlas.test-operation/v1", command: "tests", operation, ...result };
    const exitCode = operationExitCode(normalized);
    writeResult(normalized);
    return { ...normalized, exitCode, ok: exitCode === 0, diagnostics: normalized.diagnostics ?? [], errors: normalized.errors ?? [] };
  } catch (error) {
    const configError = error.stage === "configuration" || error.code?.includes("CONFIG");
    const result = { apiVersion: "repoatlas.test-operation/v1", command: "tests", operation,
      status: configError ? "configuration-error" : "execution-error", ok: false,
      errors: [{ stage: configError ? "configuration" : "execution", code: error.code ?? "TEST_OPERATION_ERROR", message: error.message }] };
    writeResult(result);
    return { ...result, exitCode: 2, diagnostics: [] };
  }
}
