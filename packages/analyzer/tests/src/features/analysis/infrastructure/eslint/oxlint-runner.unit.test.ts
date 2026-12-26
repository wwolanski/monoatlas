import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, expect, it, vi } from "vitest";

import { lintOwnerFiles } from "#src/features/analysis/infrastructure/eslint/oxlint-runner.js";
import { lintMessageRegistry } from "#src/features/rules/index.js";

const { execute } = vi.hoisted(() => ({ execute: vi.fn<(_command: string, args: string[]) => Promise<{ stdout: string }>>() }));
vi.mock(import("node:child_process"), async original => {
  const actual = await original();
  const { promisify } = await import("node:util");
  return { ...actual, execFile: Object.assign(actual.execFile.bind(null), { [promisify.custom]: execute }) };
});

const roots: string[] = [];
afterEach(() => {
  execute.mockReset();
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-proof-"));
  roots.push(root);
  const file = path.join(root, "bad.js");
  fs.writeFileSync(file, 'new Error("lost");');
  const controls = { enabled: true, severity: "warning" as const, options: {}, exceptions: [] };
  const run = (signal?: AbortSignal) => lintOwnerFiles({
    root, files: [file], registry: lintMessageRegistry, signal, config: [{ files: ["**/*.js"] }],
    sourceLint: { applications: [{ id: "owner:missing", ruleId: "QUALITY-005", controls, parameters: {} }], byFile: { "bad.js": [0] } },
  });
  const finding = { filename: file, message: "lost", code: "oxc(missing-throw)", severity: "warning",
    labels: [{ span: { offset: 0, length: 17, line: 1, column: 1 } }] };
  function respond(diagnostics: unknown[], files: string[] = [file]) {
    execute.mockImplementationOnce((_command, args) => {
      const dir = path.dirname(args[args.indexOf("--config") + 1]);
      fs.writeFileSync(path.join(dir, "metadata.json"), JSON.stringify({ files, unsafeFiles: [], reports: [], execution: [] }));
      return Promise.resolve({ stdout: JSON.stringify({ diagnostics }) });
    });
  }
  return { finding, respond, run };
}

it("deduplicates the same native span and schedules no typed process for a purely syntactic batch", async () => {
  const { finding, respond, run } = fixture();
  respond([finding, finding]);
  const result = await run();
  expect(execute).toHaveBeenCalledTimes(1);
  expect(execute.mock.calls[0][1]).not.toContain("--type-aware");
  expect(result.errors).toEqual([]);
  expect(result.results.flatMap(entry => entry.messages)).toHaveLength(1);
});

it.each(["timeout", "plugin", "invalid-json", "foreign", "unknown", "missing", "invalid-span"])(
  "withholds completion on %s", async mode => {
    const { finding, respond, run } = fixture();
    switch (mode) {
      case "timeout": execute.mockRejectedValueOnce(Object.assign(new Error("timeout"), { killed: true })); break;
      case "plugin": execute.mockRejectedValueOnce(Object.assign(new Error("plugin"), { stderr: "Plugin missing." })); break;
      case "invalid-json": execute.mockResolvedValueOnce({ stdout: "{" }); break;
      case "foreign": respond([{ ...finding, filename: "foreign.js" }]); break;
      case "unknown": respond([{ ...finding, code: "other(missing-throw)" }]); break;
      case "missing": respond([], []); break;
      case "invalid-span": respond([{ ...finding, labels: [] }]); break;
    }
    const result = await run();
    expect(result.errors.length).toBeGreaterThan(0);
    expect(result.execution.filter(item => item.ruleId === "QUALITY-005")).toMatchObject([
      { status: "failed", scope: { coverage: "unknown", paths: ["bad.js"] } },
    ]);
  },
);

it("propagates cancellation before launching native work", async () => {
  const { run } = fixture();
  await expect(run(AbortSignal.abort(new Error("cancelled")))).rejects.toThrow("cancelled");
  expect(execute).not.toHaveBeenCalled();
});
