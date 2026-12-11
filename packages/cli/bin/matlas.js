#!/usr/bin/env node
import { runMonoAtlas } from "#cli/run-cli.js";

runMonoAtlas({ argv: process.argv.slice(2) }).then(
  (result) => { process.exitCode = result.exitCode ?? (result.ok ? 0 : 1); },
  (error) => {
    const message = error instanceof Error ? error.message : String(error);
    const preview = message.slice(0, 3000).split("\n", 30).join("\n");
    console.error(`MonoAtlas failed: ${preview}${preview.length < message.length ? "… (error shortened)" : ""}`);
    process.exitCode = 1;
  },
);
