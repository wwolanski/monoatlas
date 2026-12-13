import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { lintMessageRegistry, validateRuleRegistry } from "@monoatlas/analyzer/registry";
import { validatePolicyEffectRegistry } from "@monoatlas/analyzer/architecture";

const scriptPath = fileURLToPath(import.meta.url);
const projectRoot = path.resolve(path.dirname(scriptPath), "..");

function filesBelow(directory, pattern) {
  if (!fs.existsSync(directory)) return [];

  const files = [];
  const visit = (currentDirectory) => {
    for (const entry of fs.readdirSync(currentDirectory, {
      withFileTypes: true,
    })) {
      const entryPath = path.join(currentDirectory, entry.name);
      if (entry.isDirectory()) visit(entryPath);
      if (entry.isFile() && pattern.test(entry.name) && !entry.name.endsWith(".d.ts")) {
        files.push(
          path.relative(directory, entryPath).split(path.sep).join("/"),
        );
      }
    }
  };

  visit(directory);
  return files.sort();
}

export function getRegistryCoverage(root = projectRoot) {
  const sourceFiles = filesBelow(path.join(root, "packages/analyzer/src/features/rules/domain/registry"), /\.[jt]s$/);
  const testFiles = filesBelow(path.join(root, "packages/analyzer/tests/src/features/rules/domain/registry"), /\.test\.[jt]s$/);
  const moduleName = (file) => file.replace(/\.[jt]s$/, "");
  const expectedTestFiles = sourceFiles.map((file) => file.replace(/(\.[jt]s)$/, ".unit.test$1"));
  const testFileSet = new Set(testFiles.map(moduleName));
  const expectedTestFileSet = new Set(expectedTestFiles.map(moduleName));
  const missing = expectedTestFiles.filter((file) => !testFileSet.has(moduleName(file)));
  const orphan = testFiles.filter((file) => !expectedTestFileSet.has(moduleName(file)));
  const covered = sourceFiles.length - missing.length;

  return {
    sourceFiles,
    testFiles,
    expectedTestFiles,
    missing,
    orphan,
    covered,
    total: sourceFiles.length,
    percentage: sourceFiles.length === 0 ? 100 : (covered / sourceFiles.length) * 100,
  };
}

function printFiles(label, files) {
  if (files.length === 0) return;

  console.error(`${label}:`);
  for (const file of files) console.error(`  - ${file}`);
}

export function getRegistryContractIssues(registry = lintMessageRegistry, catalog) {
  const issues = [];
  try {
    validateRuleRegistry(registry);
  } catch (error) {
    issues.push(`Rule contract: ${error.message}`);
  }
  try {
    validatePolicyEffectRegistry(catalog, registry);
  } catch (error) {
    issues.push(`Policy references: ${error.message}`);
  }
  return issues;
}

export function runRegistryCoverageCheck(root = projectRoot) {
  const report = getRegistryCoverage(root);
  report.contractIssues = getRegistryContractIssues();
  const isComplete = report.missing.length === 0 && report.orphan.length === 0 && report.contractIssues.length === 0;

  if (isComplete) {
    console.log(
      `Registry test-file coverage: ${report.percentage}% (${report.covered}/${report.total} modules).`,
    );
    console.log("Registry contracts and bidirectional policy references: complete. Test-file presence does not prove semantic atomicity or behavioral coverage; review and execution tests remain required.");
    return report;
  }

  console.error(
    `Registry test-file coverage: ${report.percentage}% (${report.covered}/${report.total} modules).`,
  );
  printFiles("Missing registry tests", report.missing);
  printFiles("Orphan registry tests", report.orphan);
  printFiles("Incomplete registry contracts", report.contractIssues);
  return report;
}

if (path.resolve(process.argv[1] ?? "") === scriptPath) {
  const report = runRegistryCoverageCheck();
  if (report.missing.length > 0 || report.orphan.length > 0 || report.contractIssues.length > 0) {
    process.exitCode = 1;
  }
}
