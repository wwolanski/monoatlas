/*
 * @scenario-id monoatlas-analyzer-config-react-tsx
 * @targets package:analyzer
 * @scenario checks hooks and typed props in %s
 * @flow Resolve repository and ESLint configuration → analyze the selected source fixture → inspect mapped controls and diagnostics.
 * @expect The analyzer reports the verified result: checks hooks and typed props in %s
 */

import path from "node:path";

import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

import { eslintConfigForFile } from "#tests/support/eslint-config.js";
import { fixturePath } from "#tests/support/fixture-path.js";

import { createFixtureConfig } from "../../support/create-config.js";



const projectRoot = fixturePath("shared", "eslint-project");
describe("React rules for TypeScript", () => {
  it.each(["Example.tsx", "useConditional.ts"])("checks hooks and typed props in %s", async (filename) => {
    const typedFile = path.join(projectRoot, "src/features/canvas", filename);
    const eslint = new ESLint({
      cwd: projectRoot,
      overrideConfigFile: true,
      overrideConfig: createFixtureConfig({
        config: {
          root: projectRoot,
          featureNames: ["canvas"],
          paths: { tsconfig: "tsconfig.json" },
          typescript: {
            lintProject: "tsconfig.json",
            manifest: ["src/**/*.ts", "src/**/*.tsx"],
          },
        },
      }),
    });
    const config = await eslintConfigForFile(eslint, typedFile);

    expect(config.rules["monoatlas-react-hooks/rules-of-hooks"]).toEqual([2]);
    expect(config.rules["react-refresh/only-export-components"]).toEqual([
      2,
      { allowConstantExport: true },
    ]);
    expect(config.rules["react/prop-types"]).toEqual([0]);
    expect(config.rules["no-undef"][0]).toBe(0);
    expect(config.rules["no-unused-vars"][0]).toBe(0);

    const [result] = await eslint.lintFiles([typedFile]);
    expect(result.messages.map(({ ruleId }) => ruleId)).toContain(
      "monoatlas-react-hooks/rules-of-hooks",
    );
    expect(result.messages.map(({ ruleId }) => ruleId)).not.toContain(
      "react/prop-types",
    );
  });
});
