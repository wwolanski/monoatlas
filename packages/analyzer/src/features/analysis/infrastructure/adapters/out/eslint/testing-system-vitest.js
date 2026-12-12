import fs from "node:fs";
import path from "node:path";

import { Minimatch } from "minimatch";

import { lintDiagnostics } from "#src/features/analysis/infrastructure/adapters/out/eslint/lint-diagnostics.js";
import { lintOwnerFiles } from "#src/features/analysis/infrastructure/adapters/out/eslint/oxlint-runner.js";
import { createVitestAssertionHelperCache, findVerifiedVitestAssertionHelpers } from "#src/features/analysis/infrastructure/adapters/out/eslint/testing-assertion-helpers.js";
import { createVitestEslintConfigs, createTestingSystemVitestEslintConfig } from "#src/features/analysis/infrastructure/adapters/out/eslint/vitest-eslint-config.js";
import { testingSuiteRunner } from "#src/features/repository/infrastructure/adapters/out/testing-system-inventory.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";
import { vitestMessages } from "#src/features/rules/domain/registry/vitest/index.js";
import { getRuleControl, isRuleEnabled, isRuleExcepted } from "#src/features/rules/domain/rule-controls.js";

const FILES_PER_VITEST_LINT_BATCH = 96;

function rulesFor(config, ownerId) {
  const appId = ownerId?.startsWith("application:") ? ownerId.slice("application:".length) : null;
  const app = appId ? config.model.applications.find((entry) => entry.id === appId) : null;
  return { ...config.tooling.rules, ...(app?.rules ?? {}) };
}

function legacyVitestPlans(config) {
  const testing = config.testing ?? {};
  return createVitestEslintConfigs({ paths: config.paths ?? {}, testing, ruleControls: {} });
}

function compileGlobs(patterns, cache) {
  return patterns.map((pattern) => {
    if (!cache.has(pattern)) cache.set(pattern, new Minimatch(pattern, { dot: true }));
    return cache.get(pattern);
  });
}

function testingSystemDeclaration(config) {
  return config.testingSystem ?? config.model?.testingSystem ?? null;
}

function suiteMatchers(system) {
  const cache = new Map();
  const byOwner = new Map();
  for (const suite of system.suites) {
    const entry = { suite, include: compileGlobs(suite.files.include, cache), exclude: compileGlobs(suite.files.exclude, cache) };
    if (!byOwner.has(suite.owner)) byOwner.set(suite.owner, []);
    byOwner.get(suite.owner).push(entry);
  }
  return byOwner;
}

function matchingDeclaredSuites(file, byOwner) {
  return (byOwner.get(file.owner) ?? []).filter(({ include, exclude }) =>
    include.some((matcher) => matcher.match(file.path)) && !exclude.some((matcher) => matcher.match(file.path)))
    .map(({ suite }) => suite);
}

function legacyCovers(filename, compiledConfigs) {
  return compiledConfigs.some(({ include, exclude }) =>
    include.some((matcher) => matcher.match(filename)) && !exclude.some((matcher) => matcher.match(filename)));
}

function abortIfRequested(signal) {
  if (!signal?.aborted) return;
  const error = new Error("Vitest quality analysis was aborted.");
  error.name = "AbortError";
  throw error;
}

function vitestExecutions(files, rules, owner) {
  return files.flatMap((filename) => Object.values(vitestMessages).flatMap((definition) => {
    const control = getRuleControl(rules, definition.code);
    if (!control.enabled || isRuleExcepted(rules, definition.code, filename)) return [];
    return definition.executors.filter((executor) => executor.provider === "@vitest/eslint-plugin")
      .map((executor) => ({ executor: { provider: executor.provider, integration: executor.integration, rule: executor.rule },
        ruleId: definition.code, owner, status: "completed", scope: { kind: "file", paths: [filename], coverage: "observed",
          description: `Vitest's registered lint rule analyzed ${filename}.` } }));
  }));
}

/** Run only the declared Vitest AST quality rules; this does not start Vitest. */
export async function runTestingSystemVitestQuality({ root, config, inventory, standalone = false, signal } = {}) {
  const declaredSystem = testingSystemDeclaration(config);
  const legacyConfigs = declaredSystem ? [] : legacyVitestPlans(config);
  const declaredSuitesByOwner = declaredSystem ? suiteMatchers(declaredSystem) : new Map();
  const legacyGlobCache = new Map();
  const legacyMatchers = legacyConfigs.map((entry) => ({
    include: compileGlobs(entry.files, legacyGlobCache),
    exclude: compileGlobs(entry.ignores ?? [], legacyGlobCache),
  }));
  const helperCache = createVitestAssertionHelperCache();
  const filesByOwner = new Map();
  const legacyFilesByOwner = new Map();
  const suiteIdsByFile = new Map();
  for (const file of inventory?.files ?? []) {
    abortIfRequested(signal);
    if (!["javascript", "typescript"].includes(file.language)) continue;
    const matching = declaredSystem ? matchingDeclaredSuites(file, declaredSuitesByOwner) : [];
    const selectedVitestSuite = matching.length === 1 && testingSuiteRunner(matching[0]) === "vitest" ? matching[0] : null;
    if (declaredSystem
      ? !(file.executable || file.candidate) || !selectedVitestSuite
      : !file.executable || file.runner !== "vitest") continue;
    suiteIdsByFile.set(file.path, declaredSystem ? [selectedVitestSuite.id] : file.assignedSuites ?? []);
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
  const resultsByOwner = new Map(ownerPlans.map(({ ownerId }) => [ownerId, new Map()]));
  for (let start = 0; start < lintFiles.length; start += FILES_PER_VITEST_LINT_BATCH) {
    abortIfRequested(signal);
    const batch = lintFiles.slice(start, start + FILES_PER_VITEST_LINT_BATCH);
    const { results, execution, errors } = await lintOwnerFiles({
      root, files: batch.map(({ filename }) => filename), config: batch.map(({ config }) => config),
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
      resultsByOwner.get(ownerId)?.set(path.resolve(result.filePath), result);
    }
  }

  for (const { ownerId, rules, files } of ownerPlans) {
    const results = files.map((filename) => resultsByOwner.get(ownerId).get(path.resolve(root, filename))).filter(Boolean);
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

