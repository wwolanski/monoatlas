import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { assertSeedProviderOutcome } from "../../../scripts/acceptance/fixtures/seed-provider-outcome.mjs";

const file = "client/tests/e2e/smoke.e2e.test.ts";
const record = { ruleId: "TEST-025", status: "unknown", executor: { provider: "monoatlas", rule: "testing-system", integration: "native" },
  scope: { coverage: "unknown", paths: [file] } };
const report = (entry) => ({ errors: [], unknown: [], diagnostics: [], execution: { records: [entry] } });
const options = { root: process.cwd(), participantProjections: [[{ kind: "file", path: file }]] };

function withTemporaryConsumer(callback) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-seed-provider-outcome-"));
  try {
    callback(root);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

describe("seed provider evidence limits", () => {
  it("keeps the static participant limitation for a known generated scenario", () => {
    expect(assertSeedProviderOutcome(report(record), options)).toEqual([]);
    expect(record.status).toBe("unknown");
  });
  it.each([
    ["a different rule", { ...record, ruleId: "TEST-001" }],
    ["a failed participant check", { ...record, status: "failed" }],
    ["a scenario outside the projection", { ...record, scope: { ...record.scope, paths: ["client/tests/e2e/other.e2e.test.ts"] } }],
  ])("rejects %s", (_description, entry) => {
    expect(() => assertSeedProviderOutcome(report(entry), options)).toThrow(/only static participant inspection/);
  });

  it("allows an explicitly named, existing consumer-authored browser scenario", () => {
    withTemporaryConsumer((root) => {
      const manualFile = "client/tests/e2e/authored.e2e.test.ts";
      const absoluteFile = path.join(root, manualFile);
      fs.mkdirSync(path.dirname(absoluteFile), { recursive: true });
      fs.writeFileSync(absoluteFile, 'test("scenario", () => {});\n');
      const manualRecord = { ...record, scope: { ...record.scope, paths: [manualFile] } };
      const manualOptions = {
        root,
        participantProjections: [],
        additionalParticipantFiles: [manualFile],
      };

      expect(assertSeedProviderOutcome(report(manualRecord), manualOptions)).toEqual([]);
      expect(manualRecord.status).toBe("unknown");
    });
  });

  it("rejects an additional E2E path that is a directory", () => {
    withTemporaryConsumer((root) => {
      const relativePath = "client/tests/e2e/directory.e2e.test.ts";
      fs.mkdirSync(path.join(root, relativePath), { recursive: true });
      expect(() => assertSeedProviderOutcome(report(record), {
        root,
        participantProjections: [],
        additionalParticipantFiles: [relativePath],
      })).toThrow(/nonempty regular file/);
    });
  });

  it.each([
    ["a path outside the consumer", "../outside.e2e.test.ts", "outside", /stay inside its consumer/],
    ["a non-E2E source file", "client/tests/e2e/authored.test.ts", "test source", /must be an E2E test/],
    ["a missing E2E file", "client/tests/e2e/missing.e2e.test.ts", null, /ENOENT/],
    ["an empty E2E file", "client/tests/e2e/empty.e2e.test.ts", "", /nonempty regular file/],
  ])("rejects %s as an additional participant", (_description, relativePath, contents, expected) => {
    withTemporaryConsumer((root) => {
      if (contents !== null) {
        const absoluteFile = path.join(root, relativePath);
        fs.mkdirSync(path.dirname(absoluteFile), { recursive: true });
        fs.writeFileSync(absoluteFile, contents);
      }
      expect(() => assertSeedProviderOutcome(report(record), {
        root,
        participantProjections: [],
        additionalParticipantFiles: [relativePath],
      })).toThrow(expected);
    });
  });
});
