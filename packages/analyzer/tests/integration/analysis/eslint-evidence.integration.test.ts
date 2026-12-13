/*
 * @scenario-id monoatlas-analyzer-analysis-eslint-evidence
 * @targets package:analyzer
 * @scenario keeps evidence identical when ESLint finishes the same files in a different order
 * @flow Read a configured repository → run analyzer stages → inspect diagnostics and execution evidence.
 * @expect The analyzer reports the verified result: keeps evidence identical when ESLint finishes the same files in a different order
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import evidenceFormatter from "#src/features/analysis/infrastructure/eslint/evidence-formatter.js";
import {
  beginRuleObservation,
  drainRuleObservations,
  ESLINT_EVIDENCE_ENVIRONMENT_VARIABLE,
} from "#src/features/analysis/infrastructure/eslint/execution-observation.js";
import { runLint } from "#src/features/analysis/infrastructure/eslint/lint-runner.js";

import { explicitFixtureConfig } from "../../../../../tests/support/explicit-fixture-config.js";

const executor = { provider: "monoatlas", integration: "eslint-plugin", rule: "monoatlas-boundaries/dependencies" };
type FormatterLintResult = Parameters<typeof evidenceFormatter>[0][number];
type RunLintExecute = NonNullable<NonNullable<Parameters<typeof runLint>[0]>["execute"]>;
type TestRunLintExecute = (...args: Parameters<RunLintExecute>) => ReturnType<RunLintExecute>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isFormatterResult(value: unknown): value is { filePath: string; messages: unknown[] } {
  return isRecord(value) && typeof value.filePath === "string" && Array.isArray(value.messages);
}

function parseFormatterOutput(source: string): { results: { filePath: string; messages: unknown[] }[]; execution: unknown[] } {
  const parsed: unknown = JSON.parse(source);
  if (!isRecord(parsed)) throw new TypeError("Invalid formatter test output.");
  const results = parsed.results;
  const execution = parsed.execution;
  if (!Array.isArray(results) || !Array.isArray(execution)) {
    throw new TypeError("Invalid formatter test output.");
  }
  const typedResults = results.filter(isFormatterResult);
  if (typedResults.length !== results.length) throw new TypeError("Invalid formatter test result.");
  return { results: typedResults, execution };
}

function lintResult(filePath: string): FormatterLintResult {
  return {
    filePath,
    messages: [],
    suppressedMessages: [],
    errorCount: 0,
    fatalErrorCount: 0,
    warningCount: 0,
    fixableErrorCount: 0,
    fixableWarningCount: 0,
    usedDeprecatedRules: [],
  };
}

afterEach(() => {
  drainRuleObservations();
  vi.unstubAllEnvs();
});

describe("ESLint per-rule execution evidence", () => {
  it("keeps evidence identical when ESLint finishes the same files in a different order", () => {
    vi.stubEnv(ESLINT_EVIDENCE_ENVIRONMENT_VARIABLE, "1");
    const runs = [
      { file: "src/z.js", rule: "z", complete: true },
      { file: "src/a.js", rule: "z", complete: true },
      { file: "src/a.js", rule: "a", complete: false },
    ];
    const record = (order: typeof runs) => {
      for (const entry of order) {
        const observation = beginRuleObservation({ filename: path.join(process.cwd(), entry.file) },
          { ruleId: "BOUNDARY-001", executor: { ...executor, rule: entry.rule } });
        if (entry.complete) observation.complete();
      }
      return drainRuleObservations();
    };
    const forward = record(runs);
    expect(record([...runs].reverse())).toEqual(forward);
    expect(forward).toHaveLength(3);
    expect(forward.filter(({ status }) => status === "completed")).toHaveLength(2);
    expect(forward.filter(({ status }) => status === "failed")).toHaveLength(1);
  });

  it("records an observed exact file only after the rule completes", () => {
    vi.stubEnv(ESLINT_EVIDENCE_ENVIRONMENT_VARIABLE, "1");
    const file = path.join(process.cwd(), "src", "clean.js");
    const observation = beginRuleObservation({ filename: file }, { ruleId: "BOUNDARY-001", executor });
    observation.complete();

    const formatted = parseFormatterOutput(evidenceFormatter([lintResult(file)]));
    expect(formatted.results).toEqual([lintResult(file)]);
    expect(formatted.execution).toEqual([expect.objectContaining({
      executor,
      ruleId: "BOUNDARY-001",
      status: "completed",
      scope: {
        kind: "paths",
        paths: ["src/clean.js"],
        coverage: "observed",
        description: expect.stringContaining("arbitrary wrappers and indirect effects are not proven"),
      },
    })]);
    expect(parseFormatterOutput(evidenceFormatter([])).execution).toEqual([]);
  });

  it("keeps coverage unknown and carries the candidate limitation when requested", () => {
    vi.stubEnv(ESLINT_EVIDENCE_ENVIRONMENT_VARIABLE, "1");
    const observation = beginRuleObservation(
      { physicalFilename: path.join(process.cwd(), "src", "uncertain.js") },
      { ruleId: "BOUNDARY-001", executor },
    );
    observation.uncertain("A computed dependency could not be resolved.");
    observation.complete();

    const [record] = parseFormatterOutput(evidenceFormatter([])).execution;
    expect(record).toMatchObject({
      ruleId: "BOUNDARY-001",
      status: "completed",
      scope: {
        paths: ["src/uncertain.js"],
        coverage: "unknown",
        description: expect.stringContaining("A computed dependency could not be resolved."),
      },
    });
  });

  it("marks a rule that never reaches completion as failed with unknown coverage", () => {
    vi.stubEnv(ESLINT_EVIDENCE_ENVIRONMENT_VARIABLE, "1");
    beginRuleObservation(
      { filename: path.join(process.cwd(), "src", "incomplete.js") },
      { ruleId: "BOUNDARY-001", executor },
    );

    const [record] = parseFormatterOutput(evidenceFormatter([])).execution;
    expect(record).toMatchObject({
      status: "failed",
      scope: { paths: ["src/incomplete.js"], coverage: "unknown" },
      error: expect.stringContaining("completion hook"),
    });
  });

  it("does not infer rule evidence from successful formatter results alone", () => {
    vi.stubEnv(ESLINT_EVIDENCE_ENVIRONMENT_VARIABLE, "1");
    const formatted = parseFormatterOutput(evidenceFormatter([lintResult("src/unchecked.js")]));
    expect(formatted.execution).toEqual([]);
  });

  it("leaves reusable rule executions inert outside the opted-in ESLint child", () => {
    const observation = beginRuleObservation(
      { filename: path.join(process.cwd(), "src", "clean.js") },
      { ruleId: "BOUNDARY-001", executor },
    );
    observation.complete();
    expect(drainRuleObservations()).toEqual([]);
  });

  it("normalizes formatter execution records without changing the check command environment", () => {
    const executorRecord = {
      executor,
      ruleId: "BOUNDARY-001",
      status: "completed",
      scope: { kind: "paths", paths: ["src/clean.js"], coverage: "observed", description: "Completed on this file." },
    };
    const execute = vi.fn<TestRunLintExecute>()
      .mockReturnValueOnce({
        status: 0,
        stdout: JSON.stringify({ results: [{ filePath: "/repo/src/clean.js", messages: [] }], execution: [executorRecord] }),
        stderr: "",
      })
      .mockReturnValueOnce({ status: 0, stdout: JSON.stringify({ diagnostics: [], errors: [] }), stderr: "" });
    const result = runLint({
      root: "/repo",
      execute,
      write: vi.fn(),
      writeOutput: vi.fn(),
      environment: { EXAMPLE: "preserved" },
    });

    expect(result.execution).toContainEqual(expect.objectContaining({
      executor,
      ruleId: "BOUNDARY-001",
      scope: expect.objectContaining({ paths: ["src/clean.js"], coverage: "observed" }),
    }));
    const firstCall = execute.mock.calls[0];
    if (!firstCall) throw new Error("Expected ESLint execution to be recorded.");
    const formatterIndex = firstCall[1].indexOf("--format");
    expect(firstCall[1][formatterIndex + 1]).toContain("evidence-formatter.js");
    expect(firstCall[2].env).toMatchObject({ EXAMPLE: "preserved", [ESLINT_EVIDENCE_ENVIRONMENT_VARIABLE]: "1" });
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("surfaces an incomplete per-rule execution as an operational error", () => {
    const incomplete = {
      executor,
      ruleId: "BOUNDARY-001",
      status: "failed",
      scope: { kind: "paths", paths: ["src/incomplete.js"], coverage: "unknown", description: "The rule did not complete." },
      error: "The rule did not reach its completion hook.",
    };
    const execute = vi.fn()
      .mockReturnValueOnce({ status: 0, stdout: JSON.stringify({ results: [], execution: [incomplete] }), stderr: "" })
      .mockReturnValueOnce({ status: 0, stdout: JSON.stringify({ diagnostics: [], errors: [] }), stderr: "" });
    const result = runLint({ root: "/repo", execute, write: vi.fn(), writeOutput: vi.fn(), environment: {} });

    expect(result.ok).toBe(false);
    expect(result.errors).toEqual([expect.objectContaining({ stage: "eslint", message: expect.stringContaining("BOUNDARY-001") })]);
  });

  it("uses real ESLint parser output as an operational failure and preserves another file's lint error", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-eslint-evidence-"));
    try {
      fs.mkdirSync(path.join(root, ".monoatlas"), { recursive: true });
      fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "eslint-evidence-fixture", private: true, type: "module" }));
      fs.writeFileSync(path.join(root, ".monoatlas", "config.yaml"), JSON.stringify(explicitFixtureConfig({
        applicationRoot: ".",
        paths: { source: "src", features: null, packages: null, tests: "tests", tsconfig: null },
        tools: { eslint: { enabled: true }, typecheck: { enabled: false }, knip: { enabled: false } },
      })));
      fs.mkdirSync(path.join(root, "src"), { recursive: true });
      fs.writeFileSync(path.join(root, "src", "broken.js"), "export const broken = ;\n");
      fs.writeFileSync(path.join(root, "src", "unused.js"), "const unused = 1;\nexport const used = 2;\n");

      const result = runLint({
        root,
        eslintArgs: ["--eslint-only"],
        write: vi.fn(),
        writeOutput: vi.fn(),
      });

      expect(result.errors).toEqual([expect.objectContaining({ stage: "eslint", message: expect.stringContaining("Parsing error") })]);
      expect(result.diagnostics.some(({ evidence }) => evidence !== null && typeof evidence === "object" &&
        "fatal" in evidence && evidence.fatal === true)).toBe(false);
      expect(result.diagnostics).toContainEqual(expect.objectContaining({ ruleId: "no-unused-vars" }));
      expect(result.execution).toContainEqual(expect.objectContaining({
        executor: { provider: "eslint", integration: "command", rule: "eslint" },
        status: "failed",
      }));
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
