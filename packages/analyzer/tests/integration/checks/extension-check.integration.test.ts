/*
 * @scenario-id monoatlas-analyzer-checks-extension-check
 * @targets package:analyzer
 * @scenario uses canonical configured severity in the standalone runner
 * @flow Build source and test fixtures → run the repository checker → inspect its diagnostics and evidence.
 * @expect The analyzer reports the verified result: uses canonical configured severity in the standalone runner
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { describe, expect, it } from "vitest";
import { stringify } from "yaml";

import {
  runExtensionCheck,
  validateExtensionChecks,
} from "#src/features/analysis/infrastructure/extensions/extension-check.js";
import { materializeRepositoryConfig } from "@monoatlas/analyzer/config";

type ExtensionRuleControl = {
  enabled: boolean;
  severity: string | null;
  options: Record<string, unknown>;
  exceptions: string[];
};

type ExtensionCheckContext = {
  control: ExtensionRuleControl;
  isExcepted(file: string): boolean;
};

function createDirectRunnerFixture({ ruleControl, runBody, defaultSeverity = "error" }: {
  ruleControl?: ExtensionRuleControl;
  runBody: string;
  defaultSeverity?: string;
}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-extension-check-"));
  const analyzerRoot = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "../../..",
  );
  const extensionDirectory = path.join(root, ".monoatlas");
  fs.mkdirSync(extensionDirectory, { recursive: true });
  fs.writeFileSync(
    path.join(root, "package.json"),
    JSON.stringify({ name: "extension-check-fixture", private: true }),
  );
  const defineMessageUrl = pathToFileURL(
    path.join(analyzerRoot, "dist/features/rules/domain/registry/define-message.js"),
  ).href;
  fs.writeFileSync(
    path.join(extensionDirectory, "index.js"),
    `import { defineMessage } from ${JSON.stringify(defineMessageUrl)};
import fs from "node:fs";
const checkRule = defineMessage({
  code: "CUSTOM-CHECK-001",
  summary: "Generated files are stale",
  reason: "Stale generated files may not match the source contract used by consumers.",
  fix: "Regenerate the files from their owning source.",
  configuration: {
    architecture: { status: "unmapped", effects: [], reason: "Generated file freshness has no declared architecture effects." },
    inputs: [{ path: "generated files and owning source", role: "checker-facts", description: "The repository check compares generated files with their owning source." }],
  },
  defaultSeverity: ${JSON.stringify(defaultSeverity)},
  executors: [{ provider: "workspace", integration: "repository-check", rule: "stale-generated" }],
});
export default {
  name: "extension-check-fixture",
  registry: { custom: { staleGenerated: checkRule } },
  checks: [{ name: "stale-generated", ruleId: "CUSTOM-CHECK-001", run: ${runBody} }],
};
`,
  );
  const config = materializeRepositoryConfig();
  Object.assign(config.tooling, { rules: { "CUSTOM-CHECK-001": ruleControl ?? {
    enabled: true, severity: null, options: {}, exceptions: [],
  } } });
  fs.writeFileSync(path.join(extensionDirectory, "config.yaml"), stringify(config));
  return { root, analyzerRoot };
}

function runDirectCheck(root: string, analyzerRoot: string) {
  return spawnSync(
    process.execPath,
    [path.join(analyzerRoot, "dist/features/analysis/infrastructure/extensions/run-extension-check.mjs"), "stale-generated"],
    { cwd: root, encoding: "utf8" },
  );
}

describe("repository extension checks", () => {
  it("uses canonical configured severity in the standalone runner", () => {
    const { root, analyzerRoot } = createDirectRunnerFixture({
      ruleControl: { enabled: true, severity: "warning", options: {}, exceptions: [] },
      runBody: "() => false",
      defaultSeverity: "error",
    });
    try {
      const result = runDirectCheck(root, analyzerRoot);

      expect(result.error).toBeUndefined();
      expect(result.status).toBe(0);
      expect(result.stderr).toContain('Extension check "stale-generated" failed');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("does not execute a disabled standalone check", () => {
    const marker = "disabled-check-ran";
    const { root, analyzerRoot } = createDirectRunnerFixture({
      ruleControl: { enabled: false, severity: null, options: {}, exceptions: ["src/legacy/**"] },
      runBody: `({ isExcepted }) => {
        fs.writeFileSync(${JSON.stringify(marker)}, String(isExcepted("src/legacy/file.js")));
        return false;
      }`,
    });
    try {
      const result = runDirectCheck(root, analyzerRoot);

      expect(result.error).toBeUndefined();
      expect(result.status).toBe(0);
      expect(fs.existsSync(path.join(root, marker))).toBe(false);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("passes canonical exception paths to an enabled standalone check", () => {
    const marker = "exception-check-result";
    const { root, analyzerRoot } = createDirectRunnerFixture({
      ruleControl: { enabled: true, severity: "error", options: {}, exceptions: ["src/legacy/**"] },
      runBody: `({ isExcepted }) => {
        fs.writeFileSync(${JSON.stringify(marker)}, String(isExcepted("src/legacy/file.js")));
        return true;
      }`,
    });
    try {
      const result = runDirectCheck(root, analyzerRoot);

      expect(result.error).toBeUndefined();
      expect(result.status).toBe(0);
      expect(fs.readFileSync(path.join(root, marker), "utf8")).toBe("true");
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("validates a named check and accepts synchronous and asynchronous success", async () => {
    const checks = [
      { name: "sync-check", ruleId: "CHECK-SYNC", run: () => true },
      { name: "async-check", ruleId: "CHECK-ASYNC", run: () => Promise.resolve() },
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
    const seen: ExtensionRuleControl[] = [];
    const check = {
      name: "controlled-check",
      ruleId: "CHECK-CONTROLLED",
      run(value: unknown) {
        const context = value as ExtensionCheckContext;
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
