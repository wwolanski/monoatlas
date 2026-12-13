#!/usr/bin/env node
// @ts-check
import { runCliProcess } from "#cli/run-process.js";

runCliProcess(process.argv.slice(2)).then(
  (result) => { process.exitCode = result.exitCode ?? (result.ok ? 0 : 1); },
  (error) => {
    const message = error instanceof Error ? error.message : String(error);
    const preview = message.slice(0, 3000).split("\n", 30).join("\n");
    console.error(`MonoAtlas failed: ${preview}${preview.length < message.length ? "… (error shortened)" : ""}`);
    process.exitCode = 1;
  },
);
