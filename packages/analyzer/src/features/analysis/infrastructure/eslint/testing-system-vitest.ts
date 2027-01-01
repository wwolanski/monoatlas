import fs from "node:fs";
import path from "node:path";

import { Minimatch } from "minimatch";

import type { VitestQualityInput, VitestQualityResult } from "#src/features/analysis/application/ports/out/types/vitest-quality-port.js";
import type { ExecutionRecord } from "#src/features/analysis/domain/execution-evidence.types.js";
import { lintDiagnostics } from "#src/features/analysis/infrastructure/eslint/lint-diagnostics.js";
import type { FileResult } from "#src/features/analysis/infrastructure/eslint/lint-diagnostics.types.js";
import type { lintOwnerFiles } from "#src/features/analysis/infrastructure/eslint/oxlint-runner.js";
import { lintNativeVitestFiles } from "#src/features/analysis/infrastructure/eslint/oxlint-vitest-runner.js";
import { createVitestAssertionHelperCache, findVerifiedVitestAssertionHelpers } from "#src/features/analysis/infrastructure/eslint/testing-assertion-helpers.js";
import { createVitestEslintConfigs, createTestingSystemVitestEslintConfig, nativeVitestRulePlans } from "#src/features/analysis/infrastructure/eslint/vitest-eslint-config.js";
import { managedVitestSuiteIds, matchesTestingSuiteFile, resolveTestingExecutionPolicyRuleIds, resolveVitestPolicy } from "#src/features/architecture/index.js";
import type { TestingSystemDeclaration } from "#src/features/architecture/index.js";
import { testingSuiteRunner } from "#src/features/repository/typescript.js";
import { getRuleControl, isRuleEnabled, isRuleExcepted } from "#src/features/rules/controls.js";
import { lintMessageRegistry, vitestMessages } from "#src/features/rules/index.js";

type TestConfig = VitestQualityInput["config"];
type TestFile = NonNullable<NonNullable<VitestQualityInput["inventory"]>["files"]>[number];
type Matcher = { include: Minimatch[]; exclude: Minimatch[] };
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

function matchingDeclaredSuites(file: TestFile, system: TestingSystemDeclaration) {
  return system.suites.filter((suite) => suite.owner === file.owner && matchesTestingSuiteFile(suite, file.path));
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

type VitestDiagnostic = ReturnType<typeof lintDiagnostics>[number];

function nativeDiagnostic(diagnostic: VitestDiagnostic) {
  const evidence = diagnostic.evidence;
  return evidence !== null && typeof evidence === "object" && "logicalExecutor" in evidence &&
    evidence.logicalExecutor !== null && typeof evidence.logicalExecutor === "object" &&
    "integration" in evidence.logicalExecutor && evidence.logicalExecutor.integration === "native";
}

export function deduplicateVitestDiagnostics(values: readonly { owner: string; diagnostic: VitestDiagnostic }[]): { owner: string; diagnostic: VitestDiagnostic }[] {
  const result: { owner: string; diagnostic: VitestDiagnostic }[] = [];
  const byPosition = new Map<string, number[]>();
  for (const entry of values) {
    const { owner, diagnostic } = entry;
    const location = diagnostic.location;
    const key = typeof location?.file === "string" && typeof location.line === "number" && typeof location.column === "number" &&
      typeof location.endLine === "number" && typeof location.endColumn === "number"
      ? `${owner}\u0000${diagnostic.ruleId}\u0000${location.file}\u0000${location.line}\u0000${location.column}\u0000${location.endLine}\u0000${location.endColumn}` : null;
    if (!key) {
      result.push(entry);
      continue;
    }
    const priorIndexes = byPosition.get(key) ?? [];
    const priorIndex = priorIndexes.find((index) => nativeDiagnostic(result[index].diagnostic) !== nativeDiagnostic(diagnostic));
    if (priorIndex === undefined) {
      priorIndexes.push(result.length);
      byPosition.set(key, priorIndexes);
      result.push(entry);
      continue;
    }
    if (nativeDiagnostic(diagnostic)) result[priorIndex] = entry;
  }
  return result;
}

function isTypeScriptTestFile(filename: string) {
  return /\.(?:[cm]?ts|tsx)$/iu.test(filename);
}

function classifyVitestFile(file: TestFile, declaredSystem: TestingSystemDeclaration | null, legacyMatchers: Matcher[], standalone: boolean) {
  if (!file.owner || !file.language || !["javascript", "typescript"].includes(file.language)) return null;
  const matching = declaredSystem ? matchingDeclaredSuites(file, declaredSystem) : [];
  const selectedSuite = matching.length === 1 && testingSuiteRunner(matching[0]) === "vitest" ? matching[0] : null;
  const recognized = declaredSystem
    ? Boolean((file.executable || file.candidate) && selectedSuite)
    : file.executable && file.runner === "vitest";
  if (!recognized) return null;
  return {
    suiteIds: selectedSuite ? [selectedSuite.id] : file.assignedSuites ?? [],
    legacy: !declaredSystem && !standalone && legacyCovers(file.path, legacyMatchers),
  };
}

/** Run only the declared Vitest AST quality rules; this does not start Vitest. */
export async function evaluateVitestSuites(lintOwner: typeof lintOwnerFiles, { root, config, inventory, standalone = false, signal }: VitestQualityInput): Promise<VitestQualityResult> {
  const declaredSystem = testingSystemDeclaration(config);
  const vitestPolicy = resolveVitestPolicy(declaredSystem);
  const managedSuiteIds = new Set(declaredSystem ? managedVitestSuiteIds(declaredSystem) : []);
  const legacyConfigs = declaredSystem ? [] : legacyVitestPlans(config);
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
    const classification = classifyVitestFile(file, declaredSystem, legacyMatchers, standalone);
    if (!classification || !file.owner) continue;
    suiteIdsByFile.set(file.path, classification.suiteIds);
    if (classification.legacy) {
      const ownerFiles = legacyFilesByOwner.get(file.owner) ?? [];
      ownerFiles.push(file.path);
      legacyFilesByOwner.set(file.owner, ownerFiles);
      continue;
    }
    const ownerFiles = filesByOwner.get(file.owner) ?? [];
    ownerFiles.push(file.path);
    filesByOwner.set(file.owner, ownerFiles);
  }

  const diagnostics: { owner: string; diagnostic: VitestDiagnostic }[] = [];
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
    const executionPolicyActive = !!declaredSystem && files.some((filename) => suiteIdsByFile.get(filename)?.some((suiteId) =>
      resolveTestingExecutionPolicyRuleIds(declaredSystem, suiteId).some((ruleId) => ruleId.startsWith("VITEST-"))));
    ownerPlans.push({ ownerId, rules, files, configEntries,
      nativeRules: vitestPolicy || executionPolicyActive ? nativeVitestRulePlans(rules) : [] });
  }

  const lintFiles = ownerPlans.flatMap(({ ownerId, configEntries }) =>
    configEntries.map((entry) => ({ ownerId, ...entry })))
    .filter(({ config }) => config);
  const resultsByOwner = new Map(ownerPlans.map(({ ownerId }) => [ownerId, new Map<string, FileResult>()]));
  const nativeRulesByOwner = new Map(ownerPlans.map(({ ownerId, nativeRules }) => [ownerId, nativeRules]));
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
      const ownerId = ownerByAbsolutePath.get(path.resolve(root, result.filePath));
      if (ownerId !== undefined) resultsByOwner.get(ownerId)?.set(path.resolve(root, result.filePath), result);
    }

    const nativeFiles = new Map<string, { owner: string; rules: ReturnType<typeof nativeVitestRulePlans> }>();
    for (const { filename, ownerId, ruleControls } of batch) {
      if (!suiteIdsByFile.get(filename)?.some((suiteId) => managedSuiteIds.has(suiteId))) continue;
      const suiteIds = suiteIdsByFile.get(filename) ?? [];
      const executionPolicyRules = new Set(suiteIds.flatMap((suiteId) => declaredSystem
        ? resolveTestingExecutionPolicyRuleIds(declaredSystem, suiteId) : []));
      const selectedRules = (nativeRulesByOwner.get(ownerId) ?? []).filter((rule) =>
        (!rule.typescriptOnly || isTypeScriptTestFile(filename)) && isRuleEnabled(ruleControls, rule.code, filename) &&
        (executionPolicyRules.has(rule.code) || rule.code !== "VITEST-040" && vitestPolicy !== null &&
          suiteIds.some((suiteId) => managedSuiteIds.has(suiteId))));
      if (selectedRules.length) nativeFiles.set(filename, { owner: ownerId, rules: selectedRules });
    }
    if (nativeFiles.size) {
      abortIfRequested(signal);
      const native = await lintNativeVitestFiles({ root, files: nativeFiles, signal });
      records.push(...native.execution);
      for (const result of native.results) {
        const absolute = path.resolve(root, result.filePath);
        const ownerId = ownerByAbsolutePath.get(absolute);
        if (ownerId === undefined) continue;
        const existing = resultsByOwner.get(ownerId)?.get(absolute);
        if (existing) existing.messages.push(...result.messages);
        else resultsByOwner.get(ownerId)?.set(absolute, result);
      }
    }
  }

  for (const { ownerId, rules, files } of ownerPlans) {
    const results = files.map((filename) => resultsByOwner.get(ownerId)?.get(path.resolve(root, filename))).filter((entry) => entry !== undefined);
    diagnostics.push(...lintDiagnostics(results, { kind: "eslint", root, registry: lintMessageRegistry, ruleControls: rules })
      .filter((diagnostic) => isRuleEnabled(rules, diagnostic.ruleId, diagnostic.location?.file))
      .map((diagnostic) => ({ owner: ownerId, diagnostic })));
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
  return { diagnostics: deduplicateVitestDiagnostics(diagnostics).map(({ diagnostic }) => diagnostic), records, limitations,
    capability: { status: observedByOwner.length ? "observed" : legacyOwners.length ? "delegated" : "unavailable",
      owners: [...observedByOwner, ...legacyOwners] } };
}

