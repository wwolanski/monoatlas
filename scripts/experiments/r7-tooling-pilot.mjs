#!/usr/bin/env node

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { performance } from "node:perf_hooks";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const RULE_SOURCE = path.join(ROOT, "packages/analyzer/src/features/analysis/infrastructure/adapters/out/eslint/rules/types/type-file-requires-export.js");
const PINNED = Object.freeze({
  oxlint: "1.90.0",
  "oxlint-tsgolint": "7.0.2005",
  "@biomejs/biome": "2.6.4",
  prettier: "3.9.10",
  oxfmt: "0.75.0",
  typescript: "7.0.2",
});
const MAX_CAPTURE_BYTES = 8 * 1024 * 1024;

const args = process.argv.slice(2);
const EVIDENCE_JSON = path.resolve(readOption("--output") ?? path.join(ROOT, "tmp/experiments/r7-tooling-pilot.json"));
const validateOnlyIndex = args.indexOf("--validate-evidence");
if (validateOnlyIndex !== -1) {
  const evidencePath = path.resolve(args[validateOnlyIndex + 1] ?? EVIDENCE_JSON);
  const evidence = JSON.parse(fs.readFileSync(evidencePath, "utf8"));
  const validation = validateEvidence(evidence);
  process.stdout.write(`${validation.ok ? "PASS" : "FAIL"} ${validation.message}\n`);
  process.exitCode = validation.ok ? 0 : 1;
} else {
  await main();
}

async function main() {
  const toolDirectory = readOption("--tools-dir") ?? path.join(os.tmpdir(), "monoatlas-r7-pinned-tools");
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-r7-pilot-"));
  const startedAt = new Date().toISOString();
  const evidence = {
    schemaVersion: 1,
    experiment: "R7 Oxlint and Biome experimental tooling pilot",
    startedAt,
    repository: { root: ROOT, gitRevision: gitRevision() },
    environment: {
      platform: process.platform,
      architecture: process.arch,
      osRelease: os.release(),
      node: process.version,
      npm: npmVersion(),
      cpuCount: os.cpus().length,
      rssMethod: process.platform === "linux" ? "sampled process-tree VmRSS from /proc every 10ms" : "unavailable outside Linux",
    },
    pinnedToolchain: { requested: PINNED, directory: toolDirectory, install: null, manifestSha256: null, lockSha256: null, tools: {} },
    corpus: null,
    fixtures: {},
    measurements: [],
    controls: [],
    parity: [],
    typeAnalysis: null,
    failureObservations: [],
    customPlugins: [],
    formatterEvidence: [],
    failures: [],
    decisions: {},
    validation: null,
  };

  try {
    const install = installPinnedTools(toolDirectory);
    evidence.pinnedToolchain.install = install;
    const packageJson = path.join(toolDirectory, "package.json");
    const packageLock = path.join(toolDirectory, "package-lock.json");
    evidence.pinnedToolchain.manifestSha256 = sha256(fs.readFileSync(packageJson));
    evidence.pinnedToolchain.lockSha256 = fs.existsSync(packageLock) ? sha256(fs.readFileSync(packageLock)) : null;
    const workspaceLock = path.join(ROOT, "package-lock.json");
    evidence.pinnedToolchain.workspacePackageLockSha256 = fs.existsSync(workspaceLock) ? sha256(fs.readFileSync(workspaceLock)) : null;

    const bins = discoverBins(toolDirectory);
    for (const [key, executable] of Object.entries(bins)) {
      evidence.pinnedToolchain.tools[key] = await inspectTool(executable, toolDirectory);
    }
    evidence.pinnedToolchain.tools.eslint = await inspectWorkspaceTool(
      path.join(ROOT, "node_modules/eslint/bin/eslint.js"), "ESLint",
    );
    evidence.pinnedToolchain.tools.typescriptEslint = await inspectWorkspaceTool(
      path.join(ROOT, "node_modules/typescript-eslint/dist/index.js"), "typescript-eslint",
    );

    const fullSystemRoot = path.join(scratch, "full-system-seed");
    fs.mkdirSync(fullSystemRoot, { recursive: true });
    const seed = runSync(process.execPath, [path.join(ROOT, "packages/cli/bin/matlas.js"), "seed", "--profile", "full-system", "--format", "json", "--full"], fullSystemRoot);
    const seedJson = seed.stdout ? safeJson(seed.stdout) : { value: null, error: "empty stdout" };
    const seedEntries = seedJson.value?.entries ?? seedJson.value?.seed?.entries ?? [];
    const corpusStats = treeStats(fullSystemRoot);
    evidence.corpus = {
      generatedWith: "public MonoAtlas CLI architecture command",
      command: ["node", "packages/cli/bin/matlas.js", "seed", "--profile", "full-system", "--format", "json", "--full"],
      exitCode: seed.status,
      signal: seed.signal,
      error: seed.error?.message ?? null,
      stdoutSha256: sha256(seed.stdout ?? ""),
      stderrSha256: sha256(seed.stderr ?? ""),
      stdoutExcerpt: clip(seed.stdout ?? ""),
      stderrExcerpt: clip(seed.stderr ?? ""),
      parseError: seedJson.error ?? null,
      generatedEntryCount: seedEntries.length,
      generatedEntries: seedEntries.map(({ path: entryPath, kind, contentKind, role }) => ({ path: entryPath, kind, contentKind, role })),
      sourceTree: corpusStats,
      sourceTreeSha256: treeFingerprint(fullSystemRoot),
      dependenciesInstalled: false,
    };
    if (seed.status !== 0 || seedJson.error || seedEntries.length === 0) {
      evidence.failures.push({ stage: "public-seed", outcome: "blocked", message: seed.error?.message ?? seed.stderr ?? seedJson.error ?? "seed returned no entries" });
    }

    const eslintDependencies = getEslintDependencyPaths();
    const fixturesRoot = path.join(scratch, "fixtures");
    const nativeRoots = await makeNativeControlRoots(fixturesRoot, bins, eslintDependencies, evidence);
    const typeRoots = await makeTypeRuleRoots(fixturesRoot, bins, eslintDependencies);
  const typedRoots = await makeTypedRuleRoots(fixturesRoot, bins, eslintDependencies, evidence, toolDirectory);
    const biomePluginRoot = makeBiomePluginFixture(fixturesRoot);
    evidence.fixtures.native = fixtureSnapshot(nativeRoots.roots.oxlint);
    evidence.fixtures.type007 = fixtureSnapshot(typeRoots.roots.oxlint);
    evidence.fixtures.typed001 = fixtureSnapshot(typedRoots.roots.oxlint);
    evidence.fixtures.biomeCustom = fixtureSnapshot(biomePluginRoot.root);

    evidence.controls.push(...typeRoots.controls);
    evidence.parity.push(...typeRoots.parity, ...typedRoots.parity);
    evidence.customPlugins.push(...typeRoots.pluginEvidence, ...biomePluginRoot.pluginEvidence);
    evidence.failures.push(...typedRoots.failures);
    const biomePluginResult = await runBiomePluginFixture(biomePluginRoot.root, bins.biome, evidence);
    evidence.customPlugins.push(biomePluginResult.evidence);
    evidence.failures.push(...biomePluginResult.failures);

    await addBenchmarks({ evidence, scratch, fullSystemRoot, bins, typedRoots, eslintDependencies });
    await addFormatterEvidence({ evidence, scratch, fullSystemRoot, bins });
    await addFailureObservations({ evidence, scratch, bins });

    evidence.decisions = decide(evidence);
    evidence.finishedAt = new Date().toISOString();
    evidence.validation = validateEvidence(evidence);
    fs.mkdirSync(path.dirname(EVIDENCE_JSON), { recursive: true });
    fs.writeFileSync(EVIDENCE_JSON, `${JSON.stringify(evidence, null, 2)}\n`);
    process.stdout.write(`Wrote ${EVIDENCE_JSON}\n`);
    process.stdout.write(`${evidence.validation.ok ? "PASS" : "FAIL"} ${evidence.validation.message}\n`);
    if (!evidence.validation.ok) process.exitCode = 1;
  } catch (error) {
    evidence.finishedAt = new Date().toISOString();
    evidence.failures.push({ stage: "pilot-runner", outcome: "error", message: error instanceof Error ? error.stack ?? error.message : String(error) });
    evidence.validation = validateEvidence(evidence);
    fs.mkdirSync(path.dirname(EVIDENCE_JSON), { recursive: true });
    fs.writeFileSync(EVIDENCE_JSON, `${JSON.stringify(evidence, null, 2)}\n`);
    process.stderr.write(`Pilot runner stopped: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  } finally {
    if (!args.includes("--keep-scratch")) fs.rmSync(scratch, { recursive: true, force: true });
  }
}

function installPinnedTools(directory) {
  fs.mkdirSync(directory, { recursive: true });
  const manifest = { private: true, type: "module", dependencies: PINNED };
  fs.writeFileSync(path.join(directory, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  const lock = runSync("npm", ["install", "--prefix", directory, "--package-lock-only", "--ignore-scripts", "--no-audit", "--no-fund"], ROOT);
  if (lock.status !== 0) throw new Error(`Pinned npm lock generation failed: ${lock.stderr || lock.stdout}`);
  const install = runSync("npm", ["ci", "--prefix", directory, "--no-audit", "--no-fund"], ROOT);
  return {
    lockCommand: ["npm", "install", "--prefix", directory, "--package-lock-only", "--ignore-scripts", "--no-audit", "--no-fund"],
    installCommand: ["npm", "ci", "--prefix", directory, "--no-audit", "--no-fund"],
    lockExitCode: lock.status,
    lockError: lock.error?.message ?? null,
    lockStdout: clip(lock.stdout ?? ""),
    lockStderr: clip(lock.stderr ?? ""),
    exitCode: install.status,
    signal: install.signal,
    error: install.error?.message ?? null,
    stdout: clip(install.stdout ?? ""),
    stderr: clip(install.stderr ?? ""),
  };
}

function discoverBins(directory) {
  const binDir = path.join(directory, "node_modules/.bin");
  const commands = { oxlint: "oxlint", "oxlint-tsgolint": "tsgolint", biome: "biome", prettier: "prettier", oxfmt: "oxfmt", typescript: "tsc" };
  return Object.fromEntries(Object.entries(commands).map(([name, command]) => [name, path.join(binDir, command)]));
}

async function inspectTool(executable, cwd) {
  if (!fs.existsSync(executable)) return { executable, exists: false, version: null, sha256: null, error: "pinned executable is missing" };
  const version = await runCaptured(executable, ["--version"], cwd);
  const resolved = fs.realpathSync(executable);
  if (path.basename(resolved) === "tsgolint.js") {
    const packageRoot = path.resolve(path.dirname(resolved), "..");
    const manifest = JSON.parse(fs.readFileSync(path.join(packageRoot, "package.json"), "utf8"));
    const platformPackage = Object.keys(manifest.optionalDependencies ?? {}).find((name) => name.endsWith(`/${process.platform}-${process.arch}`));
    const backendPath = platformPackage ? path.join(cwd, "node_modules", platformPackage, "tsgolint") : null;
    return {
      executable,
      resolvedExecutable: resolved,
      exists: true,
      version: manifest.version,
      versionSource: "oxlint-tsgolint/package.json",
      versionProbe: { command: [executable, "--version"], exitCode: version.exitCode, stdoutExcerpt: clip(version.stdout), stderrExcerpt: clip(version.stderr) },
      backendPackage: platformPackage,
      backendVersion: platformPackage ? JSON.parse(fs.readFileSync(path.join(cwd, "node_modules", platformPackage, "package.json"), "utf8")).version : null,
      backendAvailable: Boolean(backendPath && fs.existsSync(backendPath)),
      backendSha256: backendPath && fs.existsSync(backendPath) ? sha256(fs.readFileSync(backendPath)) : null,
      exitCode: version.exitCode,
      error: version.error,
      sha256: sha256(fs.readFileSync(resolved)),
    };
  }
  return {
    executable,
    resolvedExecutable: resolved,
    exists: true,
    version: (version.stdout ?? "").trim() || (version.stderr ?? "").trim(),
    exitCode: version.exitCode,
    error: version.error,
    sha256: sha256(fs.readFileSync(resolved)),
  };
}

async function inspectWorkspaceTool(executable, label) {
  if (!fs.existsSync(executable)) return { executable, exists: false, version: null, sha256: null, error: `${label} is not installed in the workspace` };
  const packageName = label === "ESLint" ? "eslint" : "typescript-eslint";
  const manifestPath = path.join(ROOT, "node_modules", packageName, "package.json");
  const manifest = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, "utf8")) : null;
  if (label === "ESLint") {
    const result = await runCaptured(process.execPath, [executable, "--version"], ROOT);
    return { executable, exists: true, version: manifest?.version ?? (result.stdout ?? "").trim(), versionProbe: { exitCode: result.exitCode, stdout: clip(result.stdout), stderr: clip(result.stderr) }, manifestSha256: manifest ? sha256(fs.readFileSync(manifestPath)) : null, sha256: sha256(fs.readFileSync(executable)) };
  }
  return { executable, exists: true, version: manifest?.version ?? "package version unavailable", manifestSha256: manifest ? sha256(fs.readFileSync(manifestPath)) : null, sha256: sha256(fs.readFileSync(executable)) };
}

function getEslintDependencyPaths() {
  const eslint = path.join(ROOT, "node_modules/eslint/bin/eslint.js");
  const tsEslint = path.join(ROOT, "node_modules/typescript-eslint/dist/index.js");
  const tsParser = path.join(ROOT, "node_modules/typescript-eslint/dist/parser.js");
  return { eslint, tsEslint, tsParser };
}

function importUrl(filename) {
  return pathToFileURL(filename).href;
}

function writeFile(root, relative, contents) {
  const filename = path.join(root, relative);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, contents);
  return filename;
}

function writeJson(root, relative, value) {
  return writeFile(root, relative, `${JSON.stringify(value, null, 2)}\n`);
}

function nativeFixtureFiles(root) {
  writeFile(root, "src/bad.js", "console.log('bad');\n");
  writeFile(root, "src/allowed.js", "console.warn('scoped exception');\n");
  writeFile(root, "src/good.js", "export const answer = 42;\n");
}

function typeFixtureFiles(root) {
  writeFile(root, "src/features/catalog/types/missing.types.ts", "interface LocalOnly { name: string }\n");
  writeFile(root, "src/features/catalog/types/ignored.types.ts", "interface IgnoredOnly { id: string }\n");
  writeFile(root, "src/features/catalog/types/good.types.ts", "export interface PublicContract { id: string }\n");
  writeFile(root, "src/features/catalog/model.ts", "interface ModelLocal { id: string }\n");
}

function customRulePluginSource() {
  return `import typeFileRequiresExport from ${JSON.stringify(importUrl(RULE_SOURCE))};\n\nexport default {\n  meta: { name: "monoatlas" },\n  rules: { "type-file-requires-export": typeFileRequiresExport },\n};\n`;
}

function eslintTypeRuleConfig(rulePath, tsEslintPath, severity, exceptionPath = null) {
  return `import tseslint from ${JSON.stringify(importUrl(tsEslintPath))};\nimport typeFileRequiresExport from ${JSON.stringify(importUrl(rulePath))};\n\nexport default [{\n  files: ["**/*.ts"],\n  languageOptions: { parser: tseslint.parser },\n  plugins: { monoatlas: { rules: { "type-file-requires-export": typeFileRequiresExport } } },\n  rules: { "monoatlas/type-file-requires-export": ${JSON.stringify(severity)} },\n},${exceptionPath ? ` { files: [${JSON.stringify(exceptionPath)}], rules: { "monoatlas/type-file-requires-export": "off" } },` : ""}];\n`;
}

function eslintNativeConfig(severity, exceptionPath = null) {
  return `export default [{\n  files: ["src/**/*.js"],\n  rules: { "no-console": ${JSON.stringify(severity)} },\n},${exceptionPath ? ` { files: [${JSON.stringify(exceptionPath)}], rules: { "no-console": "off" } },` : ""}];\n`;
}

function eslintFullSystemNoConsoleConfig(tsEslintPath) {
  return `import tseslint from ${JSON.stringify(importUrl(tsEslintPath))};\n\nexport default [{\n  files: ["**/*.{js,jsx,ts,tsx}"],\n  languageOptions: { parser: tseslint.parser, parserOptions: { ecmaFeatures: { jsx: true } } },\n  rules: { "no-console": "error" },\n}];\n`;
}

async function makeNativeControlRoots(fixturesRoot, bins, dependencies, evidence) {
  const roots = {};
  const normalized = {};
  for (const engine of ["eslint", "oxlint", "biome"]) {
    const root = path.join(fixturesRoot, `native-${engine}`);
    fs.mkdirSync(root, { recursive: true });
    nativeFixtureFiles(root);
    roots[engine] = root;
  }
  const modes = [
    { id: "enabled-error", severity: "error" },
    { id: "disabled", severity: "off" },
    { id: "warning", severity: "warn" },
    { id: "per-file-exception", severity: "error", exception: "src/allowed.js" },
  ];
  for (const mode of modes) {
    const engineResults = {};
    for (const engine of ["eslint", "oxlint", "biome"]) {
      const root = roots[engine];
      let executable;
      let commandArgs;
      if (engine === "eslint") {
        writeFile(root, "eslint.config.mjs", eslintNativeConfig(mode.severity === "warn" ? "warn" : mode.severity, mode.exception));
        executable = process.execPath;
        commandArgs = [dependencies.eslint, "--no-config-lookup", "--config", "eslint.config.mjs", "--format", "json", "src"];
      } else if (engine === "oxlint") {
        writeJson(root, ".oxlintrc.json", {
          rules: { "no-console": mode.severity === "warn" ? "warn" : mode.severity },
          ...(mode.exception ? { overrides: [{ files: [mode.exception], rules: { "no-console": "off" } }] } : {}),
        });
        executable = bins.oxlint;
        commandArgs = ["--config", ".oxlintrc.json", "--format=json", "src"];
      } else {
        writeJson(root, "biome.json", biomeConfig({
          lint: mode.severity === "off" ? "off" : mode.severity === "warn" ? "warn" : "error",
          ignore: mode.exception ? [mode.exception] : [],
          formatter: false,
        }));
        executable = bins.biome;
        commandArgs = ["lint", "--reporter=json", "src"];
      }
      const run = await runLint(executable, commandArgs, root, engine);
      engineResults[engine] = run;
    }
    normalized[mode.id] = engineResults;
    for (const [engine, result] of Object.entries(engineResults)) {
      evidence.controls.push({
        lane: "native-no-console-canary",
        engine,
        mode: mode.id,
        config: { enabled: mode.severity !== "off", severity: mode.severity === "warn" ? "warning" : mode.severity, exception: mode.exception ?? null, fileScope: "src/**/*.js" },
        parseStatus: result.parseStatus,
        parseError: result.parseError,
        command: result.command,
        exitCode: result.run.exitCode,
        diagnostics: result.diagnostics,
        stdoutExcerpt: result.run.stdoutExcerpt,
        stderr: result.run.stderrExcerpt,
      });
    }
    const eslintDiags = engineResults.eslint.diagnostics;
    for (const engine of ["oxlint", "biome"]) {
      evidence.parity.push(compareDiagnostics(`native-no-console-${mode.id}`, "eslint-core/no-console", engine, engineResults.eslint, engineResults[engine], { requireMessage: false }));
    }
    const enabled = mode.severity !== "off";
    const expectedCount = mode.exception ? 1 : enabled ? 2 : 0;
    if (engineResults.eslint.parseStatus !== "parsed" || eslintDiags.length !== expectedCount) {
      evidence.failures.push({ stage: "native-controls", mode: mode.id, outcome: "unexpected", message: `ESLint native canary had ${eslintDiags.length} diagnostics; expected ${expectedCount}.` });
    }
  }
  return { roots, normalized };
}

function biomeConfig({ lint = "error", ignore = [], formatter = false, lineEnding = "lf" } = {}) {
  return {
    "$schema": "https://biomejs.dev/schemas/2.6.4/schema.json",
    files: { ignoreUnknown: true, includes: ["**", ...ignore.map((filename) => `!${filename}`)] },
    formatter: formatter ? { enabled: true, indentStyle: "space", indentWidth: 2, lineWidth: 100, lineEnding } : { enabled: false },
    javascript: { formatter: { quoteStyle: "single", semicolons: "always", trailingCommas: "all" } },
    linter: {
      enabled: true,
      rules: { preset: "none", suspicious: { noConsole: lint } },
    },
  };
}

async function makeTypeRuleRoots(fixturesRoot, bins, dependencies) {
  const roots = {};
  for (const engine of ["eslint", "oxlint"]) {
    const root = path.join(fixturesRoot, `type007-${engine}`);
    fs.mkdirSync(root, { recursive: true });
    typeFixtureFiles(root);
    writeFile(root, "monoatlas-r7-plugin.mjs", customRulePluginSource());
    roots[engine] = root;
  }
  const modes = [
    { id: "enabled-error", severity: "error" },
    { id: "disabled", severity: "off" },
    { id: "warning", severity: "warn" },
    { id: "per-file-exception", severity: "error", exception: "src/features/catalog/types/ignored.types.ts" },
  ];
  const controls = [];
  const parity = [];
  const pluginEvidence = [];
  for (const mode of modes) {
    const results = {};
    for (const engine of ["eslint", "oxlint"]) {
      const root = roots[engine];
      if (engine === "eslint") {
        writeFile(root, "eslint.config.mjs", eslintTypeRuleConfig(RULE_SOURCE, dependencies.tsEslint, mode.severity, mode.exception));
        results[engine] = await runLint(process.execPath, [dependencies.eslint, "--no-config-lookup", "--config", "eslint.config.mjs", "--format", "json", "src"], root, engine);
      } else {
        writeJson(root, ".oxlintrc.json", {
          jsPlugins: ["./monoatlas-r7-plugin.mjs"],
          rules: { "eslint/no-unused-vars": "off", "monoatlas/type-file-requires-export": mode.severity },
          ...(mode.exception ? { overrides: [{ files: [mode.exception], rules: { "monoatlas/type-file-requires-export": "off" } }] } : {}),
        });
        results[engine] = await runLint(bins.oxlint, ["--config", ".oxlintrc.json", "--format=json", "src"], root, engine);
      }
    }
    const expectedCount = mode.severity === "off" ? 0 : mode.exception ? 1 : 2;
    for (const [engine, result] of Object.entries(results)) {
      controls.push({
        lane: "monoatlas-type-007-js-plugin",
        engine,
        mode: mode.id,
        publicRuleId: "TYPE-007",
        config: { enabled: mode.severity !== "off", severity: mode.severity === "warn" ? "warning" : mode.severity, exception: mode.exception ?? null, configuredFileScope: "src/**/*.ts", effectiveRuleScope: "**/*.types.ts and **/types/**/*.ts" },
        parseStatus: result.parseStatus,
        parseError: result.parseError,
        command: result.command,
        exitCode: result.run.exitCode,
        diagnostics: result.diagnostics,
        stdoutExcerpt: result.run.stdoutExcerpt,
        stderr: result.run.stderrExcerpt,
        expectedDiagnosticCount: expectedCount,
        expectationMatched: result.parseStatus === "parsed" && result.diagnostics.length === expectedCount,
      });
    }
    parity.push(compareDiagnostics(`TYPE-007-${mode.id}`, "monoatlas/type-file-requires-export", "oxlint-js-plugin", results.eslint, results.oxlint, { requireMessage: true }));
  }
  pluginEvidence.push({
    tool: "Oxlint",
    pluginApi: "ESLint-compatible JS plugin loaded with jsPlugins",
    source: "the repository's public TYPE-007 semantics are exercised by its existing type-file-requires-export ESLint rule module",
    ruleId: "TYPE-007",
    pluginModuleSha256: sha256(fs.readFileSync(path.join(roots.oxlint, "monoatlas-r7-plugin.mjs"))),
    limitations: ["This pilot loads the same custom rule implementation; it does not promote the Oxlint plugin API, which upstream documents as alpha.", "Local exceptions are translated into a file-specific config override for this fixture; automatic MonoAtlas rule-control resolution is not integrated."],
  });
  return { roots, controls, parity, pluginEvidence };
}

async function makeTypedRuleRoots(fixturesRoot, bins, dependencies, evidence, toolDirectory) {
  const roots = {};
  const source = [
    "async function save(): Promise<void> { return; }",
    "save();",
    "async function safe(): Promise<void> { await save(); }",
    "void save().catch(() => undefined);",
    "void safe();",
    "",
  ].join("\n");
  for (const engine of ["eslint", "oxlint"]) {
    const root = path.join(fixturesRoot, `typed001-${engine}`);
    fs.mkdirSync(root, { recursive: true });
    writeFile(root, "src/entry.ts", source);
    writeJson(root, "tsconfig.json", {
      compilerOptions: { target: "ES2022", module: "ESNext", moduleResolution: "Bundler", strict: true, noEmit: true, skipLibCheck: true, lib: ["ES2022"], types: [] },
      include: ["src/**/*.ts"],
    });
    roots[engine] = root;
  }
  const eslintModules = path.join(ROOT, "node_modules");
  try { fs.symlinkSync(eslintModules, path.join(roots.eslint, "node_modules"), "dir"); } catch { /* existing fixture installs remain usable */ }
  try { fs.symlinkSync(path.join(toolDirectory, "node_modules"), path.join(roots.oxlint, "node_modules"), "dir"); } catch { /* existing fixture installs remain usable */ }

  writeFile(roots.eslint, "eslint.config.mjs", `import tseslint from ${JSON.stringify(importUrl(dependencies.tsEslint))};\n\nexport default [{\n  files: ["src/**/*.ts"],\n  languageOptions: { parser: tseslint.parser, parserOptions: { project: ["./tsconfig.json"], tsconfigRootDir: process.cwd() } },\n  plugins: { "@typescript-eslint": tseslint.plugin },\n  rules: { "@typescript-eslint/no-floating-promises": "error" },\n}];\n`);
  writeJson(roots.oxlint, ".oxlintrc.json", {
    plugins: ["typescript"],
    rules: { "typescript/no-floating-promises": "error" },
    options: { typeAware: true },
  });

  const eslint = await runLint(process.execPath, [dependencies.eslint, "--no-config-lookup", "--config", "eslint.config.mjs", "--format", "json", "src"], roots.eslint, "eslint");
  const oxlint = await runLint(bins.oxlint, ["--type-aware", "--config", ".oxlintrc.json", "--format=json", "src"], roots.oxlint, "oxlint");
  const disabledConfig = { plugins: ["typescript"], rules: { "typescript/no-floating-promises": "off" }, options: { typeAware: true } };
  writeJson(roots.oxlint, ".oxlintrc.json", disabledConfig);
  const disabled = await runLint(bins.oxlint, ["--type-aware", "--config", ".oxlintrc.json", "--format=json", "src"], roots.oxlint, "oxlint");
  const warningConfig = { plugins: ["typescript"], rules: { "typescript/no-floating-promises": "warn" }, options: { typeAware: true } };
  writeJson(roots.oxlint, ".oxlintrc.json", warningConfig);
  const warning = await runLint(bins.oxlint, ["--type-aware", "--config", ".oxlintrc.json", "--format=json", "src"], roots.oxlint, "oxlint");
  writeJson(roots.oxlint, ".oxlintrc.json", {
    plugins: ["typescript"],
    rules: { "typescript/no-floating-promises": "error" },
    options: { typeAware: true },
  });
  const parity = [
    compareDiagnostics("TYPESCRIPT-001-type-aware", "@typescript-eslint/no-floating-promises", "oxlint-typescript/no-floating-promises", eslint, oxlint, { requireMessage: false }),
  ];
  const failures = [];
  if (oxlint.parseStatus !== "parsed" || oxlint.diagnostics.length === 0) failures.push({ stage: "oxlint-type-aware", outcome: "blocked-or-no-signal", message: oxlint.run.stderrExcerpt || oxlint.run.stdoutExcerpt || oxlint.parseError || "expected TYPE-001 diagnostic was not reported" });
  if (eslint.parseStatus !== "parsed" || eslint.diagnostics.length === 0) failures.push({ stage: "eslint-type-aware-baseline", outcome: "blocked-or-no-signal", message: eslint.run.stderrExcerpt || "expected TYPE-001 diagnostic was not reported" });
  evidence.controls.push(
    { lane: "monoatlas-typescript-001", engine: "oxlint", publicRuleId: "TYPESCRIPT-001", mode: "enabled-error", config: { enabled: true, severity: "error", fileScope: "src/**/*.ts", commandFlag: "--type-aware", tsgolint: PINNED["oxlint-tsgolint"] }, command: oxlint.command, parseStatus: oxlint.parseStatus, parseError: oxlint.parseError, exitCode: oxlint.run.exitCode, diagnostics: oxlint.diagnostics, stdoutExcerpt: oxlint.run.stdoutExcerpt, stderr: oxlint.run.stderrExcerpt },
    { lane: "monoatlas-typescript-001", engine: "eslint", publicRuleId: "TYPESCRIPT-001", mode: "enabled-error", config: { enabled: true, severity: "error", fileScope: "src/**/*.ts", parserServices: "project ./tsconfig.json", typeScript: workspaceTypeScriptVersion() }, command: eslint.command, parseStatus: eslint.parseStatus, parseError: eslint.parseError, exitCode: eslint.run.exitCode, diagnostics: eslint.diagnostics, stdoutExcerpt: eslint.run.stdoutExcerpt, stderr: eslint.run.stderrExcerpt },
    { lane: "monoatlas-typescript-001", engine: "oxlint", publicRuleId: "TYPESCRIPT-001", mode: "disabled", config: { enabled: false, severity: "error", fileScope: "src/**/*.ts" }, command: disabled.command, parseStatus: disabled.parseStatus, parseError: disabled.parseError, exitCode: disabled.run.exitCode, diagnostics: disabled.diagnostics, stdoutExcerpt: disabled.run.stdoutExcerpt, stderr: disabled.run.stderrExcerpt },
    { lane: "monoatlas-typescript-001", engine: "oxlint", publicRuleId: "TYPESCRIPT-001", mode: "warning", config: { enabled: true, severity: "warning", fileScope: "src/**/*.ts" }, command: warning.command, parseStatus: warning.parseStatus, parseError: warning.parseError, exitCode: warning.run.exitCode, diagnostics: warning.diagnostics, stdoutExcerpt: warning.run.stdoutExcerpt, stderr: warning.run.stderrExcerpt },
  );
  evidence.customPlugins.push({ tool: "Oxlint", lane: "type-aware native plugin", plugin: "typescript", rule: "typescript/no-floating-promises", mappedPublicRuleId: "TYPESCRIPT-001", tsgolint: PINNED["oxlint-tsgolint"], maturity: "type-aware lane; separate from JS plugins", limitations: ["Oxlint type analysis is delegated to separately pinned tsgolint, which uses typescript-go; the pinned npm TypeScript package is recorded but is not the type-aware engine.", "The ESLint baseline uses workspace typescript-eslint and TypeScript 5.9.3.", "This checks one direct promise call shape in one single-project fixture; project references, JS scope, generated files, and type-check coverage are not demonstrated."], outcomes: { oxlint: oxlint.parseStatus, eslint: eslint.parseStatus, disabledDiagnostics: disabled.diagnostics.length, warningSeverities: warning.diagnostics.map(({ severity }) => severity) } });
  return { roots, parity, failures, enabled: oxlint, canonical: eslint };
}

function makeBiomePluginFixture(fixturesRoot) {
  const root = path.join(fixturesRoot, "biome-gritql");
  fs.mkdirSync(root, { recursive: true });
  writeFile(root, "src/bad.js", "const result = Object.assign({}, input);\n");
  writeFile(root, "src/good.js", "const result = { ...input };\n");
  writeFile(root, "r7-pilot.grit", [
    '`$fn($args)` where {',
    '  $fn <: `Object.assign`,',
    '  register_diagnostic(',
    '    span = $fn,',
    '    message = "R7 pilot: replace Object.assign with object spread"',
    '  )',
    '}',
    '',
  ].join("\n"));
  writeJson(root, "biome.json", {
    "$schema": "https://biomejs.dev/schemas/2.6.4/schema.json",
    files: { ignoreUnknown: true, includes: ["**"] },
    formatter: { enabled: false },
    linter: { enabled: true, rules: { preset: "none" } },
    plugins: ["./r7-pilot.grit"],
  });
  const pluginEvidence = [{
    tool: "Biome",
    pluginApi: "Biome GritQL lint plugin",
    file: "r7-pilot.grit",
    testedPattern: "Object.assign call",
    positiveControl: "object spread",
    limitation: "Capability canary only; it does not map to a MonoAtlas public rule ID or inherit MonoAtlas enable/severity/exception controls.",
  }];
  return { root, pluginEvidence };
}

async function runBiomePluginFixture(root, executable, evidence) {
  const result = await runLint(executable, ["lint", "--reporter=json", "src"], root, "biome");
  const bad = result.diagnostics.filter(({ file }) => file === "src/bad.js");
  const good = result.diagnostics.filter(({ file }) => file === "src/good.js");
  const expected = result.parseStatus === "parsed" && bad.length === 1 && good.length === 0;
  evidence.controls.push({
    lane: "biome-gritql-canary",
    engine: "biome",
    publicRuleId: null,
    mode: "negative-and-positive",
    scope: "src/**/*.js",
    expectedNegativeDiagnostics: 1,
    expectedPositiveDiagnostics: 0,
    parseStatus: result.parseStatus,
    parseError: result.parseError,
    command: result.command,
    exitCode: result.run.exitCode,
    diagnostics: result.diagnostics,
    stdoutExcerpt: result.run.stdoutExcerpt,
    expectedBehaviorObserved: expected,
    stderr: result.run.stderrExcerpt,
  });
  return {
    evidence: {
      tool: "Biome",
      pluginApi: "Biome GritQL lint plugin",
      file: "r7-pilot.grit",
      testedPattern: "Object.assign call",
      positiveControl: "object spread",
      outcome: expected ? "diagnostic-and-clean-control-observed" : "blocked-or-unexpected",
      diagnostics: result.diagnostics,
      command: result.command,
      limitation: "Capability canary only; it does not map to a MonoAtlas public rule ID or inherit MonoAtlas enable/severity/exception controls.",
    },
    failures: expected ? [] : [{ stage: "biome-gritql-plugin", outcome: result.parseStatus === "parsed" ? "unexpected-diagnostics" : "parse-or-execution-error", message: result.run.stderrExcerpt || result.run.stdoutExcerpt || result.parseError || `Observed ${result.diagnostics.length} diagnostics.` }],
  };
}

async function runLint(executable, commandArgs, cwd, engine) {
  const run = await runCaptured(executable, commandArgs, cwd);
  const parsed = safeJson(run.stdout ?? "");
  const diagnostics = parsed.value === null ? [] : extractDiagnostics(engine, parsed.value, cwd);
  return {
    command: { executable, args: commandArgs, cwd, exitCode: run.exitCode },
    run: compactRun(run),
    parseStatus: parsed.error ? "parse-error" : "parsed",
    parseError: parsed.error ?? null,
    diagnostics,
  };
}

function extractDiagnostics(engine, value, cwd) {
  const records = Array.isArray(value) ? value : value?.diagnostics ?? value?.messages ?? value?.items ?? [];
  if (!Array.isArray(records)) return [];
  const output = [];
  for (const record of records) {
    if (engine === "eslint" && Array.isArray(record.messages)) {
      const file = relativePath(cwd, record.filePath);
      for (const item of record.messages) output.push(normalizeDiagnostic({ ...item, file }, cwd, engine));
    } else if (engine === "biome" && record.category) {
      output.push(normalizeDiagnostic(record, cwd, engine));
    } else if (record.ruleId || record.rule_id || record.code || record.category || record.message || record.description) {
      output.push(normalizeDiagnostic(record, cwd, engine));
    }
  }
  return output.filter(Boolean).sort(diagnosticOrder);
}

function normalizeDiagnostic(record, cwd, engine) {
  const location = record.location ?? record.span ?? {};
  const primarySpan = record.labels?.find((label) => label?.span)?.span;
  const locationPath = typeof location.path === "string" ? location.path : location.path?.file;
  const fileValue = record.file ?? record.filePath ?? record.filename ?? record.file_name ?? locationPath ?? location.file?.path ?? "<unknown>";
  const file = relativePath(cwd, fileValue);
  let line = record.line ?? record.startLine ?? location.line ?? location.startLine ?? location.start?.line ?? primarySpan?.line ?? null;
  let column = record.column ?? record.startColumn ?? location.column ?? location.startColumn ?? location.start?.column ?? primarySpan?.column ?? null;
  const span = location.span ?? record.span;
  if ((!line || !column) && Array.isArray(span) && typeof span[0] === "number" && file !== "<unknown>") {
    const sourcePath = path.resolve(cwd, file);
    if (fs.existsSync(sourcePath)) {
      const source = fs.readFileSync(sourcePath, "utf8");
      const position = offsetLineColumn(source, span[0]);
      line ??= position.line;
      column ??= position.column;
    }
  }
  const rawRule = record.ruleId ?? record.rule_id ?? record.category ?? record.code ?? record.id ?? null;
  const rule = canonicalRule(rawRule);
  const severity = normalizeSeverity(record.severity ?? record.level ?? record.severityName);
  const rawMessage = record.message ?? record.description ?? record.messageText ?? record.message?.text ?? record.message?.description;
  const message = typeof rawMessage === "string" ? rawMessage : rawMessage?.text ?? rawMessage?.description ?? "";
  return { file, rule, upstreamRule: rawRule, severity, line, column, message: String(message), engine };
}

function canonicalRule(rule) {
  if (!rule) return null;
  const value = String(rule);
  if (value.includes("noConsole") || value.includes("no-console")) return "NO-CONSOLE";
  if (value.includes("type-file-requires-export")) return "TYPE-007";
  if (value.toLowerCase().includes("no-floating-promises") || value.toLowerCase().includes("nofloatingpromises")) return "TYPESCRIPT-001";
  return value;
}

function normalizeSeverity(value) {
  if (typeof value === "number") return value === 2 ? "error" : value === 1 ? "warning" : "info";
  const normalized = String(value ?? "").toLowerCase();
  if (["error", "fatal"].includes(normalized)) return "error";
  if (["warn", "warning"].includes(normalized)) return "warning";
  if (["info", "information", "note"].includes(normalized)) return "info";
  return normalized || "unknown";
}

function compareDiagnostics(id, mapping, engine, left, right, { requireMessage = false } = {}) {
  const comparable = (result) => result.diagnostics.map(({ file, rule, severity, line, column, message }) => ({
    file, rule, severity, line, column, ...(requireMessage ? { message } : {}),
  })).sort(diagnosticOrder);
  const a = comparable(left);
  const b = comparable(right);
  const status = left.parseStatus !== "parsed" || right.parseStatus !== "parsed"
    ? "unobserved"
    : JSON.stringify(a) === JSON.stringify(b) ? "match" : "mismatch";
  return {
    id,
    canonicalMapping: mapping,
    comparedEngine: engine,
    status,
    leftParse: left.parseStatus,
    rightParse: right.parseStatus,
    left: a,
    right: b,
    comparedMessageText: requireMessage,
  };
}

function diagnosticOrder(left, right) {
  return String(left.file).localeCompare(String(right.file)) || (left.line ?? 0) - (right.line ?? 0) || (left.column ?? 0) - (right.column ?? 0) || String(left.rule).localeCompare(String(right.rule));
}

async function addBenchmarks({ evidence, scratch, fullSystemRoot, bins, typedRoots, eslintDependencies }) {
  const benchmarkRoot = path.join(scratch, "benchmarks");
  fs.mkdirSync(benchmarkRoot, { recursive: true });
  const cases = [];
  const createCorpusCopy = (name) => {
    const root = path.join(benchmarkRoot, name);
    fs.cpSync(fullSystemRoot, root, { recursive: true });
    return root;
  };

  const sourcePaths = collectLintSourcePaths(fullSystemRoot);
  const sourceArgs = sourcePaths.length > 0 ? sourcePaths : ["."];
  const eslintRoot = createCorpusCopy("eslint-native-full-system");
  writeFile(eslintRoot, "eslint.config.mjs", eslintFullSystemNoConsoleConfig(eslintDependencies.tsEslint));
  const sourceScope = { fileCount: sourcePaths.length, pathsSha256: sha256(sourcePaths.join("\n")) };
  cases.push({ id: "eslint-native-full-system", tool: "eslint", executable: process.execPath, args: [eslintDependencies.eslint, "--no-config-lookup", "--config", "eslint.config.mjs", "--format", "json", ...sourceArgs], cwd: eslintRoot, scope: "same explicit JS/JSX/TS/TSX source-file set as native candidates; typescript-eslint parser and ESLint core no-console only", sourceScope, configPath: path.join(eslintRoot, "eslint.config.mjs") });

  const oxNativeRoot = createCorpusCopy("oxlint-native-full-system");
  writeJson(oxNativeRoot, ".oxlintrc.json", { rules: { "no-console": "error" } });
  cases.push({ id: "oxlint-native-full-system", tool: "oxlint", executable: bins.oxlint, args: ["--allow=all", "--deny=no-console", "--config", ".oxlintrc.json", "--format=json", ...sourceArgs], cwd: oxNativeRoot, scope: "same explicit JS/JSX/TS/TSX source-file set as ESLint baseline; all default categories disabled, native no-console denied", sourceScope, configPath: path.join(oxNativeRoot, ".oxlintrc.json") });

  const oxPluginRoot = createCorpusCopy("oxlint-js-plugin-full-system");
  writeFile(oxPluginRoot, "monoatlas-r7-plugin.mjs", customRulePluginSource());
  writeJson(oxPluginRoot, ".oxlintrc.json", { jsPlugins: ["./monoatlas-r7-plugin.mjs"], rules: { "monoatlas/type-file-requires-export": "error" } });
  cases.push({ id: "oxlint-js-plugin-full-system", tool: "oxlint", executable: bins.oxlint, args: ["--config", ".oxlintrc.json", "--format=json", "."], cwd: oxPluginRoot, scope: "entire public full-system seed; custom rule effectively applies only to dedicated TypeScript type files", configPath: path.join(oxPluginRoot, ".oxlintrc.json") });

  const biomeNativeRoot = createCorpusCopy("biome-native-full-system");
  writeJson(biomeNativeRoot, "biome.json", { ...biomeConfig({ lint: "error", formatter: false }), files: { ignoreUnknown: true, includes: sourceArgs } });
  cases.push({ id: "biome-native-full-system", tool: "biome", executable: bins.biome, args: ["lint", "--reporter=json", ...sourceArgs], cwd: biomeNativeRoot, scope: "same explicit JS/JSX/TS/TSX source-file set as ESLint baseline; Biome native parser and suspicious/noConsole only", sourceScope, configPath: path.join(biomeNativeRoot, "biome.json") });

  const biomePluginRoot = createCorpusCopy("biome-gritql-full-system");
  writeFile(biomePluginRoot, "r7-pilot.grit", [
    '`$fn($args)` where {',
    '  $fn <: `Object.assign`,',
    '  register_diagnostic(span = $fn, message = "R7 pilot: replace Object.assign with object spread")',
    '}',
    '',
  ].join("\n"));
  writeJson(biomePluginRoot, "biome.json", { "$schema": "https://biomejs.dev/schemas/2.6.4/schema.json", files: { ignoreUnknown: true, includes: ["**"] }, formatter: { enabled: false }, linter: { enabled: true, rules: { preset: "none" } }, plugins: ["./r7-pilot.grit"] });
  cases.push({ id: "biome-gritql-full-system", tool: "biome", executable: bins.biome, args: ["lint", "--reporter=json", "."], cwd: biomePluginRoot, scope: "entire public full-system seed; custom GritQL Object.assign canary only", configPath: path.join(biomePluginRoot, "biome.json") });

  const biomeFormatRoot = createCorpusCopy("biome-format-full-system");
  writeJson(biomeFormatRoot, "biome.json", { "$schema": "https://biomejs.dev/schemas/2.6.4/schema.json", files: { ignoreUnknown: true }, ...biomeConfig({ lint: "off", formatter: true }) });
  cases.push({ id: "biome-format-full-system", tool: "biome", executable: bins.biome, args: ["format", "--check", "."], cwd: biomeFormatRoot, scope: "all Biome-supported files in public full-system seed; formatter owns this copy", configPath: path.join(biomeFormatRoot, "biome.json"), parser: "text" });

  const prettierRoot = createCorpusCopy("prettier-format-full-system");
  writeJson(prettierRoot, ".prettierrc.json", { semi: true, singleQuote: true, trailingComma: "all", printWidth: 100, endOfLine: "lf" });
  writeFile(prettierRoot, ".prettierignore", "node_modules\n.git\n");
  cases.push({ id: "prettier-format-full-system", tool: "prettier", executable: bins.prettier, args: ["--check", ".", "--config", ".prettierrc.json", "--ignore-path", ".prettierignore"], cwd: prettierRoot, scope: "all Prettier-supported files in public full-system seed; formatter owns this copy", configPath: path.join(prettierRoot, ".prettierrc.json"), parser: "text" });

  const oxfmtRoot = createCorpusCopy("oxfmt-format-full-system");
  writeJson(oxfmtRoot, ".oxfmtrc.json", { semi: true, singleQuote: true, trailingComma: "all", printWidth: 100, endOfLine: "lf" });
  cases.push({ id: "oxfmt-format-full-system", tool: "oxfmt", executable: bins.oxfmt, args: ["--check", ".", "--config", ".oxfmtrc.json"], cwd: oxfmtRoot, scope: "all Oxfmt-supported files in public full-system seed; formatter owns this copy", configPath: path.join(oxfmtRoot, ".oxfmtrc.json"), parser: "text" });

  const typeAwareRoot = typedRoots.roots.oxlint;
  cases.push({ id: "oxlint-type-aware-canary", tool: "oxlint", executable: bins.oxlint, args: ["--type-aware", "--config", ".oxlintrc.json", "--format=json", "src"], cwd: typeAwareRoot, scope: "single-project typed fixture only; no project references or third-party packages", configPath: path.join(typeAwareRoot, ".oxlintrc.json") });

  const biomeTypeRoot = path.join(scratch, "fixtures", "typed001-biome");
  fs.mkdirSync(path.join(biomeTypeRoot, "src"), { recursive: true });
  writeFile(biomeTypeRoot, "src/entry.ts", fs.readFileSync(path.join(typeAwareRoot, "src/entry.ts"), "utf8"));
  writeFile(biomeTypeRoot, "src/compiler-negative.ts", "const expectedNumber: number = \"not a number\";\nvoid expectedNumber;\n");
  writeJson(biomeTypeRoot, "tsconfig.json", JSON.parse(fs.readFileSync(path.join(typeAwareRoot, "tsconfig.json"), "utf8")));
  writeJson(biomeTypeRoot, "tsconfig.compiler-negative.json", {
    compilerOptions: { target: "ES2022", module: "ESNext", moduleResolution: "Bundler", strict: true, noEmit: true, skipLibCheck: true, lib: ["ES2022"], types: [] },
    files: ["src/compiler-negative.ts"],
  });
  writeJson(biomeTypeRoot, "biome.json", {
    "$schema": "https://biomejs.dev/schemas/2.6.4/schema.json",
    files: { ignoreUnknown: true, includes: ["src/**/*.ts"] },
    formatter: { enabled: false },
    linter: { enabled: true, domains: { types: "all" }, rules: { preset: "none", nursery: { noFloatingPromises: "error" } } },
  });
  evidence.fixtures.biomeTyped001 = fixtureSnapshot(biomeTypeRoot);
  cases.push({ id: "biome-types-domain-canary", tool: "biome", executable: bins.biome, args: ["lint", "--reporter=json", "src/entry.ts"], cwd: biomeTypeRoot, scope: "one same-file Promise canary under Biome 2.6.4 linter.domains.types=all; separate from native noConsole and GritQL lanes", configPath: path.join(biomeTypeRoot, "biome.json") });

  for (const item of cases) {
    const configHash = fs.existsSync(item.configPath) ? sha256(fs.readFileSync(item.configPath)) : null;
    const measurement = await measureCase(item);
    evidence.measurements.push({ ...measurement, configSha256: configHash, corpusSha256: treeFingerprint(item.cwd), scope: item.scope, ...(item.sourceScope ? { sourceScope: item.sourceScope } : {}) });
  }
  const measurements = new Map(evidence.measurements.map((item) => [item.id, item]));
  const eslint = measurements.get("eslint-native-full-system");
  for (const engine of ["oxlint", "biome"]) {
    const candidate = measurements.get(`${engine}-native-full-system`);
    for (const phase of ["coldSamples", "warmSamples"]) {
      for (let index = 0; index < Math.min(eslint[phase].length, candidate[phase].length); index += 1) {
        const result = (sample) => ({
          parseStatus: sample.parseError ? "parse-error" : "parsed",
          diagnostics: sample.diagnostics,
        });
        evidence.parity.push(compareDiagnostics(
          `native-full-system-no-console-${phase === "coldSamples" ? "cold" : "warm"}-${index + 1}`,
          "eslint-core/no-console",
          engine,
          result(eslint[phase][index]),
          result(candidate[phase][index]),
        ));
      }
    }
  }
  const biomeTypeMeasurement = measurements.get("biome-types-domain-canary");
  const biomeTypeSample = biomeTypeMeasurement.coldSamples[0];
  const biomeTypeResult = { parseStatus: biomeTypeSample.parseError ? "parse-error" : "parsed", diagnostics: biomeTypeSample.diagnostics };
  evidence.parity.push(compareDiagnostics(
    "TYPESCRIPT-001-biome-types-domain",
    "@typescript-eslint/no-floating-promises",
    "biome-types/noFloatingPromises",
    typedRoots.canonical,
    biomeTypeResult,
    { requireMessage: false },
  ));

  const biomeTypeError = await runLint(bins.biome, ["lint", "--reporter=json", "src/compiler-negative.ts"], biomeTypeMeasurement.command.cwd, "biome");
  const biomeExplainArgs = ["explain", "noFloatingPromises"];
  const biomeExplain = await runCaptured(bins.biome, biomeExplainArgs, biomeTypeMeasurement.command.cwd);
  const biomeExplainText = `${biomeExplain.stdout}\n${biomeExplain.stderr}`;
  const biomeRuleAvailable = biomeExplain.exitCode === 0 && biomeExplainText.includes("Name: noFloatingPromises") && biomeExplainText.includes("Name: types");
  const compilerArgs = ["--noEmit", "--project", "tsconfig.compiler-negative.json", "--pretty", "false"];
  const compilerNegative = await runCaptured(bins.typescript, compilerArgs, biomeTypeMeasurement.command.cwd);
  const compilerText = `${compilerNegative.stdout}\n${compilerNegative.stderr}`;
  const compilerErrorCode = compilerText.match(/\bTS\d+\b/)?.[0] ?? null;
  evidence.typeAnalysis = {
    biomeRule: {
      tool: "Biome",
      version: toolVersion(evidence, "@biomejs/biome"),
      domain: "types",
      domainMode: "all",
      rule: "noFloatingPromises",
      measurementId: biomeTypeMeasurement.id,
      availabilityProbe: {
        command: { executable: bins.biome, args: biomeExplainArgs, cwd: biomeTypeMeasurement.command.cwd },
        exitCode: biomeExplain.exitCode,
        ruleAvailableInTypesDomain: biomeRuleAvailable,
        stdoutSha256: biomeExplain.stdoutSha256,
        stderrSha256: biomeExplain.stderrSha256,
        stdoutExcerpt: clip(biomeExplain.stdout),
        stderrExcerpt: clip(biomeExplain.stderr),
      },
      command: biomeTypeMeasurement.command,
      configSha256: biomeTypeMeasurement.configSha256,
      sourceSha256: sha256(fs.readFileSync(path.join(biomeTypeMeasurement.command.cwd, "src/entry.ts"))),
      parseStatus: biomeTypeSample.parseError ? "parse-error" : "parsed",
      diagnosticCount: biomeTypeSample.diagnosticCount,
      diagnostics: biomeTypeSample.diagnostics,
      parityStatus: evidence.parity.at(-1).status,
    },
    compilerNegative: {
      purpose: "separate TypeScript assignment-type error; tests compiler coverage outside Biome's one lint rule",
      command: { executable: bins.typescript, args: compilerArgs, cwd: biomeTypeMeasurement.command.cwd },
      exitCode: compilerNegative.exitCode,
      signal: compilerNegative.signal,
      detectedErrorCode: compilerErrorCode,
      expectedErrorCode: "TS2322",
      detectedExpectedTypeError: compilerErrorCode === "TS2322" && compilerNegative.exitCode !== 0,
      stdoutSha256: compilerNegative.stdoutSha256,
      stderrSha256: compilerNegative.stderrSha256,
      stdoutExcerpt: clip(compilerNegative.stdout),
      stderrExcerpt: clip(compilerNegative.stderr),
    },
    biomeCompilerNegative: {
      command: biomeTypeError.command,
      parseStatus: biomeTypeError.parseStatus,
      parseError: biomeTypeError.parseError,
      exitCode: biomeTypeError.run.exitCode,
      diagnosticCount: biomeTypeError.diagnostics.length,
      diagnostics: biomeTypeError.diagnostics,
      stdoutExcerpt: biomeTypeError.run.stdoutExcerpt,
      stderrExcerpt: biomeTypeError.run.stderrExcerpt,
      doesNotReportCompilerTypeError: biomeTypeError.parseStatus === "parsed" && biomeTypeError.diagnostics.length === 0,
    },
  };
  evidence.controls.push(
    { lane: "monoatlas-typescript-001", engine: "biome", publicRuleId: "TYPESCRIPT-001", mode: "enabled-error", config: { enabled: true, severity: "error", fileScope: "src/entry.ts", typeDomain: "all", rule: "noFloatingPromises" }, measurementId: biomeTypeMeasurement.id, parseStatus: biomeTypeResult.parseStatus, parseError: biomeTypeSample.parseError, exitCode: biomeTypeSample.exitCode, diagnostics: biomeTypeSample.diagnostics },
    { lane: "biome-type-error-vs-tsc", engine: "biome", publicRuleId: null, mode: "negative-control", config: { typeDomain: "all", fileScope: "src/compiler-negative.ts" }, ...evidence.typeAnalysis.biomeCompilerNegative },
    { lane: "biome-type-error-vs-tsc", engine: "typescript", publicRuleId: null, mode: "negative-control", ...evidence.typeAnalysis.compilerNegative },
  );
}

function collectLintSourcePaths(root) {
  const extensions = new Set([".js", ".jsx", ".ts", ".tsx"]);
  const files = [];
  const pending = [root];
  while (pending.length > 0) {
    const current = pending.pop();
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const absolute = path.join(current, entry.name);
      if (entry.isDirectory()) pending.push(absolute);
      else if (entry.isFile() && extensions.has(path.extname(entry.name))) {
        files.push(path.relative(root, absolute).split(path.sep).join("/"));
      }
    }
  }
  return files.sort();
}

async function addFailureObservations({ evidence, scratch, bins }) {
  const root = path.join(scratch, "failure-probes");
  fs.mkdirSync(root, { recursive: true });
  const record = (id, expectedOutcome, command, result, passed) => {
    evidence.failureObservations.push({
      id,
      expectedOutcome,
      passed,
      command,
      observed: {
        exitCode: result.exitCode,
        signal: result.signal,
        timedOut: result.timedOut,
        spawnError: result.error,
        stdoutSha256: result.stdoutSha256,
        stderrSha256: result.stderrSha256,
        stdoutExcerpt: clip(result.stdout),
        stderrExcerpt: clip(result.stderr),
        durationMs: result.durationMs,
      },
    });
  };

  const missingExecutable = path.join(root, "does-not-exist");
  const spawnFailure = await runCaptured(missingExecutable, [], root);
  record("missing-executable", "spawn-error", { executable: missingExecutable, args: [], cwd: root }, spawnFailure, Boolean(spawnFailure.error));

  const timeoutArgs = ["-e", "setInterval(() => {}, 1000)"];
  const timeout = await runCaptured(process.execPath, timeoutArgs, root, { timeoutMs: 250 });
  record("deliberate-timeout", "timed-out-and-killed", { executable: process.execPath, args: timeoutArgs, cwd: root, timeoutMs: 250 }, timeout, timeout.timedOut && Boolean(timeout.signal || timeout.exitCode !== 0));

  writeFile(root, "src/probe.js", "console.log('probe');\n");
  writeFile(root, "oxlint.invalid.json", "{\"rules\": {\"no-console\":\n");
  const oxlintArgs = ["--config", "oxlint.invalid.json", "--format=json", "src/probe.js"];
  const oxlintConfig = await runCaptured(bins.oxlint, oxlintArgs, root);
  record("oxlint-invalid-config", "config-error-nonzero", { executable: bins.oxlint, args: oxlintArgs, cwd: root }, oxlintConfig, oxlintConfig.exitCode !== 0 && !oxlintConfig.error && Boolean(oxlintConfig.stderr.trim() || oxlintConfig.stdout.trim()));

  writeFile(root, "biome.json", "{\"linter\":\n");
  const biomeArgs = ["lint", "--reporter=json", "src/probe.js"];
  const biomeConfigResult = await runCaptured(bins.biome, biomeArgs, root);
  record("biome-invalid-config", "config-error-nonzero", { executable: bins.biome, args: biomeArgs, cwd: root }, biomeConfigResult, biomeConfigResult.exitCode !== 0 && !biomeConfigResult.error && Boolean(biomeConfigResult.stderr.trim() || biomeConfigResult.stdout.trim()));
}

async function measureCase(item) {
  const runOnce = async (sampleIndex, phase) => {
    const result = await runCaptured(item.executable, item.args, item.cwd);
    let parsed = null;
    let parseError = null;
    let diagnostics = [];
    if (item.parser !== "text") {
      const json = safeJson(result.stdout ?? "");
      parsed = json.value;
      parseError = json.error ?? null;
      if (parsed !== null) diagnostics = extractDiagnostics(item.tool, parsed, item.cwd);
    }
    return {
      phase,
      sample: sampleIndex,
      exitCode: result.exitCode,
      signal: result.signal,
      durationMs: result.durationMs,
      rssPeakProcessTreeBytesSampled: result.rssPeakBytes,
      stdoutSha256: result.stdoutSha256,
      stderrSha256: result.stderrSha256,
      stdoutExcerpt: clip(result.stdout ?? ""),
      stderrExcerpt: clip(result.stderr ?? ""),
      outputTruncated: result.outputTruncated,
      spawnError: result.error,
      parseError,
      diagnosticCount: diagnostics.length,
      diagnostics,
    };
  };
  const cold = [];
  for (let index = 0; index < 3; index += 1) cold.push(await runOnce(index + 1, "cold-process"));
  const warmup = await runOnce(0, "warmup-discarded");
  const warm = [];
  for (let index = 0; index < 3; index += 1) warm.push(await runOnce(index + 1, "warm-process"));
  return {
    id: item.id,
    tool: item.tool,
    command: { executable: item.executable, args: item.args, cwd: item.cwd },
    methodology: "Cold means a newly started CLI process without in-process state; OS page cache is not flushed. Warm means newly started processes after one discarded preheat of the same command. These are process-start comparisons, not cold-host measurements.",
    coldSamples: cold,
    warmup,
    warmSamples: warm,
  };
}

async function addFormatterEvidence({ evidence, scratch, fullSystemRoot, bins }) {
  const formatterRoot = path.join(scratch, "formatter-idempotence");
  const formats = [
    { id: "biome", executable: bins.biome, config: "biome.json", command: ["format", "--write", "."], makeConfig: (root) => writeJson(root, "biome.json", { "$schema": "https://biomejs.dev/schemas/2.6.4/schema.json", files: { ignoreUnknown: true }, ...biomeConfig({ lint: "off", formatter: true }) }) },
    { id: "prettier", executable: bins.prettier, config: ".prettierrc.json", command: ["--write", ".", "--config", ".prettierrc.json", "--ignore-path", ".prettierignore"], makeConfig: (root) => { writeJson(root, ".prettierrc.json", { semi: true, singleQuote: true, trailingComma: "all", printWidth: 100, endOfLine: "lf" }); writeFile(root, ".prettierignore", "node_modules\n.git\n"); } },
    { id: "oxfmt", executable: bins.oxfmt, config: ".oxfmtrc.json", command: ["--write", ".", "--config", ".oxfmtrc.json"], makeConfig: (root) => writeJson(root, ".oxfmtrc.json", { semi: true, singleQuote: true, trailingComma: "all", printWidth: 100, endOfLine: "lf" }) },
  ];
  for (const format of formats) {
    const root = path.join(formatterRoot, `${format.id}-first-second-pass`);
    fs.mkdirSync(root, { recursive: true });
    fs.cpSync(fullSystemRoot, root, { recursive: true });
    format.makeConfig(root);
    const before = treeFingerprint(root);
    const firstRun = await runCaptured(format.executable, format.command, root);
    const afterFirst = treeFingerprint(root);
    const secondRun = await runCaptured(format.executable, format.command, root);
    const afterSecond = treeFingerprint(root);
    evidence.formatterEvidence.push({
      lane: "idempotence",
      formatter: format.id,
      corpus: "public full-system seed copy",
      scope: "all files selected by formatter default extension support and configured ignores",
      config: format.config,
      inputTreeSha256: before,
      firstPass: compactRun(firstRun),
      afterFirstPassSha256: afterFirst,
      secondPass: compactRun(secondRun),
      afterSecondPassSha256: afterSecond,
      idempotentAfterFirstPass: firstRun.exitCode === 0 && secondRun.exitCode === 0 && afterFirst === afterSecond,
    });
  }

  const lineRoot = path.join(formatterRoot, "line-endings");
  fs.mkdirSync(lineRoot, { recursive: true });
  writeFile(lineRoot, "src/line-endings.ts", "export const example={value:1}\r\n");
  const lineTools = [
    { id: "biome", executable: bins.biome, config: "biome.json", args: ["format", "--write", "src/line-endings.ts"], writeConfig: () => writeJson(lineRoot, "biome.json", { "$schema": "https://biomejs.dev/schemas/2.6.4/schema.json", files: { ignoreUnknown: true }, ...biomeConfig({ lint: "off", formatter: true, lineEnding: "crlf" }) }) },
    { id: "prettier", executable: bins.prettier, config: ".prettierrc.json", args: ["--write", "src/line-endings.ts", "--config", ".prettierrc.json"], writeConfig: () => writeJson(lineRoot, ".prettierrc.json", { semi: true, singleQuote: true, trailingComma: "all", printWidth: 100, endOfLine: "crlf" }) },
    { id: "oxfmt", executable: bins.oxfmt, config: ".oxfmtrc.json", args: ["--write", "src/line-endings.ts", "--config", ".oxfmtrc.json"], writeConfig: () => writeJson(lineRoot, ".oxfmtrc.json", { semi: true, singleQuote: true, trailingComma: "all", printWidth: 100, endOfLine: "crlf" }) },
  ];
  for (const formatter of lineTools) {
    formatter.writeConfig();
    writeFile(lineRoot, "src/line-endings.ts", "export const example={value:1}\r\n");
    const input = sha256(fs.readFileSync(path.join(lineRoot, "src/line-endings.ts")));
    const run = await runCaptured(formatter.executable, formatter.args, lineRoot);
    const output = fs.readFileSync(path.join(lineRoot, "src/line-endings.ts"));
    evidence.formatterEvidence.push({
      lane: "line-ending-control",
      formatter: formatter.id,
      configuredEndOfLine: "crlf",
      inputSha256: input,
      command: { executable: formatter.executable, args: formatter.args, cwd: lineRoot },
      run: compactRun(run),
      outputSha256: sha256(output),
      outputEndings: endingCounts(output.toString("utf8")),
      applied: run.exitCode === 0,
    });
  }

  const roundTripRoot = path.join(formatterRoot, "round-trip");
  fs.mkdirSync(roundTripRoot, { recursive: true });
  fs.cpSync(fullSystemRoot, roundTripRoot, { recursive: true });
  writeJson(roundTripRoot, "biome.json", { "$schema": "https://biomejs.dev/schemas/2.6.4/schema.json", files: { ignoreUnknown: true }, ...biomeConfig({ lint: "off", formatter: true }) });
  writeJson(roundTripRoot, ".prettierrc.json", { semi: true, singleQuote: true, trailingComma: "all", printWidth: 100, endOfLine: "lf" });
  writeFile(roundTripRoot, ".prettierignore", "node_modules\n.git\n");
  writeJson(roundTripRoot, ".oxfmtrc.json", { semi: true, singleQuote: true, trailingComma: "all", printWidth: 100, endOfLine: "lf" });
  const steps = [
    { id: "biome", executable: bins.biome, args: ["format", "--write", "."] },
    { id: "prettier", executable: bins.prettier, args: ["--write", ".", "--config", ".prettierrc.json", "--ignore-path", ".prettierignore"] },
    { id: "oxfmt", executable: bins.oxfmt, args: ["--write", ".", "--config", ".oxfmtrc.json"] },
  ];
  const roundTrip = [];
  for (const step of steps) {
    const before = treeFingerprint(roundTripRoot);
    const run = await runCaptured(step.executable, step.args, roundTripRoot);
    const after = treeFingerprint(roundTripRoot);
    roundTrip.push({ formatter: step.id, beforeSha256: before, afterSha256: after, changedFilesOrConfig: before !== after, run: compactRun(run) });
  }
  evidence.formatterEvidence.push({ lane: "pairwise-round-trip", initialFormatter: "Biome", order: steps.map(({ id }) => id), steps: roundTrip, allStepsSucceeded: roundTrip.every(({ run }) => run.exitCode === 0), oneActiveFormatterPerCopy: true });
}

function decide(evidence) {
  const parityStatus = (id) => evidence.parity.filter((item) => item.id.startsWith(id)).map(({ status }) => status);
  const oxlintNativeParity = evidence.parity.filter(({ id, comparedEngine }) => id.startsWith("native-no-console-") && comparedEngine === "oxlint").map(({ status }) => status);
  const biomeNativeParity = evidence.parity.filter(({ id, comparedEngine }) => id.startsWith("native-no-console-") && comparedEngine === "biome").map(({ status }) => status);
  const fullSystemCanaryParity = (engine) => evidence.parity.filter(({ id, comparedEngine }) => id.startsWith("native-full-system-no-console-") && comparedEngine === engine).map(({ id, status }) => ({ id, status }));
  const oxlintFullSystemParity = fullSystemCanaryParity("oxlint").map(({ status }) => status);
  const biomeFullSystemParity = fullSystemCanaryParity("biome").map(({ status }) => status);
  const type007Parity = parityStatus("TYPE-007-");
  const type001 = evidence.controls.find((item) => item.lane === "monoatlas-typescript-001" && item.engine === "oxlint" && item.mode === "enabled-error");
  const type001Parity = evidence.parity.find(({ id }) => id === "TYPESCRIPT-001-type-aware");
  const biomePluginControl = evidence.controls.find(({ lane }) => lane === "biome-gritql-canary");
  const biomeType = evidence.typeAnalysis?.biomeRule;
  const biomeTypeParity = evidence.parity.find(({ id }) => id === "TYPESCRIPT-001-biome-types-domain");
  const biomeCompilerNegative = evidence.typeAnalysis?.compilerNegative;
  const biomeTypeCompilerNegative = evidence.typeAnalysis?.biomeCompilerNegative;
  const formatIdempotence = evidence.formatterEvidence.filter(({ lane }) => lane === "idempotence");
  return {
    oxlintNative: {
      promotion: "NO-GO",
      pilot: oxlintNativeParity.length === 4 && oxlintNativeParity.every((status) => status === "match") && oxlintFullSystemParity.length === 6 && oxlintFullSystemParity.every((status) => status === "match") ? "RUN-WITH-CANARY-PARITY" : "RUN-WITH-PARITY-GAP",
      reason: "The native no-console canary is compared with ESLint core, not mapped to a MonoAtlas public rule ID. The pilot does not establish registry-wide native parity or preserve MonoAtlas activation, owner scope, options, and exceptions.",
      controlsParity: evidence.parity.filter(({ id }) => id.startsWith("native-no-console-")).map(({ id, status }) => ({ id, status })),
      fullSystemCanaryParity: fullSystemCanaryParity("oxlint"),
    },
    oxlintTypeAware: {
      promotion: "NO-GO",
      pilot: type001?.parseStatus === "parsed" && type001.diagnostics.length > 0 && type001Parity?.status === "match" ? "RUN-WITH-PARITY-ON-TYPESCRIPT-001-FIXTURE" : type001?.parseStatus === "parsed" && type001.diagnostics.length > 0 ? "RUN-WITH-PARITY-GAP" : "BLOCKED-OR-NO-SIGNAL",
      publicRule: "TYPESCRIPT-001",
      parity: type001Parity?.status ?? "unobserved",
      reason: "One direct promise fixture is insufficient to replace the canonical TypeScript project/type-check lane. Project references, repository-wide TS 5.9 scope, generated code, and type-check equivalence remain untested.",
    },
    oxlintJsPlugin: {
      promotion: "NO-GO",
      pilot: type007Parity.length > 0 && type007Parity.every((status) => status === "match") ? "RUN-WITH-PARITY-ON-TYPE-007-FIXTURE" : "RUN-WITH-PARITY-GAP",
      publicRule: "TYPE-007",
      parity: type007Parity,
      reason: "Fixture parity covers the existing AST-only TYPE-007 rule and four control states. Upstream documents JS plugins as alpha; plugin lifecycle/API maturity and the wider rule/options/scope corpus are not gated here.",
    },
    biomeNativeLint: {
      promotion: "NO-GO",
      pilot: biomeNativeParity.length === 4 && biomeNativeParity.every((status) => status === "match") && biomeFullSystemParity.length === 6 && biomeFullSystemParity.every((status) => status === "match") ? "RUN-WITH-CANARY-PARITY" : "RUN-WITH-PARITY-GAP",
      reason: "The tested native noConsole rule is compared with ESLint core only. No MonoAtlas public requirement, effect activation, or exception semantics were mapped to it.",
      fullSystemCanaryParity: fullSystemCanaryParity("biome"),
    },
    biomeTypeAware: {
      promotion: "NO-GO",
      pilot: biomeType?.parseStatus === "parsed" && biomeType.diagnosticCount > 0 && biomeTypeParity?.status === "match" ? "RUN-WITH-PARITY-ON-TYPESCRIPT-001-FIXTURE" : biomeType?.parseStatus === "parsed" && biomeType.diagnosticCount > 0 ? "RUN-WITH-PARITY-GAP" : "BLOCKED-OR-NO-SIGNAL",
      publicRule: "TYPESCRIPT-001",
      domain: "types",
      rule: "noFloatingPromises",
      ruleAvailable: biomeType?.availabilityProbe?.ruleAvailableInTypesDomain ?? false,
      parity: biomeTypeParity?.status ?? "unobserved",
      diagnosticCount: biomeType?.diagnosticCount ?? null,
      compilerNegativeDetected: biomeCompilerNegative?.detectedExpectedTypeError ?? false,
      biomeDoesNotReportCompilerTypeError: biomeTypeCompilerNegative?.doesNotReportCompilerTypeError ?? false,
      reason: "Biome's independently enabled types domain ran its built-in noFloatingPromises rule against the same direct Promise fixture, and the pilot separately ran a TypeScript TS2322 assignment-error control. One inferred rule and one clean lint result do not establish repository-wide TYPECHECK-001 or tsc equivalence.",
    },
    biomeCustomPlugin: {
      promotion: "NO-GO",
      pilot: biomePluginControl?.expectedBehaviorObserved ? "RUN-CAPABILITY-CANARY" : "BLOCKED-OR-UNEXPECTED",
      reason: "The GritQL Object.assign canary is a custom diagnostic without a MonoAtlas public rule mapping or shared controls. The plugin's integration does not evidence semantic/project-wide checks.",
      fixture: biomePluginControl,
    },
    biomeFormatter: {
      promotion: "NO-GO-AS-DEFAULT",
      pilot: formatIdempotence.length === 3 && formatIdempotence.every(({ idempotentAfterFirstPass }) => idempotentAfterFirstPass) ? "IDEMPOTENT-CANARY-PASSED" : "FORMATTER-ERROR-OR-NON-IDEMPOTENT",
      reason: "The formatter canaries are tested separately on R6 seed copies, with explicit line endings and a Biome→Prettier→Oxfmt round trip. The R7 evidence does not select ownership or migrate consumer config; only one formatter may own each file.",
      formatterIdempotence: formatIdempotence.map(({ formatter, idempotentAfterFirstPass }) => ({ formatter, idempotentAfterFirstPass })),
    },
    defaultCheck: "UNCHANGED; all outputs are isolated shadow evidence",
  };
}

function validateEvidence(evidence) {
  const expected = ["eslint-native-full-system", "oxlint-native-full-system", "oxlint-js-plugin-full-system", "biome-native-full-system", "biome-gritql-full-system", "biome-format-full-system", "prettier-format-full-system", "oxfmt-format-full-system", "oxlint-type-aware-canary", "biome-types-domain-canary"];
  const byId = new Map((evidence.measurements ?? []).map((item) => [item.id, item]));
  const incomplete = expected.filter((id) => {
    const item = byId.get(id);
    return !item || item.coldSamples?.length < 3 || item.warmSamples?.length < 3 || [...(item.coldSamples ?? []), ...(item.warmSamples ?? [])].some((sample) => typeof sample.durationMs !== "number");
  });
  const pinned = Object.entries(PINNED).every(([name, version]) => {
    const toolName = name === "@biomejs/biome" ? "biome" : name;
    const actual = evidence.pinnedToolchain?.tools?.[toolName]?.version ?? "";
    return evidence.pinnedToolchain?.requested?.[name] === version && String(actual).includes(version);
  }) && evidence.pinnedToolchain?.install?.exitCode === 0;
  const corpus = evidence.corpus?.generatedWith === "public MonoAtlas CLI architecture command" && evidence.corpus.generatedEntryCount > 0;
  const parity = evidence.parity ?? [];
  const fullSystemComparisons = parity.filter(({ id }) => id.startsWith("native-full-system-no-console-"));
  const malformedParity = parity.filter(({ comparedEngine, status, leftParse, rightParse, left, right }) =>
    !comparedEngine || !["match", "mismatch", "unobserved"].includes(status) || !leftParse || !rightParse || !Array.isArray(left) || !Array.isArray(right));
  const comparisonCoverage = fullSystemComparisons.length === 12 && fullSystemComparisons.every(({ comparedEngine }) => ["oxlint", "biome"].includes(comparedEngine));
  const biomeTypeCoverage = byId.has("biome-types-domain-canary") && parity.some(({ id }) => id === "TYPESCRIPT-001-biome-types-domain") && Boolean(evidence.typeAnalysis?.biomeRule?.availabilityProbe && evidence.typeAnalysis?.compilerNegative && evidence.typeAnalysis?.biomeCompilerNegative);
  const failureObservations = evidence.failureObservations ?? [];
  const requiredFailureProbeIds = ["missing-executable", "deliberate-timeout", "oxlint-invalid-config", "biome-invalid-config"];
  const failureProbeCoverage = requiredFailureProbeIds.every((id) => failureObservations.some((item) => item.id === id && item.passed));
  const ok = incomplete.length === 0 && pinned && corpus && comparisonCoverage && biomeTypeCoverage && malformedParity.length === 0 && failureProbeCoverage;
  const message = ok ? `evidence schema, pinned versions, public R6 corpus, 3 cold + 3 warm samples per lane, ${fullSystemComparisons.length} labelled full-system comparisons, Biome TYPES domain evidence, and ${failureObservations.length} failure probes are present` : `missing/invalid: ${[...(!pinned ? ["pinned tool versions"] : []), ...(!corpus ? ["public R6 corpus"] : []), ...(incomplete.length ? [`measurements ${incomplete.join(", ")}`] : []), ...(!comparisonCoverage ? [`full-system comparison coverage (${fullSystemComparisons.length}/12)`] : []), ...(!biomeTypeCoverage ? ["Biome TYPES domain evidence"] : []), ...(malformedParity.length ? [`unlabelled or malformed comparisons (${malformedParity.length})`] : []), ...(!failureProbeCoverage ? ["expected failure probe coverage"] : [])].join("; ")}`;
  return {
    ok,
    message,
    requiredMeasurementCount: expected.length,
    measurementCount: byId.size,
    requiredSamplesPerPhase: 3,
    fullSystemComparisonCount: fullSystemComparisons.length,
    fullSystemComparisonStatusCounts: fullSystemComparisons.reduce((counts, item) => ({ ...counts, [item.status]: (counts[item.status] ?? 0) + 1 }), {}),
    malformedParityCount: malformedParity.length,
    biomeTypeEvidencePresent: biomeTypeCoverage,
    failureProbeCount: failureObservations.length,
    failureProbeFailures: failureObservations.filter((item) => !item.passed).map(({ id }) => id),
  };
}

function fixtureSnapshot(root) {
  return { root, tree: treeStats(root), sha256: treeFingerprint(root) };
}

function treeStats(root) {
  const files = [];
  const pending = [root];
  while (pending.length) {
    const current = pending.pop();
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const absolute = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (["node_modules", ".git"].includes(entry.name)) continue;
        pending.push(absolute);
      } else if (entry.isFile()) files.push(absolute);
    }
  }
  files.sort();
  const extensions = {};
  let bytes = 0;
  for (const filename of files) {
    bytes += fs.statSync(filename).size;
    const extension = path.extname(filename) || "<none>";
    extensions[extension] = (extensions[extension] ?? 0) + 1;
  }
  return { fileCount: files.length, bytes, extensions };
}

function treeFingerprint(root) {
  const hash = crypto.createHash("sha256");
  const pending = [root];
  const files = [];
  while (pending.length) {
    const current = pending.pop();
    if (!fs.existsSync(current)) continue;
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const absolute = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (["node_modules", ".git"].includes(entry.name)) continue;
        pending.push(absolute);
      } else if (entry.isFile()) files.push(absolute);
    }
  }
  for (const filename of files.sort()) {
    hash.update(path.relative(root, filename).split(path.sep).join("/"));
    hash.update("\0");
    hash.update(fs.readFileSync(filename));
    hash.update("\0");
  }
  return hash.digest("hex");
}

async function runCaptured(executable, commandArgs, cwd, { timeoutMs = null } = {}) {
  const started = performance.now();
  const child = spawn(executable, commandArgs, {
    cwd,
    env: { ...process.env, CI: "1", NO_COLOR: "1", FORCE_COLOR: "0" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = Buffer.alloc(0);
  let stderr = Buffer.alloc(0);
  let outputTruncated = false;
  let spawnError = null;
  let rssPeakBytes = null;
  const capture = (current, chunk) => {
    if (current.length < MAX_CAPTURE_BYTES) return Buffer.concat([current, chunk.subarray(0, MAX_CAPTURE_BYTES - current.length)]);
    outputTruncated = true;
    return current;
  };
  child.stdout.on("data", (chunk) => { stdout = capture(stdout, chunk); });
  child.stderr.on("data", (chunk) => { stderr = capture(stderr, chunk); });
  const sampleRss = () => {
    const value = processTreeRss(child.pid);
    if (value !== null && (rssPeakBytes === null || value > rssPeakBytes)) rssPeakBytes = value;
  };
  sampleRss();
  const timer = process.platform === "linux" ? setInterval(sampleRss, 10) : null;
  let timedOut = false;
  const timeoutTimer = typeof timeoutMs === "number" ? setTimeout(() => {
    timedOut = true;
    child.kill("SIGKILL");
  }, timeoutMs) : null;
  const result = await new Promise((resolve) => {
    child.once("error", (error) => { spawnError = error.message; });
    child.once("close", (exitCode, signal) => resolve({ exitCode, signal }));
  });
  if (timer) clearInterval(timer);
  if (timeoutTimer) clearTimeout(timeoutTimer);
  const durationMs = performance.now() - started;
  return {
    exitCode: result.exitCode,
    signal: result.signal,
    durationMs,
    rssPeakBytes,
    stdout: stdout.toString("utf8"),
    stderr: stderr.toString("utf8"),
    stdoutSha256: sha256(stdout),
    stderrSha256: sha256(stderr),
    outputTruncated,
    error: spawnError,
    timedOut,
  };
}

function processTreeRss(rootPid) {
  if (process.platform !== "linux" || !rootPid) return null;
  try {
    const pids = fs.readdirSync("/proc").filter((value) => /^\d+$/.test(value));
    const children = new Map();
    const rss = new Map();
    for (const value of pids) {
      try {
        const status = fs.readFileSync(`/proc/${value}/status`, "utf8");
        const ppid = Number(status.match(/^PPid:\s+(\d+)/m)?.[1] ?? 0);
        const vm = Number(status.match(/^VmRSS:\s+(\d+)\s+kB/m)?.[1] ?? 0) * 1024;
        rss.set(Number(value), vm);
        if (!children.has(ppid)) children.set(ppid, []);
        children.get(ppid).push(Number(value));
      } catch { /* process can exit between /proc enumeration and read */ }
    }
    const queue = [Number(rootPid)];
    let total = 0;
    const seen = new Set();
    while (queue.length) {
      const pid = queue.pop();
      if (seen.has(pid)) continue;
      seen.add(pid);
      total += rss.get(pid) ?? 0;
      queue.push(...(children.get(pid) ?? []));
    }
    return total || null;
  } catch { return null; }
}

function compactRun(run) {
  return {
    exitCode: run.exitCode,
    signal: run.signal,
    durationMs: run.durationMs,
    rssPeakProcessTreeBytesSampled: run.rssPeakBytes,
    stdoutSha256: run.stdoutSha256,
    stderrSha256: run.stderrSha256,
    stdoutExcerpt: clip(run.stdout ?? ""),
    stderrExcerpt: clip(run.stderr ?? ""),
    outputTruncated: run.outputTruncated,
    spawnError: run.error,
  };
}

function safeJson(text) {
  const raw = String(text ?? "").replace(/^\uFEFF/, "").trim();
  if (!raw) return { value: null, error: "empty stdout" };
  try { return { value: JSON.parse(raw), error: null }; } catch (error) {
    const start = [raw.indexOf("["), raw.indexOf("{")].filter((index) => index >= 0).sort((a, b) => a - b)[0];
    if (start !== undefined) {
      for (let end = raw.length; end > start; end -= 1) {
        try { return { value: JSON.parse(raw.slice(start, end)), error: null }; } catch { /* try a shorter ending */ }
      }
    }
    return { value: null, error: error instanceof Error ? error.message : String(error) };
  }
}

function offsetLineColumn(source, offset) {
  const prefix = source.slice(0, offset);
  const lines = prefix.split("\n");
  return { line: lines.length, column: lines.at(-1).length + 1 };
}

function relativePath(cwd, value) {
  if (typeof value !== "string" || !value) return "<unknown>";
  const normalized = value.replaceAll("\\", "/");
  const relative = path.isAbsolute(value) ? path.relative(cwd, value).split(path.sep).join("/") : normalized;
  return relative.startsWith("../") || relative === ".." ? normalized : relative;
}

function endingCounts(value) {
  const pairs = (value.match(/\r\n/g) ?? []).length;
  const allLf = (value.match(/\n/g) ?? []).length;
  const standaloneCr = (value.match(/\r(?!\n)/g) ?? []).length;
  return { crlfPairs: pairs, lfOnly: allLf - pairs, standaloneCr, finalNewline: /(?:\r\n|\n|\r)$/.test(value) };
}

function readOption(name) {
  const index = args.indexOf(name);
  return index === -1 ? null : args[index + 1] ?? null;
}

function runSync(command, commandArgs, cwd) {
  return spawnSync(command, commandArgs, { cwd, encoding: "utf8", maxBuffer: MAX_CAPTURE_BYTES, timeout: 5 * 60 * 1000, env: { ...process.env, CI: "1", NO_COLOR: "1" } });
}

function gitRevision() {
  const result = runSync("git", ["rev-parse", "HEAD"], ROOT);
  return result.status === 0 ? result.stdout.trim() : null;
}

function npmVersion() {
  const result = runSync("npm", ["--version"], ROOT);
  return result.status === 0 ? result.stdout.trim() : null;
}

function workspaceTypeScriptVersion() {
  const manifestPath = path.join(ROOT, "node_modules/typescript/package.json");
  if (!fs.existsSync(manifestPath)) return "unavailable";
  return JSON.parse(fs.readFileSync(manifestPath, "utf8")).version;
}

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function clip(value, limit = 4_000) {
  const string = String(value ?? "");
  return string.length > limit ? `${string.slice(0, limit)}\n...[truncated ${string.length - limit} chars]` : string;
}

function toolVersion(evidence, name) {
  const tool = evidence.pinnedToolchain.tools[name === "@biomejs/biome" ? "biome" : name];
  return tool?.version?.split("\n")[0]?.replace(/^Version:?\s*/, "") ?? "unavailable";
}
