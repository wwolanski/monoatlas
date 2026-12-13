/*
 * @scenario-id monoatlas-analyzer-providers-typecheck
 * @targets package:analyzer
 * @scenario reports a TypeScript error and respects an exception
 * @flow Create bounded repository fixtures → run the provider adapter → inspect facts, results, and evidence.
 * @expect The analyzer reports the verified result: reports a TypeScript error and respects an exception
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { resolveTypeScriptBin, runTypecheck } from "#src/features/analysis/infrastructure/typescript/typecheck.js";

import { linkConsumerTypeScript } from "../../../../../scripts/acceptance/fixtures/typescript.mjs";

const temporaryRoots: string[] = [];

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function createRoot(prefix: string) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  temporaryRoots.push(root);
  linkConsumerTypeScript(root);
  return root;
}

describe("typecheck provider", () => {
  it("reports a TypeScript error and respects an exception", () => {
    const root = createRoot("monoatlas-typecheck-");
    fs.mkdirSync(path.join(root, "src"));
    fs.writeFileSync(
      path.join(root, "tsconfig.json"),
      JSON.stringify({
        compilerOptions: {
          strict: true,
          noEmit: true,
          target: "ES2020",
          module: "ESNext",
          moduleResolution: "Bundler",
          skipLibCheck: true,
        },
        include: ["src/**/*.ts"],
      }),
    );
    fs.writeFileSync(
      path.join(root, "src/broken.ts"),
      "const count: string = 42;\nexport { count };\n",
    );

    const diagnostics = runTypecheck({ root, project: "tsconfig.json" });
    const typeError = diagnostics.find(
      (diagnostic) => diagnostic.provider.rule === "TS2322",
    );

    expect(typeError).toMatchObject({
      ruleId: "TYPECHECK-001",
      capability: "code.types.valid",
      severity: "error",
      certainty: "deterministic",
      location: { file: "src/broken.ts" },
      evidence: { code: 2322 },
    });
    expect(
      runTypecheck({
        root,
        project: "tsconfig.json",
        ruleControls: {
          "TYPECHECK-001": { exceptions: ["src/broken.ts"] },
        },
      }),
    ).toEqual([]);
    expect(
      runTypecheck({
        root,
        project: "tsconfig.json",
        ruleControls: { "TYPECHECK-001": false },
      }),
    ).toEqual([]);
  });

  it("checks multiple projects without repeating the same diagnostic", () => {
    const root = createRoot("monoatlas-typecheck-projects-");
    fs.mkdirSync(path.join(root, "src"));
    const config = JSON.stringify({
      compilerOptions: { strict: true, noEmit: true, skipLibCheck: true },
      include: ["src/**/*.ts"],
    });
    fs.writeFileSync(path.join(root, "tsconfig.json"), config);
    fs.writeFileSync(path.join(root, "tsconfig.scripts.json"), config);
    fs.writeFileSync(
      path.join(root, "src/broken.ts"),
      "const count: string = 42;\nexport { count };\n",
    );

    const diagnostics = runTypecheck({
      root,
      projects: ["tsconfig.json", "tsconfig.scripts.json"],
    });

    expect(
      diagnostics.filter((diagnostic) => diagnostic.provider.rule === "TS2322"),
    ).toHaveLength(1);
  });

  it("uses the native consumer compiler and maps its diagnostics", () => {
    const root = createRoot("monoatlas-typecheck-cli-");
    fs.mkdirSync(path.join(root, "node_modules/typescript/bin"), { recursive: true });
    fs.mkdirSync(path.join(root, "node_modules/typescript/lib"), { recursive: true });
    fs.writeFileSync(
      path.join(root, "node_modules/typescript/package.json"),
      JSON.stringify({
        name: "typescript",
        version: "7.0.2",
        main: "./lib/version.cjs",
        bin: { tsc: "./bin/tsc" },
      }),
    );
    fs.writeFileSync(
      path.join(root, "node_modules/typescript/lib/version.cjs"),
      'module.exports = { version: "7.0.2" };\n',
    );
    fs.writeFileSync(path.join(root, "node_modules/typescript/bin/tsc"), "\n");
    fs.writeFileSync(path.join(root, "tsconfig.json"), "{}\n");
    const calls: { command: string; args: readonly string[]; options: object }[] = [];

    const diagnostics = runTypecheck({
      root,
      project: "tsconfig.json",
      execute(command, args, options) {
        calls.push({ command, args, options });
        return {
          status: 1,
          stdout: "src/broken.ts(2,7): error TS2322: Type 'number' is not assignable to type 'string'.\n",
          stderr: "",
        };
      },
    });

    expect(calls[0].command).toBe(resolveTypeScriptBin(root));
    expect(calls[0].args).toEqual([
      "--pretty",
      "false",
      "--noEmit",
      "--incremental",
      "--tsBuildInfoFile",
      expect.stringMatching(/project\.tsbuildinfo$/),
      "-p",
      "tsconfig.json",
    ]);
    expect(diagnostics).toMatchObject([
      {
        provider: { id: "typescript", rule: "TS2322", version: "7.0.2" },
        location: { file: "src/broken.ts", line: 2, column: 7 },
      },
    ]);
  });

  it("keeps compiler diagnostics separate from CLI execution failures", () => {
    const root = createRoot("monoatlas-typecheck-failure-");
    fs.mkdirSync(path.join(root, "node_modules/typescript/bin"), { recursive: true });
    fs.mkdirSync(path.join(root, "node_modules/typescript/lib"), { recursive: true });
    fs.writeFileSync(
      path.join(root, "node_modules/typescript/package.json"),
      JSON.stringify({
        name: "typescript",
        version: "7.0.2",
        main: "./lib/version.cjs",
        bin: { tsc: "./bin/tsc" },
      }),
    );
    fs.writeFileSync(
      path.join(root, "node_modules/typescript/lib/version.cjs"),
      'module.exports = { version: "7.0.2" };\n',
    );
    fs.writeFileSync(path.join(root, "node_modules/typescript/bin/tsc"), "\n");
    fs.writeFileSync(path.join(root, "tsconfig.json"), "{}\n");

    expect(() => runTypecheck({
      root,
      project: "tsconfig.json",
      execute() {
        return {
          status: 1,
          stdout: "",
          stderr: "TypeScript process failed before reporting diagnostics",
        };
      },
    })).toThrow(/failed for "tsconfig.json"/);

    expect(() => runTypecheck({
      root,
      project: "tsconfig.json",
      execute() {
        return {
          error: new Error("spawn failed"),
          status: null,
          stdout: "",
          stderr: "",
        };
      },
    })).toThrow("spawn failed");

    for (const termination of [
      { status: null, signal: "SIGTERM" },
      { status: null },
      { status: 137 },
      { status: 0, signal: "SIGTERM" },
    ]) {
      expect(() => runTypecheck({
        root,
        project: "tsconfig.json",
        ruleControls: { "TYPECHECK-001": { exceptions: ["src/broken.ts"] } },
        execute: () => ({
          ...termination,
          stdout: "src/broken.ts(2,7): error TS2322: Type 'number' is not assignable to type 'string'.\n",
          stderr: "",
        }),
      })).toThrow(/TypeScript .* terminated/);
    }

    // Both documented diagnostic statuses remain valid; exceptions can filter
    // their findings, but cannot turn an incomplete process into success.
    for (const status of [1, 2]) {
      expect(runTypecheck({
        root,
        project: "tsconfig.json",
        ruleControls: { "TYPECHECK-001": { exceptions: ["src/broken.ts"] } },
        execute: () => ({ status, stdout: "src/broken.ts(2,7): error TS2322: Type mismatch.\n", stderr: "" }),
      })).toEqual([]);
    }
  });
});
