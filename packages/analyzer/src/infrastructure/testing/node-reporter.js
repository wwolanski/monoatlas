import { createHash } from "node:crypto";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { Transform } from "node:stream";

function failureTypeOf(data) {
  const type = data?.details?.error?.failureType;
  if (typeof type === "symbol") return type.description ?? String(type).replace(/^Symbol\((.*)\)$/, "$1");
  return typeof type === "string" ? type : null;
}

function statusFor(type, data) {
  const failureType = failureTypeOf(data);
  if (type === "test:skip") return "skipped";
  if (type === "test:todo") return "todo";
  if (type !== "test:pass" && type !== "test:fail") return null;
  if (data?.skip === true || typeof data?.skip === "string") return "skipped";
  if (data?.todo === true || typeof data?.todo === "string") return "todo";
  if (type === "test:pass") return data?.details?.error ? "expected-failure" : "passed";
  return ["subtestsFailed", "kSubtestsFailed"].includes(failureType) ? null : "failed";
}

const sourceFile = (value) => typeof value === "string" && /\.(?:c|m)?(?:js|ts|tsx|jsx)$/i.test(value)
  ? path.resolve(value) : null;

export default class RepoAtlasNodeReporter extends Transform {
  constructor() {
    super({ writableObjectMode: true });
    const reportPath = process.env.REPOATLAS_NODE_REPORT;
    if (!reportPath) throw new Error("REPOATLAS_NODE_REPORT is required by the RepoAtlas Node test adapter.");
    const files = new Set();
    const cases = new Map();
    const caseRuntimeIds = new Map();
    const runtimeCases = new Map();
    const registeredCaseFiles = new Set();
    const attempts = [];
    const errors = [];
    const outputByFile = new Map();
    const occurrences = new Map();

    const appendOutput = (file, channel, message) => {
      if (!file || typeof message !== "string") return;
      const output = outputByFile.get(file) ?? { stdout: "", stderr: "" };
      output[channel] = `${output[channel]}${message}`.slice(-24_000);
      outputByFile.set(file, output);
    };

    const identityFor = (data, terminal = false) => {
      const entryFile = sourceFile(data.entryFile) ?? sourceFile(data.file) ?? sourceFile(data.location?.file) ?? sourceFile(data.details?.file);
      const definitionFile = sourceFile(data.file) ?? sourceFile(data.location?.file) ?? entryFile;
      const file = entryFile ?? definitionFile;
      const runtimeKey = file && Number.isInteger(data.testId) ? `${file}\0${data.testId}` : null;
      const previous = runtimeKey ? runtimeCases.get(runtimeKey) : null;
      if (previous?.stable || !terminal && previous) return previous;

      const title = typeof data.name === "string" && data.name ? data.name : previous?.leafName ?? "<unnamed test>";
      const parentRuntimeKey = file && Number.isInteger(data.parentId) ? `${file}\0${data.parentId}` : null;
      const parent = parentRuntimeKey ? runtimeCases.get(parentRuntimeKey) : null;
      const fullName = parent?.fullName ? `${parent.fullName} > ${title}` : previous?.fullName ?? title;
      const line = Number.isInteger(data.line) ? data.line : Number.isInteger(data.location?.line) ? data.location.line : previous?.line ?? null;
      const column = Number.isInteger(data.column) ? data.column : Number.isInteger(data.location?.column) ? data.location.column : previous?.column ?? null;
      const testNumber = Number.isInteger(data.testNumber) ? data.testNumber : previous?.testNumber ?? null;
      const resolvedDefinitionFile = definitionFile ?? previous?.definitionFile ?? null;
      const resolvedFile = file ?? previous?.file ?? null;
      const base = [resolvedFile ?? "unknown", resolvedDefinitionFile ?? "unknown", line ?? "", column ?? "", fullName].join("\0");
      const baseOccurrence = occurrences.get(base) ?? 0;
      const disambiguator = testNumber ?? baseOccurrence;
      const named = (typeof data.name === "string" && data.name.length > 0) || (previous?.leafName && previous.leafName !== "<unnamed test>");
      const stable = Boolean(terminal && resolvedFile && resolvedDefinitionFile && line !== null && column !== null && named &&
        (data.parentId === undefined || data.parentId === 0 || parent?.fullName));
      const id = createHash("sha256").update(`${base}\0${disambiguator}`).digest("hex").slice(0, 24);
      const identity = { id, file: resolvedFile, definitionFile: resolvedDefinitionFile, title: fullName,
        leafName: title, line, column, testNumber, stable, runtimeKey };
      if (terminal) occurrences.set(base, baseOccurrence + 1);
      if (runtimeKey) runtimeCases.set(runtimeKey, identity);
      return identity;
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
            const failureType = failureTypeOf(data);
            if (event?.type === "test:fail" && failureType === "testCodeFailure" && !registeredCaseFiles.has(namedFile)) {
              const output = outputByFile.get(namedFile);
              const errorMessage = [detail.error?.message, detail.error?.code, output?.stderr].filter(Boolean).join("\n");
              errors.push({ code: "TEST_COLLECTION_ERROR", phase: "collection", file: namedFile,
                message: errorMessage || `Node could not collect test file ${namedFile}.` });
            }
            callback();
            return;
          }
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
        } catch (error) { callback(error); }
      },
    };
  }

  _transform(event, _encoding, callback) { this.state.transform(event, callback); }
  _flush(callback) { this.state.flush(callback); }
}
