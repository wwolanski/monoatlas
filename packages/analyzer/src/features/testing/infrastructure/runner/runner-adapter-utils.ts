import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { RunnerSuite } from "#src/features/testing/application/ports/out/types/test-runner-port.js";
import type { RunnerAttempt, RunnerError } from "#src/features/testing/infrastructure/runner/contract.types.js";
import type { ProcessResult } from "#src/features/testing/infrastructure/runner/process.types.js";

type RunProcess = Partial<ProcessResult> & Pick<ProcessResult, "exitCode">;

export function processError(run: RunProcess, phase: string): RunnerError[] {
  return run.error ? [{ code: "TEST_RUNNER_PROCESS", message: run.error, phase }]
    : run.exitCode !== null && run.exitCode !== 0 ? [{ code: "TEST_RUNNER_EXIT", message: `Runner exited with status ${run.exitCode}.`, phase,
      details: { stderr: run.stderr?.slice(-12000) ?? "", stdout: run.stdout?.slice(-12000) ?? "" } }] : [];
}

export function selectors(suite: RunnerSuite, root: string, cwd: string): string[] {
  const cwdFromRoot = path.relative(root, cwd).split(path.sep).join("/");
  const convert = (pattern: string) => cwdFromRoot && (pattern === cwdFromRoot || pattern.startsWith(`${cwdFromRoot}/`))
    ? pattern.slice(cwdFromRoot.length).replace(/^\//, "")
    : cwdFromRoot ? path.posix.join("..", ...cwdFromRoot.split("/"), pattern) : pattern;
  if (suite.runner === "node-test" || suite.runner === "playwright") return suite.files?.include?.length ? suite.files.include.map(convert) : [];
  return [];
}

export async function writeJson(directory: string, name: string, value: unknown): Promise<string> {
  const file = path.join(directory, name);
  await fs.writeFile(file, `${JSON.stringify(value)}\n`, { flag: "wx" });
  return file;
}

export async function readJson<T>(file: string): Promise<T> {
  return JSON.parse(await fs.readFile(file, "utf8")) as T;
}

export async function analyzerAdapterVersion(): Promise<string | null> {
  let directory = path.dirname(fileURLToPath(import.meta.url));
  while (path.dirname(directory) !== directory) {
    try {
      const manifest = await readJson<{ name?: string; version?: string }>(path.join(directory, "package.json"));
      if (manifest.name === "@monoatlas/analyzer") return typeof manifest.version === "string" ? manifest.version : null;
    } catch { /* Continue to the package root containing the adapter. */ }
    directory = path.dirname(directory);
  }
  return null;
}

export function validateDeclaredVersion(suite: RunnerSuite, actual: string | null): void {
  if (suite.runnerVersion && suite.runnerVersion !== actual) throw new Error(`Suite requires ${suite.runner} ${suite.runnerVersion}; installed version is ${actual}.`);
}

export function vitestReporterAttempts(rawAttempts: RunnerAttempt[]): RunnerAttempt[] {
  return rawAttempts.map((attempt) => ({ ...attempt, status: attempt.status }));
}
