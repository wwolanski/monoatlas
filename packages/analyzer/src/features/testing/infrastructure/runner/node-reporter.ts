import { createHash } from "node:crypto";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { Transform, type TransformCallback } from "node:stream";

interface TestEventData {
  file?: string; name?: string; entryFile?: string; message?: string;
  nesting?: number; testId?: number; parentId?: number; testNumber?: number;
  skip?: boolean | string; todo?: boolean | string; line?: number; column?: number;
  location?: { file?: string; line?: number; column?: number };
  details?: { file?: string; location?: { file?: string }; duration_ms?: number;
    error?: { code?: string; message?: string; failureType?: string | symbol } };
}
interface TestEvent { type: string; data?: TestEventData }
interface Identity {
  id: string; file: string | null; definitionFile: string | null; title: string;
  leafName: string; line?: number | null; column?: number | null;
  testNumber?: number | null; stable: boolean; runtimeKey: string | null;
}
interface ReporterCase {
  id: string; file: string; title: string; project: null;
  expectedStatus: string; _retryIdentityStable: boolean;
}

function failureTypeOf(data: TestEventData) {
  const type = data?.details?.error?.failureType;
  if (typeof type === "symbol") return type.description ?? String(type).replace(/^Symbol\((.*)\)$/, "$1");
  return typeof type === "string" ? type : null;
}

function statusFor(type: string, data: TestEventData) {
  const failureType = failureTypeOf(data);
  if (type === "test:skip") return "skipped";
  if (type === "test:todo") return "todo";
  if (type !== "test:pass" && type !== "test:fail") return null;
  if (data?.skip === true || typeof data?.skip === "string") return "skipped";
  if (data?.todo === true || typeof data?.todo === "string") return "todo";
  if (type === "test:pass") return data?.details?.error ? "expected-failure" : "passed";
  return ["subtestsFailed", "kSubtestsFailed"].includes(failureType ?? "") ? null : "failed";
}

const sourceFile = (value: unknown) => typeof value === "string" && /\.(?:c|m)?(?:js|ts|tsx|jsx)$/i.test(value)
  ? path.resolve(value) : null;

function buildIdentity(data: TestEventData, terminal: boolean, file: string | null, definitionFile: string | null,
  runtimeKey: string | null, previous: Identity | null | undefined, runtimeCases: Map<string, Identity>, occurrences: Map<string, number>) {
  const title = typeof data.name === "string" && data.name ? data.name : previous?.leafName ?? "<unnamed test>";
  const parentRuntimeKey = file && Number.isInteger(data.parentId) ? `${file}\0${data.parentId}` : null;
  const parent = parentRuntimeKey ? runtimeCases.get(parentRuntimeKey) : null;
  const fullName = parent?.title ? `${parent.title} > ${title}` : previous?.title ?? title;
  const line = Number.isInteger(data.line) ? data.line : Number.isInteger(data.location?.line) ? data.location!.line : previous?.line ?? null;
  const column = Number.isInteger(data.column) ? data.column : Number.isInteger(data.location?.column) ? data.location!.column : previous?.column ?? null;
  const testNumber = Number.isInteger(data.testNumber) ? data.testNumber : previous?.testNumber ?? null;
  const resolvedDefinitionFile = definitionFile ?? previous?.definitionFile ?? null;
  const resolvedFile = file ?? previous?.file ?? null;
  const base = [resolvedFile ?? "unknown", resolvedDefinitionFile ?? "unknown", line ?? "", column ?? "", fullName].join("\0");
  const baseOccurrence = occurrences.get(base) ?? 0;
  const disambiguator = testNumber ?? baseOccurrence;
  const named = (typeof data.name === "string" && data.name.length > 0) || (previous?.leafName && previous.leafName !== "<unnamed test>");
  const stable = Boolean(terminal && resolvedFile && resolvedDefinitionFile && line !== null && column !== null && named &&
    (data.parentId === undefined || data.parentId === 0 || parent?.title));
  const id = createHash("sha256").update(`${base}\0${disambiguator}`).digest("hex").slice(0, 24);
  const identity = { id, file: resolvedFile, definitionFile: resolvedDefinitionFile, title: fullName,
    leafName: title, line, column, testNumber, stable, runtimeKey };
  return { identity, base, baseOccurrence };
}

export default class MonoAtlasNodeReporter extends Transform {
  private readonly state: { transform(event: TestEvent, callback: TransformCallback): void; flush(callback: TransformCallback): Promise<void> };
  constructor() {
    super({ writableObjectMode: true });
    const reportPath = process.env.MONOATLAS_NODE_REPORT;
    if (!reportPath) throw new Error("MONOATLAS_NODE_REPORT is required by the MonoAtlas Node test adapter.");
    const files = new Set<string>();
    const cases = new Map<string, ReporterCase>();
    const caseRuntimeIds = new Map<string, string>();
    const runtimeCases = new Map<string, Identity>();
    const registeredCaseFiles = new Set<string>();
    const attempts: (ReporterCase & { caseId: string; attempt: number; status: string; _retryable: boolean; durationMs?: number; error?: string })[] = [];
    const errors: { code: string; phase: string; file?: string; message: string }[] = [];
    const outputByFile = new Map<string, { stdout: string; stderr: string }>();
    const occurrences = new Map<string, number>();

    const appendOutput = (file: string | null, channel: "stdout" | "stderr", message: unknown) => {
      if (!file || typeof message !== "string") return;
      const output = outputByFile.get(file) ?? { stdout: "", stderr: "" };
      output[channel] = `${output[channel]}${message}`.slice(-24_000);
      outputByFile.set(file, output);
    };

    const identityFor = (data: TestEventData, terminal = false): Identity => {
      const entryFile = sourceFile(data.entryFile) ?? sourceFile(data.file) ?? sourceFile(data.location?.file) ?? sourceFile(data.details?.file);
      const definitionFile = sourceFile(data.file) ?? sourceFile(data.location?.file) ?? entryFile;
      const file = entryFile ?? definitionFile;
      const runtimeKey = file && Number.isInteger(data.testId) ? `${file}\0${data.testId}` : null;
      const previous = runtimeKey ? runtimeCases.get(runtimeKey) : null;
      if (previous?.stable || !terminal && previous) return previous;

      const { identity, base, baseOccurrence } = buildIdentity(data, terminal, file, definitionFile, runtimeKey, previous, runtimeCases, occurrences);
      if (terminal) occurrences.set(base, baseOccurrence + 1);
      if (runtimeKey) runtimeCases.set(runtimeKey, identity);
      return identity;
    };

    const recordTerminalCase = (data: TestEventData, file: string | null, status: string) => {
      const detail = data.details ?? {};
      const identity = identityFor(data, true);
      const resolvedFile = identity.file ?? file ?? path.resolve("unknown");
      if (/\.(?:c|m)?(?:js|ts|tsx|jsx)$/i.test(resolvedFile)) files.add(resolvedFile);
      const expectedFailure = status === "expected-failure";
      const item = { id: identity.id, file: resolvedFile, title: identity.title, project: null,
        expectedStatus: expectedFailure ? "failed" : "passed", _retryIdentityStable: identity.stable };
      const existingRuntimeId = caseRuntimeIds.get(identity.id);
      if (existingRuntimeId && identity.runtimeKey && existingRuntimeId !== identity.runtimeKey) {
        errors.push({ code: "TEST_NODE_CASE_ID_COLLISION", phase: "protocol",
          message: `Node reporter could not uniquely identify ${identity.title} at ${resolvedFile}.` });
      }
      if (identity.runtimeKey) caseRuntimeIds.set(identity.id, identity.runtimeKey);
      cases.set(identity.id, item);
      const localAttempt = attempts.filter((entry) => entry.caseId === identity.id).length + 1;
      const failureType = failureTypeOf(data);
      const retryable = status === "failed" && failureType === "testCodeFailure";
      const fileOutput = outputByFile.get(resolvedFile);
      const failureDetails = status === "failed"
        ? [detail.error?.message, detail.error?.code, fileOutput?.stderr].filter(Boolean).join("\n")
        : "";
      attempts.push({ ...item, caseId: identity.id, attempt: localAttempt, status, _retryable: retryable,
        ...(Number.isFinite(detail.duration_ms) ? { durationMs: detail.duration_ms } : {}),
        ...(failureDetails ? { error: failureDetails } : {}),
      });
      if (status === "failed" && failureType && !retryable) errors.push({ code: failureType === "hookFailed" ? "TEST_NODE_HOOK_ERROR" : "TEST_NODE_FAILURE_UNCLASSIFIED",
        phase: "execution", message: detail.error?.message ?? `Node reported a non-retryable failure for ${identity.title}.` });
    };

    const recordCollectionFailure = (event: TestEvent, data: TestEventData, namedFile: string) => {
      if (event?.type !== "test:fail" || failureTypeOf(data) !== "testCodeFailure" || registeredCaseFiles.has(namedFile)) return;
      const output = outputByFile.get(namedFile);
      const errorMessage = [data.details?.error?.message, data.details?.error?.code, output?.stderr].filter(Boolean).join("\n");
      errors.push({ code: "TEST_COLLECTION_ERROR", phase: "collection", file: namedFile,
        message: errorMessage || `Node could not collect test file ${namedFile}.` });
    };

    this.state = {
      transform(event, callback) {
        const data = event?.data ?? {};
        const detail = data.details ?? {};
        const entryFile = sourceFile(data.entryFile);
        const possibleFile = sourceFile(data.file) ?? sourceFile(detail.file) ?? sourceFile(data.location?.file) ?? sourceFile(detail.location?.file);
        const namedFile = typeof data.name === "string" && /\.(?:c|m)?(?:js|ts|tsx|jsx)$/i.test(data.name) && fsSync.existsSync(path.resolve(data.name))
          ? path.resolve(data.name) : null;
        const file = entryFile ?? possibleFile ?? namedFile;
        if (file) files.add(file);
        if (namedFile && (data.nesting ?? 0) === 0) files.add(namedFile);
        if (event?.type === "test:stdout" || event?.type === "test:stderr") {
          appendOutput(file, event.type === "test:stdout" ? "stdout" : "stderr", data.message);
        }
        if (event?.type === "test:enqueue" && file && !(namedFile && (data.nesting ?? 0) === 0)) {
          registeredCaseFiles.add(file);
        }
        if (event?.type === "test:diagnostic" && typeof data.message === "string" && data.message.startsWith("file:")) {
          const value = sourceFile(data.message.slice(5).trim());
          if (value) files.add(value);
        }

        // Node's testId/parentId correlate reporter events only within this process.
        // The case ID below uses file, source location, full name and a stable
        // per-file ordinal so it can be matched across a fresh CLI invocation.
        if (!(namedFile && (data.nesting ?? 0) === 0) && Number.isInteger(data.testId)) identityFor(data);
        const status = statusFor(event?.type, data);
        if (status) {
          if (namedFile && (data.nesting ?? 0) === 0) {
            recordCollectionFailure(event, data, namedFile);
            callback();
            return;
          }
          recordTerminalCase(data, file, status);
        }
        if (event?.type === "test:fail" && data.name === undefined) errors.push({ code: "TEST_NODE_UNSCOPED_FAILURE", phase: "execution",
          message: detail.error?.message ?? "Node test runner reported an unscoped failure." });
        callback();
      },
      async flush(callback) {
        try {
          const outputs = [...outputByFile.values()];
          const output = { selectedFiles: [...files].sort(), cases: [...cases.values()], attempts, errors,
            stdout: outputs.map(({ stdout }) => stdout).join(""), stderr: outputs.map(({ stderr }) => stderr).join(""),
            outputByFile: Object.fromEntries(outputByFile),
            retryIdentityStable: [...cases.values()].every(({ _retryIdentityStable }) => _retryIdentityStable) };
          await fs.writeFile(reportPath, `${JSON.stringify(output)}\n`, { flag: "wx" });
          callback();
        } catch (error) { callback(error instanceof Error ? error : new Error(String(error))); }
      },
    };
  }

  _transform(event: TestEvent, _encoding: BufferEncoding, callback: TransformCallback): void { this.state.transform(event, callback); }
  _flush(callback: TransformCallback): void { void this.state.flush(callback); }
}
