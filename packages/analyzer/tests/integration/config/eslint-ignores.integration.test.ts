/*
 * @scenario-id monoatlas-analyzer-config-eslint-ignores
 * @targets package:analyzer
 * @scenario ignores generated output below nested workspace packages
 * @flow Resolve repository and ESLint configuration → analyze the selected source fixture → inspect mapped controls and diagnostics.
 * @expect The analyzer reports the verified result: ignores generated output below nested workspace packages
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { ESLint } from "eslint";
import { afterEach, describe, expect, it } from "vitest";

import { createFixtureConfig } from "../../support/create-config.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

describe("bundled ESLint ignores", () => {
  it("ignores generated output below nested workspace packages", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-eslint-"));
    roots.push(root);
    fs.mkdirSync(path.join(root, "client/dist/assets"), { recursive: true });
    fs.writeFileSync(
      path.join(root, "client/dist/assets/bundle.js"),
      "const unused = true;\n",
    );
    fs.mkdirSync(path.join(root, "client/src"), { recursive: true });
    fs.writeFileSync(path.join(root, "client/src/entry.js"), "export {};\n");

    const eslint = new ESLint({
      cwd: root,
      overrideConfigFile: true,
      overrideConfig: createFixtureConfig({
        config: {
          root,
          paths: {
            source: ".",
            features: null,
            packages: null,
            tests: null,
            tsconfig: "tsconfig.json",
          },
          typescript: { manifest: [], defaultProjectFiles: [] },
        },
      }),
    });

    const results = await eslint.lintFiles(["."]);
    expect(results.map(({ filePath }) => path.relative(root, filePath))).toEqual([
      "client/src/entry.js",
    ]);
  });
});

