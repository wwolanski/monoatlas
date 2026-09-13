import { describe, expect, it } from "vitest";

import {
  runExtensionCheck,
  validateExtensionChecks,
} from "../src/checks/run-extension-check.mjs";

describe("repository extension checks", () => {
  it("validates a named check and accepts synchronous and asynchronous success", async () => {
    const checks = [
      { name: "sync-check", ruleId: "CHECK-SYNC", run: () => true },
      { name: "async-check", ruleId: "CHECK-ASYNC", run: async () => undefined },
    ];

    expect(validateExtensionChecks(checks)).toEqual(checks);
    await expect(runExtensionCheck(checks[0], { root: "/repo" })).resolves.toEqual({
      ok: true,
    });
    await expect(runExtensionCheck(checks[1], { root: "/repo" })).resolves.toEqual({
      ok: true,
    });
  });

  it("reports the failing check name and its output", async () => {
    const check = {
      name: "generated-files",
      ruleId: "CHECK-GENERATED-FILES",
      run: () => ({ ok: false, output: "generated file is stale" }),
    };

    await expect(runExtensionCheck(check, { root: "/repo" })).resolves.toEqual({
      ok: false,
      output: 'Extension check "generated-files" failed: generated file is stale',
    });
  });

  it("rejects malformed checks and identifies the offending check", () => {
    expect(() =>
      validateExtensionChecks([{ name: "missing-run", run: null }]),
    ).toThrow('"missing-run"');
    expect(() =>
      validateExtensionChecks([{ name: "missing-rule-id", run() {} }]),
    ).toThrow("ruleId");
    expect(() =>
      validateExtensionChecks([{ name: "duplicate", run() {} }, { name: "duplicate", run() {} }]),
    ).toThrow('"duplicate"');
  });

  it("passes the normalized control and an exception helper to the check", async () => {
    const seen = [];
    const check = {
      name: "controlled-check",
      ruleId: "CHECK-CONTROLLED",
      run(context) {
        seen.push(context.control);
        return context.isExcepted("src/legacy/file.js") &&
          !context.isExcepted("src/current/file.js");
      },
    };

    await expect(
      runExtensionCheck(check, {
        root: "/repo",
        ruleControls: {
          "CHECK-CONTROLLED": {
            enabled: true,
            exceptions: ["src/legacy/**"],
          },
        },
      }),
    ).resolves.toEqual({ ok: true });
    expect(seen).toEqual([
      {
        enabled: true,
        exceptions: ["src/legacy/**"],
        severity: null,
        options: {},
      },
    ]);
  });
});
