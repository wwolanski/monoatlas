/*
 * @scenario-id monoatlas-vitest-typed-eslint-context
 * @targets package:analyzer#responsibility:src/features/analysis/infrastructure/eslint
 * @scenario Vitest assertion DSL context narrows typed method and asymmetric matcher findings.
 * @flow A real TypeScript project and ESLint API apply the adapted typed rules to temporary fixtures.
 * @expect Actual Vitest expectation inputs and expected asymmetric matchers are accepted; detached methods and escaping or arbitrary any assignments remain errors.
 */

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { ESLint } from "eslint";
import tseslint from "typescript-eslint";
import { afterEach, describe, expect, it } from "vitest";

import { adaptTypeScriptRuleConfig } from "#src/features/analysis/infrastructure/eslint/typescript-rule-adapter.js";
import { linkWorkspaceNodeModules } from "#tests/support/link-workspace-node-modules.js";

const projectTemplate = path.resolve("packages/analyzer/tests/fixtures/shared/eslint-project/tsconfig.json");
const temporaryRoots: string[] = [];

async function lintTyped(source: string, { filename = "quality.unit.test.ts" } = {}) {
  // Other analyses can observe the workspace package through their installation links.
  const projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), "vitest-typed-context-"));
  temporaryRoots.push(projectRoot);
  const projectFile = path.join(projectRoot, "tsconfig.json");
  await fs.copyFile(projectTemplate, projectFile);
  linkWorkspaceNodeModules(projectRoot);
  const directory = path.join(projectRoot, "src/features/canvas");
  await fs.mkdir(directory, { recursive: true });
  const absoluteFilename = path.join(directory, filename);
  await fs.writeFile(absoluteFilename, source);
  const config = adaptTypeScriptRuleConfig([{
    files: ["**/*.ts"],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        ecmaVersion: "latest",
        sourceType: "module",
        project: projectFile,
        tsconfigRootDir: projectRoot,
      },
    },
    plugins: { "@typescript-eslint": tseslint.plugin },
    rules: {
      "@typescript-eslint/unbound-method": "error",
      "@typescript-eslint/no-unsafe-assignment": "error",
    },
  }]).config;
  const eslint = new ESLint({ cwd: projectRoot, overrideConfigFile: true, overrideConfig: config });
  const [result] = await eslint.lintFiles([absoluteFilename]);
  expect(result.messages.filter(({ fatal }) => fatal)).toEqual([]);
  return result.messages;
}

afterEach(async () => {
  await Promise.all(temporaryRoots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
});

describe("Vitest typed ESLint context", () => {
  it("narrows unbound-method only for direct imported Vitest assertion inputs", async () => {
    const messages = await lintTyped(`
      import { expect as assert, vi } from "vitest";
      import * as vitest from "vitest";

      class Service {
        send(this: Service): void {}
      }
      const service = new Service();
      vi.spyOn(service, "send");
      assert(service.send).toHaveBeenCalled();
      assert(service?.send).toHaveBeenCalled();
      vitest.expect(service.send).toHaveBeenCalled();
      assert(vi.mocked(service).send).toHaveBeenCalled();
      vi.mocked(service.send).mockReturnValue(undefined);
      vitest.vi.mocked(service.send).mockReturnValue(undefined);
      const escapedMockedMethod = vi.mocked(service.send);
      vi.mocked(service.send)();
      const detached = service.send;
      const { send } = service;
      const createMockFactory = () => ({ send: service.send });
      const { send: factorySend } = createMockFactory();
      assert(service.send).toHaveBeenCalled?.();
      function fakeExpect(value: unknown) { return { toHaveBeenCalled() {} }; }
      fakeExpect(service.send).toHaveBeenCalled();
      function shadowed(assert: (value: unknown) => { toHaveBeenCalled(): void }) {
        assert(service.send).toHaveBeenCalled();
      }
    `);

    const unbound = messages.filter(({ ruleId }) => ruleId === "@typescript-eslint/unbound-method");
    expect(unbound).toHaveLength(8);
  });

  it("allows actual asymmetric matchers only inside Vitest expected arguments", async () => {
    const messages = await lintTyped(`
      import { expect as assert } from "vitest";
      import * as vitest from "vitest";

      declare const received: { label: string; count: number };
      declare const arbitrary: any;
      vitest.expect(received).toMatchObject({
        label: vitest.expect.stringMatching(/^item/),
        count: vitest.expect.any(Number),
      });
      const spy = vitest.vi.fn<(name: string, value: { label: string; count: number }) => void>();
      spy("item", { label: "item", count: 1 });
      vitest.expect(spy).toHaveBeenNthCalledWith(1, "item", {
        label: vitest.expect.any(String),
        count: vitest.expect.any(Number),
      });
      const applicationValue: string = vitest.expect.any(String);
      assert(received).toEqual(assert.any(String));
      const arbitraryValue: string = arbitrary;
      const fakeExpect: { any(value: unknown): any } = { any: () => undefined };
      vitest.expect(received).toMatchObject({ label: fakeExpect.any("item") });
      vitest.expect(vitest.vi.fn()).toHaveBeenCalledExactlyOnceWith({ label: vitest.expect.stringMatching(/^item/) });
      let destination: string;
      vitest.expect(received).toEqual(destination = vitest.expect.any(String));
      vitest.expect(received).toEqual(() => {
        const escaped: string = vitest.expect.any(String);
        return escaped;
      });
    `);

    const unsafe = messages.filter(({ ruleId }) => ruleId === "@typescript-eslint/no-unsafe-assignment");
    expect(unsafe).toHaveLength(5);
    expect(unsafe.some(({ line }) => line === 17)).toBe(true);
    expect(unsafe.some(({ line }) => line === 19)).toBe(true);
    expect(unsafe.some(({ line }) => line === 21)).toBe(true);
  });

  it("keeps no-unsafe-assignment active in typed production files", async () => {
    const messages = await lintTyped(`
      declare const arbitrary: any;
      const applicationValue: string = arbitrary;
    `, { filename: "application.ts" });

    expect(messages.filter(({ ruleId }) => ruleId === "@typescript-eslint/no-unsafe-assignment")).toHaveLength(1);
  });

  it("keeps production and non-Vitest unbound method findings", async () => {
    const messages = await lintTyped(`
      class Service {
        send(this: Service): void {}
      }
      const service = new Service();
      function fakeExpect(value: unknown) { return { toHaveBeenCalled() {} }; }
      fakeExpect(service.send).toHaveBeenCalled();
      const productionCallback = service.send;
    `);

    expect(messages.filter(({ ruleId }) => ruleId === "@typescript-eslint/unbound-method")).toHaveLength(2);
  });
});
