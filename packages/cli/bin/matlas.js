#!/usr/bin/env node
// @ts-check
import { runCliProcess } from "#cli/run-process.js";

await runCliProcess(process.argv.slice(2));
