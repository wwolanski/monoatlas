import fs from "node:fs";
import path from "node:path";

import { readRepositoryConfig } from "@repoatlas/analyzer/config";

const operationNames = Object.freeze(["inspect", "discover", "run", "verify", "import"]);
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
    throw new Error("Usage: repoatlas tests <inspect|discover|run|verify|import> [--suite ID] [--variant ID] [--gate ID] [--evidence FILE] [--format json|text]");
  }
  const options = {};
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    const [flag, inline] = argument.split(/=(.*)/s);
    const key = { "--suite": "suite", "--variant": "variant", "--gate": "gate", "--evidence": "evidence" }[flag];
    if (!key) throw new Error(`Unknown repoatlas tests ${operation} option: ${argument}`);
    if (Object.hasOwn(options, key)) throw new Error(`${flag} may only be specified once.`);
    const value = inline ?? args[++index];
    if (!value || value.startsWith("-")) throw new Error(`${flag} requires a value.`);
    options[key] = value;
  }
  if (["discover", "run"].includes(operation) && !options.suite) throw new Error(`repoatlas tests ${operation} requires --suite ID.`);
  if (operation === "verify" && !options.gate) throw new Error("repoatlas tests verify requires --gate ID.");
  if (operation === "import" && !options.evidence) throw new Error("repoatlas tests import requires --evidence FILE.");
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

function formatTestingResult(operation, result) {
  const lines = [`RepoAtlas tests ${operation}: ${result.status ?? (result.ok ? "passed" : "insufficient")}`];
  for (const error of result.errors ?? []) lines.push(`ERROR ${error.stage ?? "testing"}${error.code ? ` ${error.code}` : ""}: ${error.message}`);
  for (const diagnostic of result.diagnostics ?? []) lines.push(`${diagnostic.severity ?? "error"} ${diagnostic.ruleId ?? diagnostic.code ?? "TEST"}: ${diagnostic.message}`);
  for (const limitation of result.limitations ?? []) lines.push(`LIMITATION: ${typeof limitation === "string" ? limitation : limitation.message ?? JSON.stringify(limitation)}`);
  if (!result.errors?.length && !result.diagnostics?.length && !result.limitations?.length) lines.push(JSON.stringify(result.report ?? result.evidence ?? result));
  return lines.join("\n");
}

/** Test operations are explicit. Inspect only reads the model; runner calls occur in discover/run. */
export async function runTestingCommand({ repositoryRoot, forwarded, format = "json", write, signal,
  api, loadConfig = readRepositoryConfig }) {
  const { operation, options } = parseTestingArguments(forwarded);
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
    const testingApi = api ?? await import(testingApiSpecifier);
    const apiName = { inspect: "inspectTestingSystem", discover: "discoverTestingSystem", run: "runTestingSystem",
      verify: "verifyTestingEvidence", import: "importTestingEvidence" }[operation];
    const invoke = testingApi[apiName] ?? testingApi[operation];
    if (typeof invoke !== "function") throw new Error(`Testing operation "${operation}" is unavailable in this RepoAtlas installation.`);
    const evidence = ["import", "verify"].includes(operation) && options.evidence
      ? loadEvidence(repositoryRoot, options.evidence) : undefined;
    const result = await invoke({
      root: repositoryRoot,
      config,
      ...(options.suite ? { suite: options.suite } : {}),
      ...(options.variant ? { variant: options.variant } : {}),
      ...(options.gate ? { gate: options.gate } : {}),
      ...(evidence === undefined ? {} : { evidence }),
      ...(signal ? { signal } : {}),
    });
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
  }
}
