/*
 * @scenario-id repoatlas-cli-analysis-signal
 * @targets package:cli
 * @scenario leaves caller-owned signals alone and removes handlers when analysis throws
 * @flow Invoke the RepoAtlas CLI → pass arguments with a temporary repository → inspect output or filesystem changes.
 * @expect The CLI satisfies this scenario: leaves caller-owned signals alone and removes handlers when analysis throws
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@repoatlas/analyzer", () => ({ analyzeRepository: vi.fn() }));

import { analyzeRepository } from "@repoatlas/analyzer";
import { runRepoAtlas } from "@cli/run-cli.js";

let root;

function analysisResult() {
  return {
    apiVersion: "repoatlas.analysis/v2",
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
  root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-signal-"));
  fs.mkdirSync(path.join(root, ".repoatlas"));
  fs.writeFileSync(path.join(root, ".repoatlas/config.yaml"), "test: config\n");
  vi.clearAllMocks();
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe("CLI analysis signal handling", () => {
  it.each(["SIGINT", "SIGTERM"])("aborts analysis on %s and removes temporary handlers", async (name) => {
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

    await runRepoAtlas({ root, argv: ["check", "--workers", "2"], write: () => {} });

    expect(analyzeRepository).toHaveBeenCalledOnce();
    expect(process.listenerCount("SIGINT")).toBe(before.sigint);
    expect(process.listenerCount("SIGTERM")).toBe(before.sigterm);
  });

  it("leaves caller-owned signals alone and removes handlers when analysis throws", async () => {
    const before = { sigint: process.listenerCount("SIGINT"), sigterm: process.listenerCount("SIGTERM") };
    const onSpy = vi.spyOn(process, "on");
    const callerController = new AbortController();
    analyzeRepository.mockResolvedValueOnce(analysisResult());

    await runRepoAtlas({ root, argv: ["check", "--workers", "2"], signal: callerController.signal, write: () => {} });
    expect(analyzeRepository.mock.calls[0][0].signal).toBe(callerController.signal);
    expect(signalListeners(onSpy)).toEqual([]);

    analyzeRepository.mockRejectedValueOnce(new Error("analyzer failed"));
    await expect(runRepoAtlas({ root, argv: ["check", "--workers", "2"], write: () => {} })).rejects.toThrow("analyzer failed");
    expect(process.listenerCount("SIGINT")).toBe(before.sigint);
    expect(process.listenerCount("SIGTERM")).toBe(before.sigterm);
  });

  it("does not attach process handlers for legacy analysis calls", async () => {
    const onSpy = vi.spyOn(process, "on");
    analyzeRepository.mockResolvedValueOnce(analysisResult());

    await runRepoAtlas({ root, argv: ["check"], write: () => {} });

    expect(signalListeners(onSpy)).toEqual([]);
    expect(analyzeRepository.mock.calls[0][0]).not.toHaveProperty("signal");
  });
});
