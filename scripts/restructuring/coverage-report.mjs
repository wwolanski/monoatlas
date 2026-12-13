import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const coverage = path.join(repository, "coverage/analyzer");
const destination = path.join(repository, "tmp/restructuring/coverage");
const summary = JSON.parse(fs.readFileSync(path.join(coverage, "coverage-summary.json"), "utf8"));
const details = JSON.parse(fs.readFileSync(path.join(coverage, "coverage-final.json"), "utf8"));
const relative = (file) => path.relative(repository, file).split(path.sep).join("/");
const transactionFiles = new Set([
  "features/changes/application/execute-change-plan.js",
  "features/changes/application/change-execution-policy.js",
  "features/changes/infrastructure/adapters/out/workspace/change-execution.js",
  "features/changes/infrastructure/adapters/out/workspace/change-execution-lock.js",
  "features/changes/infrastructure/adapters/out/workspace/change-journal.js",
  "features/repository/infrastructure/adapters/out/safe-write.js",
]);
const files = Object.fromEntries(Object.entries(summary).filter(([file]) => file !== "total")
  .map(([file, metrics]) => [relative(file), metrics]).sort(([left], [right]) => left.localeCompare(right)));
const sourceRoot = "packages/analyzer/src";
const sources = fs.readdirSync(path.join(repository, sourceRoot), { recursive: true })
  .filter((file) => /\.m?[jt]s$/.test(file) && !/\.d\.m?ts$/.test(file)).map((file) => `${sourceRoot}/${file.split(path.sep).join("/")}`);
if (sources.length !== Object.keys(files).length || sources.some((file) => !Object.hasOwn(files, file))) {
  throw new Error("Coverage must contain every executable analyzer source and no other files. Check coverage include/exclude before recording evidence.");
}
const transactions = Object.fromEntries(Object.entries(details)
  .filter(([file]) => transactionFiles.has(relative(file).replace("packages/analyzer/src/", "")))
  .map(([file, data]) => [relative(file), {
    uncoveredBranches: Object.entries(data.b).filter(([, counts]) => counts.includes(0)).map(([id, counts]) => ({
      line: data.branchMap[id].loc.start.line,
      type: data.branchMap[id].type,
      missedPaths: counts.filter((count) => count === 0).length,
      totalPaths: counts.length,
    })),
  }]).sort(([left], [right]) => left.localeCompare(right)));

fs.mkdirSync(destination, { recursive: true });
fs.writeFileSync(path.join(destination, "coverage-summary.json"), `${JSON.stringify({
  methodology: {
    command: "npm run test:coverage:analyzer",
    provider: "v8",
    scope: "All packages/analyzer/src/**/*.{js,mjs,ts,mts}, including unimported files; packages project includes analyzer, CLI and structural tests.",
    limitations: "Child-process coverage is not collected. JSON catalog data and .d.ts declarations are outside the executable source denominator.",
  },
  total: summary.total,
  files,
}, null, 2)}\n`);
fs.writeFileSync(path.join(destination, "transaction-branches.json"), `${JSON.stringify({
  methodology: "Uncovered V8 branch paths from coverage-final.json. Child-process coverage is not collected.",
  files: transactions,
}, null, 2)}\n`);
console.log(`Recorded coverage for ${Object.keys(files).length} source files and branch gaps in ${Object.keys(transactions).length} transaction modules.`);
