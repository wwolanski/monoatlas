#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const repositoryRoot = path.resolve(scriptDirectory, "../..");
const defaults = {
  inventory: path.join(scriptDirectory, "analysis-parity-inventory.json"),
  sourceRoot: repositoryRoot,
  sourceKind: "auto",
  json: false,
};

function parseArguments(argv) {
  const options = { ...defaults };
  for (let index = 0; index < argv.length; index += 1) {
    const option = argv[index];
    if (option === "--help" || option === "-h") options.help = true;
    else if (option === "--json") options.json = true;
    else if (option === "--inventory" || option === "--source-root") {
      const value = argv[++index];
      assert.ok(value && !value.startsWith("--"), `${option} requires a path.`);
      options[option === "--inventory" ? "inventory" : "sourceRoot"] = path.resolve(value);
    } else if (option === "--source-kind") {
      const value = argv[++index];
      assert.ok(["auto", "src", "dist"].includes(value), "--source-kind accepts auto, src, or dist.");
      options.sourceKind = value;
    } else throw new Error(`Unknown argument: ${option}`);
  }
  return options;
}

function sorted(value) {
  if (Array.isArray(value)) return value.map(sorted);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sorted(value[key])]));
  }
  return value;
}

function same(actual, expected, label) {
  assert.deepEqual(sorted(actual), sorted(expected), `${label} differs from the frozen baseline inventory.`);
}

async function loadSource(sourceRoot, relative) {
  const filename = path.join(sourceRoot, relative);
  assert.ok(fs.existsSync(filename), `Missing baseline source: ${filename}`);
  return import(pathToFileURL(filename).href);
}

async function main() {
  const options = parseArguments(process.argv.slice(2));
  if (options.help) {
    process.stdout.write("Usage: node scripts/baselines/check-analysis-parity-inventory.mjs [--source-root <checkout>] [--source-kind auto|src|dist] [--inventory <file>] [--json]\n");
    return;
  }

  const inventory = JSON.parse(fs.readFileSync(options.inventory, "utf8"));
  assert.equal(inventory.schema, "monoatlas.analysis-parity-inventory/v1", "Unsupported inventory schema.");
  const commandIds = inventory.commands.map(({ id }) => id);
  const expectedCommands = ["check", "lint", "repo", "typecheck", "dead-code"];
  same(commandIds, expectedCommands, "Five public analysis commands");
  assert.equal(new Set(commandIds).size, commandIds.length, "Duplicate command in inventory.");

  const packageRoot = path.join(options.sourceRoot, "packages/analyzer");
  const distAvailable = fs.existsSync(path.join(packageRoot, "dist/features/analysis/application/command-selection.js")) &&
    fs.existsSync(path.join(packageRoot, "dist/features/analysis/application/stages.js"));
  const sourceKind = options.sourceKind === "auto" ? (distAvailable ? "dist" : "src") : options.sourceKind;
  const moduleRoot = path.join(packageRoot, sourceKind === "dist" ? "dist" : "src");
  const [selection, stages] = await Promise.all([
    loadSource(options.sourceRoot, path.relative(options.sourceRoot, path.join(moduleRoot, "features/analysis/application/command-selection.js"))),
    loadSource(options.sourceRoot, path.relative(options.sourceRoot, path.join(moduleRoot, "features/analysis/application/stages.js"))),
  ]);

  const currentStages = stages.analysisStages.map(({ id, commands, tool }) => ({ id, commands, ...(tool ? { tool } : {}) }));
  same(currentStages, inventory.stages, "Analysis stage declaration");
  const stageCommands = [...new Set(currentStages.flatMap(({ commands }) => commands))].sort();
  same(stageCommands, [...commandIds].sort(), "Command coverage by declared stages");

  for (const testCase of inventory.selectionCases) {
    assert.ok(commandIds.includes(testCase.command), `${testCase.id} maps to an unknown command.`);
    const observed = {
      workspaceTools: [...selection.selectWorkspaceTools(testCase.command, testCase.args)].sort(),
      repositoryNative: selection.isRepositoryNativeCheckSelected(testCase.command, testCase.args),
      clientNative: (selection.isOwnerNativeCheckSelected ?? selection.isClientNativeCheckSelected)(testCase.command, testCase.args),
    };
    same(observed, {
      workspaceTools: [...testCase.workspaceTools].sort(),
      repositoryNative: testCase.repositoryNative,
      clientNative: testCase.clientNative,
    }, `Command selection ${testCase.id}`);
  }

  const caseIds = inventory.requiredCases.map(({ id }) => id);
  assert.equal(new Set(caseIds).size, caseIds.length, "Duplicate required case ID in inventory.");
  assert.ok(caseIds.length > 0, "The G0 case inventory must not be empty.");
  for (const workload of inventory.performanceWorkloads) {
    if (workload.commands) {
      same(workload.commands, commandIds, `Performance command coverage for ${workload.id}`);
    }
    if (workload.command) assert.ok(commandIds.includes(workload.command) || ["inspect", "context"].includes(workload.command),
      `Unknown performance command ${workload.command} in ${workload.id}.`);
  }

  const report = {
    schema: "monoatlas.analysis-parity-inventory-check/v1",
    baselineRevision: inventory.baseline.revision,
    sourceRoot: options.sourceRoot,
    sourceKind,
    commands: commandIds,
    selectionCases: inventory.selectionCases.length,
    stages: currentStages.map(({ id }) => id),
    requiredCases: caseIds,
    performanceWorkloads: inventory.performanceWorkloads.map(({ id }) => id),
    status: "matched",
  };
  if (options.json) process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  else process.stdout.write(`Matched ${report.commands.length} commands, ${report.stages.length} stages, ` +
    `${report.selectionCases} selector cases, and ${caseIds.length} required G0 cases against ${inventory.baseline.revision}.\n`);
}

main().catch((error) => {
  process.stderr.write(`${error.stack || error}\n`);
  process.exitCode = 1;
});
