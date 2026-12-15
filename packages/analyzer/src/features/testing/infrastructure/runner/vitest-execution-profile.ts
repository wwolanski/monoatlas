import path from "node:path";

import type { VitestExecutionProfileEvidence } from "#src/features/testing/domain/test-evidence.types.js";

interface VitestExecutionProfileExpectation {
  identity: VitestExecutionProfileEvidence["identity"];
  inputFingerprint: string | null;
  runnerVersion: string | null;
  adapterVersion: string | null;
  root: string;
  selectedProjectId?: string;
  testFiles?: readonly string[];
  reportedProjects?: readonly (string | null)[];
}

type Sidecar = { schemaVersion: 1; records: VitestExecutionProfileEvidence[] };

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function onlyKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).every((key) => keys.includes(key));
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function nullableBoolean(value: unknown): value is boolean | null {
  return value === null || typeof value === "boolean";
}

function validSettings(value: unknown): value is VitestExecutionProfileEvidence["settings"] {
  if (!record(value) || !onlyKeys(value, ["pool", "isolate", "fileParallelism", "sequenceConcurrent", "maxWorkers", "maxConcurrency"])) return false;
  return (value.pool === null || nonEmptyString(value.pool)) &&
    nullableBoolean(value.isolate) && nullableBoolean(value.fileParallelism) && nullableBoolean(value.sequenceConcurrent) &&
    (value.maxWorkers === null || (typeof value.maxWorkers === "number" && Number.isFinite(value.maxWorkers) && value.maxWorkers > 0) || nonEmptyString(value.maxWorkers)) &&
    (value.maxConcurrency === null || (typeof value.maxConcurrency === "number" && Number.isFinite(value.maxConcurrency) && value.maxConcurrency >= 0));
}

function validProfile(value: unknown): value is VitestExecutionProfileEvidence {
  if (!record(value) || value.schemaVersion !== 1 || !record(value.identity) || !record(value.settings)) return false;
  if (!onlyKeys(value, ["schemaVersion", "identity", "inputFingerprint", "runnerVersion", "adapterVersion", "settings",
    "coverageMode", "complete", "modules", "limitations"])) return false;
  const identity = value.identity;
  if (!onlyKeys(identity, ["runId", "suiteId", "variantId", "shard", "projectId"])) return false;
  if (!nonEmptyString(identity.runId) || !nonEmptyString(identity.suiteId) || !nonEmptyString(identity.variantId) ||
    !nonEmptyString(identity.shard) || !(identity.projectId === null || nonEmptyString(identity.projectId))) return false;
  if (!(value.inputFingerprint === null || nonEmptyString(value.inputFingerprint)) ||
    !(value.runnerVersion === null || nonEmptyString(value.runnerVersion)) ||
    !(value.adapterVersion === null || nonEmptyString(value.adapterVersion)) ||
    !(value.coverageMode === null || nonEmptyString(value.coverageMode)) || typeof value.complete !== "boolean" ||
    !validSettings(value.settings)) return false;
  if (value.modules !== undefined) {
    if (!Array.isArray(value.modules)) return false;
    const seen = new Set<string>();
    for (const module of value.modules) {
      if (!record(module) || !onlyKeys(module, ["moduleId", "startedAtMs", "endedAtMs"]) ||
        !nonEmptyString(module.moduleId) || path.isAbsolute(module.moduleId) || path.win32.isAbsolute(module.moduleId) ||
        module.moduleId.includes("\\") || module.moduleId.split("/").some((part) => !part || part === "." || part === "..") ||
        typeof module.startedAtMs !== "number" || typeof module.endedAtMs !== "number" ||
        !Number.isFinite(module.startedAtMs) || !Number.isFinite(module.endedAtMs) || module.startedAtMs < 0 || module.endedAtMs < module.startedAtMs ||
        seen.has(module.moduleId)) return false;
      seen.add(module.moduleId);
    }
  }
  if (value.limitations !== undefined && (!Array.isArray(value.limitations) || value.limitations.some((item) => !nonEmptyString(item)))) return false;
  return true;
}

function mismatch(message: string): never {
  throw new TypeError(`Invalid Vitest execution profile sidecar: ${message}`);
}

/** Validate a runner profile sidecar and bind every record to this invocation and its JSON result. */
export function validateVitestExecutionProfileSidecar(value: unknown, expected: VitestExecutionProfileExpectation): Sidecar {
  if (!record(value) || !onlyKeys(value, ["schemaVersion", "records"]) || value.schemaVersion !== 1 || !Array.isArray(value.records) || value.records.length === 0) {
    mismatch("expected schemaVersion 1 with at least one project record.");
  }
  const records = value.records;
  if (records.some((item) => !validProfile(item))) mismatch("a project record has an invalid shape or value.");
  const profiles = records as VitestExecutionProfileEvidence[];
  const keys = new Set<string>();
  for (const profile of profiles) {
    const identity = profile.identity;
    if (identity.runId !== expected.identity.runId || identity.suiteId !== expected.identity.suiteId ||
      identity.variantId !== expected.identity.variantId || identity.shard !== expected.identity.shard) {
      mismatch("run, suite, variant, or shard identity does not match the invocation.");
    }
    if (profile.inputFingerprint !== expected.inputFingerprint || profile.runnerVersion !== expected.runnerVersion ||
      profile.adapterVersion !== expected.adapterVersion) mismatch("fingerprint or runner version does not match the invocation.");
    if (expected.selectedProjectId !== undefined && identity.projectId !== expected.selectedProjectId) {
      mismatch("project identity does not match the selected project.");
    }
    const key = identity.projectId ?? "<default>";
    if (keys.has(key)) mismatch("project identities must be unique.");
    keys.add(key);
  }

  const byProject = new Map(profiles.map((profile) => [profile.identity.projectId, profile]));
  for (const projectId of expected.reportedProjects ?? []) {
    if (!byProject.has(projectId)) mismatch(`the sidecar omits project ${JSON.stringify(projectId)} reported by the Vitest attempt reporter (records: ${JSON.stringify([...byProject.keys()])}).`);
  }
  const testFiles = new Set((expected.testFiles ?? []).map((file) => path.resolve(expected.root, file)));
  if (testFiles.size > 0) {
    for (const profile of profiles) {
      for (const module of profile.modules ?? []) {
        if (!testFiles.has(path.resolve(expected.root, module.moduleId))) mismatch("a module timing does not appear in the Vitest JSON result.");
      }
    }
  }
  return { schemaVersion: 1, records: profiles };
}
