import fs from "node:fs";
import path from "node:path";

import { readRepositoryConfig } from "@repoatlas/analyzer/config";
import { testingSystemConfigSchema } from "@repoatlas/analyzer/architecture";
import { formatDiagnostic } from "@repoatlas/analyzer/core";
import { createTestingExampleConfiguration, testingExamples } from "#cli/commands/testing-examples.js";

const operationNames = Object.freeze(["inspect", "discover", "run", "verify", "import", "schema", "example"]);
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
  if (!operationNames.includes(operation)) {
    throw new Error("Usage: repoatlas tests <inspect|discover|run|verify|import|schema|example> [--suite ID | --gate ID] [--variant ID] [--force] [--evidence FILE] [--format json|text]");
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
    const key = { "--suite": "suite", "--variant": "variant", "--gate": "gate", "--evidence": "evidence", "--profile": "profile" }[flag];
    if (!key) throw new Error(`Unknown repoatlas tests ${operation} option: ${argument}`);
    if (Object.hasOwn(options, key)) throw new Error(`${flag} may only be specified once.`);
    const value = inline ?? args[++index];
    if (!value || value.startsWith("-")) throw new Error(`${flag} requires a value.`);
    options[key] = value;
  }
  if (operation === "discover" && !options.suite) throw new Error("repoatlas tests discover requires --suite ID.");
  if (operation === "run" && !options.suite && !options.gate) throw new Error("repoatlas tests run requires --suite ID or --gate ID.");
  if (operation === "run" && options.suite && options.gate) throw new Error("repoatlas tests run accepts either --suite ID or --gate ID, not both.");
  if (options.force && (operation !== "run" || !options.gate)) throw new Error("--force is only supported with repoatlas tests run --gate ID.");
  if (operation === "verify" && !options.gate) throw new Error("repoatlas tests verify requires --gate ID.");
  if (operation === "import" && !options.evidence) throw new Error("repoatlas tests import requires --evidence FILE.");
  if (operation === "schema" && Object.keys(options).length) throw new Error("repoatlas tests schema does not accept selectors.");
  if (operation === "example" && Object.keys(options).some((key) => key !== "profile")) throw new Error("repoatlas tests example accepts only --profile NAME.");
  if (operation === "example" && options.profile && !Object.hasOwn(testingExamples, options.profile)) {
    throw new Error(`Unknown testing example profile "${options.profile}". Choose: ${Object.keys(testingExamples).join(", ")}.`);
  }
  if (operation !== "example" && options.profile) throw new Error("--profile is only supported by repoatlas tests example.");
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

function formatTestingResult(operation, result) {
  const lines = [`RepoAtlas tests ${operation}: ${result.status ?? (result.ok ? "passed" : "insufficient")}`];
  for (const error of result.errors ?? []) lines.push(`ERROR ${error.stage ?? "testing"}${error.code ? ` ${error.code}` : ""}: ${error.message}`);
  for (const diagnostic of result.diagnostics ?? []) lines.push(`${diagnostic.severity ?? "error"} ${diagnostic.ruleId ?? diagnostic.code ?? "TEST"}: ${diagnostic.message}`);
  for (const limitation of result.limitations ?? []) lines.push(`LIMITATION: ${typeof limitation === "string" ? limitation : limitation.message ?? JSON.stringify(limitation)}`);
  const inventoryReasons = ["inspect", "run"].includes(operation) ? inventoryReasonLines(result) : [];
  const inputChanges = ["discover", "run", "verify"].includes(operation) ? inputChangeLines(result) : new Set();
  if (operation === "inspect") {
    if (result.files) {
      const analysis = result.static ?? {};
      const executable = result.files.filter(({ executable }) => executable).length;
      const suiteCount = Object.keys(analysis.capabilitiesBySuite ?? {}).length;
      const diagnostics = analysis.diagnostics ?? [];
      const unknownCount = analysis.unknown?.length ?? 0;
      lines.push(`Scope: ${result.file?.path ?? "repository"}`,
        `Inventory: ${result.files.length} files, ${executable} executable tests, ${suiteCount} suites`,
        `Test execution: ${analysis.execution?.status ?? "not-run"}`,
        `Static analysis: ${diagnostics.length} diagnostics, ${unknownCount} unknown observations`);
      for (const diagnostic of diagnostics) lines.push("", formatDiagnostic(diagnostic));
      for (const limitation of analysis.limitations ?? []) {
        const scope = [limitation.capability, limitation.path].filter(Boolean).join(" at ");
        const message = typeof limitation === "string" ? limitation : limitation.reason ?? limitation.message ?? limitation.code;
        if (message) lines.push(`LIMITATION ${scope}: ${message}`);
      }
    }
  } else if (lines.length === 1 && inventoryReasons.length === 0 && inputChanges.size === 0) {
    lines.push(JSON.stringify(result.report ?? result.evidence ?? result));
  }
  for (const reason of inventoryReasons) lines.push(reason);
  for (const change of inputChanges) lines.push(change);
  return lines.join("\n");
}

/** Test operations are explicit. Inspect only reads the model; runner calls occur in discover/run. */
export async function runTestingCommand({ repositoryRoot, forwarded, format = "json", write, signal,
  api, loadConfig = readRepositoryConfig, stderr = (message) => process.stderr.write(`${message}\n`) }) {
  const { operation, options } = parseTestingArguments(forwarded);
  if (operation === "schema") {
    const result = { apiVersion: "repoatlas.testing-schema/v1", configField: "testingSystem", schema: testingSystemConfigSchema };
    write(format === "text" ? JSON.stringify(result, null, 2) : JSON.stringify(result));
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
    write(format === "text" ? JSON.stringify(result, null, 2) : JSON.stringify(result));
    return { ...result, command: "tests", operation, exitCode: 0, ok: true, diagnostics: [], errors: [] };
  }
  const onProgress = (event = {}) => {
    const details = [event.phase, event.suiteId, event.variantId, event.shard]
      .filter((value) => value !== undefined && value !== null && value !== "")
      .join(" ");
    stderr(`RepoAtlas tests run: ${details || "running"}`);
  };
  const isRun = operation === "run";
  let heartbeat;
  if (isRun) {
    onProgress({ phase: "starting", suiteId: options.suite ?? options.gate });

  }

  let config;
  try {
    const loaded = loadConfig(repositoryRoot);
    config = loaded.parsed;
    if (!config) throw new Error("The complete repository configuration could not be loaded.");
  } catch (error) {
    const result = { apiVersion: "repoatlas.test-operation/v1", command: "tests", operation, status: "configuration-error",
      ok: false, errors: [{ stage: "configuration", code: error.code ?? "CONFIGURATION_ERROR", message: error.message }] };
    write(format === "text" ? formatTestingResult(operation, result) : JSON.stringify(result));
    return { ...result, exitCode: 2, diagnostics: [] };
  }

  try {
    if (isRun) {
      heartbeat = setInterval(() => onProgress({ phase: "running", suiteId: options.suite ?? options.gate }), 5000);
      heartbeat.unref?.();
    }
    const testingApi = api ?? await import(testingApiSpecifier);
    const apiName = { inspect: "inspectTestingSystem", discover: "discoverTestingSystem", run: "runTestingSystem",
      verify: "verifyTestingEvidence", import: "importTestingEvidence" }[operation];
    const invoke = testingApi[apiName] ?? testingApi[operation];
    if (typeof invoke !== "function") throw new Error(`Testing operation "${operation}" is unavailable in this RepoAtlas installation.`);
    const evidence = ["import", "verify"].includes(operation) && options.evidence
      ? loadEvidence(repositoryRoot, options.evidence) : undefined;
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
    write(format === "text" ? formatTestingResult(operation, normalized) : JSON.stringify(normalized));
    return { ...normalized, exitCode, ok: exitCode === 0, diagnostics: normalized.diagnostics ?? [], errors: normalized.errors ?? [] };
  } catch (error) {
    const configError = error.stage === "configuration" || error.code?.includes("CONFIG");
    const result = { apiVersion: "repoatlas.test-operation/v1", command: "tests", operation,
      status: configError ? "configuration-error" : "execution-error", ok: false,
      errors: [{ stage: configError ? "configuration" : "execution", code: error.code ?? "TEST_OPERATION_ERROR", message: error.message }] };
    write(format === "text" ? formatTestingResult(operation, result) : JSON.stringify(result));
    return { ...result, exitCode: 2, diagnostics: [] };
  } finally {
    if (heartbeat) clearInterval(heartbeat);
  }
}
