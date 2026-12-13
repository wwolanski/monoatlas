/*
 * @scenario-id monoatlas-analyzer-eslint-rules-architecture-presentation-purity-visitors
 * @targets package:analyzer
 * @scenario recognizes direct and aliased parameter writes, destructuring and mutator calls
 * @flow Lint positive and negative source fixtures with the configured rule → inspect diagnostics, controls, and exceptions.
 * @expect The analyzer reports the verified result: recognizes direct and aliased parameter writes, destructuring and mutator calls
 */

import { Linter } from "eslint";
import { describe, expect, it } from "vitest";

import { presentationPurityVisitors } from "#src/features/analysis/infrastructure/eslint/rules/architecture/presentation-purity-visitors.js";

import { eslintPlugin } from "../eslint-compat.js";

const rule = {
  meta: { messages: { mutation: "input mutation", effect: "browser effect" } },
  create(context: Parameters<typeof presentationPurityVisitors>[0]) {
    return presentationPurityVisitors(context, (node, messageId) => context.report({ node, messageId }));
  },
};

function lint(code: string) {
  return new Linter().verify(code, [{
    languageOptions: { ecmaVersion: "latest", sourceType: "module" },
    plugins: { purity: eslintPlugin({ visitors: rule }) },
    rules: { "purity/visitors": "error" },
  }]).map(({ messageId }) => messageId);
}

describe("presentation purity AST visitors", () => {
  it("recognizes direct and aliased parameter writes, destructuring and mutator calls", () => {
    expect(lint(`
      function direct(input) { input.value = 1; input.count++; delete input.old; }
      function aliases(input) {
        const nested = input.nested;
        const { items } = input;
        nested.value = 1;
        items.push(2);
        input.values.splice(0, 1);
      }
      function objectMethods(input) {
        Object.assign(input, { value: 1 });
        Object.defineProperty(input, "x", {});
        Object.defineProperties(input, {});
        const assign = Object.assign;
        assign(input, { y: 2 });
        globalThis.Object.defineProperty(input, "z", {});
      }
    `)).toEqual(Array(11).fill("mutation"));
  });

  it("does not treat reassignment, local clones, rest copies or reassigned aliases as input writes", () => {
    expect(lint(`
      function safe(input) {
        input = { value: 1 };
        const copy = { ...input };
        const arrayCopy = [...input.items];
        const { ...rest } = input;
        const [first, ...tail] = input.items;
        const { nested = {} } = input;
        copy.value = 2;
        arrayCopy.push(3);
        rest.value = 4;
        tail.push(first);
        nested.value = 5;
      }
      function reassignedAlias(input) {
        let alias = input.child;
        alias = {};
        alias.value = 2;
      }
      function restParameters(...items) { items.push(1); }
      function objectRest({ ...copy }) { copy.value = 1; }
      function arrayRest([first, ...tail]) { tail.push(first); }
    `)).toEqual([]);
  });

  it("recognizes browser effects through direct names, browser roots and immutable aliases", () => {
    expect(lint(`
      function effects() {
        fetch("/data");
        new XMLHttpRequest();
        new WebSocket("ws://example.test");
        setTimeout(() => {}, 1);
        globalThis.fetch("/data");
        window.setInterval(() => {}, 1);
        self.indexedDB.open("app");
        const request = globalThis.fetch;
        request("/alias");
        const { WebSocket: Socket } = window;
        new Socket("ws://example.test");
        const { setTimeout: later } = self;
        later(() => {}, 1);
      }
    `)).toEqual(Array(10).fill("effect"));
  });

  it("recognizes storage access, aliases, destructuring and writes", () => {
    expect(lint(`
      function storage() {
        localStorage.setItem("x", "1");
        window.sessionStorage.value = "2";
        globalThis.localStorage.removeItem("x");
        const store = self.localStorage;
        store.value = "3";
        const { getItem } = localStorage;
        getItem("x");
        delete window.localStorage.value;
      }
    `)).toEqual(Array(6).fill("effect"));
  });

  it("ignores shadowed browser globals and aliases that can be reassigned", () => {
    expect(lint(`
      function shadowed(fetch, window, localStorage, XMLHttpRequest) {
        fetch("/local");
        window.fetch("/local");
        localStorage.setItem("x", "1");
        new XMLHttpRequest();
      }
      function shadowedObject(Object, input) { Object.assign(input, { value: 1 }); }
      function reassigned() {
        let request = fetch;
        request = () => {};
        request("/local");
        let browser = window;
        browser = {};
        browser.fetch("/local");
      }
    `)).toEqual([]);
  });
});
