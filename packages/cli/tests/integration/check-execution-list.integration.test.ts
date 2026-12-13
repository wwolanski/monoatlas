/*
 * @scenario-id monoatlas-cli-complete-check-list
 * @targets package:cli
 * @scenario Show complete check findings by default and execution details on request.
 * @flow Analyze a consumer through the CLI and render execution records independently of legacy provider headings.
 * @expect Default text retains findings and errors; --detailed includes execution outcomes; JSON retains the complete report.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { runMonoAtlas } from "#cli/run-cli.js";

import type { AnalysisOptions } from "@monoatlas/analyzer";

type CheckRequest = Required<Pick<AnalysisOptions, "write" | "writeOutput" | "eslintArgs">>;
const analyzeRepository = vi.hoisted(() => vi.fn<(options: CheckRequest) => Promise<ReturnType<typeof result>>>());
vi.mock("@monoatlas/analyzer", () => ({ analyzeRepository }));

let root: string;
const api = { kind: "application", applicationId: "api", workspaceId: "api" };
const shared = { kind: "package", packageId: "shared", workspaceId: "shared" };

function result() {
  const errors: { stage: string; message: string; field?: string; hint: string }[] = [];
  const record = (owner: typeof api | typeof shared | { kind: "repository" }, provider: string, rule: string, status = "completed", coverage = "observed") => ({ owner,
    executor: { provider, integration: "native", rule }, status,
    scope: { kind: "paths", paths: ["server/main.js"], coverage } });
  return {
    apiVersion: "monoatlas.analysis/v2", command: "check", root, ok: false, status: "error", format: "text",
    diagnostics: [{ ruleId: "BOUNDARY-007", severity: "error", certainty: "deterministic", provider: { id: "monoatlas" },
      location: { file: "server/main.js", line: 1 }, message: "Server finding" }],
    summary: { problems: 1, errors: 1, warnings: 0, info: 0 }, errors, limitations: [], unknown: [],
    scope: { mode: "full", requested: null },
    workspace: { nodes: [{ id: "api", owner: api }, { id: "shared", owner: shared }], files: [] },
    execution: { records: [record(api, "monoatlas", "server-architecture"), record(shared, "monoatlas", "package-contract"),
      record({ kind: "repository" }, "knip", "knip"), record(api, "eslint", "eslint", "disabled", "unknown")] },
  };
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-check-list-"));
  fs.mkdirSync(path.join(root, ".monoatlas"));
  fs.writeFileSync(path.join(root, ".monoatlas/config.yaml"), "test: config\n");
  vi.clearAllMocks();
});

afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

describe("check execution list", () => {
  it("replaces partial headings with all recorded outcomes before findings, retaining provider output", async () => {
    const report = result();
    analyzeRepository.mockImplementation(({ write, writeOutput }) => {
      write("\n=== eslint (renderer) ===");
      write("Provider retained output");
      writeOutput("Provider stderr\n", "stderr");
      return Promise.resolve(report);
    });
    const lines: string[] = [];
    const streams: { message: string; stream: "stdout" | "stderr" }[] = [];
    const returned = await runMonoAtlas({ root, argv: ["check", "--detailed", "--format", "text"], write: line => lines.push(line),
      writeOutput: (message, stream) => streams.push({ message, stream }) });
    const text = lines.join("\n");
    expect(returned).toBe(report);
    expect(text).toContain("Analysis execution (4 records)");
    for (const name of ["Application api", "Package shared", "monoatlas/server-architecture", "monoatlas/package-contract", "knip/knip", "eslint/eslint"]) {
      expect(text).toContain(name);
    }
    expect(text).toContain("disabled (unknown)");
    expect(text).not.toContain("=== eslint (renderer) ===");
    expect(text).toContain("Provider retained output");
    expect(streams).toEqual([{ message: "Provider stderr\n", stream: "stderr" }]);
    expect(text.indexOf("monoatlas/server-architecture")).toBeLessThan(text.indexOf("Server finding"));
  });

  it("shows findings, errors and execution totals with no raw provider logs by default", async () => {
    const report = result();
    report.diagnostics.push({ ...report.diagnostics[0], severity: "warning", message: "Server warning" });
    report.summary = { problems: 2, errors: 1, warnings: 1, info: 0 };
    report.errors = [{ stage: "eslint", message: "Provider failed", hint: "Repair provider configuration." }];
    analyzeRepository.mockImplementation(({ write, writeOutput }) => {
      write("Provider retained output");
      writeOutput("Provider stderr\n", "stderr");
      return Promise.resolve(report);
    });
    const lines: string[] = [];
    const writeOutput = vi.fn();
    const returned = await runMonoAtlas({ root, argv: ["check"], write: line => lines.push(line), writeOutput });
    const text = lines.join("\n");
    expect(returned).toBe(report);
    expect(text).toContain("Server finding");
    expect(text).toContain("Server warning");
    expect(text).toContain("2 problems (1 errors, 1 warnings, 0 info)");
    expect(text).toContain("ERROR eslint\nProvider failed\nHint: Repair provider configuration.");
    expect(text).toContain("Execution summary (4 records): completed (observed): 3; disabled (unknown): 1.");
    expect(text).toContain("Unknown facts: 0; unknown execution records: 0.");
    for (const detail of ["Analysis execution", "Provider retained output", "Repository root:"]) expect(text).not.toContain(detail);
    expect(writeOutput).not.toHaveBeenCalled();
    expect(analyzeRepository.mock.calls[0][0].eslintArgs).toEqual([]);
  });

  it("prints every finding and analysis error with its full text by default", async () => {
    const report = result();
    const [diagnostic] = report.diagnostics;
    const reason = "detail ".repeat(70).trimEnd();
    report.diagnostics = Array.from({ length: 282 }, (_, index) => ({
      ...diagnostic,
      location: { file: "server/main.js", line: index + 1 },
      message: `Finding ${index + 1}\nReason: ${reason}\nFix: Apply the suggested edit.`,
    }));
    report.summary = { problems: 282, errors: 282, warnings: 0, info: 0 };
    report.errors = Array.from({ length: 14 }, (_, index) => ({
      stage: "eslint", field: `server/project-${index + 1}`, message: reason, hint: "Repair provider configuration.",
    }));
    analyzeRepository.mockResolvedValue(report);
    const lines: string[] = [];

    await runMonoAtlas({ root, argv: ["check"], write: (line) => lines.push(line) });

    expect(lines).toContain("\n282 problems (282 errors, 0 warnings, 0 info)");
    const findings = lines.filter((line) => line.startsWith("\nERROR BOUNDARY-007\n"));
    expect(findings).toHaveLength(report.diagnostics.length);
    expect(findings).toEqual(
      report.diagnostics.map(({ location, message }) =>
        `\nERROR BOUNDARY-007\n${location.file}:${location.line}\n${message}\ncertainty: deterministic | provider: monoatlas`),
    );
    expect(lines.filter((line) => line.startsWith("ERROR eslint "))).toEqual(
      report.errors.map(({ field, message, hint }) => `ERROR eslint ${field}\n${message}\nHint: ${hint}`),
    );
    expect(lines).toContain("Analysis scope: full (scope omitted)");
    expect(lines.join("\n")).not.toMatch(/Output limited|Showing \d+ of/);
  });

  it("prints complete detailed provider logs across both output streams", async () => {
    const providerError = `Provider stderr ${"details ".repeat(2_000)}`;
    analyzeRepository.mockImplementation(({ write, writeOutput }) => {
      write("Provider output");
      writeOutput(providerError, "stderr");
      write("Late provider output");
      return Promise.resolve(result());
    });
    const lines: string[] = [];
    const writeOutput = vi.fn();
    await runMonoAtlas({ root, argv: ["check", "--detailed"], write: (line) => lines.push(line), writeOutput });
    expect(lines.join("\n")).toContain("Late provider output");
    expect(writeOutput).toHaveBeenCalledExactlyOnceWith(providerError, "stderr");
  });

  it.each([{ flags: [] }, { flags: ["--detailed"] }])("keeps JSON a single unmodified analysis report with $flags", async ({ flags }) => {
    const report = result();
    report.diagnostics[0].message = "Server finding. ".repeat(1_000);
    const before = JSON.stringify(report);
    analyzeRepository.mockImplementation(({ write }) => { write("\n=== eslint (renderer) ==="); return Promise.resolve(report); });
    const lines: string[] = [];
    const writeOutput = vi.fn();
    await runMonoAtlas({ root, argv: ["check", ...flags, "--format", "json"], write: line => lines.push(line), writeOutput });
    expect(lines).toEqual([before]);
    expect(writeOutput).not.toHaveBeenCalled();
    expect(JSON.stringify(report)).toBe(before);
  });
});
