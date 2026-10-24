import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(import.meta.url);
const repository = fileURLToPath(new URL("../../", import.meta.url));
const m0Destination = path.join(repository, "docs/vision/implementation/analyzer/analyzer-m0/measurements.json");
const m6Destination = path.join(repository, "docs/vision/implementation/analyzer/analyzer-m6/measurements.json");
const entrypoints = ["", "/architecture", "/config", "/core", "/eslint", "/extension", "/providers", "/registry", "/workspace", "/eslint/config"];
const mib = (bytes) => Math.round(bytes / 1024 / 1024 * 100) / 100;
const milliseconds = (value) => Math.round(value * 100) / 100;
const digest = (value) => createHash("sha256").update(value).digest("hex");

async function sample(kind, argument, root) {
  process.chdir(root);
  const started = performance.now();
  const module = await import(kind === "import" ? `@repoatlas/analyzer${argument}` : "@repoatlas/analyzer");
  const imported = performance.now();
  let outcome = {};
  if (kind === "analysis") {
    const result = await module.analyzeRepository({ root, command: "repo" });
    if (!result.ok || result.diagnostics.length || result.errors.length) {
      throw new Error(`Benchmark fixture did not pass: ${JSON.stringify({ errors: result.errors, diagnostics: result.diagnostics })}`);
    }
    outcome = { ok: result.ok, diagnostics: result.diagnostics.length,
      executions: result.execution.records.map(({ executor, status }) => ({ executor, status })) };
  }
  return { importMs: milliseconds(imported - started), analysisMs: milliseconds(performance.now() - imported),
    totalMs: milliseconds(performance.now() - started), rssMiB: mib(process.memoryUsage().rss),
    peakRssMiB: Math.round(process.resourceUsage().maxRSS / 1024 * 100) / 100, ...outcome };
}

async function fixture(root, features, filesPerFeature) {
  const { materializeRepositoryConfig } = await import("@repoatlas/analyzer/architecture");
  fs.mkdirSync(path.join(root, ".repoatlas"), { recursive: true });
  const config = materializeRepositoryConfig({
    architecture: null,
    paths: { source: "src", features: "src/features", packages: null, tests: null, tsconfig: ".repoatlas/tsconfig.json" },
    tools: { eslint: { enabled: false }, typecheck: { enabled: false }, knip: { enabled: false } },
    // This synthetic filesystem fixture has no installed application runtime.
    rules: { "DEPS-007": false },
  });
  fs.writeFileSync(path.join(root, ".repoatlas/config.yaml"), `${JSON.stringify(config, null, 2)}\n`);
  const tsconfig = `${JSON.stringify({ compilerOptions: { allowJs: true, checkJs: false, noEmit: true, skipLibCheck: true, types: [] }, include: ["../src/**/*.js"] }, null, 2)}\n`;
  fs.writeFileSync(path.join(root, ".repoatlas/tsconfig.json"), tsconfig);
  fs.writeFileSync(path.join(root, "package.json"), '{"private":true,"type":"module"}\n');
  const hash = createHash("sha256");
  let bytes = 0;
  for (let feature = 0; feature < features; feature += 1) {
    const directory = path.join(root, "src/features", `feature-${feature}`);
    fs.mkdirSync(directory, { recursive: true });
    for (let index = 0; index < filesPerFeature; index += 1) {
      const name = index === 0 ? "index.js" : `value-${index}.js`;
      const content = index === 0 ? 'export { value } from "./value-1.js";\n'
        : `export const value = ${index};\n`;
      const relative = path.relative(root, path.join(directory, name)).split(path.sep).join("/");
      fs.writeFileSync(path.join(directory, name), content);
      hash.update(relative).update("\0").update(content).update("\0");
      bytes += Buffer.byteLength(content);
    }
  }
  return { features, filesPerFeature, sourceFiles: features * filesPerFeature, sourceBytes: bytes,
    sourceSha256: hash.digest("hex"), configurationSha256: digest(JSON.stringify(config)), tsconfigSha256: digest(tsconfig) };
}

function statistics(samples) {
  return Object.fromEntries(["importMs", "analysisMs", "totalMs", "rssMiB", "peakRssMiB"].map((field) => {
    const sorted = samples.map((item) => item[field]).sort((left, right) => left - right);
    const middle = Math.floor(sorted.length / 2);
    const median = sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
    return [field, { median: milliseconds(median), min: sorted[0], max: sorted.at(-1) }];
  }));
}

function repetitions(kind, argument, root, runs) {
  const samples = [];
  for (let index = 0; index < runs; index += 1) {
    const child = spawnSync(process.execPath, [script, "--sample", kind, argument, root], {
      cwd: repository, encoding: "utf8", timeout: 120_000, maxBuffer: 4 * 1024 * 1024,
    });
    if (child.error || child.status !== 0) throw new Error(child.error?.message ?? child.stderr);
    samples.push(JSON.parse(child.stdout));
  }
  return { samples, statistics: statistics(samples) };
}

async function benchmark(runs) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-m0-benchmark-"));
  try {
    const importsRoot = path.join(scratch, "imports");
    const { seedWorkspace } = await import("@repoatlas/analyzer/workspace");
    fs.mkdirSync(importsRoot);
    seedWorkspace(importsRoot, { selection: { starters: false } });
    const imports = entrypoints.map((entry) => ({ entrypoint: `@repoatlas/analyzer${entry}`,
      conditions: "Node default/import", ...repetitions("import", entry, importsRoot, runs) }));
    const analysis = [];
    for (const [name, features, filesPerFeature] of [["small", 10, 10], ["large", 100, 20]]) {
      const root = path.join(scratch, name);
      const dataset = await fixture(root, features, filesPerFeature);
      analysis.push({ name, dataset, command: "repo", ...repetitions("analysis", "repo", root, runs) });
    }
    return {
      apiVersion: "repoatlas.restructuring-benchmark/v1",
      sourceRevision: execFileSync("git", ["rev-parse", "HEAD"], { cwd: repository, encoding: "utf8" }).trim(),
      node: process.version, platform: process.platform, architecture: process.arch,
      cpu: os.cpus()[0]?.model, runs,
      methodology: {
        process: "One fresh Node process per sample; no time threshold in tests; OS filesystem caches are not flushed.",
        timing: "Import time and analysis time are separate. totalMs excludes OS process creation and fixture generation.",
        memory: "rssMiB is the sample process RSS after completion; peakRssMiB is that process maximum RSS, not a sum of subprocess memory.",
        analysis: "Synthetic JavaScript repositories: native repo checks and the type-locality worker. ESLint, typecheck, Knip and DEPS-007 are explicitly disabled; no consumer dependencies are installed. Not a full React check throughput benchmark.",
        fixtures: "Deterministic paths/content/configuration; generated under a new temporary root, removed after measurement.",
      },
      imports, analysis,
    };
  } finally { fs.rmSync(scratch, { recursive: true, force: true }); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === script) {
  if (process.argv[2] === "--sample") {
    if (process.argv.length !== 6 || !["import", "analysis"].includes(process.argv[3])) throw new Error("Invalid internal sample arguments.");
    console.log(JSON.stringify(await sample(process.argv[3], process.argv[4], process.argv[5])));
  } else {
    const args = process.argv.slice(2);
    const write = args.includes("--write");
    const m6 = args.includes("--m6");
    const runArguments = args.filter((argument) => !["--write", "--m6"].includes(argument));
    if (runArguments.length && (runArguments.length !== 2 || runArguments[0] !== "--runs")) throw new Error("Use [--m6] [--write] [--runs N]. Without --write the benchmark prints JSON and does not update a measurement file.");
    const runs = runArguments.length ? Number(runArguments[1]) : 5;
    if (!Number.isInteger(runs) || runs < 1 || runs > 20) throw new Error("runs must be an integer between 1 and 20.");
    const result = await benchmark(runs);
    if (write) {
      const destination = m6 ? m6Destination : m0Destination;
      fs.mkdirSync(path.dirname(destination), { recursive: true });
      fs.writeFileSync(destination, `${JSON.stringify(result, null, 2)}\n`);
      console.log(`Recorded ${runs} fresh-process samples for each of ${result.imports.length} imports and ${result.analysis.length} analysis datasets in ${path.relative(repository, destination)}.`);
    } else console.log(JSON.stringify(result, null, 2));
  }
}
