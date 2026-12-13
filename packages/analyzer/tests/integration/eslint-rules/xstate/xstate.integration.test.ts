/*
 * @scenario-id monoatlas-analyzer-eslint-rules-xstate-xstate
 * @targets package:analyzer
 * @scenario requires initial on every compound node, accepts parallel regions and object initial targets
 * @flow Lint positive and negative source fixtures with the configured rule → inspect diagnostics, controls, and exceptions.
 * @expect The analyzer reports the verified result: requires initial on every compound node, accepts parallel regions and object initial targets
 */

import { Linter } from "eslint";
import tseslint from "typescript-eslint";
import { describe, expect, it } from "vitest";

import { hasBuiltinEslintExecutor } from "#src/features/analysis/infrastructure/eslint/base-eslint-config.js";
import { xstateRules } from "#src/features/analysis/infrastructure/eslint/rules/xstate/index.js";
import { createXstateEslintConfigs } from "#src/features/analysis/infrastructure/eslint/xstate-eslint-config.js";
import { xstateMessages } from "#src/features/rules/domain/registry/xstate/index.js";

import { eslintPlugin } from "../eslint-compat.js";

function lint(code: string, rule: string) {
  return new Linter().verify(code, [{
    files: ["**/*.ts"],
    languageOptions: { parser: tseslint.parser, ecmaVersion: "latest", sourceType: "module" },
    plugins: { "monoatlas-xstate": eslintPlugin(xstateRules) },
    rules: { [`monoatlas-xstate/${rule}`]: "error" },
  }], { filename: "machine.ts" });
}
const machine = (source: string) => `import { createMachine } from "xstate"; createMachine(${source});`;
const ids = (source: string, rule: string) => lint(machine(source), rule).map((message) => message.messageId);

describe("XState v5 machine structure", () => {
  it("requires initial on every compound node, accepts parallel regions and object initial targets", () => {
    expect(ids('{ states: { idle: {}, work: { states: { active: {} } } } }', "initial-state")).toEqual(["missing", "missing"]);
    expect(ids('{ type: "parallel", states: { left: { initial: { target: "idle" }, states: { idle: {} } }, right: { initial: "idle", states: { idle: {} } } } }', "initial-state")).toEqual([]);
    expect(ids('{ initial: "missing", states: { idle: {} } }', "initial-state")).toEqual(["invalid"]);
    expect(ids('{ initial: "nested.idle", states: { nested: { initial: "idle", states: { idle: {} } } } }', "initial-state")).toEqual(["invalid"]);
  });

  it("does not infer missing properties through spreads, computed fields, or dynamic configurations", () => {
    for (const source of ['{ ...config, states: { idle: {} } }', '{ initial: start, states: { idle: {} } }', '{ states: { idle: {} }, ...config }', '{ [field]: value, states: { idle: {} } }']) expect(ids(source, "initial-state")).toEqual([]);
    expect(lint('import { createMachine } from "xstate"; createMachine(config);', "initial-state")).toEqual([]);
  });

  it("resolves sibling, descendant, root, custom and default IDs in all transition locations", () => {
    expect(ids(`{ id: "flow", initial: "a", on: { ROOT: ".b", AGAIN: "#flow.a" }, states: {
      a: { on: { GO: "b.child" }, after: { 10: "b" }, invoke: { src: "work", onDone: "#done", onError: "b" } },
      b: { initial: "child", onDone: "a", on: { RESET: ".child" }, states: { child: { id: "done" } } }
    } }`, "transition-target")).toEqual([]);
    expect(ids('{ initial: "a", on: { GO: "a" }, states: { a: { on: { GO: "missing" }, after: { 5: "#missing" }, invoke: { src: "work", onDone: "absent" } } } }', "transition-target")).toEqual(["invalid", "invalid", "invalid", "invalid"]);
    expect(ids('{ initial: "a", states: { a: { on: { GO: [{ guard: "ok", target: ["missing", "other"] }, { actions: "log" }] } } } }', "transition-target")).toEqual(["invalid", "invalid"]);
  });

  it("skips only undecidable targets in partly dynamic state trees", () => {
    expect(ids('{ initial: "a", states: { ...states, a: { on: { GO: "unknown", BY_ID: "#dynamic" } } } }', "transition-target")).toEqual([]);
    expect(ids('{ initial: "a", states: { a: { on: { GO: dynamic, CHILD: "b.child" } }, b: remoteConfig } }', "transition-target")).toEqual([]);
    expect(ids('{ initial: "a", states: { a: { on: { GO: "missing" } }, b: remoteConfig } }', "transition-target")).toEqual(["invalid"]);
    expect(ids('{ initial: "a", states: { a: { on: { GO: "missing", ...events } } } }', "transition-target")).toEqual([]);
    expect(ids('{ initial: "a", states: { a: { on: { GO: "missing", GO: "a" } } } }', "transition-target")).toEqual([]);
  });

  it("handles self paths, default nested IDs and escaped custom IDs conservatively", () => {
    expect(ids('{ id: "flow", initial: "a", on: { NONE: "", SELF: ".", NESTED: "#flow.a" }, states: { a: { on: { SELF: "." } } } }', "transition-target")).toEqual([]);
    expect(ids('{ initial: "a", states: { a: { id: "custom.id", on: { GO: "#custom.id" } } } }', "transition-target")).toEqual(["invalid"]);
    expect(ids('{ initial: "a", states: { a: { id: "custom.id", on: { GO: "#custom\\\\.id" } } } }', "transition-target")).toEqual([]);
  });

  it("detects duplicate explicit and automatically generated IDs, independently per machine", () => {
    expect(ids('{ id: "flow", initial: "a", states: { a: {}, b: { id: "flow.a" } } }', "unique-state-id")).toEqual(["duplicate"]);
    expect(ids('{ initial: "a", states: { a: { id: "same" }, b: { id: "same" } } }', "unique-state-id")).toEqual(["duplicate"]);
    expect(lint('import { createMachine } from "xstate"; createMachine({ id: "same" }); createMachine({ id: "same" });', "unique-state-id")).toEqual([]);
  });

  it("distinguishes state completion from actor completion and allows retryable non-final success states", () => {
    expect(ids('{ initial: "a", states: { a: { invoke: { src: "job", onDone: "success" } }, success: { on: { RETRY: "a" } } } }', "valid-state-config")).toEqual([]);
    expect(ids('{ initial: "a", states: { a: { onDone: "done" }, done: { type: "final", on: { RETRY: "a" }, always: "a", onDone: "a" } } }', "valid-state-config")).toEqual(["onDone", "final", "final", "onDone"]);
    expect(ids('{ type: dynamic, onDone: "#other" }', "valid-state-config")).toEqual([]);
    expect(ids('{ type: "final", on: {}, after: {} }', "valid-state-config")).toEqual([]);
  });
});

describe("XState API provenance", () => {
  it("recognizes named aliases, namespaces and direct or bound setup chains", () => {
    for (const code of [
      'import { createMachine as make } from "xstate"; make({ states: { a: {} } });',
      'import * as X from "xstate"; X.createMachine({ states: { a: {} } });',
      'import { setup as define } from "xstate"; define({}).createMachine({ states: { a: {} } });',
      'import * as X from "xstate"; const builder = X.setup({}); builder.createMachine({ states: { a: {} } });',
      'import { setup } from "xstate"; setup({}).createMachine(({ states: { a: {} } } as const));',
    ]) expect(lint(code, "initial-state").map((item) => item.messageId)).toEqual(["missing"]);
  });

  it("ignores other libraries, locals, shadowed bindings, mutable builders and type imports", () => {
    for (const code of [
      'import { createMachine } from "other"; createMachine({ states: { a: {} } });',
      'function createMachine(config) {} createMachine({ states: { a: {} } });',
      'import { createMachine } from "xstate"; function f(createMachine) { createMachine({ states: { a: {} } }); }',
      'import * as X from "xstate"; function f(X) { X.createMachine({ states: { a: {} } }); }',
      'import { setup } from "xstate"; const builder = setup({}); function f(builder) { builder.createMachine({ states: { a: {} } }); }',
      'import { setup } from "xstate"; let builder = setup({}); builder = other; builder.createMachine({ states: { a: {} } });',
      'import type { createMachine } from "xstate"; createMachine({ states: { a: {} } });',
    ]) expect(lint(code, "initial-state")).toEqual([]);
  });
});

describe("XState v5 behavioral mistakes", () => {
  it("detects async inline and implementation guards without treating actor callbacks as guards", () => {
    expect(ids('{ on: { GO: { guard: async () => true } } }', "synchronous-guard")).toEqual(["async"]);
    const source = 'import { setup, fromPromise } from "xstate"; const guard = async () => true; setup({ guards: { allowed: guard, other: async () => false }, actors: { load: fromPromise(async () => true) } }).createMachine({});';
    expect(lint(source, "synchronous-guard").map((item) => item.messageId)).toEqual(["async", "async"]);
    expect(lint('import { createMachine } from "xstate"; createMachine({}, { guards: { allowed: async () => true } });', "synchronous-guard").map((item) => item.messageId)).toEqual(["async"]);
    expect(ids('{ context: { guard: async () => true } }', "synchronous-guard")).toEqual([]);
    expect(lint('import { setup } from "xstate"; setup({ guards: { allowed: async () => true, ...guards } }).createMachine({});', "synchronous-guard")).toEqual([]);
  });

  it("identifies removed options only in their actual configuration locations", () => {
    expect(ids('{ predictableActionArguments: true, preserveActionOrder: true, on: { "": "a", GO: { cond: "allowed", internal: false } }, invoke: { src: "job", autoForward: true } }', "v5-config")).toEqual(["obsolete", "obsolete", "eventless", "obsolete", "obsolete", "obsolete"]);
    expect(ids('{ context: { cond: true, predictableActionArguments: true }, on: { GO: { guard: "allowed", reenter: true } } }', "v5-config")).toEqual([]);
  });

  it("detects discarded aliased action descriptions and accepts declarative actions and enqueue", () => {
    const source = 'import { assign as update, setup, enqueueActions } from "xstate"; setup({ actions: { bad: () => { update({ count: 1 }); }, good: update({ count: 1 }), grouped: enqueueActions(({ enqueue }) => { enqueue.assign({ count: 1 }); }) } }).createMachine({});';
    expect(lint(source, "no-discarded-action").map((item) => item.messageId)).toEqual(["discarded"]);
    expect(lint('import * as X from "xstate"; X.raise({ type: "GO" });', "no-discarded-action")).toHaveLength(1);
    expect(lint('import { assign } from "xstate"; function f(assign) { assign({}); }', "no-discarded-action")).toEqual([]);
  });

  it("detects certain first atomic loops while leaving guarded and later alternatives to behavioral tests", () => {
    for (const always of ['"a"', '{ target: "a" }', '[{ target: "a", actions: "increment" }]', '{ actions: "increment" }', '{}']) expect(ids(`{ initial: "a", states: { a: { always: ${always} } } }`, "no-eventless-loop")).toEqual(["loop"]);
    for (const always of ['{ guard: "ready", target: "a" }', '[{ guard: "done", target: "b" }, { target: "a", actions: "increment" }]', '{ ...transition }', '"b"']) expect(ids(`{ initial: "a", states: { a: { always: ${always} }, b: {} } }`, "no-eventless-loop")).toEqual([]);
  });

  it("never supplies an unsafe autofix", () => {
    const result = lint(machine('{ states: { idle: {} } }'), "initial-state");
    expect(result[0]).not.toHaveProperty("fix");
    for (const rule of Object.values(xstateRules)) expect(rule.meta.fixable).toBeUndefined();
  });
});

describe("XState adapter registry", () => {
  it("exposes executable rules and keeps empty integration scopes inactive", () => {
    expect(createXstateEslintConfigs()).toEqual([]);
    const [config] = createXstateEslintConfigs({ files: ["src/features/orders/**/*.ts"] });
    expect(config.files).toEqual(["src/features/orders/**/*.ts"]);
    expect(Object.keys(config.rules)).toHaveLength(8);
    for (const definition of Object.values(xstateMessages)) {
      expect(hasBuiltinEslintExecutor(definition.executors[0])).toBe(true);
      expect(config.rules[definition.executors[0].rule]).toBe("error");
    }
  });
});
