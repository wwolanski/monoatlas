import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptPath = fileURLToPath(import.meta.url);
const projectRoot = path.resolve(path.dirname(scriptPath), "..");

function filesBelow(directory, suffix) {
  if (!fs.existsSync(directory)) return [];

  const files = [];
  const visit = (currentDirectory) => {
    for (const entry of fs.readdirSync(currentDirectory, {
      withFileTypes: true,
    })) {
      const entryPath = path.join(currentDirectory, entry.name);
      if (entry.isDirectory()) visit(entryPath);
      if (entry.isFile() && entry.name.endsWith(suffix)) {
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
  const sourceFiles = filesBelow(path.join(root, "packages/analyzer/src/domain/rules/registry"), ".js");
  const testFiles = filesBelow(path.join(root, "packages/analyzer/tests/domain/rules/registry"), ".test.js");
  const expectedTestFiles = sourceFiles.map((file) =>
    file.replace(/\.js$/, ".test.js"),
  );
  const testFileSet = new Set(testFiles);
  const expectedTestFileSet = new Set(expectedTestFiles);
  const missing = expectedTestFiles.filter((file) => !testFileSet.has(file));
  const orphan = testFiles.filter((file) => !expectedTestFileSet.has(file));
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

export function runRegistryCoverageCheck(root = projectRoot) {
  const report = getRegistryCoverage(root);
  const isComplete = report.missing.length === 0 && report.orphan.length === 0;

  if (isComplete) {
    console.log(
      `Registry test-file coverage: ${report.percentage}% (${report.covered}/${report.total} modules).`,
    );
    return report;
  }

  console.error(
    `Registry test-file coverage: ${report.percentage}% (${report.covered}/${report.total} modules).`,
  );
  printFiles("Missing registry tests", report.missing);
  printFiles("Orphan registry tests", report.orphan);
  return report;
}

if (path.resolve(process.argv[1] ?? "") === scriptPath) {
  const report = runRegistryCoverageCheck();
  if (report.missing.length > 0 || report.orphan.length > 0) {
    process.exitCode = 1;
  }
}
