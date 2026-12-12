import { execFile } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { ESLint } from "eslint";

import { createExecutionRecord } from "#src/features/analysis/application/execution-evidence.js";
import { applyLintFixes } from "#src/features/analysis/infrastructure/adapters/out/eslint/apply-lint-fixes.js";
import { oxlintFilePattern, oxlintInputBatches } from "#src/features/analysis/infrastructure/adapters/out/eslint/oxlint-input-batches.js";
import { planOwnerLint } from "#src/features/analysis/infrastructure/adapters/out/eslint/oxlint-plan.js";
import { lintSourceError } from "#src/features/analysis/infrastructure/adapters/out/eslint/oxlint-source.js";

const execute = promisify(execFile);
const require = createRequire(import.meta.url);
const adapter = new URL("./oxlint-plugin.js", import.meta.url);
const executor = { provider: "oxlint", integration: "command", rule: "oxlint" };
const maxBuffer = 32 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 120_000;

function portable(file) {
  return file.split(path.sep).join("/");
}

function eslintFor({ root, config, fix = false }) {
  return new ESLint({ cwd: root, overrideConfig: config, overrideConfigFile: true, allowInlineConfig: false,
    globInputPaths: false, fix });
}

function groupOverrides(plan, toPattern, toConfig) {
  const groups = new Map();
  for (const [file, scope] of plan) {
    const config = toConfig(scope);
    const key = JSON.stringify(config);
    if (!groups.has(key)) groups.set(key, { ...config, files: [] });
    groups.get(key).files.push(toPattern(file));
  }
  return [...groups.values()];
}

function oxlintConfig(plan, plugin) {
  const aliases = new Map();
  const overrides = groupOverrides(plan, oxlintFilePattern, ({ rules, globals }) => ({
    globals,
    rules: {
      "monoatlas-compat/coverage": "warn",
      ...Object.fromEntries(rules.map(({ id, target, setting }) => {
        if (target !== "javascript") return [target, setting];
        if (!aliases.has(id)) aliases.set(id, `rule-${aliases.size}`);
        // The bridge gets options and settings from the effective owner config.
        return [`monoatlas-compat/${aliases.get(id)}`, setting[0]];
      })),
    },
  }));
  return {
    aliases: Object.fromEntries([...aliases].map(([id, alias]) => [alias, id])),
    config: {
      plugins: ["eslint", "typescript", "react"],
      categories: { correctness: "off" },
      options: { respectEslintDisableDirectives: false },
      jsPlugins: [plugin],
      overrides,
    },
  };
}

function reportFile(root, filename, plan) {
  if (typeof filename !== "string") throw new Error("Oxlint returned a diagnostic without a source file.");
  const file = path.resolve(root, filename);
  if (!plan.has(file)) throw new Error(`Oxlint returned a file outside the requested scope: ${filename}`);
  return file;
}

function readOxlintResult({ root, stdout, metadataFile, plan, aliases }) {
  const output = JSON.parse(stdout);
  if (!Array.isArray(output.diagnostics)) throw new Error("Invalid Oxlint diagnostics.");
  const metadata = JSON.parse(fs.readFileSync(metadataFile, "utf8"));
  const rejected = new Map(metadata.unsafeFiles.map((file) => [file, "The source gained inline lint configuration during execution."]));
  const invalidFiles = new Map();
  const seen = new Set(metadata.files);
  const messages = new Map();
  const verifyRules = new Map();
  const reports = new Set();
  for (const finding of output.diagnostics) {
    if (finding.code === "typescript(tsconfig-error)") {
      throw new Error(`${finding.filename}: ${finding.message}${finding.help ? `. ${finding.help}` : ""}`);
    }
    const file = reportFile(root, finding.filename, plan);
    if (!finding.code) {
      const span = finding.labels?.[0]?.span;
      if (span && !finding.message.startsWith("Error running JS plugin.")) {
        invalidFiles.set(file, lintSourceError(file, { message: finding.message, lineNumber: span.line, column: span.column }));
      } else {
        rejected.set(file, finding.message.split("\n").slice(0, 3).join(" "));
      }
      continue;
    }
    const [, plugin, name] = /^(.*?)\(([^()]+)\)$/u.exec(finding.code) ?? [];
    const target = `${plugin}/${name}`;
    const rules = plan.get(file).rules;
    let message;
    if (plugin === "monoatlas-compat") {
      const index = Number(finding.message);
      const report = metadata.reports[index];
      if (!report || report.file !== file || report.alias !== name || report.ruleId !== aliases[name] ||
          !rules.some(({ id, target }) => id === report.ruleId && target === "javascript") || reports.has(index)) {
        throw new Error(`Invalid Oxlint plugin report: ${finding.code}`);
      }
      reports.add(index);
      const { alias, file: reportPath, ...details } = report;
      void alias;
      void reportPath;
      message = { ...details, engine: "oxlint" };
    } else {
      const selected = rules.find((rule) => rule.target === target);
      const span = finding.labels?.[0]?.span;
      if (!selected || typeof finding.message !== "string" || !["warning", "error"].includes(finding.severity)) {
        throw new Error(`Oxlint returned an unexpected diagnostic: ${finding.code}`);
      }
      message = { ruleId: selected.id, severity: selected.setting[0], message: finding.message,
        line: span?.line, column: span?.column, engine: "oxlint", oxlintRule: target };
      if (selected.verificationReason) {
        if (!verifyRules.has(file)) verifyRules.set(file, new Set());
        for (const { id, target: configuredTarget } of rules) {
          if (configuredTarget === target) verifyRules.get(file).add(id);
        }
      }
    }
    if (!messages.has(file)) messages.set(file, []);
    messages.get(file).push(message);
  }
  for (const [index, report] of metadata.reports.entries()) {
    if (!reports.has(index) && !rejected.has(report.file)) rejected.set(report.file, "Oxlint omitted a JavaScript rule report.");
  }
  const completed = new Map([...plan].filter(([file]) => seen.has(file) && !rejected.has(file) && !invalidFiles.has(file)));
  return {
    completed,
    messages,
    verifyRules,
    rejected,
    invalidFiles,
    execution: metadata.execution.filter((record) => record.scope?.paths?.every((file) => completed.has(path.resolve(root, file)))),
  };
}

async function runOxlint({ root, plan, timeoutMs, signal, extensionModules = {} }) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-oxlint-"));
  try {
    const plugin = path.join(directory, "plugin.mjs");
    const configFile = path.join(directory, "config.json");
    const metadataFile = path.join(directory, "metadata.json");
    const { config, aliases } = oxlintConfig(plan, plugin);
    const javascriptScopes = [...plan].filter(([, { rules }]) => rules.some(({ target }) => target === "javascript"));
    const scopes = groupOverrides(javascriptScopes, (filename) => filename, ({ rules, settings, languageOptions, ruleControls }) => ({
      rules: Object.fromEntries(rules.filter(({ target }) => target === "javascript")
        .map(({ id, setting }) => [id, setting])),
      settings, languageOptions, ruleControls,
    }));
    fs.writeFileSync(configFile, JSON.stringify(config));
    fs.writeFileSync(path.join(directory, "request.json"), JSON.stringify({ root, aliases, scopes, extensionModules }));
    fs.writeFileSync(plugin, `import { createOxlintPlugin } from ${JSON.stringify(adapter.href)};\nexport default await createOxlintPlugin(new URL("./request.json", import.meta.url), new URL("./metadata.json", import.meta.url));\n`);

    const binary = path.join(path.dirname(require.resolve("oxlint/package.json")), "bin", "oxlint");
    const typeAware = [...plan.values()].some(({ rules }) => rules.some(({ typeAware }) => typeAware));
    let env = process.env;
    if (typeAware) {
      try {
        const backendRequire = createRequire(require.resolve("oxlint-tsgolint/package.json"));
        const backend = backendRequire.resolve(`@oxlint-tsgolint/${process.platform}-${process.arch}/tsgolint${process.platform === "win32" ? ".exe" : ""}`);
        env = { ...process.env, OXLINT_TSGOLINT_PATH: backend };
      } catch (error) {
        throw new Error(`Oxlint's type-aware backend is unavailable for ${process.platform}-${process.arch}: ${error.message}`);
      }
    }
    const args = [binary, "--config", configFile, "--format", "json", "--threads", "1",
      "--no-ignore", "--disable-nested-config", "--", ...plan.keys()];
    if (typeAware) args.splice(args.indexOf("--"), 0, "--type-aware");
    let stdout;
    try {
      ({ stdout } = await execute(process.execPath, args, { cwd: root, env, timeout: timeoutMs, maxBuffer, signal, windowsHide: true }));
    } catch (error) {
      if (error.code !== 1 || !error.stdout?.trimStart().startsWith("{")) {
        throw new Error(error.stderr?.trim() || error.stdout?.trim() ||
          (error.killed ? "Oxlint execution was interrupted or timed out." : `Oxlint exited with status ${error.code ?? "unknown"}.`));
      }
      stdout = error.stdout;
    }
    return readOxlintResult({ root, stdout, metadataFile, plan, aliases });
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

function oxlintEvidence(root, files, error) {
  return createExecutionRecord({ executor, status: error ? "failed" : "completed",
    scope: { kind: "paths", paths: [...files].map((file) => portable(path.relative(root, file))),
      coverage: error ? "unknown" : "observed",
      description: error ? "Oxlint failed to establish rule coverage for the listed files."
        : "Oxlint completed the configured native and JavaScript rules on the listed files." },
    error });
}

function fallbackEvidence(root, schedule, results) {
  const groups = new Map();
  for (const { filePath, messages, suppressedMessages } of results) {
    const failed = messages.some(({ fatal, ruleId }) => fatal || ruleId === null) || Boolean(suppressedMessages?.length);
    const reasons = Map.groupBy(schedule.get(filePath).reasons, ({ reason }) => JSON.stringify(reason));
    for (const related of reasons.values()) {
      const fallback = { ...related[0].reason, rules: [...new Set(related.flatMap(({ ids }) => ids))].sort() };
      const key = JSON.stringify([failed, fallback]);
      if (!groups.has(key)) groups.set(key, { failed, fallback, files: [] });
      groups.get(key).files.push(portable(path.relative(root, filePath)));
    }
  }
  return [...groups.values()].map(({ failed, fallback, files }) => ({
    ...createExecutionRecord({ executor: { provider: "eslint", integration: "fallback", rule: "eslint-fallback" },
      status: failed ? "failed" : "completed",
      scope: { kind: "paths", paths: files, coverage: failed ? "unknown" : "observed", description: fallback.message } }),
    fallback,
  }));
}

async function runEslintFallback({ root, planned, completed, verified, eslint, config }) {
  const schedule = new Map([...planned].filter(([file, plan]) => plan.wholeFile || completed.has(file)));
  const rerun = new Map();
  for (const [file, scope] of completed) {
    const verifyRuleIds = verified.get(file);
    const plannedReasons = schedule.get(file)?.reasons ?? [];
    const verifiedReasons = scope.rules.filter(({ id }) => verifyRuleIds.has(id))
      .map(({ id, verificationReason }) => ({ ids: [id], reason: verificationReason }));
    if (!plannedReasons.length && !verifiedReasons.length) continue;
    schedule.set(file, { reasons: [...plannedReasons, ...verifiedReasons] });
    rerun.set(file, { rules: scope.rules, verifyRuleIds });
  }
  const overrides = groupOverrides(rerun, (file) => file, ({ rules, verifyRuleIds }) => ({
    rules: Object.fromEntries(rules.filter(({ id }) => !verifyRuleIds.has(id)).map(({ id }) => [id, "off"])),
  })).map(({ files, rules }) => {
    const selected = new Set(files);
    return { files: [(filename) => selected.has(filename)], rules };
  });
  const fallback = overrides.length ? eslintFor({ root, config: [...config, ...overrides] }) : eslint;
  const results = schedule.size ? await fallback.lintFiles([...schedule.keys()]) : [];
  return { results, schedule, execution: fallbackEvidence(root, schedule, results) };
}

async function lintPass({ root, eslint, config, extensionModules, deadline, signal }, plan, launch = runOxlint) {
  const { oxlint, eslintFallback } = plan;
  const invalidFiles = [...plan.invalidFiles];
  const completed = new Map();
  const messages = new Map();
  const verified = new Map();
  const execution = [];
  const errors = [];
  const recordFailure = (paths, message) => {
    errors.push(message);
    execution.push(oxlintEvidence(root, paths, message));
  };
  for (const entries of oxlintInputBatches(oxlint, ([file]) => file)) {
    const batch = new Map(entries);
    signal?.throwIfAborted();
    try {
      if (deadline <= Date.now()) throw new Error("Oxlint exceeded the lint time limit.");
      const result = await launch({ root, plan: batch, timeoutMs: Math.max(1, deadline - Date.now()), signal, extensionModules });
      for (const [file, scope] of result.completed) {
        completed.set(file, scope);
        messages.set(file, result.messages.get(file) ?? []);
        verified.set(file, result.verifyRules.get(file) ?? new Set());
      }
      execution.push(...result.execution);
      invalidFiles.push(...result.invalidFiles.values());
      for (const file of batch.keys()) {
        if (result.completed.has(file) || result.invalidFiles.has(file)) continue;
        const reason = result.rejected.get(file) ?? "Oxlint did not confirm the configured file scope.";
        recordFailure([file], `${portable(path.relative(root, file))}: ${reason}`);
      }
    } catch (error) {
      signal?.throwIfAborted();
      recordFailure(batch.keys(), `Oxlint execution failed: ${error.message}`);
    }
  }
  if (completed.size) execution.push(oxlintEvidence(root, completed.keys()));

  const fallback = await runEslintFallback({ root, planned: eslintFallback, completed, verified, eslint, config });
  execution.push(...fallback.execution);
  const results = [...fallback.results, ...invalidFiles];
  for (const [file] of completed) {
    if (!fallback.schedule.has(file)) results.push({ filePath: file, messages: [] });
  }
  for (const result of results) {
    const file = path.resolve(result.filePath);
    const found = messages.get(file)?.filter(({ ruleId }) => !verified.get(file)?.has(ruleId));
    if (!found?.length || result.messages.some(({ fatal }) => fatal)) continue;
    result.messages.push(...found);
    result.messages.sort((left, right) => left.line - right.line || left.column - right.column ||
      String(left.ruleId).localeCompare(String(right.ruleId), "en"));
  }
  return { results, execution, errors };
}

function lintInput({ root, files, config, fix, eslintOnly, ...options }) {
  return { ...options, root, config, files: files.map((file) => path.resolve(root, file)),
    eslint: eslintFor({ root, config, fix: fix && eslintOnly }) };
}

async function sharedOxlintResults(inputs, plans) {
  const results = new Map();
  const lanes = Map.groupBy(plans, ({ oxlint }) =>
    [...oxlint.values()].some(({ rules }) => rules.some(({ typeAware }) => typeAware)));
  const { root, deadline, signal } = inputs[0];
  for (const lane of lanes.values()) {
    const active = lane.filter(({ oxlint }) => oxlint.size);
    if (active.length < 2) continue;
    const ownerByFile = new Map();
    const combined = new Map();
    for (const { oxlint } of active) for (const [file, scope] of oxlint) {
      ownerByFile.set(file, oxlint);
      combined.set(file, scope);
    }
    if (combined.size !== active.reduce((size, { oxlint }) => size + oxlint.size, 0) ||
        [...oxlintInputBatches(combined, ([file]) => file)].length !== 1) continue;
    signal?.throwIfAborted();
    try {
      const result = await runOxlint({ root, plan: combined, timeoutMs: Math.max(1, deadline - Date.now()), signal });
      // Re-run individually when a shared invocation cannot attest to every exact file.
      if (result.completed.size !== combined.size || [...combined.keys()].some((file) => !result.completed.has(file))) continue;
      const evidence = new Map();
      for (const record of result.execution) {
        const owners = new Set(record.scope.paths.map((file) => ownerByFile.get(path.resolve(root, file))));
        const [owner] = owners;
        if (owners.size !== 1 || !owner) throw new Error("Cannot attribute shared Oxlint execution evidence.");
        if (!evidence.has(owner)) evidence.set(owner, []);
        evidence.get(owner).push(record);
      }
      for (const { oxlint } of active) {
        const select = (items) => new Map([...oxlint.keys()].filter((file) => items.has(file)).map((file) => [file, items.get(file)]));
        results.set(oxlint, { completed: oxlint, messages: select(result.messages), verifyRules: select(result.verifyRules),
          rejected: new Map(), invalidFiles: new Map(), execution: evidence.get(oxlint) ?? [] });
      }
    } catch {
      signal?.throwIfAborted();
      // The standalone invocations retain their own failure attribution and diagnostics.
    }
  }
  return results;
}

/** Reuse Oxlint for disjoint built-in requests. ESLint fallback still runs in each owner context. */
export async function lintOwnerFilesBatch(requests, onComplete) {
  const inputs = [];
  const plans = [];
  for (const request of requests) {
    const input = lintInput({ ...request, deadline: Date.now() + request.timeoutMs });
    inputs.push(input);
    plans.push(await planOwnerLint(input));
  }
  const shared = await sharedOxlintResults(inputs, plans);
  const output = [];
  for (const [index, input] of inputs.entries()) {
    const plan = plans[index];
    const result = shared.get(plan.oxlint);
    const resolvedInput = { ...input, deadline: Date.now() + requests[index].timeoutMs };
    output.push(onComplete(await lintPass(resolvedInput, plan, result ? () => result : runOxlint), index));
  }
  return output;
}

/** Split effective lint rules for exact owner files and execute each rule once per pass. */
export async function lintOwnerFiles({ root, files: inputFiles, config, registry, ruleControls = {}, controlsByFile,
  extensionModules = {}, runtimeExtension = false, fix = false, eslintOnly = false, timeoutMs = DEFAULT_TIMEOUT_MS, signal }) {
  const input = lintInput({ root, files: inputFiles, config, registry, ruleControls, controlsByFile,
    extensionModules, runtimeExtension, fix, eslintOnly, signal });
  const { files, eslint } = input;
  if (eslintOnly) {
    const results = await eslint.lintFiles(files);
    if (fix) await ESLint.outputFixes(results);
    return { results, execution: [], errors: [] };
  }
  input.deadline = Date.now() + timeoutMs;
  const lint = async () => lintPass(input, await planOwnerLint(input));
  return fix ? applyLintFixes({ files, lint, signal }) : lint();
}
