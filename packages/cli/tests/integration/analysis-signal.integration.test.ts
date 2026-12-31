/*
 * @scenario-id monoatlas-cli-analysis-signal
 * @targets package:cli
 * @scenario leaves caller-owned signals alone and removes handlers when analysis throws
 * @flow Invoke the MonoAtlas CLI → pass arguments with a temporary repository → inspect output or filesystem changes.
 * @expect The CLI satisfies this scenario: leaves caller-owned signals alone and removes handlers when analysis throws
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { type AnalysisReport, analyzeRepository } from "@monoatlas/analyzer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { runMonoAtlas } from "#cli/run-cli.js";

vi.mock(import("@monoatlas/analyzer"), () => ({ analyzeRepository: vi.fn() }));

let root: string;
const analyze = vi.mocked(analyzeRepository);

function analysisResult(): AnalysisReport {
  return {
    apiVersion: "monoatlas.analysis/v2",
    command: "check",
    status: "observed",
    root,
    ok: true,
    coverage: null,
    freshness: { status: "current", fingerprint: null },
    format: "text",
    diagnostics: [],
    summary: { problems: 0, errors: 0, warnings: 0, info: 0 },
    errors: [],
    execution: { apiVersion: "monoatlas.execution/v2", records: [] },
    limitations: [],
    unknown: [],
    scope: { mode: "full", requested: null, full: true, selectedWorkspaceIds: [], omittedWorkspaceIds: [] },
  };
}

function signalListeners(spy: { mock: { calls: readonly (readonly unknown[])[] } }) {
  return spy.mock.calls
    .filter(([event]) => event === "SIGINT" || event === "SIGTERM")
    .map(([, listener]) => listener);
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-signal-"));
  fs.mkdirSync(path.join(root, ".monoatlas"));
  fs.writeFileSync(path.join(root, ".monoatlas/config.yaml"), "test: config\n");
  vi.clearAllMocks();
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe("CLI analysis input freshness", () => {
  it.each([
    ["toolchain", "before", "after", true],
    ["toolchain", "before", "before", false],
    ["toolchain", "before", null, false],
    ["source", "before", "after", false],
  ] as const)("identifies a measured %s change from %s to %s", async (kind, before, after, visible) => {
    const freshness = {
      status: "stale" as const, fingerprint: null, causes: [{ kind, path: null }],
      toolchainFingerprint: before, observedToolchainFingerprint: after,
    };
    analyze.mockResolvedValueOnce({ ...analysisResult(), status: "error", ok: false, freshness });
    const lines: string[] = [];
    await runMonoAtlas({ root, argv: ["check"], write: (line) => lines.push(line) });
    expect(lines.some((line) => line.includes("Input freshness: stale"))).toBe(true);
    expect(lines.filter((line) => line.startsWith("Toolchain fingerprint"))).toEqual(
      visible ? ["Toolchain fingerprint changed from before to after."] : [],
    );
  });
});

describe("CLI analysis signal handling", () => {
  it.each([
    ["SIGINT", ["check"]],
    ["SIGTERM", ["check"]],
    ["SIGINT", ["check", "--workers", "2"]],
    ["SIGTERM", ["check", "--workers", "2"]],
  ])("aborts analysis on %s for %j and removes temporary handlers", async (name, argv) => {
    const before = { sigint: process.listenerCount("SIGINT"), sigterm: process.listenerCount("SIGTERM") };
    const onSpy = vi.spyOn(process, "on");
    analyze.mockImplementation((options) => {
      const listener = onSpy.mock.calls.find(([event]) => event === name)?.[1];
      expect(listener).toBeTypeOf("function");
      if (!listener || !options?.signal) throw new Error("Expected a process listener and abort signal");
      listener();
      expect(options.signal.aborted).toBe(true);
      expect(options.signal.reason).toHaveProperty("message", `Received ${name}`);
      return Promise.resolve(analysisResult());
    });

    await runMonoAtlas({ root, argv, write: () => {} });

    expect(analyzeRepository).toHaveBeenCalledOnce();
    expect(process.listenerCount("SIGINT")).toBe(before.sigint);
    expect(process.listenerCount("SIGTERM")).toBe(before.sigterm);
  });

  it("leaves caller-owned signals alone and removes handlers when analysis throws", async () => {
    const before = { sigint: process.listenerCount("SIGINT"), sigterm: process.listenerCount("SIGTERM") };
    const onSpy = vi.spyOn(process, "on");
    const callerController = new AbortController();
    analyze.mockResolvedValueOnce(analysisResult());

    await runMonoAtlas({ root, argv: ["check", "--workers", "2"], signal: callerController.signal, write: () => {} });
    expect(analyze.mock.calls[0][0]?.signal).toBe(callerController.signal);
    expect(signalListeners(onSpy)).toEqual([]);

    analyze.mockRejectedValueOnce(new Error("analyzer failed"));
    await expect(runMonoAtlas({ root, argv: ["check", "--workers", "2"], write: () => {} })).rejects.toThrow("analyzer failed");
    expect(process.listenerCount("SIGINT")).toBe(before.sigint);
    expect(process.listenerCount("SIGTERM")).toBe(before.sigterm);
  });

  it("does not attach process handlers for repo without worker options", async () => {
    const onSpy = vi.spyOn(process, "on");
    analyze.mockResolvedValueOnce(analysisResult());

    await runMonoAtlas({ root, argv: ["repo"], write: () => {} });

    expect(signalListeners(onSpy)).toEqual([]);
    expect(analyze.mock.calls[0][0]).not.toHaveProperty("signal");
  });
});
