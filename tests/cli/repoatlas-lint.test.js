import { fileURLToPath } from "node:url";

import { describe, expect, it, vi } from "vitest";

import {
  formatCombinedSummary,
  parseProblemSummary,
  resolveEslintBin,
  resolveEslintConfig,
  runLint,
} from "@/cli/repoatlas-lint.mjs";

describe("lint runner", () => {
  it("preserves ESLint output and counts for JSON callers", () => {
    const execute = vi.fn()
      .mockReturnValueOnce({ status: 1, stdout: "ARCH-019: example\n✖ 1 problem (1 error, 0 warnings)", stderr: "" })
      .mockReturnValueOnce({ status: 0, stdout: "Type locality: no violations", stderr: "" });
    const result = runLint({
      root: "/repo",
      execute,
      includeOutput: true,
      write: vi.fn(),
      writeOutput: vi.fn(),
      environment: {},
      color: false,
    });
    expect(result.results[0]).toMatchObject({
      name: "eslint",
      status: 1,
      stdout: expect.stringContaining("ARCH-019"),
      summary: { problems: 1, errors: 1, warnings: 0 },
    });
    expect(result.combinedSummary?.problems).toBe(1);
  });

  it("runs ESLint and type locality even when ESLint reports violations", () => {
    const execute = vi
      .fn()
      .mockReturnValueOnce({
        status: 1,
        stdout: "✖ 2 problems (2 errors, 0 warnings)",
        stderr: "",
      })
      .mockReturnValueOnce({
        status: 0,
        stdout: "Type locality: no violations",
        stderr: "",
      });

    const result = runLint({
      root: "/repo",
      eslintArgs: ["--fix"],
      execute,
      write: vi.fn(),
      writeOutput: vi.fn(),
      environment: {},
      color: false,
    });

    expect(execute).toHaveBeenCalledTimes(2);
    expect(execute.mock.calls[0][1]).toEqual([
      "--max-old-space-size=1536",
      resolveEslintBin(),
      ".",
      "--config",
      resolveEslintConfig(),
      "--cache",
      "--max-warnings",
      "0",
      "--fix",
    ]);
    expect(execute.mock.calls[1][1]).toEqual([
      fileURLToPath(
        new URL("../../src/checks/check-type-locality.mjs", import.meta.url),
      ),
    ]);
    expect(result).toEqual({
      ok: false,
      results: [
        { name: "eslint", status: 1 },
        { name: "type-locality", status: 0 },
      ],
      combinedSummary: { problems: 2, errors: 2, warnings: 0 },
    });
  });

  it("always uses the bundled config and rejects a competing --config", () => {
    expect(() =>
      runLint({
        root: "/repo",
        eslintArgs: ["--config", "eslint.config.js"],
        execute: vi.fn(),
        write: vi.fn(),
        writeOutput: vi.fn(),
        environment: {},
        color: false,
      }),
    ).toThrow(/owns the ESLint configuration/);
  });

  it("allows disabling the ESLint heap limit", () => {
    const execute = vi
      .fn()
      .mockReturnValue({ status: 0, stdout: "", stderr: "" });

    runLint({
      root: "/repo",
      maxOldSpaceSizeMb: null,
      execute,
      write: vi.fn(),
      writeOutput: vi.fn(),
      environment: {},
      color: false,
    });

    expect(execute.mock.calls[0][1]).toEqual([
      resolveEslintBin(),
      ".",
      "--config",
      resolveEslintConfig(),
      "--cache",
      "--max-warnings",
      "0",
    ]);
  });

  it("fails when type locality reports violations", () => {
    const execute = vi
      .fn()
      .mockReturnValueOnce({ status: 0, stdout: "", stderr: "" })
      .mockReturnValueOnce({
        status: 1,
        stdout: "",
        stderr: "✖ 3 problems (3 errors, 0 warnings)",
      });

    expect(
      runLint({
        root: "/repo",
        execute,
        write: vi.fn(),
        writeOutput: vi.fn(),
        environment: {},
        color: false,
      }),
    ).toMatchObject({
      ok: false,
      results: [
        { name: "eslint", status: 0 },
        { name: "type-locality", status: 1 },
      ],
      combinedSummary: { problems: 3, errors: 3, warnings: 0 },
    });
  });

  it("passes only when both lint stages pass", () => {
    const execute = vi
      .fn()
      .mockReturnValue({ status: 0, stdout: "", stderr: "" });

    expect(
      runLint({
        root: "/repo",
        execute,
        write: vi.fn(),
        writeOutput: vi.fn(),
        environment: {},
        color: false,
      }),
    ).toMatchObject({
      ok: true,
      combinedSummary: { problems: 0, errors: 0, warnings: 0 },
    });
  });

  it("parses colored stylish summaries and formats an aggregate result", () => {
    expect(
      parseProblemSummary(
        "\u001B[31m✖ 390 problems (390 errors, 0 warnings)\u001B[39m",
      ),
    ).toEqual({
      problems: 390,
      errors: 390,
      warnings: 0,
    });
    expect(
      formatCombinedSummary({ problems: 1, errors: 1, warnings: 0 }, false),
    ).toBe("✖ 1 problem (1 error, 0 warnings)");
  });

  it("forces colors in captured child output only when the parent supports colors", () => {
    const execute = vi
      .fn()
      .mockReturnValue({ status: 0, stdout: "", stderr: "" });

    runLint({
      root: "/repo",
      execute,
      write: vi.fn(),
      writeOutput: vi.fn(),
      environment: { CI: "false" },
      color: true,
    });

    expect(execute.mock.calls[0][2].env).toEqual({
      CI: "false",
      FORCE_COLOR: "1",
    });
    expect(execute.mock.calls[1][2].env).toEqual({
      CI: "false",
      FORCE_COLOR: "1",
    });
  });

  it("preserves explicit NO_COLOR behavior", () => {
    const execute = vi
      .fn()
      .mockReturnValue({ status: 0, stdout: "", stderr: "" });
    const environment = { NO_COLOR: "" };

    runLint({
      root: "/repo",
      execute,
      write: vi.fn(),
      writeOutput: vi.fn(),
      environment,
      color: false,
    });

    expect(execute.mock.calls[0][2].env).toBe(environment);
  });

  it("runs repository extension checks and respects mode switches", () => {
    const execute = vi
      .fn()
      .mockReturnValue({ status: 0, stdout: "", stderr: "" });
    const extensionChecks = [
      { name: "generated-contract", ruleId: "CHECK-GENERATED", run() {} },
    ];

    const checksOnly = runLint({
      root: "/repo",
      eslintArgs: ["--checks-only"],
      extensionChecks,
      execute,
      write: vi.fn(),
      writeOutput: vi.fn(),
      environment: {},
      color: false,
    });

    expect(checksOnly.results.map(({ name }) => name)).toEqual([
      "type-locality",
      "generated-contract",
    ]);
    expect(execute.mock.calls[1][1].at(-1)).toBe("generated-contract");
  });

  it("skips a disabled extension check before spawning its runner", () => {
    const execute = vi
      .fn()
      .mockReturnValue({ status: 0, stdout: "", stderr: "" });

    const result = runLint({
      root: "/repo",
      eslintArgs: ["--checks-only"],
      extensionChecks: [
        { name: "disabled-check", ruleId: "CHECK-DISABLED", run() {} },
      ],
      ruleControls: { "CHECK-DISABLED": false },
      execute,
      write: vi.fn(),
      writeOutput: vi.fn(),
      environment: {},
      color: false,
    });

    expect(execute).toHaveBeenCalledTimes(1);
    expect(result.results).toEqual([{ name: "type-locality", status: 0 }]);
  });
});
