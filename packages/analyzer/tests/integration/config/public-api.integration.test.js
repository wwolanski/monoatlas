/*
 * @scenario-id repoatlas-analyzer-config-public-api
 * @targets package:analyzer
 * @scenario can be imported from another working directory without writing workspace files
 * @flow Resolve repository and ESLint configuration → analyze the selected source fixture → inspect mapped controls and diagnostics.
 * @expect The analyzer reports the verified result: can be imported from another working directory without writing workspace files
 */

import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";

import { describe, expect, it } from "vitest";

const require = createRequire(path.join(process.cwd(), "package.json"));

describe("public config API", () => {
  it("can be imported from another working directory without writing workspace files", () => {
    const workingDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-config-api-"));

    try {
      const configEntryUrl = pathToFileURL(require.resolve("@repoatlas/analyzer/config")).href;
      const script = `
        const api = await import(${JSON.stringify(configEntryUrl)});
        if (typeof api.resolveRepositoryConfig !== "function" || typeof api.loadConfig !== "function") {
          throw new Error("Expected named config API exports");
        }
        if (Object.hasOwn(api, "default")) {
          throw new Error("The config API must not expose a default compatibility object");
        }
      `;
      const child = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
        cwd: workingDirectory,
        encoding: "utf8",
      });

      expect(child.error).toBeUndefined();
      expect(child.status, child.stderr).toBe(0);
      expect(fs.readdirSync(workingDirectory)).toEqual([]);
    } finally {
      fs.rmSync(workingDirectory, { recursive: true, force: true });
    }
  });

  it("loads the programmatic analyzer API from Node stdin without requiring CLI argv", () => {
    const workingDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-analyzer-api-"));

    try {
      const analyzerEntryUrl = pathToFileURL(require.resolve("@repoatlas/analyzer")).href;
      const child = spawnSync(
        process.execPath,
        ["--input-type=module", "-"],
        {
          cwd: workingDirectory,
          encoding: "utf8",
          input: `
            const api = await import(${JSON.stringify(analyzerEntryUrl)});
            if (typeof api.analyzeRepository !== "function") {
              throw new Error("Expected named analyzeRepository export");
            }
            if (Object.hasOwn(api, "default")) {
              throw new Error("The analyzer API must not expose a default branding object");
            }
          `,
        },
      );

      expect(child.error).toBeUndefined();
      expect(child.status, child.stderr).toBe(0);
      expect(fs.readdirSync(workingDirectory)).toEqual([]);
    } finally {
      fs.rmSync(workingDirectory, { recursive: true, force: true });
    }
  });
});
