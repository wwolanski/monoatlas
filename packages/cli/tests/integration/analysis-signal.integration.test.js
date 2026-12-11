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

import { analyzeRepository } from "@monoatlas/analyzer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { runMonoAtlas } from "#cli/run-cli.js";

vi.mock("@monoatlas/analyzer", () => ({ analyzeRepository: vi.fn() }));

let root;

function analysisResult() {
  return {
    apiVersion: "monoatlas.analysis/v2",
    command: "check",
    status: "ok",
    format: "text",
    diagnostics: [],
    summary: { errors: 0, warnings: 0, info: 0 },
    errors: [],
    execution: { records: [] },
    limitations: [],
    unknown: [],
    scope: { mode: "full", requested: null },
  };
}

function signalListeners(spy) {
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

describe("CLI analysis signal handling", () => {
  it.each([
    ["SIGINT", ["check"]],
    ["SIGTERM", ["check"]],
    ["SIGINT", ["check", "--workers", "2"]],
    ["SIGTERM", ["check", "--workers", "2"]],
  ])("aborts analysis on %s for %j and removes temporary handlers", async (name, argv) => {
    const before = { sigint: process.listenerCount("SIGINT"), sigterm: process.listenerCount("SIGTERM") };
    const onSpy = vi.spyOn(process, "on");
    analyzeRepository.mockImplementation(async (options) => {
      const listener = onSpy.mock.calls.find(([event]) => event === name)?.[1];
      expect(listener).toBeTypeOf("function");
      listener();
      expect(options.signal.aborted).toBe(true);
      expect(options.signal.reason.message).toBe(`Received ${name}`);
      return analysisResult();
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
    analyzeRepository.mockResolvedValueOnce(analysisResult());

    await runMonoAtlas({ root, argv: ["check", "--workers", "2"], signal: callerController.signal, write: () => {} });
    expect(analyzeRepository.mock.calls[0][0].signal).toBe(callerController.signal);
    expect(signalListeners(onSpy)).toEqual([]);

    analyzeRepository.mockRejectedValueOnce(new Error("analyzer failed"));
    await expect(runMonoAtlas({ root, argv: ["check", "--workers", "2"], write: () => {} })).rejects.toThrow("analyzer failed");
    expect(process.listenerCount("SIGINT")).toBe(before.sigint);
    expect(process.listenerCount("SIGTERM")).toBe(before.sigterm);
  });

  it("does not attach process handlers for repo without worker options", async () => {
    const onSpy = vi.spyOn(process, "on");
    analyzeRepository.mockResolvedValueOnce(analysisResult());

    await runMonoAtlas({ root, argv: ["repo"], write: () => {} });

    expect(signalListeners(onSpy)).toEqual([]);
    expect(analyzeRepository.mock.calls[0][0]).not.toHaveProperty("signal");
  });
});
