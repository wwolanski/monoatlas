/*
 * @scenario-id monoatlas-analyzer-eslint-rules-core-io-recognizer
 * @targets package:analyzer
 * @scenario recognizes Node fs, network, and sqlite calls through ESM, CommonJS, and const aliases
 * @flow Lint positive and negative source fixtures with the configured rule → inspect diagnostics, controls, and exceptions.
 * @expect The analyzer reports the verified result: recognizes Node fs, network, and sqlite calls through ESM, CommonJS, and const aliases
 */

import { Linter } from "eslint";
import tseslint from "typescript-eslint";
import { describe, expect, it } from "vitest";

import { coreIoVisitors, coreProcessEnvironmentVisitors } from "#src/features/analysis/infrastructure/eslint/rules/architecture/core-io-visitors.js";

import { eslintPlugin } from "./eslint-compat.js";

const rule = {
  meta: { messages: { fact: "{{kind}}:{{api}}", uncertain: "uncertain:{{reason}}" } },
  create(context: Parameters<typeof coreIoVisitors>[0]) {
    return coreIoVisitors(
      context,
      (node, fact) => context.report({ node, messageId: "fact", data: fact }),
      (node, reason) => context.report({ node, messageId: "uncertain", data: { reason } }),
    );
  },
};

const environmentRule = {
  meta: { messages: { fact: "env" } },
  create(context: Parameters<typeof coreIoVisitors>[0]) {
    return coreProcessEnvironmentVisitors(context, (node, fact) =>
      context.report({ node, messageId: "fact", data: fact }));
  },
};

function lint(code: string, parser?: typeof tseslint.parser, selectedRule: typeof rule | typeof environmentRule = rule) {
  return new Linter().verify(code, [{
    languageOptions: { ecmaVersion: "latest", sourceType: "module", ...(parser ? { parser } : {}) },
    plugins: { io: eslintPlugin({ recognizer: selectedRule }) },
    rules: { "io/recognizer": "error" },
  }], { filename: "example.js" }).map(({ message }) => message);
}

const facts = (messages: string[]) => messages.filter((message) => !message.startsWith("uncertain:"));
const uncertainties = (messages: string[]) => messages.filter((message) => message.startsWith("uncertain:"));

describe("core IO recognizer", () => {
  it("recognizes Node fs, network, and sqlite calls through ESM, CommonJS, and const aliases", () => {
    expect(lint(`
      import * as fs from "node:fs";
      import { readFile as read } from "node:fs/promises";
      import { request } from "http";
      const net = require("node:net");
      const { writeFileSync: write } = require("fs");
      import { DatabaseSync } from "node:sqlite";
      fs.readFileSync("x");
      const files = fs;
      files.writeFileSync("x", "y");
      read("x");
      request({ host: "example.test" });
      net.connect(1234);
      write("x", "y");
      new DatabaseSync(":memory:");
    `)).toEqual([
      "storage:readFileSync", "storage:writeFileSync", "storage:readFile", "network:request",
      "network:connect", "storage:writeFileSync", "storage:DatabaseSync",
    ]);
  });

  it("does not treat local shadowing, type-only imports, or arbitrary wrappers as direct Node calls", () => {
    expect(lint(`
      import type { Stats } from "node:fs";
      import type { readFileSync as typeRead } from "node:fs";
      function local(fs, readFileSync, require) {
        fs.readFileSync("x");
        readFileSync("x");
        require("node:fs").readFileSync("x");
      }
      const fs = { readFileSync() {} };
      fs.readFileSync("x");
      helper(readFileSync);
      typeRead("x");
    `, tseslint.parser)).toEqual([]);
  });

  it("recognizes process environment reads separately and respects local process shadowing", () => {
    const messages = lint(`
      import { env } from "node:process";
      process.env.PORT;
      process.env["DB_URL"];
      process.env[key];
      env.HOME;
      env[key];
      const { env: settings } = require("node:process");
      settings.NODE_ENV;
      function local(process) { return process.env.PORT; }
    `, undefined, environmentRule);
    expect(messages).toEqual(["env", "env", "env", "env", "env", "env"]);
  });

  it("recognizes direct CommonJS member calls and respects shadowed require", () => {
    expect(lint(`
      require("node:fs").readFileSync("x");
      require("node:http").request({ host: "example.test" });
      function local(require) {
        require("node:fs").readFileSync("x");
      }
    `)).toEqual(["storage:readFileSync", "network:request"]);
  });

  it("counts environment reads and read-modify-writes but skips plain writes and deletes", () => {
    expect(lint(`
      import { env } from "node:process";
      process.env.CREATED = "yes";
      delete process.env.REMOVED;
      env.CREATED = "yes";
      delete env.REMOVED;
      process.env.COUNT += 1;
      process.env.COUNT++;
      env.COUNT ||= "1";
      env.COUNT;
    `, undefined, environmentRule)).toEqual(["env", "env", "env", "env"]);
  });

  it("recognizes network operations through direct globals, roots, static keys, and const aliases", () => {
    expect(lint(`
      fetch("/direct");
      globalThis.fetch("/global");
      window["fetch"]("/bracket");
      self.fetch("/self");
      const request = globalThis.fetch;
      request("/alias");
      const { fetch: get } = window;
      get("/destructured");
      new XMLHttpRequest();
      new window["XMLHttpRequest"]();
      new self.WebSocket("ws://example.test");
    `)).toEqual([
      "network:fetch", "network:fetch", "network:fetch", "network:fetch", "network:fetch", "network:fetch",
      "network:XMLHttpRequest", "network:XMLHttpRequest", "network:WebSocket",
    ]);
  });

  it("recognizes storage reads, captures, API calls, writes, deletes, and indexedDB", () => {
    expect(lint(`
      localStorage;
      window.sessionStorage.value;
      globalThis.localStorage["key"] = "x";
      delete self.sessionStorage["key"];
      window.localStorage.setItem("x", "1");
      const store = globalThis.localStorage;
      store.getItem("x");
      const { indexedDB: db } = self;
      db.open("app");
      const { getItem } = localStorage;
      getItem("x");
    `)).toEqual([
      "storage:localStorage", "storage:sessionStorage", "storage:localStorage", "storage:sessionStorage",
      "storage:localStorage", "storage:localStorage", "storage:localStorage", "storage:indexedDB",
      "storage:indexedDB", "storage:localStorage", "storage:localStorage",
    ]);
  });

  it("reports one storage fact for each prefix or postfix property update", () => {
    expect(lint(`
      localStorage.count++;
      ++window.localStorage.count;
      globalThis.localStorage["count"]++;
      ++self["localStorage"]["count"];
    `)).toEqual(Array(4).fill("storage:localStorage"));

    expect(lint("(window.localStorage.count as number)++;", tseslint.parser))
      .toEqual(["storage:localStorage"]);
  });

  it("keeps dynamic declaration paths before a storage API uncertain", () => {
    const messages = lint(`
      const unknownStore = window[key].localStorage;
      const dynamicStorageKey = localStorage[key];
    `);

    expect(facts(messages)).toEqual(["storage:localStorage"]);
    expect(uncertainties(messages)).toHaveLength(1);
    expect(uncertainties(messages)[0]).toContain("dynamic property key");
  });

  it("respects lexical shadowing and leaves reassigned local objects alone", () => {
    expect(lint(`
      function shadowed(fetch, window, self, localStorage, sessionStorage, indexedDB, XMLHttpRequest, WebSocket) {
        fetch("/local");
        window.fetch("/local");
        self.localStorage.getItem("x");
        localStorage.setItem("x", "1");
        sessionStorage.value = "2";
        indexedDB.open("app");
        new XMLHttpRequest();
        new WebSocket("ws://local");
      }
      function localObjects() {
        const window = { fetch() {} };
        window.fetch();
        const localStorage = { getItem() {} };
        localStorage.getItem("x");
      }
    `)).toEqual([]);
  });

  it("keeps dynamic paths uncertain before an API and recognizes dynamic storage keys after storage", () => {
    const messages = lint(`
      window[key].fetch("/maybe");
      window[key].localStorage.getItem("x");
      fetch[key]();
      window.localStorage[key];
      localStorage[key];
      const local = {};
      local[key];
    `);

    expect(facts(messages)).toEqual(["storage:localStorage", "storage:localStorage"]);
    expect(uncertainties(messages)).toHaveLength(3);
    expect(uncertainties(messages).every((message) => message.includes("dynamic property key"))).toBe(true);
  });

  it("reports known storage handles passed to unknown wrappers while keeping the wrapper uncertain", () => {
    const messages = lint(`
      wrappers.resolve(localStorage);
      wrappers.resolve(window.sessionStorage);
      wrappers.resolve(indexedDB);
      function shadowed(localStorage) {
        wrappers.resolve(localStorage);
      }
      wrappers.resolve(fetch);
    `);

    expect(facts(messages)).toEqual([
      "storage:localStorage", "storage:sessionStorage", "storage:indexedDB",
    ]);
    expect(uncertainties(messages)).toHaveLength(4);
    expect(uncertainties(messages).every((message) => message.includes("unsupported wrapper"))).toBe(true);
  });

  it("marks mutable aliases, dynamic globals, and unsupported wrappers uncertain", () => {
    const messages = lint(`
      function mutableAliases() {
        let browser = window;
        browser.fetch("/maybe");
        let request = fetch;
        request("/maybe");
        let store = localStorage;
        store.getItem("x");
      }
      globalThis[key]("/maybe");
      window.fetch.apply(window, ["/maybe"]);
      const { [apiName]: request } = globalThis;
      wrappers.resolve(window.fetch);
      wrappers.resolve(localStorage);
      wrappers.root(window);
    `);

    expect(facts(messages)).toEqual(["storage:localStorage"]);
    expect(uncertainties(messages)).toHaveLength(12);
  });

  it("ignores timers and browser globals outside the M1 network and storage APIs", () => {
    expect(lint(`
      setTimeout(() => {}, 1);
      globalThis.setInterval(() => {}, 1);
      window.location.href;
      document.querySelector("main");
      navigator.language;
    `)).toEqual([]);
  });
});
