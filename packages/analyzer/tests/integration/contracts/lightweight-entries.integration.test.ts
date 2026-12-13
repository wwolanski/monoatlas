/*
 * @scenario-id monoatlas-analyzer-contracts-lightweight-entries
 * @targets package:analyzer
 * @scenario imports %s without analysis tools or consumer code
 * @flow Read the declared public contract → inspect or exercise the consumer-facing package boundary → compare its result.
 * @expect The analyzer reports the verified result: imports %s without analysis tools or consumer code
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import { materializeRepositoryConfig } from "@monoatlas/analyzer/config";

import { explicitFixtureConfig } from "../../../../../tests/support/explicit-fixture-config.js";

const require = createRequire(import.meta.url);
const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-light-entry-"));
  roots.push(root);
  fs.mkdirSync(path.join(root, ".monoatlas"));
  fs.mkdirSync(path.join(root, "src"));
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "consumer", private: true, type: "module" }));
  const config = materializeRepositoryConfig(explicitFixtureConfig({ root: true,
    paths: { source: "src", features: null, packages: null, tests: null, tsconfig: null },
    tools: { eslint: { enabled: true }, typecheck: { enabled: false }, knip: { enabled: false } },
  }));
  fs.writeFileSync(path.join(root, ".monoatlas/config.yaml"), JSON.stringify(config));
  fs.writeFileSync(path.join(root, ".monoatlas/index.js"), 'throw new Error("consumer extension executed");');
  return root;
}

/** A Node loader records loaded modules in the fresh process and its tool subprocesses. */
function run(root: string, source: string) {
  const trace = path.join(root, "module-trace.jsonl");
  const loader = path.join(root, "trace-loader.mjs");
  const registration = path.join(root, "register-trace.mjs");
  fs.writeFileSync(loader, `
    import { appendFileSync } from "node:fs";
    export async function load(url, context, nextLoad) {
      appendFileSync(${JSON.stringify(trace)}, JSON.stringify(url) + "\\n");
      return nextLoad(url, context);
    }
  `);
  fs.writeFileSync(registration, `
    import { createRequire, register } from "node:module";
    import { appendFileSync } from "node:fs";
    import { pathToFileURL } from "node:url";
    register(${JSON.stringify(pathToFileURL(loader).href)});
    const require = createRequire(import.meta.url);
    process.on("exit", () => {
      for (const file of Object.keys(require.cache)) {
        appendFileSync(${JSON.stringify(trace)}, JSON.stringify(pathToFileURL(file).href) + "\\n");
      }
    });
  `);
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", source], {
    cwd: root, encoding: "utf8", timeout: 30_000,
    env: { ...process.env, NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --import=${pathToFileURL(registration).href}` },
  });
  expect(child.error).toBeUndefined();
  expect(child.status, child.stderr || child.stdout).toBe(0);
  return { child, modules: fs.readFileSync(trace, "utf8").trim().split("\n").map((line) => {
    const url: unknown = JSON.parse(line);
    if (typeof url !== "string") throw new TypeError("Expected module URL in loader trace.");
    return url;
  }) };
}

const entry = (name: string) => JSON.stringify(pathToFileURL(require.resolve(name)).href);
const toolImplementation = /\/node_modules\/(?:eslint(?:-[^/]+)?|typescript|typescript-eslint|knip|@eslint\/[^/]+|@typescript-eslint\/[^/]+|@tanstack\/eslint-plugin-[^/]+|@vitest\/eslint-plugin)\//;

describe("lightweight public entrypoints", () => {
  it.each(["@monoatlas/analyzer", "@monoatlas/analyzer/config"])("imports %s without analysis tools or consumer code", (name) => {
    const root = fixture();
    const { modules } = run(root, `await import(${entry(name)});`);
    expect(modules.filter((url) => toolImplementation.test(url))).toEqual([]);
    expect(modules.some((url) => url.includes("/.monoatlas/index.js"))).toBe(false);
  });

  it("reads/resolves configuration and inspects synchronously without loading tools or consumer code", () => {
    const root = fixture();
    const { modules } = run(root, `
      const configApi = await import(${entry("@monoatlas/analyzer/config")});
      const api = await import(${entry("@monoatlas/analyzer")});
      const config = configApi.loadConfig(process.cwd());
      const result = api.inspectRepositoryPath({ root: process.cwd(), target: "src/example.ts" });
      if (config?.then || result?.then) throw new Error("Synchronous API returned a Promise");
      if (result.analysis.status !== "not-run") throw new Error("Inspection executed analysis");
      if (api.inspectRepositoryPath({ root: undefined, target: "src/example.ts" }).root !== process.cwd()) {
        throw new Error("Inspection did not apply the default repository root");
      }
    `);
    expect(modules.filter((url) => toolImplementation.test(url))).toEqual([]);
    expect(modules.some((url) => url.includes("/.monoatlas/index.js"))).toBe(false);
  });

  it("loads the ESLint adapter and extension for actual analysis, preserving extension failures", () => {
    const root = fixture();
    const extension = path.join(root, ".monoatlas/index.js");
    fs.writeFileSync(extension, 'export default { name: "fresh-process-extension", extendConfig() { throw new Error("extension adapter failure"); } };');
    fs.writeFileSync(path.join(root, "src/example.js"), 'export const example = 1;\n');
    const { modules } = run(root, `
      const api = await import(${entry("@monoatlas/analyzer")});
      const result = await api.analyzeRepository({ root: process.cwd(), command: "lint", eslintArgs: ["--eslint-only"] });
      if (result.ok || !result.errors.some((error) => error.message.includes("extension adapter failure"))) {
        throw new Error(JSON.stringify(result.errors));
      }
    `);
    expect(modules.some((url) => /\/node_modules\/eslint\//.test(url))).toBe(true);
    expect(modules.some((url) => /\/node_modules\/typescript\//.test(url))).toBe(true);
    expect(modules.some((url) => url.includes("/.monoatlas/index.js"))).toBe(true);
  }, 30_000);
});
