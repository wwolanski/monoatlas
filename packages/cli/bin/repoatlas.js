#!/usr/bin/env node
import { runRepoAtlas } from "#cli/run-cli.js";

runRepoAtlas({ argv: process.argv.slice(2) }).then(
  (result) => { process.exitCode = result.exitCode ?? (result.ok ? 0 : 1); },
  (error) => {
    console.error(`RepoAtlas failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  },
);
