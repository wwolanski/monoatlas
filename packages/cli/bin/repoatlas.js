#!/usr/bin/env node
import { runRepoAtlas } from "#cli/run-cli.js";

runRepoAtlas({ argv: process.argv.slice(2) }).then(
  (result) => { process.exitCode = result.exitCode ?? (result.ok ? 0 : 1); },
  (error) => {
    const message = error instanceof Error ? error.message : String(error);
    const preview = message.slice(0, 3000).split("\n", 30).join("\n");
    console.error(`RepoAtlas failed: ${preview}${preview.length < message.length ? "… (error shortened)" : ""}`);
    process.exitCode = 1;
  },
);
