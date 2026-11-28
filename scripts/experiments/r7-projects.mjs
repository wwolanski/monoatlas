#!/usr/bin/env node

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";

import { ESLint } from "eslint";
import { createSystemSeedDesign, createSystemSeedProject } from "@repoatlas/analyzer/architecture";

const scriptPath = fileURLToPath(import.meta.url);
const repositoryRoot = path.resolve(path.dirname(scriptPath), "../..");
const outputPath = path.join(repositoryRoot, "docs/archive/vision/implementation/r7-projects.json");
const sampleCount = Math.max(3, Number.parseInt(process.env.REPOATLAS_R7_SAMPLES ?? "3", 10));
const keepScratch = process.env.REPOATLAS_R7_KEEP === "1";
const workerFlag = "--worker";
const sourceExtensions = /\.(?:[cm]?[jt]sx?)$/i;
const testPath = /(?:^|\/)(?:__tests__|tests?|test)(?:\/|\.)/i;
const generatedPath = /(?:^|\/)(?:generated|dist|\.generated)(?:\/|\.)/i;
const analyzerPackagePath = path.join(repositoryRoot, "packages/analyzer/package.json");
const analyzerPackage = JSON.parse(fs.readFileSync(analyzerPackagePath, "utf8"));
const tseslintPackageName = ["dependencies", "devDependencies", "peerDependencies"]
  .map((field) => analyzerPackage[field]?.["typescript-eslint"] && "typescript-eslint")
  .find(Boolean);
if (!tseslintPackageName) throw new Error("The analyzer package must declare the typescript-eslint facade used by this pilot.");
const tseslint = createRequire(analyzerPackagePath)(tseslintPackageName);
const tsParser = tseslint.parser;
const tsPlugin = tseslint.plugin;
const scratchRoot = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-r7-projects-"));

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function digestFiles(files) {
  const sorted = [...files].sort((left, right) => left.path.localeCompare(right.path));
  const canonical = sorted.map(({ path: relativePath, content }) =>
    `${relativePath}\0${sha256(content)}\n`).join("");
  return { fileCount: sorted.length, sha256: sha256(canonical) };
}

function digestFile(filename) {
  return sha256(fs.readFileSync(filename));
}

function walkFiles(root, current = root, files = []) {
  for (const entry of fs.readdirSync(current, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name === "node_modules" || entry.name === ".git" || entry.name === "dist") continue;
    const absolute = path.join(current, entry.name);
    if (entry.isDirectory()) walkFiles(root, absolute, files);
    else if (entry.isFile()) files.push({
      path: path.relative(root, absolute).split(path.sep).join("/"),
      content: fs.readFileSync(absolute),
    });
  }
  return files;
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: repositoryRoot,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
    ...options,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(" ")} exited ${result.status}\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`);
  }
  return result;
}

function writeFile(root, relativePath, content) {
  const filename = path.join(root, relativePath);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, content);
}

function readJson(filename) {
  return JSON.parse(fs.readFileSync(filename, "utf8"));
}

function writeJson(filename, value) {
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, `${JSON.stringify(value, null, 2)}\n`);
}

function resolvePackageVersion(packageName) {
  const require = createRequire(import.meta.url);
  let directory = path.dirname(require.resolve(packageName));
  while (directory !== path.dirname(directory)) {
    const manifest = path.join(directory, "package.json");
    if (fs.existsSync(manifest)) {
      const data = readJson(manifest);
      if (data.name === packageName) return data.version;
    }
    directory = path.dirname(directory);
  }
  throw new Error(`Could not locate package version for ${packageName}.`);
}

function materializeSeedWithCli(destination) {
  fs.mkdirSync(destination, { recursive: true });
  const cliPath = path.join(repositoryRoot, "packages/cli/bin/repoatlas.js");
  const result = run(process.execPath, [cliPath, "seed", "--profile", "full-system", "--format", "json", "--full"], { cwd: destination });
  let response;
  try {
    response = JSON.parse(result.stdout.trim());
  } catch (error) {
    throw new Error(`The public CLI did not return JSON: ${error.message}\n${result.stdout}\n${result.stderr}`);
  }
  if (response.architecture?.profile !== "full-system") {
    throw new Error(`Expected the full-system seed, received ${response.architecture?.profile ?? "no profile"}.`);
  }
  return { cliPath, response };
}

function copyCorpus(source, destination) {
  fs.cpSync(source, destination, {
    recursive: true,
    filter: (sourcePath) => !sourcePath.split(path.sep).includes("node_modules") && !sourcePath.split(path.sep).includes(".git"),
  });
}

function collectExternalDependencies(corpusRoot) {
  const merged = new Map();
  for (const { path: relativePath, content } of walkFiles(corpusRoot)) {
    if (!relativePath.endsWith("package.json")) continue;
    const manifest = JSON.parse(content.toString("utf8"));
    for (const field of ["dependencies", "devDependencies", "optionalDependencies"]) {
      for (const [name, version] of Object.entries(manifest[field] ?? {})) {
        if (name.startsWith("@example/") || name === "@repoatlas/cli") continue;
        const prior = merged.get(name);
        if (prior && prior !== version) throw new Error(`Generated manifests disagree on ${name}: ${prior} vs ${version}.`);
        merged.set(name, version);
      }
    }
  }
  return Object.fromEntries([...merged].sort(([left], [right]) => left.localeCompare(right)));
}

function makeDependencyCache(corpusRoot) {
  const cacheRoot = path.join(scratchRoot, "dependencies");
  fs.mkdirSync(cacheRoot, { recursive: true });
  const dependencies = collectExternalDependencies(corpusRoot);
  writeJson(path.join(cacheRoot, "package.json"), { name: "repoatlas-r7-projects-dependencies", private: true, dependencies });
  run("npm", ["install", "--ignore-scripts", "--no-audit", "--no-fund", "--no-progress"], { cwd: cacheRoot });
  return { cacheRoot, dependencies };
}

function linkDependencies(corpusRoot, cacheRoot) {
  const nodeModules = path.join(corpusRoot, "node_modules");
  fs.mkdirSync(nodeModules, { recursive: true });
  const cacheModules = path.join(cacheRoot, "node_modules");
  for (const entry of fs.readdirSync(cacheModules, { withFileTypes: true })) {
    const target = path.join(nodeModules, entry.name);
    if (fs.existsSync(target)) continue;
    fs.symlinkSync(path.join(cacheModules, entry.name), target, entry.isDirectory() ? "junction" : "file");
  }
  const exampleScope = path.join(nodeModules, "@example");
  fs.mkdirSync(exampleScope, { recursive: true });
  for (const packageName of ["contracts", "core"]) {
    const target = path.join(exampleScope, packageName);
    if (!fs.existsSync(target)) fs.symlinkSync(path.join(corpusRoot, "packages", packageName), target, "junction");
  }
}

function buildLocalPackages(corpusRoot, cacheRoot) {
  const tsc = path.join(cacheRoot, "node_modules/typescript/bin/tsc");
  run(process.execPath, [tsc, "-b", "packages/contracts", "packages/core"], { cwd: corpusRoot });
}

function addProbeFixtures(corpusRoot) {
  writeFile(corpusRoot, "eslint.config.js", "export default [];\n");
  writeFile(corpusRoot, "scripts/r7-config-probe.js", "export const retries = 2;\n");
  writeFile(corpusRoot, "scripts/r7-outside.mjs", "export const timeoutMs = 250;\n");
  writeFile(corpusRoot, "tools/r7-outside.ts", "export const outsideProject = true;\n");
  writeFile(corpusRoot, "tools/r7-excluded.ts", "export const excludedFromTypedProjects = true;\n");
  writeFile(corpusRoot, "packages/contracts/src/generated/r7-contract.ts",
    "export interface R7GeneratedContract { readonly id: string; readonly version: 1; }\n");
  writeFile(corpusRoot, "packages/consumer-fixture/package.json", JSON.stringify({
    name: "@example/consumer-fixture", private: true, type: "module",
  }, null, 2) + "\n");
  writeFile(corpusRoot, "packages/consumer-fixture/tsconfig.json", JSON.stringify({
    compilerOptions: {
      target: "ES2022", module: "NodeNext", moduleResolution: "NodeNext", strict: true,
      composite: true, declaration: true, skipLibCheck: true, rootDir: "src", outDir: ".r7-build",
    },
    include: ["src/**/*.ts"],
    references: [{ path: "../contracts" }, { path: "../core" }],
  }, null, 2) + "\n");
  writeFile(corpusRoot, "packages/consumer-fixture/src/reference-probe.ts",
    "export type ReferencedWorkspaceProbe = { readonly projectReferences: true };\n");
}

function addNestedTestProjectOverlapFixture(corpusRoot) {
  writeFile(corpusRoot, "apps/api/tests/tsconfig.json", JSON.stringify({
    extends: "../tsconfig.json",
    include: ["**/*.ts"],
  }, null, 2) + "\n");
}

function addUnionLintProject(corpusRoot) {
  const eslintProject = {
    compilerOptions: {
      target: "ES2022", module: "ESNext", moduleResolution: "Bundler", jsx: "react-jsx",
      strict: true, noEmit: true, allowJs: true, checkJs: true, skipLibCheck: true,
      esModuleInterop: true, allowSyntheticDefaultImports: true, resolveJsonModule: true,
    },
    include: ["../**/*.ts", "../**/*.tsx", "../**/*.js", "../**/*.jsx", "../**/*.mjs", "../**/*.cjs"],
    exclude: ["../**/node_modules/**", "../**/dist/**", "../.repoatlas/**", "../tools/r7-excluded.ts"],
  };
  writeFile(corpusRoot, ".repoatlas/tsconfig.eslint.json", JSON.stringify(eslintProject, null, 2) + "\n");
}

function lintTargets(corpusRoot, { includeExcluded = false, includeJavaScript = true } = {}) {
  return walkFiles(corpusRoot)
    .map((file) => file.path)
    .filter((file) => sourceExtensions.test(file) && !file.startsWith(".repoatlas/"))
    .filter((file) => includeJavaScript || /\.(?:[cm]?ts|tsx)$/i.test(file))
    .filter((file) => includeExcluded || file !== "tools/r7-excluded.ts")
    .sort((left, right) => left.localeCompare(right));
}

function matchesManifest(relativePath, patterns) {
  return patterns.some((pattern) => path.matchesGlob(relativePath, pattern));
}

function parseProjectConfig(corpusRoot, projectPath, ts) {
  const absoluteConfigPath = path.resolve(corpusRoot, projectPath);
  const raw = ts.readConfigFile(absoluteConfigPath, ts.sys.readFile);
  if (raw.error) {
    throw new Error(`Could not read ${projectPath}: ${ts.flattenDiagnosticMessageText(raw.error.messageText, " ")}`);
  }
  const parsed = ts.parseJsonConfigFileContent(raw.config, ts.sys, path.dirname(absoluteConfigPath), undefined, absoluteConfigPath);
  const errors = parsed.errors.filter((diagnostic) => diagnostic.category === ts.DiagnosticCategory.Error);
  if (errors.length) {
    const detail = errors.map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, " ")).join("; ");
    throw new Error(`Could not parse ${projectPath}: ${detail}`);
  }
  return {
    path: projectPath,
    raw: raw.config,
    parsed,
    files: parsed.fileNames.map((filename) => path.relative(corpusRoot, filename).split(path.sep).join("/"))
      .filter((filename) => sourceExtensions.test(filename))
      .sort((left, right) => left.localeCompare(right)),
  };
}

function projectGroups(corpusRoot, projectPaths, ts, manifestPatterns = null) {
  const configs = projectPaths.map((projectPath) => parseProjectConfig(corpusRoot, projectPath, ts));
  const memberships = new Map();
  for (const config of configs) {
    config.files = config.files.filter((filename) => !manifestPatterns || matchesManifest(filename, manifestPatterns));
    for (const filename of config.files) memberships.set(filename, [...(memberships.get(filename) ?? []), config.path]);
  }
  const overlaps = [...memberships.entries()].filter(([, owners]) => owners.length > 1)
    .map(([file, owners]) => ({ file, projects: owners })).sort((left, right) => left.file.localeCompare(right.file));
  const groups = configs.map((config) => ({ project: config.path, files: config.files }));
  const allFiles = [...new Set(groups.flatMap(({ files }) => files))].sort((left, right) => left.localeCompare(right));
  return {
    groups,
    allFiles,
    overlaps,
    configs: configs.map(({ path: configPath, raw, parsed, files }) => ({
      path: configPath,
      include: raw.include ?? null,
      exclude: raw.exclude ?? null,
      references: raw.references ?? [],
      allowJs: parsed.options.allowJs ?? false,
      checkJs: parsed.options.checkJs ?? false,
      composite: parsed.options.composite ?? false,
      fileCount: files.length,
    })),
  };
}

function projectServiceDefaults(corpusRoot, files, ts) {
  const nearestConfigCache = new Map();
  const allowDefaultProject = [];
  const ownership = [];
  for (const relativePath of files) {
    const absoluteFile = path.resolve(corpusRoot, relativePath);
    const directory = path.dirname(absoluteFile);
    const nearest = ts.findConfigFile(directory, ts.sys.fileExists);
    if (!nearest) {
      allowDefaultProject.push(relativePath);
      ownership.push({ file: relativePath, nearestTsconfig: null, included: false, usesDefaultProject: true });
      continue;
    }
    if (!nearestConfigCache.has(nearest)) nearestConfigCache.set(nearest, parseProjectConfig(corpusRoot, path.relative(corpusRoot, nearest).split(path.sep).join("/"), ts));
    const parsed = nearestConfigCache.get(nearest);
    const included = parsed.files.includes(relativePath);
    if (!included) allowDefaultProject.push(relativePath);
    ownership.push({ file: relativePath, nearestTsconfig: parsed.path, included, usesDefaultProject: !included });
  }
  return { allowDefaultProject: allowDefaultProject.sort((left, right) => left.localeCompare(right)), ownership };
}

function workerSettings(corpusRoot, strategy, projectFile, allowDefaultProject = [], defaultProject = "tsconfig.tools.json") {
  return strategy === "project" ? {
    parserOptions: {
      project: (Array.isArray(projectFile) ? projectFile : [projectFile]).map((item) => path.resolve(corpusRoot, item)),
      tsconfigRootDir: corpusRoot,
    },
  } : {
    parserOptions: {
      projectService: {
        allowDefaultProject,
        defaultProject,
      },
      tsconfigRootDir: corpusRoot,
    },
  };
}

function normalizeMessage(message) {
  return {
    ruleId: message.ruleId ?? null,
    severity: message.severity,
    messageId: message.messageId ?? null,
    fatal: Boolean(message.fatal),
    line: message.line ?? null,
    column: message.column ?? null,
    endLine: message.endLine ?? null,
    endColumn: message.endColumn ?? null,
    message: message.message,
  };
}

async function runWorker({ corpusRoot, strategy, files, projects, allowDefaultProject, defaultProject, negativeControl }) {
  const scope = [];
  const programIds = new WeakMap();
  let nextProgramId = 1;
  const targetSet = new Set(files.map((file) => path.resolve(corpusRoot, file)));
  const targetMembership = new Map(files.map((file) => [file, new Set()]));
  const scopeRule = {
    meta: { type: "problem", schema: [], messages: { missingProgram: "No TypeScript program was attached to this linted file." } },
    create(context) {
      const filename = path.resolve(context.filename);
      const relativePath = path.relative(corpusRoot, filename).split(path.sep).join("/");
      const program = context.sourceCode.parserServices.program;
      if (!program) {
        scope.push({ path: relativePath, hasProgram: false, sourceCount: 0, rootCount: 0, programId: null });
        return { Program(node) { context.report({ node, messageId: "missingProgram" }); } };
      }
      let programId = programIds.get(program);
      if (!programId) {
        programId = nextProgramId++;
        programIds.set(program, programId);
        for (const sourceFile of program.getSourceFiles()) {
          const absolute = path.resolve(sourceFile.fileName);
          if (!targetSet.has(absolute)) continue;
          const target = path.relative(corpusRoot, absolute).split(path.sep).join("/");
          targetMembership.get(target)?.add(programId);
        }
      }
      const ownSource = program.getSourceFile(filename);
      scope.push({
        path: relativePath, hasProgram: true, sourceCount: program.getSourceFiles().length,
        rootCount: program.getRootFileNames().length, programId, targetInProgram: Boolean(ownSource),
      });
      return {};
    },
  };
  const eslint = new ESLint({
    cwd: corpusRoot,
    overrideConfigFile: true,
    overrideConfig: [{
      files: ["**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}"],
      languageOptions: {
        parser: tsParser,
        parserOptions: workerSettings(corpusRoot, strategy, projects, allowDefaultProject, defaultProject).parserOptions,
      },
      plugins: { "@typescript-eslint": tsPlugin, r7: { rules: { "typed-program": scopeRule } } },
      rules: {
        "@typescript-eslint/no-unnecessary-type-assertion": "error",
        "r7/typed-program": "error",
      },
    }],
    errorOnUnmatchedPattern: true,
    ignore: false,
  });
  const started = process.hrtime.bigint();
  const results = await eslint.lintFiles(files);
  const durationMs = Number(process.hrtime.bigint() - started) / 1e6;
  const messages = results.flatMap((result) => result.messages.map((message) => ({
    path: path.relative(corpusRoot, result.filePath).split(path.sep).join("/"),
    ...normalizeMessage(message),
    message: message.message.replaceAll(corpusRoot, "<corpus>"),
  }))).sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right)));
  const resultPaths = results.map((result) => path.relative(corpusRoot, result.filePath).split(path.sep).join("/")).sort();
  const membership = [...targetMembership.entries()].map(([file, programs]) => ({ file, programCount: programs.size }))
    .filter(({ programCount }) => programCount > 1).sort((left, right) => left.file.localeCompare(right.file));
  return {
    strategy, negativeControl, durationMs, peakRssKb: process.resourceUsage().maxRSS,
    lintedResultCount: results.length, resultPaths, messages, scope: scope.sort((left, right) => left.path.localeCompare(right.path)),
    programCount: nextProgramId - 1, overlappingTargetFiles: membership,
    programMembershipSummary: [...targetMembership.values()].reduce((counts, programs) => {
      const key = String(programs.size);
      counts[key] = (counts[key] ?? 0) + 1;
      return counts;
    }, {}),
  };
}

async function workerMain(args) {
  const [, corpusRoot, strategy, mode, negativeControlValue] = args;
  const runConfig = readJson(path.join(corpusRoot, ".r7-run-config.json"));
  const negativeControl = negativeControlValue === "1";
  const selectedFiles = negativeControl ? ["tools/r7-excluded.ts"] : runConfig.files;
  const report = await runWorker({
    corpusRoot,
    strategy,
    files: selectedFiles,
    projects: negativeControl ? runConfig.negativeControlProjects : runConfig.projects,
    allowDefaultProject: negativeControl ? [] : runConfig.allowDefaultProject,
    defaultProject: runConfig.defaultProject,
    negativeControl,
  });
  process.stdout.write(`${JSON.stringify({ mode, ...report })}\n`);
}

function childSample(corpusRoot, strategy, mode, negativeControl = false) {
  const started = process.hrtime.bigint();
  const result = run(process.execPath, [scriptPath, workerFlag, corpusRoot, strategy, mode, negativeControl ? "1" : "0"], { cwd: corpusRoot });
  const wallMs = Number(process.hrtime.bigint() - started) / 1e6;
  const lines = result.stdout.trim().split("\n");
  const value = JSON.parse(lines.at(-1));
  return { ...value, wallMs, stderr: result.stderr.trim() };
}

function normalizedDiagnostics(runRecord) {
  return runRecord.messages.map(({ path: file, ...message }) => ({ path: file, ...message }));
}

function compareRuns(left, right) {
  const leftDiagnostics = normalizedDiagnostics(left);
  const rightDiagnostics = normalizedDiagnostics(right);
  const sameScope = JSON.stringify(left.resultPaths) === JSON.stringify(right.resultPaths);
  const sameTypedScope = JSON.stringify(left.scope.filter((file) => file.hasProgram && file.targetInProgram).map((file) => file.path).sort()) ===
    JSON.stringify(right.scope.filter((file) => file.hasProgram && file.targetInProgram).map((file) => file.path).sort());
  const untypedFiles = (runRecord) => {
    const typed = new Set(runRecord.scope.filter((file) => file.hasProgram && file.targetInProgram).map((file) => file.path));
    return runRecord.resultPaths.filter((file) => !typed.has(file));
  };
  const programGroups = (runRecord) => {
    const groups = new Map();
    for (const file of runRecord.scope) {
      if (!file.hasProgram || !file.targetInProgram) continue;
      const group = groups.get(file.programId) ?? { programId: file.programId, sourceCount: file.sourceCount, rootCount: file.rootCount, files: [] };
      group.files.push(file.path);
      groups.set(file.programId, group);
    }
    return [...groups.values()].map((group) => ({ ...group, files: group.files.sort((a, b) => a.localeCompare(b)) }));
  };
  const groupSignature = (runRecord) => programGroups(runRecord).map(({ files }) => files)
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  const leftGroups = groupSignature(left);
  const rightGroups = groupSignature(right);
  return {
    sameLintFileScope: sameScope,
    sameTypedProgramScope: sameTypedScope,
    sameProgramBoundaries: JSON.stringify(leftGroups) === JSON.stringify(rightGroups),
    sameProgramGroups: JSON.stringify(leftGroups) === JSON.stringify(rightGroups),
    noOverlappingPrograms: left.overlappingTargetFiles.length === 0 && right.overlappingTargetFiles.length === 0,
    sameNormalizedDiagnostics: JSON.stringify(leftDiagnostics) === JSON.stringify(rightDiagnostics),
    normalizedDiagnostics: leftDiagnostics,
    project: {
      lintedFiles: left.lintedResultCount,
      typedFiles: left.scope.filter((file) => file.hasProgram && file.targetInProgram).length,
      untypedFiles: untypedFiles(left),
      diagnostics: left.messages.length,
      typeProjects: left.programCount,
      overlaps: left.overlappingTargetFiles.length,
    },
    projectService: {
      lintedFiles: right.lintedResultCount,
      typedFiles: right.scope.filter((file) => file.hasProgram && file.targetInProgram).length,
      untypedFiles: untypedFiles(right),
      diagnostics: right.messages.length,
      typeProjects: right.programCount,
      overlaps: right.overlappingTargetFiles.length,
    },
    projectProgramGroups: programGroups(left),
    projectServiceProgramGroups: programGroups(right),
    projectOverlappingTargetFiles: left.overlappingTargetFiles.map(({ file }) => file),
    projectServiceOverlappingTargetFiles: right.overlappingTargetFiles.map(({ file }) => file),
    diagnosticDifferences: {
      projectOnly: leftDiagnostics.filter((entry) => !rightDiagnostics.some((candidate) => JSON.stringify(entry) === JSON.stringify(candidate))),
      projectServiceOnly: rightDiagnostics.filter((entry) => !leftDiagnostics.some((candidate) => JSON.stringify(entry) === JSON.stringify(candidate))),
    },
  };
}

function summarizeSamples(samples) {
  const sorted = [...samples].sort((left, right) => left.durationMs - right.durationMs);
  const median = sorted[Math.floor(sorted.length / 2)];
  const rss = samples.map((sample) => sample.peakRssKb).sort((left, right) => left - right);
  return {
    sampleCount: samples.length,
    lintMedianMs: Number(median.durationMs.toFixed(2)),
    lintMinMs: Number(Math.min(...samples.map((sample) => sample.durationMs)).toFixed(2)),
    lintMaxMs: Number(Math.max(...samples.map((sample) => sample.durationMs)).toFixed(2)),
    processWallMedianMs: Number([...samples].sort((left, right) => left.wallMs - right.wallMs)[Math.floor(samples.length / 2)].wallMs.toFixed(2)),
    peakRssMedianKb: rss[Math.floor(rss.length / 2)],
    peakRssMinKb: rss[0],
    peakRssMaxKb: Math.max(...samples.map((sample) => sample.peakRssKb)),
  };
}

function compactSample(sample) {
  return {
    mode: sample.mode,
    strategy: sample.strategy,
    durationMs: Number(sample.durationMs.toFixed(2)),
    wallMs: Number(sample.wallMs.toFixed(2)),
    peakRssKb: sample.peakRssKb,
    lintedResultCount: sample.lintedResultCount,
    diagnosticCount: sample.messages.length,
    parseErrorCount: sample.messages.filter((message) => message.fatal).length,
    programCount: sample.programCount,
    overlappingTargetFiles: sample.overlappingTargetFiles.map(({ file }) => file),
  };
}

function benchmarkVariant({ corpusRoot, strategy, runConfig }) {
  writeJson(path.join(corpusRoot, ".r7-run-config.json"), runConfig);
  const unprimed = [];
  for (let index = 0; index < sampleCount; index += 1) unprimed.push(childSample(corpusRoot, strategy, "fresh-process-unprimed"));
  const warmup = childSample(corpusRoot, strategy, "untimed-prime");
  const warm = [];
  for (let index = 0; index < sampleCount; index += 1) warm.push(childSample(corpusRoot, strategy, "fresh-process-after-prime"));
  return {
    strategy,
    processColdSamples: { label: "fresh Node processes with no explicit warm-up for this strategy; setup and earlier strategy runs may have warmed filesystem and OS caches, so no sample is claimed to be disk-cold", ...summarizeSamples(unprimed), samples: unprimed.map(compactSample) },
    warmSamples: { label: "fresh Node processes after one untimed priming run; OS page cache is uncontrolled", ...summarizeSamples(warm), samples: warm.map(compactSample) },
    warmup: { durationMs: Number(warmup.durationMs.toFixed(2)), peakRssKb: warmup.peakRssKb },
    comparisonSample: warm[0],
  };
}

function summarizeFileScope(corpusRoot, files) {
  const extensionCounts = {};
  const tests = [];
  const generated = [];
  const javascript = [];
  for (const file of files) {
    const extension = path.extname(file);
    extensionCounts[extension] = (extensionCounts[extension] ?? 0) + 1;
    if (testPath.test(file)) tests.push(file);
    if (generatedPath.test(file)) generated.push(file);
    if ([".js", ".jsx", ".mjs", ".cjs"].includes(extension)) javascript.push(file);
  }
  return { fileCount: files.length, extensionCounts, testFiles: tests, generatedFiles: generated, javascriptFiles: javascript };
}

function captureRepoState() {
  const head = spawnSync("git", ["rev-parse", "HEAD"], { cwd: repositoryRoot, encoding: "utf8" });
  const status = spawnSync("git", ["status", "--short"], { cwd: repositoryRoot, encoding: "utf8" });
  return { head: head.status === 0 ? head.stdout.trim() : null, dirty: status.status === 0 ? status.stdout.trim().length > 0 : null };
}

function setupCorpora() {
  const defaultRoot = path.join(scratchRoot, "r6-full-system-default");
  const probeRoot = path.join(scratchRoot, "r6-full-system-probes");
  const overlapRoot = path.join(scratchRoot, "r6-full-system-test-overlap-probe");
  const generated = materializeSeedWithCli(defaultRoot);
  const generatedSeed = createSystemSeedProject(createSystemSeedDesign());
  const generatedTooling = generatedSeed.config.tooling;
  const typescriptConfig = generatedTooling.typescript;
  const defaultFilesBeforeBuild = walkFiles(defaultRoot);
  const defaultSeedDigest = digestFiles(defaultFilesBeforeBuild);
  const defaultTsconfigFiles = defaultFilesBeforeBuild
    .filter(({ path: relativePath }) => /(?:^|\/)tsconfig(?:\.[^/]*)?\.json$/.test(relativePath));
  const defaultProjectConfigs = defaultTsconfigFiles.map(({ path: relativePath, content }) => {
    const config = JSON.parse(content.toString("utf8"));
    return {
      path: relativePath,
      include: config.include ?? null,
      exclude: config.exclude ?? null,
      references: config.references ?? [],
      allowJs: config.compilerOptions?.allowJs ?? false,
      checkJs: config.compilerOptions?.checkJs ?? false,
      composite: config.compilerOptions?.composite ?? false,
    };
  });
  copyCorpus(defaultRoot, probeRoot);
  addProbeFixtures(probeRoot);
  addUnionLintProject(probeRoot);
  copyCorpus(probeRoot, overlapRoot);
  addNestedTestProjectOverlapFixture(overlapRoot);
  const dependencyResult = makeDependencyCache(probeRoot);
  linkDependencies(defaultRoot, dependencyResult.cacheRoot);
  linkDependencies(probeRoot, dependencyResult.cacheRoot);
  linkDependencies(overlapRoot, dependencyResult.cacheRoot);
  buildLocalPackages(defaultRoot, dependencyResult.cacheRoot);
  buildLocalPackages(probeRoot, dependencyResult.cacheRoot);
  buildLocalPackages(overlapRoot, dependencyResult.cacheRoot);
  const ts = createRequire(path.join(dependencyResult.cacheRoot, "package.json"))("typescript");
  const currentLintProject = projectGroups(defaultRoot, [typescriptConfig.lintProject], ts, typescriptConfig.manifest);
  const authoredProjects = projectGroups(defaultRoot, typescriptConfig.projects, ts, typescriptConfig.manifest);
  const referenceAndTestProjects = projectGroups(probeRoot, [
    ...typescriptConfig.projects,
    "packages/consumer-fixture/tsconfig.json",
  ], ts);
  const apiProject = authoredProjects.groups.find(({ project }) => project === "apps/api/tsconfig.json");
  if (!apiProject) throw new Error("The generated R6 seed has no apps/api/tsconfig.json project group.");
  const nestedTestTargets = apiProject.files.filter((file) => file.startsWith("apps/api/src/") || file.startsWith("apps/api/tests/"));
  const nestedTestProjects = [...typescriptConfig.projects, "apps/api/tests/tsconfig.json"];
  const manifestTargets = walkFiles(defaultRoot).map(({ path: relativePath }) => relativePath)
    .filter((relativePath) => sourceExtensions.test(relativePath) && matchesManifest(relativePath, typescriptConfig.manifest))
    .sort((left, right) => left.localeCompare(right));
  const unownedManifestFiles = manifestTargets.filter((file) => !authoredProjects.allFiles.includes(file));
  const probeTargets = lintTargets(probeRoot, { includeExcluded: false, includeJavaScript: true });
  const currentServiceDefaults = projectServiceDefaults(defaultRoot, currentLintProject.allFiles, ts);
  const authoredServiceDefaults = projectServiceDefaults(defaultRoot, authoredProjects.allFiles, ts);
  const referenceServiceDefaults = projectServiceDefaults(probeRoot, referenceAndTestProjects.allFiles, ts);
  const probeServiceDefaults = projectServiceDefaults(probeRoot, probeTargets, ts);
  const overlapServiceDefaults = projectServiceDefaults(overlapRoot, nestedTestTargets, ts);
  const currentRunConfig = {
    files: currentLintProject.allFiles,
    projects: [typescriptConfig.lintProject],
    allowDefaultProject: currentServiceDefaults.allowDefaultProject,
    defaultProject: typescriptConfig.projects.at(-1) ?? "tsconfig.tools.json",
    negativeControlProjects: typescriptConfig.projects,
  };
  const authoredRunConfig = {
    files: authoredProjects.allFiles,
    projects: typescriptConfig.projects,
    allowDefaultProject: authoredServiceDefaults.allowDefaultProject,
    defaultProject: typescriptConfig.projects.at(-1) ?? "tsconfig.tools.json",
    negativeControlProjects: typescriptConfig.projects,
  };
  const referenceRunConfig = {
    files: referenceAndTestProjects.allFiles,
    projects: referenceAndTestProjects.groups.map(({ project }) => project),
    allowDefaultProject: referenceServiceDefaults.allowDefaultProject,
    defaultProject: typescriptConfig.projects.at(-1) ?? "tsconfig.tools.json",
    negativeControlProjects: referenceAndTestProjects.groups.map(({ project }) => project),
  };
  const probeRunConfig = {
    files: probeTargets,
    projects: [".repoatlas/tsconfig.eslint.json"],
    allowDefaultProject: probeServiceDefaults.allowDefaultProject.filter((file) => file !== "tools/r7-excluded.ts"),
    defaultProject: typescriptConfig.projects.at(-1) ?? "tsconfig.tools.json",
    negativeControlProjects: [".repoatlas/tsconfig.eslint.json"],
  };
  const overlapRunConfig = {
    files: nestedTestTargets,
    projects: nestedTestProjects,
    allowDefaultProject: overlapServiceDefaults.allowDefaultProject,
    defaultProject: typescriptConfig.projects.at(-1) ?? "tsconfig.tools.json",
    negativeControlProjects: nestedTestProjects,
  };
  const lintProjectDigests = {
    authoredUnion: digestFile(path.join(probeRoot, ".repoatlas/tsconfig.eslint.json")),
    supplemental: digestFile(path.join(probeRoot, ".repoatlas/tsconfig.eslint.json")),
  };
  return {
    defaultRoot, probeRoot, overlapRoot, generated, dependencyResult,
    generatedSeed,
    generatedTooling,
    typescriptConfig,
    tsconfigFiles: defaultProjectConfigs,
    currentLintProject,
    authoredProjects,
    referenceAndTestProjects,
    manifestTargets,
    unownedManifestFiles,
    probeTargets,
    runConfigs: {
      currentLintProject: currentRunConfig,
      authoredProjects: authoredRunConfig,
      referenceAndTestProjects: referenceRunConfig,
      supplementalUnionAndProbes: probeRunConfig,
      nestedTestProjectOverlap: overlapRunConfig,
    },
    serviceOwnership: {
      currentLintProject: currentServiceDefaults.ownership,
      authoredProjects: authoredServiceDefaults.ownership,
      referenceAndTestProjects: referenceServiceDefaults.ownership,
      supplementalUnionAndProbes: probeServiceDefaults.ownership,
      nestedTestProjectOverlap: overlapServiceDefaults.ownership,
    },
    defaultSeedDigest,
    lintProjectDigests,
    probeDigest: digestFiles(walkFiles(probeRoot).filter((file) => !file.path.startsWith(".r7-"))),
    currentLintScope: summarizeFileScope(defaultRoot, currentLintProject.allFiles),
    authoredProjectScope: summarizeFileScope(defaultRoot, authoredProjects.allFiles),
    manifestScope: summarizeFileScope(defaultRoot, manifestTargets),
    referenceAndTestScope: summarizeFileScope(probeRoot, referenceAndTestProjects.allFiles),
    probeScope: summarizeFileScope(probeRoot, probeTargets),
    nestedTestOverlapScope: summarizeFileScope(overlapRoot, nestedTestTargets),
    nestedTestProjects,
  };
}

function versionRecord() {
  return {
    node: process.version,
    platform: `${process.platform}-${process.arch}`,
    eslint: resolvePackageVersion("eslint"),
    typescriptEslintParser: resolvePackageVersion("@typescript-eslint/parser"),
    typescriptEslintPlugin: resolvePackageVersion("@typescript-eslint/eslint-plugin"),
    typescriptEslintFacade: resolvePackageVersion("typescript-eslint"),
    typescript: resolvePackageVersion("typescript"),
  };
}

function persistReceipt(receipt) {
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, `${JSON.stringify(receipt, null, 2)}\n`);
}

async function main() {
  if (process.argv[2] === workerFlag) {
    await workerMain(process.argv.slice(2));
    return;
  }
  const setup = setupCorpora();
  const datasets = {
    currentLintProject: { corpusRoot: setup.defaultRoot, runConfig: setup.runConfigs.currentLintProject },
    authoredProjects: { corpusRoot: setup.defaultRoot, runConfig: setup.runConfigs.authoredProjects },
    referenceAndTestProjects: { corpusRoot: setup.probeRoot, runConfig: setup.runConfigs.referenceAndTestProjects },
    supplementalUnionAndProbes: { corpusRoot: setup.probeRoot, runConfig: setup.runConfigs.supplementalUnionAndProbes },
  };
  const runs = {};
  const comparisons = {};
  for (const [dataset, { corpusRoot, runConfig }] of Object.entries(datasets)) {
    runs[dataset] = {};
    for (const strategy of ["project", "projectService"]) {
      runs[dataset][strategy] = benchmarkVariant({ corpusRoot, strategy, runConfig });
    }
    comparisons[dataset] = compareRuns(runs[dataset].project.comparisonSample, runs[dataset].projectService.comparisonSample);
    for (const runRecord of Object.values(runs[dataset])) delete runRecord.comparisonSample;
  }
  writeJson(path.join(setup.overlapRoot, ".r7-run-config.json"), setup.runConfigs.nestedTestProjectOverlap);
  const testProjectOverlapRuns = {};
  for (const strategy of ["project", "projectService"]) {
    testProjectOverlapRuns[strategy] = Array.from({ length: sampleCount }, () =>
      childSample(setup.overlapRoot, strategy, "fresh-process-expected-negative-overlap"));
  }
  const testProjectOverlapComparison = compareRuns(testProjectOverlapRuns.project[0], testProjectOverlapRuns.projectService[0]);
  const testProjectOverlapObserved = testProjectOverlapRuns.projectService.some((sample) => sample.overlappingTargetFiles.length > 0);
  const testProjectOverlapProbe = {
    description: "Expected-negative supplemental fixture: adds apps/api/tests/tsconfig.json extending the generated API config while that generated config still includes tests. Excluded from parity baselines and performance decision.",
    projectConfigs: setup.nestedTestProjects,
    scope: setup.nestedTestOverlapScope,
    allowDefaultProject: setup.runConfigs.nestedTestProjectOverlap.allowDefaultProject,
    perRun: Object.fromEntries(Object.entries(testProjectOverlapRuns).map(([strategy, samples]) => [strategy, {
      sampleCount: samples.length,
      samples: samples.map(compactSample),
    }])),
    comparison: testProjectOverlapComparison,
    observedByProjectService: testProjectOverlapObserved,
  };
  const negativeControls = {};
  writeJson(path.join(setup.probeRoot, ".r7-run-config.json"), setup.runConfigs.supplementalUnionAndProbes);
  for (const strategy of ["project", "projectService"]) {
    negativeControls[strategy] = childSample(setup.probeRoot, strategy, "excluded-file-negative-control", true);
  }
  const costByDataset = Object.fromEntries(Object.entries(runs).map(([dataset, datasetRuns]) => {
    const project = datasetRuns.project.warmSamples;
    const service = datasetRuns.projectService.warmSamples;
    return [dataset, {
      projectMedianMs: project.lintMedianMs,
      projectServiceMedianMs: service.lintMedianMs,
      lintMedianDeltaPercent: Number(((service.lintMedianMs / project.lintMedianMs - 1) * 100).toFixed(1)),
      projectPeakRssKb: project.peakRssMaxKb,
      projectServicePeakRssKb: service.peakRssMaxKb,
      peakRssDeltaPercent: Number(((service.peakRssMaxKb / project.peakRssMaxKb - 1) * 100).toFixed(1)),
      projectPeakRssRangeKb: [project.peakRssMinKb, project.peakRssMaxKb],
      projectServicePeakRssRangeKb: [service.peakRssMinKb, service.peakRssMaxKb],
      noRegression: service.lintMedianMs <= project.lintMedianMs && service.peakRssMaxKb <= project.peakRssMaxKb,
    }];
  }));
  const primaryDatasets = ["currentLintProject", "authoredProjects", "referenceAndTestProjects"];
  const primaryScopeAndBoundaryParity = primaryDatasets.every((dataset) => {
    const comparison = comparisons[dataset];
    return comparison.sameLintFileScope && comparison.sameTypedProgramScope && comparison.sameProgramBoundaries &&
      comparison.noOverlappingPrograms && comparison.sameNormalizedDiagnostics;
  });
  const probeScopeAndDiagnosticParity = comparisons.supplementalUnionAndProbes.sameLintFileScope &&
    comparisons.supplementalUnionAndProbes.sameTypedProgramScope &&
    comparisons.supplementalUnionAndProbes.sameNormalizedDiagnostics;
  const controlsRejected = Object.values(negativeControls).every((result) => result.messages.length > 0 && result.messages.every((message) => message.fatal));
  const scopeAndControlParity = primaryScopeAndBoundaryParity && probeScopeAndDiagnosticParity && controlsRejected;
  const costAcceptable = primaryDatasets.every((dataset) => costByDataset[dataset].noRegression);
  const reasons = [];
  if (!primaryScopeAndBoundaryParity) reasons.push("Project Service did not preserve an authored per-project file or Program boundary on the current or reference/test project sets.");
  if (!probeScopeAndDiagnosticParity) reasons.push("Project Service did not preserve lint scope, typed-file scope, or normalized diagnostics on the supplemental union calibration.");
  if (!controlsRejected) reasons.push("An excluded-file negative control did not remain a fatal parser error for both strategies.");
  if (!costAcceptable) reasons.push("The local exploratory cost check found mixed results across valid current and per-owner project scopes; no consistent advantage was demonstrated.");
  const receipt = {
    schema: "repoatlas.r7-projects/v2",
    createdAt: new Date().toISOString(),
    repository: captureRepoState(),
    command: "rtk node scripts/experiments/r7-projects.mjs",
    versions: versionRecord(),
    docs: {
      libraryId: "/typescript-eslint/typescript-eslint",
      sources: [
        "https://typescript-eslint.io/packages/parser/#projectservice",
        "https://typescript-eslint.io/blog/announcing-typescript-eslint-v8",
        "https://typescript-eslint.io/blog/announcing-project-service/",
      ],
      findings: [
        "projectService selects the nearest tsconfig.json and supports TypeScript project references.",
        "parserOptions.project does not automatically expand project references; referenced tsconfigs must be listed explicitly.",
        "allowDefaultProject paths resolve relative to tsconfigRootDir, cannot use **, and cannot match files included in their nearest tsconfig.json.",
        "Files served by the default project have non-trivial lint cost, so the pilot records an exact file allowlist.",
      ],
    },
    environment: {
      operatingSystem: `${os.type()} ${os.release()}`,
      cpuCount: os.cpus().length,
      memoryBytes: os.totalmem(),
      tmpRoot: os.tmpdir(),
      scratchRoot,
      scratchRetained: keepScratch,
      nodeModulesPolicy: "Generated consumer dependencies installed into an isolated temporary cache with --ignore-scripts; only that cache is linked into each generated consumer. No root dependency or lockfile was changed.",
      installedGeneratedDependencies: setup.dependencyResult.dependencies,
      exactCommands: [
        "rtk node scripts/experiments/r7-projects.mjs",
        "node packages/cli/bin/repoatlas.js seed --profile full-system --format json --full",
        "npm install --ignore-scripts --no-audit --no-fund --no-progress",
        "node <temporary-dependencies>/node_modules/typescript/bin/tsc -b packages/contracts packages/core",
        "node scripts/experiments/r7-projects.mjs --worker <corpus> <project|projectService> <phase> <negativeControl:0|1>",
      ],
    },
    generation: {
      publicApi: "repoatlas seed --profile full-system --format json --full",
      cliPath: path.relative(repositoryRoot, setup.generated.cliPath),
      responseApiVersion: setup.generated.response.apiVersion,
      architecture: setup.generated.response.architecture,
      defaultSeedBeforeBuild: setup.defaultSeedDigest,
      generatedToolingConfig: {
        eslintEnabled: setup.generatedTooling.tools.eslint.enabled,
        manifest: setup.typescriptConfig.manifest,
        defaultProjectFiles: setup.typescriptConfig.defaultProjectFiles,
        lintProject: setup.typescriptConfig.lintProject,
        projects: setup.typescriptConfig.projects,
      },
      defaultTsconfigFiles: setup.tsconfigFiles,
      currentLintProjectScope: setup.currentLintScope,
      authoredProjectsScope: setup.authoredProjectScope,
      manifestScope: setup.manifestScope,
      manifestFilesOutsideAuthoredProjects: setup.unownedManifestFiles,
      currentProjectFileGroups: setup.currentLintProject.groups,
      authoredProjectFileGroups: setup.authoredProjects.groups,
      authoredProjectConfigOverlaps: setup.authoredProjects.overlaps,
      supplementalFixture: {
        description: "A byte-for-byte copy of the generated default seed plus explicitly added R7 probes; none of the additions are claimed to be generated by R6.",
        files: [
          "eslint.config.js", "scripts/r7-config-probe.js", "scripts/r7-outside.mjs",
          "tools/r7-outside.ts", "tools/r7-excluded.ts", "packages/contracts/src/generated/r7-contract.ts",
          "packages/consumer-fixture/tsconfig.json", "packages/consumer-fixture/src/reference-probe.ts",
        ],
        referenceConfig: "packages/consumer-fixture/tsconfig.json references the generated composite contracts and core projects.",
        generatedTestConfigs: "The generated apps/api/tsconfig.json and apps/api/tsconfig.build.json both include tests/**/*.ts; Project Service selects the nearest apps/api/tsconfig.json for those tests.",
        referenceAndTestProjectGroups: setup.referenceAndTestProjects.groups,
        referenceAndTestConfigOverlaps: setup.referenceAndTestProjects.overlaps,
        referenceAndTestTargetScope: setup.referenceAndTestScope,
        nestedTestProjectOverlapProbe: {
          description: "Expected-negative isolated probe only; the generated API tsconfig and added nested test tsconfig both include tests/**/*.ts.",
          projects: setup.nestedTestProjects,
          scope: setup.nestedTestOverlapScope,
          configOwnership: setup.serviceOwnership.nestedTestProjectOverlap,
        },
        unionCalibration: ".repoatlas/tsconfig.eslint.json is a single-program allowJs/checkJs calibration, not the generated lint project or a default-seed reference.",
        targetScope: setup.probeScope,
        corpusDigest: setup.probeDigest,
      },
      lintProjectConfigSha256: setup.lintProjectDigests,
    },
    config: {
      typeAwareRule: "@typescript-eslint/no-unnecessary-type-assertion",
      scopeRule: "r7/typed-program records parserServices.program for each linted file and reports when no typed program is attached.",
      currentExplicitProject: {
        project: setup.typescriptConfig.lintProject,
        strategy: "parserOptions.project uses the authored lintProject and lints only source files parsed as members of that tsconfig.",
        fileCount: setup.runConfigs.currentLintProject.files.length,
      },
      authoredProjects: {
        projects: setup.typescriptConfig.projects,
        strategy: "parserOptions.project lists the generated owner configs; targets are their manifest-matching source files.",
        projectServiceNearestConfigOwnership: setup.serviceOwnership.authoredProjects,
      },
      projectService: {
        allowDefaultProject: setup.runConfigs.supplementalUnionAndProbes.allowDefaultProject,
        defaultProject: setup.runConfigs.supplementalUnionAndProbes.defaultProject,
        tsconfigRootDir: "corpus root",
        exactFallbackFilesByDataset: Object.fromEntries(Object.entries(setup.runConfigs)
          .map(([dataset, runConfig]) => [dataset, runConfig.allowDefaultProject])),
      },
      unionCalibration: "One generated-shape union tsconfig with allowJs/checkJs enabled; Project Service uses the nearest generated/supplemental tsconfig and exact fallback files.",
      negativeControlFile: "tools/r7-excluded.ts is linted separately and must produce a fatal parser error under both strategies.",
    },
    measurement: {
      processSamplesPerPhase: sampleCount,
      phases: {
        processCold: "Each recorded sample starts a fresh Node process before any run of that strategy in the corpus; OS page cache is uncontrolled, so this is process-cold, not guaranteed disk-cold.",
        warm: "An untimed fresh-process priming run is followed by the recorded fresh-process samples; OS page cache remains uncontrolled.",
      },
      timing: "Child duration covers ESLint lintFiles; processWallMs also includes fresh Node startup and module loading.",
      peakRss: "process.resourceUsage().maxRSS in KiB as reported by this Linux process.",
      comparisons: {
        currentLintProject: comparisons.currentLintProject,
        authoredProjects: comparisons.authoredProjects,
        referenceAndTestProjects: comparisons.referenceAndTestProjects,
        supplementalUnionAndProbes: comparisons.supplementalUnionAndProbes,
        nestedTestProjectOverlapProbe: testProjectOverlapProbe,
        warmCost: costByDataset,
      },
      runs,
      negativeControls,
    },
    decision: {
      go: scopeAndControlParity && costAcceptable,
      scopeAndControlParity,
      primaryScopeAndBoundaryParity,
      probeScopeAndDiagnosticParity,
      controlsRejected,
      costAcceptable,
      reasons,
      basis: "Local exploratory gate only: exact lint/typed scope, Program-boundary, and diagnostic parity on the current lintProject and per-owner projects; scope and diagnostics on the supplemental union calibration; fatal excluded-file parser controls; and no warm median or peak-RSS increase on each valid current/per-owner scope. Three fresh processes per phase are descriptive evidence, not a statistical slowdown claim or an R10 budget.",
      outcome: scopeAndControlParity && !costAcceptable
        ? "No-go for a default migration: scope and diagnostic parity passed, but local cost results were mixed and did not show a consistent advantage across the current lintProject and full per-owner scope."
        : scopeAndControlParity && costAcceptable
          ? "Local pilot gate passed; this does not activate linting or authorize a production migration."
          : "No-go: required scope/control parity did not pass.",
      caveat: "The generated R6 seed has tools.eslint.enabled=false. The pilot forces measurement only; its decision does not activate linting or approve production migration.",
    },
  };
  persistReceipt(receipt);
  process.stdout.write(`${JSON.stringify({ outputPath, comparisons, testProjectOverlapProbe, warmCost: costByDataset, decision: receipt.decision, scratchRoot, scratchRetained: keepScratch }, null, 2)}\n`);
  if (!keepScratch) fs.rmSync(scratchRoot, { recursive: true, force: true });
}

main().catch((error) => {
  process.stderr.write(`${error.stack ?? error}\n`);
  if (!keepScratch) fs.rmSync(scratchRoot, { recursive: true, force: true });
  process.exitCode = 1;
});
