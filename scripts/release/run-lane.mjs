import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { resolvePackageManager } from "../acceptance/package-manager.mjs";
import { inputEvidence } from "./input-evidence.mjs";
import { assertIsolatedTemporaryRoot } from "../acceptance/isolated-scratch.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const args = process.argv.slice(2);
const major = Number(process.versions.node.split(".")[0]);
const osName = { linux: "linux", darwin: "macos", win32: "windows" }[process.platform];
const laneId = `${osName}-node${major}`;
const allowed = ["linux-node24", "linux-node26", "macos-node24", "windows-node24"];
if (!allowed.includes(laneId) || args.length !== 2 || args[0] !== "--output") {
  throw new Error("Usage: node scripts/release/run-lane.mjs --output receipt.json (Linux Node 24/26 or macOS/Windows Node 24).");
}
const receiptPath = path.resolve(args[1]);
const directory = path.dirname(receiptPath);
fs.mkdirSync(directory, { recursive: true });
const inputs = inputEvidence(root);
const npm = resolvePackageManager("npm");
const candidateDirectory = path.join(directory, laneId + "-candidate");
fs.mkdirSync(candidateDirectory, { recursive: true });
const betaPath = path.join(directory, `${laneId}-beta.json`);
const evidence = { apiVersion: "monoatlas.r11-receipt/v1", laneApiVersion: "monoatlas.r11-lane/v1", kind: "ci-lane", laneId, status: "running",
  commit: inputs.commit, inputFingerprint: inputs.inputFingerprint, recordedAt: new Date().toISOString(),
  environment: { os: process.platform, arch: process.arch, runtime: process.version },
  scope: laneId === "linux-node24" ? "full-check-and-acceptance" : "workspace-and-beta-smoke",
  commands: [], artifacts: [] };

function writeReceipt() {
  evidence.result = evidence.status;
  evidence.laneResult = evidence.status;
  fs.writeFileSync(receiptPath, JSON.stringify(evidence, null, 2) + "\n");
}

async function command(script) {
  const logPath = path.join(directory, `${laneId}-${script.replaceAll(":", "-")}.log`);
  const log = fs.createWriteStream(logPath);
  const started = Date.now();
  evidence.activeCommand = { command: `npm run ${script}`, log: path.basename(logPath), startedAt: new Date(started).toISOString() };
  writeReceipt();
  const child = spawn(npm.executable, [...npm.args, "run", script], { cwd: root,
    env: { ...process.env, MONOATLAS_CANDIDATE_DIR: candidateDirectory, MONOATLAS_BETA_RECEIPT: betaPath,
      MONOATLAS_MONOREPO_ACCEPTANCE_RECEIPT: path.join(directory, `${laneId}-monorepo-changes.json`) }, stdio: ["ignore", "pipe", "pipe"] });
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => { log.write(chunk); process.stdout.write(chunk); });
  let exitCode;
  try {
    exitCode = await new Promise((resolve, reject) => { child.once("error", reject); child.once("close", resolve); });
  } finally {
    await new Promise((resolve) => log.end(resolve));
  }
  const bytes = fs.readFileSync(logPath);
  evidence.commands.push({ command: `npm run ${script}`, exitCode, elapsedMs: Date.now() - started,
    log: path.basename(logPath), sha256: createHash("sha256").update(bytes).digest("hex") });
  delete evidence.activeCommand;
  writeReceipt();
  if (exitCode !== 0) throw new Error(`${script} failed with exit code ${exitCode}`);
}

try {
  writeReceipt();
  assertIsolatedTemporaryRoot();
  await command("check:contract");
  await command("check:readiness");
  await command("check:distribution");
  await command("build:web");
  if (laneId === "linux-node24") {
    await command("check");
    await command("test:acceptance");
  } else {
    await command("test:acceptance:workspace-graph");
    await command("test:acceptance:beta");
  }
  const beta = JSON.parse(fs.readFileSync(betaPath, "utf8"));
  if (beta.status !== "passed" || beta.inputFingerprint !== inputs.inputFingerprint) throw new Error("Beta receipt does not attest these inputs.");
  const candidate = JSON.parse(fs.readFileSync(path.join(candidateDirectory, "distribution.json"), "utf8"));
  for (const artifact of candidate.artifacts) {
    if (!beta.artifacts.some(item => item.name === artifact.name && item.sha256 === artifact.sha256)) {
      throw new Error(`The beta consumer installed a different ${artifact.name} archive.`);
    }
  }
  evidence.artifacts = candidate.artifacts;
  evidence.declarationReports = candidate.reports;
  evidence.betaReceipt = { filename: path.basename(betaPath), sha256: createHash("sha256").update(fs.readFileSync(betaPath)).digest("hex") };
  if (inputEvidence(root).inputFingerprint !== inputs.inputFingerprint) throw new Error("Inputs changed during lane execution; repeat the lane.");
  evidence.status = "passed";
} catch (error) {
  evidence.status = "failed";
  evidence.failure = { message: error.message, stack: error.stack };
  process.exitCode = 1;
} finally {
  writeReceipt();
  console.log(`R11 ${laneId}: ${evidence.status}; receipt ${receiptPath}`);
}
