import fs from "node:fs";
import path from "node:path";

import { ESLint } from "eslint";
import { minimatch } from "minimatch";

import { getRuleControl, isRuleEnabled, isRuleExcepted } from "#src/domain/rules/rule-controls.js";
import { lintMessageRegistry } from "#src/domain/rules/registry/index.js";
import { findVerifiedVitestAssertionHelpers } from "#src/infrastructure/eslint/testing-assertion-helpers.js";
import { vitestMessages } from "#src/domain/rules/registry/vitest/index.js";
import { createVitestEslintConfigs, createTestingSystemVitestEslintConfig } from "#src/infrastructure/eslint/vitest-eslint-config.js";
import { lintDiagnostics } from "#src/infrastructure/eslint/lint-diagnostics.js";
import { testingSuiteRunner } from "#src/infrastructure/repository/testing-system-inventory.js";

function rulesFor(config, ownerId) {
  const appId = ownerId?.startsWith("application:") ? ownerId.slice("application:".length) : null;
  const app = appId ? config.model.applications.find((entry) => entry.id === appId) : null;
  return { ...config.tooling.rules, ...(app?.rules ?? {}) };
}

function legacyVitestPlans(config) {
  const testing = config.testing ?? {};
  return createVitestEslintConfigs({ paths: config.paths ?? {}, testing, ruleControls: {} });
}

function legacyCovers(filename, configs) {
  return configs.some((entry) => entry.files.some((pattern) => minimatch(filename, pattern, { dot: true })) &&
    !(entry.ignores ?? []).some((pattern) => minimatch(filename, pattern, { dot: true })));
}

function testingSystemDeclaration(config) {
  return config.testingSystem ?? config.model?.testingSystem ?? null;
}

function declaredVitestSuiteForFile(file, system) {
  const matching = system.suites.filter((suite) => suite.owner === file.owner &&
    suite.files.include.some((pattern) => minimatch(file.path, pattern, { dot: true })) &&
    !suite.files.exclude.some((pattern) => minimatch(file.path, pattern, { dot: true })));
  return matching.length === 1 && testingSuiteRunner(matching[0]) === "vitest" ? matching[0] : null;
}

function vitestExecutions(files, rules) {
  return files.flatMap((filename) => Object.values(vitestMessages).flatMap((definition) => {
    const control = getRuleControl(rules, definition.code);
    if (!control.enabled || isRuleExcepted(rules, definition.code, filename)) return [];
    return definition.executors.filter((executor) => executor.provider === "@vitest/eslint-plugin")
      .map((executor) => ({ executor: { provider: executor.provider, integration: executor.integration, rule: executor.rule },
        ruleId: definition.code, status: "completed", scope: { kind: "file", paths: [filename], coverage: "observed",
          description: `Vitest's registered ESLint rule analyzed ${filename}.` } }));
  }));
}

/** Run only the declared Vitest AST quality rules; this does not start Vitest. */
export async function runTestingSystemVitestQuality({ root, config, inventory, standalone = false }) {
  const declaredSystem = testingSystemDeclaration(config);
  const legacyConfigs = declaredSystem ? [] : legacyVitestPlans(config);
  const filesByOwner = new Map();
  const legacyFilesByOwner = new Map();
  const suiteIdsByFile = new Map();
  for (const file of inventory?.files ?? []) {
    if (!["javascript", "typescript"].includes(file.language)) continue;
    const selectedVitestSuite = declaredSystem ? declaredVitestSuiteForFile(file, declaredSystem) : null;
    if (declaredSystem
      ? !(file.executable || file.candidate) || !selectedVitestSuite
      : !file.executable || file.runner !== "vitest") continue;
    suiteIdsByFile.set(file.path, declaredSystem ? [selectedVitestSuite.id] : file.assignedSuites ?? []);
    if (!declaredSystem && !standalone && legacyCovers(file.path, legacyConfigs)) {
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
  for (const [ownerId, relativeFiles] of filesByOwner) {
    const rules = rulesFor(config, ownerId);
    const files = [...new Set(relativeFiles)].sort();
    const configEntries = files.map((filename) => {
      let source = "";
      try {
        source = fs.readFileSync(path.resolve(root, filename), "utf8");
      } catch {
        // ESLint reports unreadable files through its normal file result.
      }
      const assertFunctionNames = findVerifiedVitestAssertionHelpers({ root, file: filename, source });
      return createTestingSystemVitestEslintConfig({ files: [filename], ruleControls: rules, root, assertFunctionNames });
    }).filter(Boolean);
    if (!configEntries.length) continue;
    const eslint = new ESLint({ cwd: root, overrideConfigFile: true, overrideConfig: configEntries, allowInlineConfig: false });
    const results = await eslint.lintFiles(files.map((filename) => path.resolve(root, filename)));
    const parsed = results.flatMap((result) => result.messages.filter((message) => message.fatal));
    if (parsed.length) {
      const message = parsed.map((entry) => entry.message).join("\n");
      throw new Error(`Vitest ESLint could not parse managed test files: ${message}`);
    }
    diagnostics.push(...lintDiagnostics(results, { kind: "eslint", root, registry: lintMessageRegistry, ruleControls: rules })
      .filter((diagnostic) => isRuleEnabled(rules, diagnostic.ruleId, diagnostic.location?.file)));
    records.push(...vitestExecutions(files, rules));
    observedByOwner.push({ owner: ownerId, status: "observed", files,
      suites: [...new Set(files.flatMap((filename) => suiteIdsByFile.get(filename) ?? []))].sort() });
  }
  const limitations = filesByOwner.size ? [
    "Vitest runner configuration is not loaded by static analysis; registered rule options come from RepoAtlas controls, and runner-config-dependent title policies remain bounded.",
  ] : legacyFilesByOwner.size
    ? ["Vitest files matching an existing explicit client/package ESLint scope are delegated to that single owner ESLint pass."]
    : ["No recognized Vitest files required a testing-system ESLint pass."];
  const legacyOwners = [...legacyFilesByOwner].map(([owner, files]) => ({ owner, status: "delegated", files: [...new Set(files)].sort(),
    suites: [...new Set(files.flatMap((filename) => suiteIdsByFile.get(filename) ?? []))].sort() }));
  return { diagnostics, records, limitations,
    capability: { status: observedByOwner.length ? "observed" : legacyOwners.length ? "delegated" : "unavailable",
      owners: [...observedByOwner, ...legacyOwners] } };
}

