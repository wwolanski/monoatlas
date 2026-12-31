/*
 * @scenario-id monoatlas-review-cache-scope
 * @targets package:analyzer
 * @scenario Recheck changed source and configuration with a warm cache and affected scope.
 * @flow Analyze twice → change inputs → compare warm and uncached affected analysis.
 * @expect Cached analysis preserves findings, evidence and its explicit scope boundary.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { expect, it, vi } from "vitest";

import { analyzeRepository } from "@monoatlas/analyzer";

import { linkConsumerTypeScript } from "../../../../../scripts/acceptance/fixtures/typescript.mjs";
import { explicitFixtureConfig } from "../../../../../tests/support/explicit-fixture-config.js";

it("retains actual analysis evidence across repeated and affected runs", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-review-scope-"));
  const write = (file: string, value: string) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), value);
  };
  try {
    execFileSync("git", ["init", "-q"], { cwd: root });
    linkConsumerTypeScript(root);
    const config = explicitFixtureConfig({ applications: {}, typescript: { projects: [], lintProject: null },
      tools: { eslint: { enabled: false }, typecheck: { enabled: false, projects: [] }, knip: { enabled: false } } });
    const saveConfig = () => write(".monoatlas/config.yaml", JSON.stringify(config));
    saveConfig();
    write(".gitignore", "node_modules/\n");
    write("provider.ts", "export const value = 1;\n");
    write("host.d.ts", "export interface Host { value: string }\n");
    write("consumer.ts", "import { value } from './provider.js'; import type { Host } from './host.js'; export const consume = (host: Host) => host.value + value;\n");
    const analyze = (target?: string) => analyzeRepository({ root, ...(target ? { scope: { mode: "affected" as const, paths: [target] } } : {}) });
    const cold = await analyze();
    const warm = await analyze();
    expect(cold.errors).toEqual([]);
    expect(warm.evidenceFingerprint).toBe(cold.evidenceFingerprint);
    expect(warm.execution).toEqual(cold.execution);
    for (const [file, contents] of [["provider.ts", "export const value = 2;\n"],
      ["host.d.ts", "export interface Host { value: number }\n"],
      ["new-file.ts", "export const added = true;\n"]] as const) {
      write(file, contents);
      const affected = await analyze(file);
      vi.stubEnv("MONOATLAS_ANALYSIS_CACHE", "off");
      const fresh = await analyze(file);
      vi.unstubAllEnvs();
      expect(affected.scope).toMatchObject({ mode: "affected", full: true });
      expect(affected.errors).toEqual(fresh.errors);
      expect(affected.evidenceFingerprint).toBe(fresh.evidenceFingerprint);
      expect(affected.scope).toEqual(fresh.scope);
    }
    config.tooling.rules["QUALITY-001"] = { enabled: false, severity: null, options: {}, exceptions: [] };
    saveConfig();
    const affected = await analyze(".monoatlas/config.yaml");
    vi.stubEnv("MONOATLAS_ANALYSIS_CACHE", "off");
    const fresh = await analyze(".monoatlas/config.yaml");
    expect(affected.scope).toMatchObject({ mode: "affected", full: true });
    expect(affected.evidenceFingerprint).toBe(fresh.evidenceFingerprint);
    expect(affected.scope).toEqual(fresh.scope);
  } finally {
    vi.unstubAllEnvs();
    fs.rmSync(root, { force: true, recursive: true });
  }
});
