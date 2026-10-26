import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { describe, expect, it } from "vitest";
import { stringify } from "yaml";
import { materializeRepositoryConfig } from "@repoatlas/analyzer/config";

import {
  runExtensionCheck,
  validateExtensionChecks,
} from "@/infrastructure/extensions/extension-check.js";

describe("repository extension checks", () => {
  it("uses the registry default severity in the standalone runner", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-extension-check-"));
    try {
      const analyzerRoot = path.resolve(
        path.dirname(fileURLToPath(import.meta.url)),
        "../..",
      );
      const extensionDirectory = path.join(root, ".repoatlas");
      fs.mkdirSync(extensionDirectory, { recursive: true });
      fs.writeFileSync(
        path.join(root, "package.json"),
        JSON.stringify({ name: "extension-check-fixture", private: true }),
      );
      const defineMessageUrl = pathToFileURL(
        path.join(analyzerRoot, "src/domain/rules/registry/define-message.js"),
      ).href;
      fs.writeFileSync(
        path.join(extensionDirectory, "index.js"),
        `import { defineMessage } from ${JSON.stringify(defineMessageUrl)};
const warning = defineMessage({
  code: "CUSTOM-WARN-001",
  summary: "Generated files are stale",
  reason: "Stale generated files may not match the source contract used by consumers.",
  fix: "Regenerate the files from their owning source.",
  configuration: {
    architecture: { status: "unmapped", effects: [], reason: "Generated file freshness has no declared architecture effects." },
    inputs: [{ path: "generated files and owning source", role: "checker-facts", description: "The repository check compares generated files with their owning source." }],
  },
  defaultSeverity: "warning",
  executors: [{ provider: "workspace", integration: "repository-check", rule: "stale-generated" }],
});
export default {
  name: "extension-check-fixture",
  registry: { custom: { staleGenerated: warning } },
  checks: [{ name: "stale-generated", ruleId: "CUSTOM-WARN-001", run: () => false }],
};
`,
      );
      fs.writeFileSync(path.join(extensionDirectory, "config.yaml"), stringify(materializeRepositoryConfig()));

      const result = spawnSync(
        process.execPath,
        [path.join(analyzerRoot, "src/infrastructure/extensions/run-extension-check.mjs"), "stale-generated"],
        { cwd: root, encoding: "utf8" },
      );

      expect(result.error).toBeUndefined();
      expect(result.status).toBe(0);
      expect(result.stderr).toContain('Extension check "stale-generated" failed');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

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
