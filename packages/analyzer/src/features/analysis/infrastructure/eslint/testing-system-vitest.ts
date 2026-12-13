import fs from "node:fs";
import path from "node:path";

import { Minimatch } from "minimatch";

import type { ExecutionRecord } from "#src/features/analysis/domain/execution-evidence.types.js";
import { lintDiagnostics } from "#src/features/analysis/infrastructure/eslint/lint-diagnostics.js";
import type { FileResult } from "#src/features/analysis/infrastructure/eslint/lint-diagnostics.types.js";
import type { lintOwnerFiles } from "#src/features/analysis/infrastructure/eslint/oxlint-runner.js";
import { createVitestAssertionHelperCache, findVerifiedVitestAssertionHelpers } from "#src/features/analysis/infrastructure/eslint/testing-assertion-helpers.js";
import { createVitestEslintConfigs, createTestingSystemVitestEslintConfig } from "#src/features/analysis/infrastructure/eslint/vitest-eslint-config.js";
import type { ReferenceArchitecturePaths, RepositoryModel, TestingSuiteDeclaration, TestingSystemDeclaration } from "#src/features/architecture/index.js";
import { testingSuiteRunner } from "#src/features/repository/typescript.js";
import { getRuleControl, isRuleEnabled, isRuleExcepted } from "#src/features/rules/controls.js";
import { lintMessageRegistry, vitestMessages } from "#src/features/rules/index.js";

interface TestFile {
  owner?: string | null;
  language?: string;
  path: string;
  executable?: boolean;
  candidate?: boolean;
  runner?: string;
  assignedSuites?: readonly string[];
}
interface TestConfig {
  model: Pick<RepositoryModel, "applications" | "testingSystem">;
  tooling: { rules?: Record<string, unknown> };
  testingSystem?: TestingSystemDeclaration;
  paths?: ReferenceArchitecturePaths;
  testing?: { client?: object | null; packages?: readonly object[] };
}
type Matcher = { include: Minimatch[]; exclude: Minimatch[] };
type SuiteMatchers = Map<string, (Matcher & { suite: TestingSuiteDeclaration })[]>;
const FILES_PER_VITEST_LINT_BATCH = 96;

function rulesFor(config: TestConfig, ownerId: string) {
  const appId = ownerId?.startsWith("application:") ? ownerId.slice("application:".length) : null;
  const app = appId ? config.model.applications.find((entry) => entry.id === appId) : null;
  return { ...config.tooling.rules, ...(app?.rules ?? {}) };
}

function legacyVitestPlans(config: TestConfig) {
  const testing = config.testing ?? {};
  return createVitestEslintConfigs({ paths: config.paths ?? {}, testing, ruleControls: {} });
}

function compileGlobs(patterns: readonly string[], cache: Map<string, Minimatch>) {
  return patterns.map((pattern) => {
    const matcher = cache.get(pattern) ?? new Minimatch(pattern, { dot: true });
    cache.set(pattern, matcher);
    return matcher;
  });
}

function testingSystemDeclaration(config: TestConfig) {
  return config.testingSystem ?? config.model?.testingSystem ?? null;
}

function suiteMatchers(system: TestingSystemDeclaration) {
  const cache = new Map<string, Minimatch>();
  const byOwner: SuiteMatchers = new Map();
  for (const suite of system.suites) {
    const entry = { suite, include: compileGlobs(suite.files.include, cache), exclude: compileGlobs(suite.files.exclude, cache) };
    const matches = byOwner.get(suite.owner) ?? [];
    matches.push(entry);
    byOwner.set(suite.owner, matches);
  }
  return byOwner;
}

function matchingDeclaredSuites(file: TestFile, byOwner: SuiteMatchers) {
  return (byOwner.get(file.owner ?? "") ?? []).filter(({ include, exclude }) =>
    include.some((matcher) => matcher.match(file.path)) && !exclude.some((matcher) => matcher.match(file.path)))
    .map(({ suite }) => suite);
}

function legacyCovers(filename: string, compiledConfigs: Matcher[]) {
  return compiledConfigs.some(({ include, exclude }) =>
    include.some((matcher) => matcher.match(filename)) && !exclude.some((matcher) => matcher.match(filename)));
}

function abortIfRequested(signal?: AbortSignal) {
  if (!signal?.aborted) return;
  const error = new Error("Vitest quality analysis was aborted.");
  error.name = "AbortError";
  throw error;
}

function vitestExecutions(files: string[], rules: object, owner: string) {
  return files.flatMap((filename) => Object.values(vitestMessages).flatMap((definition) => {
    const control = getRuleControl(rules, definition.code);
    if (!control.enabled || isRuleExcepted(rules, definition.code, filename)) return [];
    return definition.executors.filter((executor) => executor.provider === "@vitest/eslint-plugin")
      .map((executor): ExecutionRecord & {owner: string} => ({ executor: { provider: executor.provider, integration: executor.integration, rule: executor.rule },
        ruleId: definition.code, owner, status: "completed", scope: { kind: "file", paths: [filename], coverage: "observed",
          description: `Vitest's registered lint rule analyzed ${filename}.` } }));
  }));
}

/** Run only the declared Vitest AST quality rules; this does not start Vitest. */
export async function evaluateVitestSuites(lintOwner: typeof lintOwnerFiles, { root, config, inventory, standalone = false, signal }: { root: string; config: TestConfig; inventory?: { files?: readonly TestFile[] }; standalone?: boolean; signal?: AbortSignal }): Promise<{
  diagnostics: ReturnType<typeof lintDiagnostics>;
  records: (ExecutionRecord & {owner?: string})[];
  limitations: string[];
  capability: {status: string; owners: { owner: string; status: string; files: string[]; suites: string[] }[]};
}> {
  const declaredSystem = testingSystemDeclaration(config);
  const legacyConfigs = declaredSystem ? [] : legacyVitestPlans(config);
  const declaredSuitesByOwner: SuiteMatchers = declaredSystem ? suiteMatchers(declaredSystem) : new Map<string, (Matcher & { suite: TestingSuiteDeclaration })[]>();
  const legacyGlobCache = new Map<string, Minimatch>();
  const legacyMatchers = legacyConfigs.map((entry) => ({
    include: compileGlobs(entry.files, legacyGlobCache),
    exclude: compileGlobs(entry.ignores ?? [], legacyGlobCache),
  }));
  const helperCache = createVitestAssertionHelperCache();
  const filesByOwner = new Map<string, string[]>();
  const legacyFilesByOwner = new Map<string, string[]>();
  const suiteIdsByFile = new Map<string, readonly string[]>();
  for (const file of inventory?.files ?? []) {
    abortIfRequested(signal);
    if (!file.owner || !file.language || !["javascript", "typescript"].includes(file.language)) continue;
    const matching = declaredSystem ? matchingDeclaredSuites(file, declaredSuitesByOwner) : [];
    const selectedVitestSuite = matching.length === 1 && testingSuiteRunner(matching[0]) === "vitest" ? matching[0] : null;
    if (declaredSystem
      ? !(file.executable || file.candidate) || !selectedVitestSuite
      : !file.executable || file.runner !== "vitest") continue;
    suiteIdsByFile.set(file.path, selectedVitestSuite ? [selectedVitestSuite.id] : file.assignedSuites ?? []);
    if (!declaredSystem && !standalone && legacyCovers(file.path, legacyMatchers)) {
      const ownerFiles = legacyFilesByOwner.get(file.owner) ?? [];
      ownerFiles.push(file.path);
      legacyFilesByOwner.set(file.owner, ownerFiles);
      continue;
    }
    const ownerFiles = filesByOwner.get(file.owner) ?? [];
    ownerFiles.push(file.path);
    filesByOwner.set(file.owner, ownerFiles);
  }

  const diagnostics = [];
  const records = [];
  const observedByOwner = [];
  const ownerPlans = [];
  for (const [ownerId, relativeFiles] of filesByOwner) {
    abortIfRequested(signal);
    const rules = rulesFor(config, ownerId);
    const files = [...new Set(relativeFiles)].sort();
    const configEntries = files.map((filename) => {
      abortIfRequested(signal);
      let source = "";
      try {
        source = fs.readFileSync(path.resolve(root, filename), "utf8");
      } catch {
        // ESLint reports unreadable files through its normal file result.
      }
      const assertFunctionNames = findVerifiedVitestAssertionHelpers({ root, file: filename, source, cache: helperCache });
      return { filename, ruleControls: rules,
        config: createTestingSystemVitestEslintConfig({ files: [filename], ruleControls: rules, root, assertFunctionNames }) };
    });
    ownerPlans.push({ ownerId, rules, files, configEntries });
  }

  const lintFiles = ownerPlans.flatMap(({ ownerId, configEntries }) =>
    configEntries.map((entry) => ({ ownerId, ...entry })))
    .filter(({ config }) => config);
  const resultsByOwner = new Map(ownerPlans.map(({ ownerId }) => [ownerId, new Map<string, FileResult>()]));
  for (let start = 0; start < lintFiles.length; start += FILES_PER_VITEST_LINT_BATCH) {
    abortIfRequested(signal);
    const batch = lintFiles.slice(start, start + FILES_PER_VITEST_LINT_BATCH);
    const { results, execution, errors }: { results: FileResult[]; execution: ExecutionRecord[]; errors: string[] } = await lintOwner({
      root, files: batch.map(({ filename }) => filename), config: batch.map(({ config }) => config).filter((entry) => entry !== null),
      registry: lintMessageRegistry, signal,
      controlsByFile: new Map(batch.map(({ filename, ruleControls }) => [path.resolve(root, filename), ruleControls])),
    });
    if (errors.length) throw new Error(errors.join("\n"));
    const ownerByFilename = new Map(batch.map(({ filename, ownerId }) => [filename, ownerId]));
    for (const record of execution) {
      const byOwner = Map.groupBy(record.scope.paths, (filename) => ownerByFilename.get(filename));
      for (const [owner, paths] of byOwner) records.push({ ...record, owner, scope: { ...record.scope, paths } });
    }
    abortIfRequested(signal);
    const parsed = results.flatMap((result) => result.messages.filter((message) => message.fatal));
    if (parsed.length) {
      const message = parsed.map((entry) => entry.message).join("\n");
      throw new Error(`Vitest ESLint could not parse managed test files: ${message}`);
    }
    const ownerByAbsolutePath = new Map(batch.map(({ ownerId, filename }) => [path.resolve(root, filename), ownerId]));
    for (const result of results) {
      const ownerId = ownerByAbsolutePath.get(path.resolve(result.filePath));
      if (ownerId !== undefined) resultsByOwner.get(ownerId)?.set(path.resolve(result.filePath), result);
    }
  }

  for (const { ownerId, rules, files } of ownerPlans) {
    const results = files.map((filename) => resultsByOwner.get(ownerId)?.get(path.resolve(root, filename))).filter((entry) => entry !== undefined);
    diagnostics.push(...lintDiagnostics(results, { kind: "eslint", root, registry: lintMessageRegistry, ruleControls: rules })
      .filter((diagnostic) => isRuleEnabled(rules, diagnostic.ruleId, diagnostic.location?.file)));
    records.push(...vitestExecutions(files, rules, ownerId));
    observedByOwner.push({ owner: ownerId, status: "observed", files,
      suites: [...new Set(files.flatMap((filename) => suiteIdsByFile.get(filename) ?? []))].sort() });
  }
  const limitations = filesByOwner.size ? [
    "Vitest runner configuration is not loaded by static analysis; registered rule options come from MonoAtlas controls, and runner-config-dependent title policies remain bounded.",
  ] : legacyFilesByOwner.size
    ? ["Vitest files matching an existing explicit client/package lint scope are delegated to that single owner pass."]
    : ["No recognized Vitest files required a testing-system lint pass."];
  const legacyOwners = [...legacyFilesByOwner].map(([owner, files]) => ({ owner, status: "delegated", files: [...new Set(files)].sort(),
    suites: [...new Set(files.flatMap((filename) => suiteIdsByFile.get(filename) ?? []))].sort() }));
  return { diagnostics, records, limitations,
    capability: { status: observedByOwner.length ? "observed" : legacyOwners.length ? "delegated" : "unavailable",
      owners: [...observedByOwner, ...legacyOwners] } };
}

