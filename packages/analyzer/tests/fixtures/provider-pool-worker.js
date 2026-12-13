import { spawn } from "node:child_process";
import fs from "node:fs";
import process from "node:process";

process.on("message", async ({ type, id, context = {}, version, runId, workId, attempt, inputDigest } = {}) => {
  if (type !== "run") return;
  const value = context.value ?? id;
  appendEvent(context.eventLog, `start:${value}`);

  if (context.behavior === "lost") process.kill(process.pid, "SIGKILL");
  if (context.behavior === "disconnect") {
    process.disconnect();
    setInterval(() => {}, 1_000);
    return;
  }
  if (["ignore", "contradiction"].includes(context.behavior)) process.on("SIGTERM", () => {});
  if (context.behavior === "crash") process.exit(27);
  if (context.behavior === "oom") {
    process.stderr.write("FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory\n", () => process.exit(134));
    return;
  }
  if (context.behavior === "flood-crash") {
    process.stderr.write("x".repeat(200 * 1024), () => process.exit(28));
    return;
  }
  if (context.behavior === "descendant") {
    const marker = context.marker;
    const source = `setTimeout(() => require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'orphan'), 350);`;
    spawn(process.execPath, ["-e", source], { stdio: "ignore" });
  }
  if (context.behavior === "hang") {
    setInterval(() => {}, 1000);
    return;
  }
  await delay(context.delayMs ?? 0);
  appendEvent(context.eventLog, `end:${value}`);

  const safeContext = {
    diagnostics: [], errors: [], execution: [], limitations: [], performance: { stages: [] }, projects: null,
    apiVersion: "monoatlas.system-analysis/v1", status: "not-applicable", unknown: [], ruleApplications: [], observedPaths: [],
    value,
    analysisScope: context.analysisScope,
    timeoutMs: context.timeoutMs,
    controlFieldsOmitted: ["signal", "write", "writeOutput", "resolverContext"].every((key) => !Object.hasOwn(context, key)),
    functionRemoved: !Object.hasOwn(context, "callback"),
    nestedFunctionRemoved: !Object.hasOwn(context.nested ?? {}, "callback"),
    mapPreserved: context.lookup instanceof Map,
    mapEntries: context.lookup instanceof Map ? [...context.lookup.entries()] : null,
  };
  if (context.behavior === "flood") {
    process.stdout.write("x".repeat(200 * 1024));
    return;
  }
  const result = {
    type: "result", id, version, runId, workId, attempt, inputDigest, ok: true, output: safeContext,
    performance: { name: id, durationMs: 1, cpuUserMicros: 10, cpuSystemMicros: 5, maxRssKiB: 32 },
  };
  if (context.behavior === "foreign") result.workId = "other";
  if (context.behavior === "invalid") delete result.output;
  process.send(result);
  if (context.behavior === "duplicate") process.send(result);
  if (context.behavior === "contradiction") process.send({ ...result, output: { value: "different" } });
});

function appendEvent(filename, event) {
  if (filename) fs.appendFileSync(filename, `${event}\n`);
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}
