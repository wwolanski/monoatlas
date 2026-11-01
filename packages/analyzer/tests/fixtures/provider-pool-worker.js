import fs from "node:fs";
import { spawn } from "node:child_process";
import process from "node:process";

process.on("message", async ({ type, id, context = {} } = {}) => {
  if (type !== "run") return;
  const value = context.value ?? id;
  appendEvent(context.eventLog, `start:${value}`);

  if (context.behavior === "crash") process.exit(27);
  if (context.behavior === "oom") {
    process.stderr.write("FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory\n");
    process.exit(134);
  }
  if (context.behavior === "flood-crash") {
    process.stderr.write("x".repeat(200 * 1024));
    process.exit(28);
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
    value,
    analysisScope: context.analysisScope,
    timeoutMs: context.timeoutMs,
    controlFieldsOmitted: ["signal", "write", "writeOutput", "resolverContext"].every((key) => !Object.hasOwn(context, key)),
    functionRemoved: !Object.hasOwn(context, "callback"),
    nestedFunctionRemoved: !Object.hasOwn(context.nested ?? {}, "callback"),
    mapPreserved: context.lookup instanceof Map,
    mapEntries: context.lookup instanceof Map ? [...context.lookup.entries()] : null,
  };
  if (context.behavior === "flood") process.stdout.write("x".repeat(200 * 1024));
  process.send({ ok: true, output: safeContext });
});

function appendEvent(filename, event) {
  if (filename) fs.appendFileSync(filename, `${event}\n`);
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}
