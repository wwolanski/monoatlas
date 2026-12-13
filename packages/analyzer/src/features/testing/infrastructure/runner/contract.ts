import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

import { minimatch } from "minimatch";

import type { TestingParticipant } from "#src/features/architecture/index.js";
import type { FingerprintInput, RunnerFingerprint, RunnerSuite, RunnerVariant } from "#src/features/testing/application/ports/out/test-runner-port.js";
import type { TestEvidenceAttempt } from "#src/features/testing/domain/test-evidence.js";
import type { ProcessResult } from "#src/features/testing/infrastructure/runner/process.js";

export interface RunnerIdentity { id: string; version: string | null; manifest?: string }
export interface RunnerCase {
  id: string; file: string; title: string; project?: string | null; expectedStatus?: string; focused?: boolean;
}
export interface RunnerAttempt extends TestEvidenceAttempt {
  caseId: string; attempt: number; title?: string; durationMs?: number; error?: string; suiteAttempt?: number; runnerRunId?: string;
}
export interface RunnerError { code?: string; phase: string; message: string; file?: string; details?: { stdout: string; stderr: string } }
export interface RunnerCoverage {
  status: string; reason?: string; files?: readonly object[]; format?: string; fingerprint?: RunnerFingerprint | null; limitations?: readonly string[];
}
export interface RunReportInput {
  suite: RunnerSuite;
  variant: RunnerVariant;
  runner: RunnerIdentity;
  fingerprint: RunnerFingerprint;
  discovery: { level: string; selectedFiles: string[]; cases: RunnerCase[]; expectedFiles: readonly string[] };
  attempts: RunnerAttempt[];
  processResult: Pick<ProcessResult, "runId" | "status" | "exitCode" | "startedAt" | "finishedAt">;
  coverage?: RunnerCoverage;
  errors?: RunnerError[];
  limitations?: string[];
  capabilities?: { id: string; status: string; reason?: string }[];
  focused?: boolean | null;
  retryPolicy?: { declared: number; observed: number } | null;
  observedFingerprint?: RunnerFingerprint | null;
  inputsUnchanged?: boolean | null;
  runnerInputChanges?: object | null;
  tool?: RunnerIdentity;
}


const TEST_RUN_API_VERSION = "monoatlas.test-run/v1";
export const TEST_BRIDGE_API_VERSION = "monoatlas.test-bridge/v1";

const outcomes: Record<string, string> = {
  pass: "passed", passed: "passed", expected: "passed",
  fail: "failed", failed: "failed", timedOut: "failed", timeout: "failed",
  skip: "skipped", skipped: "skipped", todo: "todo", interrupted: "interrupted",
};
export const normalizeOutcome = (state: string): string => outcomes[state] ?? "unknown";

export function normalizedShard(variant: RunnerVariant): string {
  if (typeof variant?.shard === "string") return variant.shard;
  if (variant?.shard && Number.isInteger(variant.shard.current) && Number.isInteger(variant.shard.total)) {
    return `${variant.shard.current}/${variant.shard.total}`;
  }
  return "default";
}

interface RunScope {
  suiteId: string;
  owner: RunnerSuite["owner"];
  variantId: string;
  shard: string;
  participants: (Pick<TestingParticipant, "kind" | "owner" | "resource" | "deployment"> & { id?: string })[];
}

export type RunReport = Pick<RunReportInput, "runner" | "fingerprint" | "discovery" | "attempts"> & {
  apiVersion: typeof TEST_RUN_API_VERSION;
  runId: string;
  scope: RunScope;
  observedFingerprint: RunnerFingerprint | null;
  inputsUnchanged: boolean | null;
  runnerInputChanges?: object;
  errors: RunnerError[];
  execution: Omit<RunReportInput["processResult"], "runId"> & { result: string };
  coverage: RunnerCoverage;
  capabilities: NonNullable<RunReportInput["capabilities"]>;
  focused: boolean | null;
  retryPolicy: NonNullable<RunReportInput["retryPolicy"]>;
  tool: RunnerIdentity;
  limitations: string[];
}

export function testRunScope(suite: RunnerSuite, variant: RunnerVariant = {}): RunScope {
  return { suiteId: suite.id, owner: suite.owner ?? null, variantId: variant.id ?? "default",
    shard: normalizedShard(variant),
    participants: (suite.participants ?? []).map(({ id, kind, owner, resource, deployment }: TestingParticipant & { id?: string }) => ({ id, kind,
      owner: owner ?? null, resource: resource ?? null, deployment: deployment ?? null })) };
}

export function matchesSuiteFile(file: string, files: Partial<RunnerSuite["files"]> = {}): boolean {
  const normalized = file.split(path.sep).join("/");
  const includes: readonly string[] = Array.isArray(files.include) ? files.include : [];
  const excludes: readonly string[] = Array.isArray(files.exclude) ? files.exclude : [];
  return (!includes.length || includes.some((pattern) => minimatch(normalized, pattern, { dot: true }))) &&
    !excludes.some((pattern) => minimatch(normalized, pattern, { dot: true }));
}

function validateSuite(root: string, suite: RunnerSuite, variant: RunnerVariant) {
  if (!suite || typeof suite !== "object" || typeof suite.id !== "string" || !suite.id) throw new TypeError("suite.id is required.");
  if (!new Set(["node-test", "vitest", "playwright", "external"]).has(suite.runner)) throw new TypeError(`Unsupported test runner: ${suite.runner}.`);
  if (suite.runner !== "external" && suite.command != null) throw new TypeError("Native adapters require command: null; use an external bridge for a custom command.");
  if (suite.runner === "node-test" && suite.config != null) throw new TypeError("The supported native Node profile requires config: null; custom configurations need an external bridge.");
  if (suite.runner === "node-test" && /(?:^|\s)(?:--(?:import|require|loader|experimental-loader|experimental-transform-types)(?:=|\s|$)|-r)/.test(
    process.env.NODE_OPTIONS ?? "")) {
    throw Object.assign(new TypeError("Custom Node preloaders, loaders and transform-types are outside the native profile; declare an external bridge."),
      { code: "TEST_NODE_LOADER_UNSUPPORTED" });
  }
  const cwd = path.resolve(root, suite.cwd ?? ".");
  if (!isInside(path.resolve(root), cwd)) throw new TypeError("suite.cwd must remain inside the repository root.");
  if (!Number.isInteger(suite.timeoutMs) || suite.timeoutMs < 1) throw new TypeError("suite.timeoutMs must be a positive integer.");
  for (const [name, declaration] of Object.entries(suite.environmentVariables ?? {})) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new TypeError(`Invalid environment variable name: ${name}.`);
    if (!new Set(["public", "private", "secret"]).has(declaration?.classification) || typeof declaration?.required !== "boolean") {
      throw new TypeError(`Environment variable ${name} requires a classification and required flag.`);
    }
    if (declaration.required && (!Object.hasOwn(process.env, name) || process.env[name] === "")) {
      const error = new Error(`Required environment variable ${name} is not available.`);
      Object.assign(error, { code: "TEST_ENVIRONMENT_MISSING" });
      throw error;
    }
  }
  if (variant?.id !== undefined && typeof variant.id !== "string") throw new TypeError("variant.id must be a string.");
  return { root: path.resolve(root), cwd, suite, variant: variant ?? {} };
}

function isInside(parent: string, child: string) {
  const relative = path.relative(parent, child);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

type SuiteInvocation = { root: string; suite: RunnerSuite; variant: RunnerVariant };
type PreparedInvocation = SuiteInvocation & { cwd: string; explicitInputs: string[] };

export function prepareInvocation({ root, suite, variant }: SuiteInvocation): Promise<PreparedInvocation> {
  const inputs = [
    suite.config,
    suite.lockfile,
    suite.manifest,
    ...(suite.fingerprintInputs ?? []),
  ].filter((value): value is string => Boolean(value));
  return Promise.resolve({ ...validateSuite(root, suite, variant), explicitInputs: [...new Set(inputs)] });
}

export async function fingerprintInputs(root: string, suite: RunnerSuite, selectedFiles: readonly string[] = []): Promise<{ algorithm: "sha256"; value: string; inputs: FingerprintInput[] }> {
  const paths = new Set([...selectedFiles, suite.config, suite.lockfile, suite.manifest,
    ...(suite.fingerprintInputs ?? []), ...(suite.fingerprintRoots ?? [])].filter((value): value is string => Boolean(value)));
  for (const candidate of ["package-lock.json", "npm-shrinkwrap.json", "pnpm-lock.yaml", "yarn.lock", "bun.lockb", "bun.lock"]) {
    try { await fs.access(path.join(root, candidate)); paths.add(candidate); } catch { /* absent lockfile */ }
  }
  const entries: FingerprintInput[] = [];
  const visited = new Set<string>();
  const visit = async (relative: string) => {
    const absolute = path.resolve(root, relative);
    if (!isInside(root, absolute)) throw new TypeError(`Fingerprint path escapes the repository: ${relative}`);
    relative = path.relative(root, absolute).split(path.sep).join("/");
    if (visited.has(relative)) return;
    visited.add(relative);
    let stat;
    try { stat = await fs.lstat(absolute); } catch { entries.push({ path: relative, status: "missing" }); return; }
    if (stat.isSymbolicLink()) { entries.push({ path: relative, status: "symlink" }); return; }
    if (stat.isDirectory()) {
      const children = (await fs.readdir(absolute, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
      for (const child of children) {
        if (["node_modules", ".git", "coverage", "dist", "test-results", "playwright-report"].includes(child.name)) continue;
        await visit(path.posix.join(relative.split(path.sep).join("/"), child.name));
      }
      return;
    }
    if (!stat.isFile()) return;
    const bytes = await fs.readFile(absolute);
    entries.push({ path: relative.split(path.sep).join("/"), sha256: crypto.createHash("sha256").update(bytes).digest("hex") });
  };
  for (const item of [...paths].sort()) await visit(item);
  entries.sort((left, right) => left.path < right.path ? -1 : left.path > right.path ? 1 : 0);
  const fingerprint = crypto.createHash("sha256").update(JSON.stringify(entries)).digest("hex");
  return { algorithm: "sha256", value: fingerprint, inputs: entries };
}

export function createRunReport({ suite, variant, runner, fingerprint, discovery, attempts, processResult,
  coverage = { status: "unavailable", reason: "The selected runner adapter did not provide a supported coverage report." },
  errors = [], limitations = [], capabilities = [], focused = null, retryPolicy = null,
  observedFingerprint = null, inputsUnchanged = null, runnerInputChanges, tool = runner }: RunReportInput): RunReport {
  const actualCases = discovery.cases.length;
  const ranCases = attempts.filter(({ status }) => ["passed", "failed", "expected-failure"].includes(status)).length;
  const outcomes = new Map<string, string[]>();
  for (const attempt of attempts) outcomes.set(attempt.caseId, [...(outcomes.get(attempt.caseId) ?? []), attempt.status]);
  const flaky = [...outcomes.values()].some((values) => values.includes("failed") && values.at(-1) === "passed");
  const failed = attempts.some(({ status }) => ["failed", "interrupted"].includes(status)) || errors.length > 0 || processResult.status !== "completed";
  const observedCases = new Set(attempts.map((attempt) => `${attempt.caseId}\0${attempt.file}`));
  const missingCases = discovery.cases.some((testCase) => !observedCases.has(`${testCase.id}\0${testCase.file}`));
  const result = processResult.status !== "completed" ? processResult.status : errors.length ? "failed"
    : flaky ? "flaky" : failed ? "failed"
      : !actualCases || !ranCases ? "empty"
        : missingCases ? "incomplete"
        : attempts.some(({ status }) => status === "skipped" || status === "todo" || status === "expected-failure") ? "incomplete" : "passed";
  return {
    apiVersion: TEST_RUN_API_VERSION,
    runId: processResult.runId,
    runner,
    scope: testRunScope(suite, variant),
    fingerprint,
    observedFingerprint,
    inputsUnchanged,
    ...(runnerInputChanges ? { runnerInputChanges } : {}),
    discovery,
    attempts,
    errors,
    execution: { status: processResult.status, result, exitCode: processResult.exitCode,
      startedAt: processResult.startedAt, finishedAt: processResult.finishedAt },
    coverage,
    capabilities,
    focused,
    retryPolicy: retryPolicy ?? { declared: suite.retryPolicy?.retries ?? 0,
      observed: attempts.reduce((maximum, attempt) => Math.max(maximum, attempt.attempt - 1), 0) },
    tool,
    limitations,
  };
}

export function failedPreflight({ suite, variant, runner = { id: suite?.runner ?? "unknown", version: null }, error: cause }: Pick<RunReportInput, "suite" | "variant"> & { runner?: RunnerIdentity; error: unknown }): RunReport {
  const error = cause as NodeJS.ErrnoException;
  const now = new Date().toISOString();
  const code = error?.code ?? "TEST_RUNNER_PREFLIGHT";
  return createRunReport({ suite: suite ?? { id: "unknown" }, variant, runner,
    fingerprint: { algorithm: "sha256", value: null, inputs: [] },
    discovery: { level: "unknown", expectedFiles: suite?.expectedFiles ?? [], selectedFiles: [], cases: [] }, attempts: [],
    processResult: { runId: crypto.randomUUID(), status: "error", exitCode: null, startedAt: now, finishedAt: now },
    errors: [{ code, message: error?.message ?? String(error), phase: "preflight" }],
    limitations: ["The runner did not start; no discovery or test outcome is observed."],
  });
}
